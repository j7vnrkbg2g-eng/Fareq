import { useState, useEffect, useRef, useCallback, useMemo, useContext, createContext } from "react";
import { supabase } from "./supabaseclient";

// ─── Utilities ────────────────────────────────────────────────────
const CUR = { LYD:"د.ل", USD:"$", SAR:"ر.س", AED:"د.إ" };
const CUR_NAMES = { LYD:"دينار ليبي", SAR:"ريال سعودي", AED:"درهم إماراتي", USD:"دولار" };
const num = n => { const x = Math.round((Number(n)||0)*100)/100; return x.toLocaleString("en-US", { minimumFractionDigits:Number.isInteger(x)?0:2, maximumFractionDigits:2 }); };
const fmt = (n, cur = "LYD") => `${num(n)} ${CUR[cur]||cur}`;
// المجاميع: كل عملة على حدة، لأن جمع الدولار مع الدينار يعطي رقماً غلط
const sumCur = (list, get) => list.reduce((m,c)=>{ const k=c.currency||"LYD"; m[k]=(m[k]||0)+get(c); return m; },{});
const curList = m => { const l=Object.keys({ ...CUR, ...m }).filter(k=>Math.abs(m[k]||0)>0.004).map(k=>[k,m[k]]); return l.length?l:[["LYD",0]]; };
const fmtDate = d => d ? new Date(d).toLocaleDateString("ar-LY", { year: "numeric", month: "short", day: "numeric" }) : "";
const daysDiff = (d) => { if (!d) return null; const t = new Date(); t.setHours(0,0,0,0); return Math.round((new Date(d)-t)/86400000); };
const addMonths = (dateStr, months) => { const d = new Date(dateStr); d.setMonth(d.getMonth()+months); return d.toISOString().split("T")[0]; };
const addWeeks = (dateStr, weeks) => { const d = new Date(dateStr); d.setDate(d.getDate() + weeks * 7); return d.toISOString().split("T")[0]; };
const NOW = new Date();
const DEFAULT_CREDENTIALS = { user: "fahed", pass: "771997" };
const AD_MULT = 1.4;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ─── Settings helpers ─────────────────────────────────────────────
const getSettings = () => { try { return JSON.parse(localStorage.getItem("fareq_settings") || "{}"); } catch { return {}; } };
const saveSettings = s => { try { localStorage.setItem("fareq_settings", JSON.stringify(s)); } catch {} };

// ─── Notification helpers ─────────────────────────────────────────
const getStoredNotifs = () => { try { return JSON.parse(localStorage.getItem("fareq_notifs") || "[]"); } catch { return []; } };
const saveNotifs = n => { try { localStorage.setItem("fareq_notifs", JSON.stringify(n)); } catch {} };

const getReadNotifs = () => { try { return JSON.parse(localStorage.getItem("fareq_read") || "[]"); } catch { return []; } };
const saveReadNotifs = n => { try { localStorage.setItem("fareq_read", JSON.stringify(n)); } catch { /* التخزين غير متاح */ } };

// ─── Packages helpers ─────────────────────────────────────────────
const getPackages = () => { try { return JSON.parse(localStorage.getItem("fareq_packages") || "[]"); } catch { return []; } };
const savePackages = p => { try { localStorage.setItem("fareq_packages", JSON.stringify(p)); } catch {} };

const SL = { active:"جارٍ", pending:"معلق", completed:"مكتمل", cancelled:"ملغي", stand_by:"انتظار" };
const ST = { active:"", pending:"amber", completed:"green", cancelled:"", stand_by:"" };
const KIND_LBL = { multi:"العقود المتعددة", video:"عقود الفيديوهات", design:"عقود التصاميم", ad:"عقود الإعلانات الممولة" };
const KIND_SHORT = { multi:"متعدد", video:"فيديوهات", design:"تصاميم", ad:"إعلان ممول" };
const ITEM_LBL = { video:"فيديوهات", design:"تصاميم", ad:"إعلان ممول" };
const ITEM_ICO = { video:"video", design:"palette", ad:"megaphone" };

// المعدود في العربي: [واحد، اثنان، 3–10، 11–99، غير ذلك]
const W = {
  contract:["عقد واحد","عقدان","عقود","عقداً","عقد"],
  client:["عميل واحد","عميلان","عملاء","عميلاً","عميل"],
  video:["فيديو واحد","فيديوهان","فيديوهات","فيديو","فيديو"],
  design:["تصميم واحد","تصميمان","تصاميم","تصميماً","تصميم"],
  idea:["فكرة واحدة","فكرتان","أفكار","فكرة","فكرة"],
  day:["يوم","يومين","أيام","يوماً","يوم"],
};
const count = (n, w) => { const f=W[w], m=n%100; return n===1?f[0]:n===2?f[1]:`${n} ${m>=3&&m<=10?f[2]:m>=11?f[3]:f[4]}`; };
const inDays = d => d===0?"اليوم":d===1?"غداً":d>0?`بعد ${count(d,"day")}`:d===-1?"أمس":`منذ ${count(-d,"day")}`;

const haptic = (type = "light") => {
  if (navigator.vibrate) { const p = { light:30, medium:[30,20,30], heavy:80 }; navigator.vibrate(p[type]||30); }
};

// ═══════════ Contract items & money logic ═══════════
// بنود العقد: فيديو (مع الوجه الإعلامي) / تصميم / إعلان ممول
const adCalc = it => { const cost = Number(it.usd||0)*Number(it.rate||0); const sale = cost*AD_MULT; return { cost, sale, profit: sale-cost }; };
// التصاميم: حصة الشركة 80% أو 20% من القيمة. العقود القديمة (بدون نسبة) تبقى على حسابها: نصف الفرق بين البيع والتكلفة
const DESIGN_SHARES = [80,20];
const designCalc = it => { const cost = Number(it.cost||0), sale = Number(it.sale||0), share = Number(it.share||0); return share ? { cost:0, sale, profit: sale*share/100 } : { cost, sale, profit: (sale-cost)/2 }; };
const normalizeItems = items => items.map(it => {
  const base = { id: it.id||uid(), type: it.type, done: Number(it.done||0) };
  if (it.type==="video") return { ...base, qty:Number(it.qty||0), amount:Number(it.amount||0), presenterAmount:Number(it.presenterAmount||0) };
  if (it.type==="design") { const x = designCalc(it); return { ...base, qty:Number(it.qty||0), ...(it.share?{ share:Number(it.share) }:{}), cost:x.cost, sale:x.sale, profit:x.profit }; }
  const x = adCalc(it); return { ...base, usd:Number(it.usd||0), rate:Number(it.rate||0), cost:x.cost, sale:x.sale, profit:x.profit };
});
const newItem = type => type==="video" ? { id:uid(), type, qty:"", amount:"", presenterAmount:"" }
  : type==="design" ? { id:uid(), type, qty:"", share:null, sale:"" }
  : { id:uid(), type, usd:"", rate:"" };
// العقود القديمة (بدون بنود) تُعامل كعقد فيديو
const getItems = c => (c.items && c.items.length) ? c.items
  : [{ id:"legacy", type:"video", qty:Number(c.videoCount||0), amount:Number(c.videoAmount||0), presenterAmount:Number(c.presenterAmount||0), done:Number(c.videoDone||0) }];
const itemSale = it => it.type==="video" ? Number(it.amount||0)+Number(it.presenterAmount||0) : Number(it.sale||0);
// ما يدخل التقارير: الوجه الإعلامي وباقي قيمة التصاميم خارجها، ويظهران في العقد فقط
const itemRevenue = it => it.type==="video" ? Number(it.amount||0) : it.type==="design" ? Number(it.profit||0) : Number(it.sale||0);
const itemProfit = it => (it.type==="design"||it.type==="ad") ? Number(it.profit||0) : 0;
const contractCat = c => { const items = getItems(c); if (items.length>1) return "multi"; const t = items[0]?.type; return t==="design"?"design":t==="ad"?"ad":"video"; };
const revenueOf = c => getItems(c).reduce((s,i)=>s+itemRevenue(i),0);
// الدفع: الفيديو والوجه الإعلامي 50/50 (أو 100% عند التوقيع)، والتصاميم والإعلانات 100% عند التوقيع
const pay = c => {
  const items = getItems(c);
  const vPart = items.filter(i=>i.type==="video").reduce((s,i)=>s+Number(i.amount||0)+Number(i.presenterAmount||0),0);
  const other = items.filter(i=>i.type!=="video").reduce((s,i)=>s+itemSale(i),0);
  const full = c.paymentMethod==="100";
  const sign = other + (full ? vPart : vPart/2);
  const fin = full ? 0 : vPart/2;
  return { sign, fin, total: sign+fin };
};
// المتبقي من الشغل: الفيديوهات والتصاميم لكل واحد عدّاده
const videosLeft = c => Math.max(0, Number(c.videoCount||0)-Number(c.videoDone||0));
const designsOf = c => getItems(c).filter(i=>i.type==="design").reduce((s,i)=>({ done:s.done+Math.min(Number(i.done||0),Number(i.qty||0)), total:s.total+Number(i.qty||0) }),{ done:0, total:0 });
const designsLeft = c => { const d=designsOf(c); return d.total-d.done; };
const workLeft = c => videosLeft(c)+designsLeft(c);
// يكتمل العقد فقط إذا دُفعت كل الدفعات وتنفذت كل الفيديوهات والتصاميم
const isFulfilled = c => {
  const paid = c.deposit50Paid && (pay(c).fin<=0 || c.final50Paid);
  return !!paid && workLeft(c)===0;
};
// الحالة الجديدة بعد تعديل الدفع أو الفيديوهات أو التصاميم: تتغير فقط عندما يتحقق شرط الاكتمال أو يزول
const autoStatus = (prev, next) => {
  if (next.status==="cancelled") return next.status;
  const was = !!prev && isFulfilled(prev), now = isFulfilled(next);
  if (now && !was) return "completed";
  if (!now && was && prev.status==="completed" && next.status==="completed") return "active";
  return next.status;
};
// حصة الشركة فقط: الفيديوهات + مكسب التصاميم والإعلانات (بدون الوجه الإعلامي)
const companyPart = c => {
  const items = getItems(c);
  const full = c.paymentMethod === "100";
  const vid = items.filter(i=>i.type==="video").reduce((s,i)=>s+Number(i.amount||0),0);
  const other = items.filter(i=>i.type!=="video").reduce((s,i)=>s+itemProfit(i),0);
  const sign = other + (full ? vid : vid/2);
  const fin = full ? 0 : vid/2;
  return { sign, fin, total: sign+fin };
};
const paidOf = c => { const p = companyPart(c); return (c.deposit50Paid?p.sign:0)+(c.final50Paid?p.fin:0); };
const totalOf = c => companyPart(c).total;

// ─── Animated counter hook ────────────────────────────────────────
function useCountUp(target, duration=900, start=false) {
  const [val, setVal] = useState(0);
  const prev = useRef(0);
  useEffect(() => {
    if (!start) return;
    const from = prev.current;
    prev.current = target;
    let startTime = null;
    const step = ts => {
      if (!startTime) startTime = ts;
      const p = Math.min((ts - startTime) / duration, 1);
      const eased = 1 - Math.pow(1-p, 3);
      setVal(from + (target-from)*eased);
      if (p < 1) requestAnimationFrame(step); else setVal(target);
    };
    requestAnimationFrame(step);
  }, [target, start, duration]);
  return val;
}

// ─── Pull-to-refresh ──────────────────────────────────────────────
function usePullToRefresh(onRefresh) {
  const [pulling, setPulling] = useState(false);
  const [progress, setProgress] = useState(0);
  const startY = useRef(null);
  const threshold = 70;
  const onTouchStart = useCallback(e => { startY.current = e.currentTarget.scrollTop <= 0 ? e.touches[0].clientY : null; }, []);
  const onTouchMove  = useCallback(e => {
    if (startY.current===null) return;
    if (e.currentTarget.scrollTop > 0) { startY.current = null; setPulling(false); setProgress(0); return; }
    const dy = e.touches[0].clientY - startY.current;
    if (dy>0) { setProgress(Math.min(dy/threshold,1)); setPulling(dy>10); }
  }, [threshold]);
  const onTouchEnd = useCallback(() => {
    if (progress>=1) { haptic("medium"); onRefresh(); }
    setPulling(false); setProgress(0); startY.current = null;
  }, [progress, onRefresh]);
  return { pulling, progress, handlers:{ onTouchStart, onTouchMove, onTouchEnd } };
}

// ─── متابعة العقود: الدفعات والمواعيد ─────────────────────────────
const isOpen = c => c.status==="active" || c.status==="pending";
const payParts = c => {
  const p = pay(c);
  const parts = [{ field:"deposit50Paid", label:p.fin>0?"الدفعة الأولى":"المبلغ كاملاً", amt:p.sign, paid:!!c.deposit50Paid, date:c.deposit50Date }];
  if (p.fin>0) parts.push({ field:"final50Paid", label:"الدفعة الثانية", amt:p.fin, paid:!!c.final50Paid, date:c.final50Date });
  return parts.map(x=>({ ...x, days:x.date?daysDiff(x.date):null }));
};
const isLate = c => isOpen(c) && (payParts(c).some(p=>!p.paid&&p.days!==null&&p.days<0) || (c.endDate&&daysDiff(c.endDate)<0&&workLeft(c)>0));

// "المطلوب منك": المتأخر أولاً، ثم ما يقترب خلال 7 أيام
const buildTasks = contracts => contracts.filter(isOpen).flatMap(c => {
  const out = payParts(c).filter(p=>!p.paid&&p.days!==null&&p.days<=7)
    .map(p=>({ id:`${c.id}-${p.field}`, c, days:p.days, icon:"wallet", title:`${p.label} · ${c.clientName}`, sub:p.days<0?`متأخرة ${inDays(p.days)}`:`موعدها ${inDays(p.days)}`, end:fmt(p.amt,c.currency), money:true }));
  const d = c.endDate?daysDiff(c.endDate):null, ds = designsOf(c);
  if (d!==null && d<=7) [["video",videosLeft(c),`${c.videoDone||0}/${c.videoCount}`],["design",designsLeft(c),`${ds.done}/${ds.total}`]].forEach(([w,left,end])=>{
    if (left>0) out.push({ id:`${c.id}-${w}`, c, days:d, icon:ITEM_ICO[w], title:`باقي ${count(left,w)} · ${c.clientName}`, sub:d<0?`انتهى العقد ${inDays(d)}`:`ينتهي العقد ${inDays(d)}`, end });
  });
  return out;
}).sort((a,b)=>a.days-b.days);

// المبالغ المستلمة فعلاً (حصة الشركة) حسب تاريخ استحقاق الدفعة، لأن التطبيق لا يسجل يوم الاستلام
const receipts = contracts => contracts.flatMap(c => {
  const p = companyPart(c), out = [];
  if (c.deposit50Paid && p.sign>0) out.push({ c, amt:p.sign, date:c.deposit50Date||c.startDate });
  if (c.final50Paid && p.fin>0) out.push({ c, amt:p.fin, date:c.final50Date||c.endDate||c.startDate });
  return out;
}).map(r=>({ ...r, date:r.date && new Date(r.date)>new Date() ? new Date().toISOString().slice(0,10) : r.date }));

// ─── الطباعة ──────────────────────────────────────────────────────
const TAJAWAL_WEIGHTS = { 200:"ExtraLight", 300:"Light", 400:"Regular", 500:"Medium", 700:"Bold", 800:"ExtraBold", 900:"Black" };
const tajawalFaces = (origin = "") => Object.entries(TAJAWAL_WEIGHTS).map(([w,n]) =>
  `@font-face{font-family:'Tajawal';src:url('${origin}/fonts/tajawal/Tajawal-${n}.ttf') format('truetype');font-weight:${w};font-style:normal;font-display:swap;}`
).join("\n");

// يوزّع محتوى العقد على صفحات A4، حتى لا ينقطع مربع أو شرط بين صفحتين
const paginate = (doc) => {
  const first = doc.querySelector(".sheet");
  if (!first) return;
  const blocks = [...first.querySelector(".flow").children];
  const blank = first.cloneNode(true);
  blank.querySelector(".flow").replaceChildren();
  let flow = first.querySelector(".flow");
  flow.replaceChildren();
  blocks.forEach(b => {
    flow.appendChild(b);
    if (flow.scrollHeight <= flow.clientHeight + 1) return;
    const move = [b];
    while (move[0].previousElementSibling?.hasAttribute("data-keep")) move.unshift(move[0].previousElementSibling);
    if (move[0] === flow.firstElementChild) return;
    const sheet = blank.cloneNode(true);
    doc.body.appendChild(sheet);
    flow = sheet.querySelector(".flow");
    flow.append(...move);
  });
  const pages = [...doc.querySelectorAll(".pg")];
  pages.forEach((p,i) => { p.textContent = `صفحة ${i+1} من ${pages.length}`; });
};

// يفتح نافذة الطباعة. نكتب المحتوى بـ innerHTML وليس document.write، لأن document.write
// يعطي النافذة رابط التطبيق فيطبعه المتصفح أسفل الورقة. هكذا يبقى رابطها about:blank.
const printHTML = async (html) => {
  const w = window.open("","_blank");
  if (!w) { alert("المتصفح منع فتح نافذة الطباعة. اسمح بالنوافذ المنبثقة ثم حاول مرة أخرى."); return false; }
  const doc = w.document;
  doc.documentElement.lang = "ar"; doc.documentElement.dir = "rtl";
  doc.documentElement.innerHTML = html;
  const wait = ms => new Promise(res => setTimeout(res, ms));
  // ننتظر الخط واللوقو، حتى لا يخرج الـ PDF بخط بديل أو بدون لوقو
  const ready = [
    ...Object.keys(TAJAWAL_WEIGHTS).map(n => doc.fonts.load(`${n} 16px Tajawal`, "عقد 123")),
    ...[...doc.images].map(i => i.decode()),
  ];
  await Promise.all([wait(500), Promise.race([Promise.allSettled(ready), wait(5000)])]);
  if (w.closed) return false;
  paginate(doc);
  w.focus(); w.print();
  return true;
};

// ─── Icons ────────────────────────────────────────────────────────
const Icon = ({ name, size=20, color="currentColor" }) => {
  const s = { width:size, height:size, stroke:color, fill:"none", strokeWidth:1.7, strokeLinecap:"round", strokeLinejoin:"round", flexShrink:0, display:"block" };
  const p = {
    dashboard:<><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></>,
    contracts:<><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14,2 14,8 20,8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></>,
    clients:<><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87"/><path d="M16 3.13a4 4 0 010 7.75"/></>,
    income:<><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6"/></>,
    settings:<><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-2 2 2 2 0 01-2-2v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 01-2-2 2 2 0 012-2h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 012-2 2 2 0 012 2v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 012 2 2 2 0 01-2 2h-.09a1.65 1.65 0 00-1.51 1z"/></>,
    plus:<><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></>,
    minus:<><line x1="5" y1="12" x2="19" y2="12"/></>,
    edit:<><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></>,
    trash:<><polyline points="3,6 5,6 21,6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/></>,
    alert:<><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></>,
    home:<><path d="M3 10.5L12 3l9 7.5V20a1.5 1.5 0 01-1.5 1.5h-15A1.5 1.5 0 013 20z"/><path d="M9.5 21.5V14h5v7.5"/></>,
    wallet:<><path d="M19 7V5a2 2 0 00-2-2H5a2 2 0 000 4h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V5"/><path d="M21 12h-4a2 2 0 000 4h4"/></>,
    video:<><rect x="2" y="5" width="14" height="14" rx="3"/><path d="M16 10.5l6-3.5v10l-6-3.5z"/></>,
    palette:<><path d="M12 2.5a9.5 9.5 0 100 19c1.4 0 2-.9 2-1.9 0-1.3-1-1.6-1-2.7 0-.9.7-1.6 1.7-1.6H17a4.5 4.5 0 004.5-4.6C21.500 6 17.200 2.500 12 2.500z"/><circle cx="7.500" cy="11" r=".8"/><circle cx="11" cy="7" r=".8"/><circle cx="16" cy="8.500" r=".8"/></>,
    megaphone:<><path d="M3 10v4a1 1 0 001 1h3l9 4.500V4.500L7 9H4a1 1 0 00-1 1z"/><path d="M7 15l1.500 5.500h2.500L9.700 16.300"/><path d="M19.500 9.500a4 4 0 010 5"/></>,
    eye:<><path d="M1.500 12S5 5 12 5s10.500 7 10.500 7-3.500 7-10.500 7S1.500 12 1.500 12z"/><circle cx="12" cy="12" r="3"/></>,
    eye_off:<><path d="M9.900 5.200A10 10 0 0112 5c7 0 10.500 7 10.500 7a17 17 0 01-2.300 3.200M6.200 6.300A16 16 0 001.500 12S5 19 12 19a10 10 0 005.700-1.800"/><line x1="3" y1="3" x2="21" y2="21"/></>,
    more:<><circle cx="5" cy="12" r="1.200"/><circle cx="12" cy="12" r="1.200"/><circle cx="19" cy="12" r="1.200"/></>,
    close:<><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></>,
    search:<><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></>,
    user_plus:<><path d="M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></>,
    contract_plus:<><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14,2 14,8 20,8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></>,
    clock:<><circle cx="12" cy="12" r="10"/><polyline points="12,6 12,12 16,14"/></>,
    check:<><polyline points="20,6 9,17 4,12"/></>,
    whatsapp:<><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></>,
    cancel:<><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></>,
    history:<><polyline points="1,4 1,10 7,10"/><path d="M3.51 15a9 9 0 1 0 .49-4.5"/></>,
    file:<><path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z"/><polyline points="13,2 13,9 20,9"/></>,
    person:<><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></>,
    chevron_down:<><polyline points="6,9 12,15 18,9"/></>,
    chevron_left:<><polyline points="15,18 9,12 15,6"/></>,
    chevron_right:<><polyline points="9,18 15,12 9,6"/></>,
    refresh:<><polyline points="23,4 23,10 17,10"/><polyline points="1,20 1,14 7,14"/><path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/></>,
    download:<><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7,10 12,15 17,10"/><line x1="12" y1="15" x2="12" y2="3"/></>,
    bell:<><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></>,
    bulb:<><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 00-4 12.7c.6.5 1 1.2 1 2V17h6v-.3c0-.8.4-1.5 1-2A7 7 0 0012 2z"/></>,
  };
  return <svg style={s} viewBox="0 0 24 24">{p[name]||null}</svg>;
};

// ─── Data mappers ─────────────────────────────────────────────────
const toApp = r => ({
  id:String(r.id), clientId:r.client_id?String(r.client_id):"", clientName:r.client_name||"",
  clientAddress:r.client_address||"", clientPhone:r.client_phone||"",
  videoCount:r.video_count||"", videoDone:r.video_done||0,
  totalAmount:r.total_amount||"", videoAmount:r.video_amount||"", presenterAmount:r.presenter_amount||"",
  currency:r.currency||"LYD", startDate:r.start_date||"", endDate:r.end_date||"",
  deposit50Date:r.deposit50_date||"", deposit50Paid:r.deposit50_paid||false,
  final50Date:r.final50_date||"", final50Paid:r.final50_paid||false,
  status:r.status||"pending", notes:r.notes||"", statusHistory:r.status_history||[],
  fileUrl:r.file_url||"", fileName:r.file_name||"",
  paymentMethod:r.payment_method||"50_50",
  kind:r.kind||"video", items:r.items||null,
  updatedAt:r.updated_at||r.created_at||null,
});
const toDB = c => ({
  client_id:c.clientId?Number(c.clientId):null, client_name:c.clientName,
  client_address:c.clientAddress, client_phone:c.clientPhone, video_count:c.videoCount,
  video_done:Number(c.videoDone||0), total_amount:c.totalAmount?Number(c.totalAmount):null,
  video_amount:c.videoAmount?Number(c.videoAmount):null,
  presenter_amount:c.presenterAmount?Number(c.presenterAmount):null,
  currency:c.currency, start_date:c.startDate||null, end_date:c.endDate||null,
  deposit50_date:c.deposit50Date||null, deposit50_paid:c.deposit50Paid,
  final50_date:c.final50Date||null, final50_paid:c.final50Paid,
  status:c.status, notes:c.notes, status_history:c.statusHistory||[],
  file_url:c.fileUrl||"", file_name:c.fileName||"",
  payment_method:c.paymentMethod||"50_50",
  kind:c.kind||"video", items:c.items||null,
});
const toAppCl = r => ({ id:String(r.id), name:r.name||"", phone:r.phone||"", address:r.address||"", notes:r.notes||"" });
const toDBCl  = c => ({ name:c.name, phone:c.phone||"", address:c.address||"", notes:c.notes||"" });
const toAppIdea = r => ({
  id:String(r.id), clientId:r.client_id?String(r.client_id):"", contractId:r.contract_id?String(r.contract_id):"",
  title:r.title||"", script:r.script||"", done:r.done||false, doneAt:r.done_at||null, createdAt:r.created_at||null,
});
const toDBIdea = i => ({
  client_id:i.clientId?Number(i.clientId):null, contract_id:i.contractId?Number(i.contractId):null,
  title:i.title||"", script:i.script||"", done:i.done||false, done_at:i.doneAt||null,
});
const toDBIdeaPatch = p => {
  const o = {};
  if ("title" in p) o.title = p.title;
  if ("script" in p) o.script = p.script;
  if ("done" in p) o.done = p.done;
  if ("doneAt" in p) o.done_at = p.doneAt;
  if ("contractId" in p) o.contract_id = p.contractId ? Number(p.contractId) : null;
  return o;
};
function detectDuration(startDate, endDate) {
  if (!startDate||!endDate) return null;
  const days = Math.round((new Date(endDate) - new Date(startDate)) / 86400000);
  if (days === 14) return "2w";
  const months=(new Date(endDate).getFullYear()-new Date(startDate).getFullYear())*12+(new Date(endDate).getMonth()-new Date(startDate).getMonth());
  if (months===1) return 1; if (months===3) return 3; return null;
}

// ─── Build notifications (كل التنبيهات في مكان واحد) ───────────────
function buildNotifications(contracts, hide) {
  const fmtN = (n,cur) => hide?"••••":fmt(n,cur);
  const notifs = [];
  const now = new Date();
  contracts.forEach(c => {
    if (c.status === "cancelled" || c.status === "stand_by") return;

    // دفعات قريبة / مستحقة
    if (!c.final50Paid && c.final50Date && pay(c).fin>0) {
      const d = daysDiff(c.final50Date);
      if (d !== null && d >= 0 && d <= 7) {
        notifs.push({ cid:c.id, id:`pay2-${c.id}`, group:"payments", type:d<=2?"u":"w", msg:`الدفعة الثانية لـ ${c.clientName} ${inDays(d)} (${fmtN(pay(c).fin,c.currency)})`, time:fmtDate(c.final50Date) });
      }
    }
    if (!c.deposit50Paid && c.deposit50Date) {
      const d = daysDiff(c.deposit50Date);
      if (d !== null && d <= 0) {
        notifs.push({ cid:c.id, id:`pay1-${c.id}`, group:"payments", type:"u", msg:`الدفعة الأولى لـ ${c.clientName} لم تُستلم بعد (${fmtN(pay(c).sign,c.currency)})`, time:fmtDate(c.deposit50Date) });
      }
    }
    // دفعات قادمة بعد 7 أيام
    [["الدفعة الأولى", c.deposit50Date, !c.deposit50Paid, pay(c).sign],["الدفعة الثانية", c.final50Date, !c.final50Paid && pay(c).fin>0, pay(c).fin]].forEach(([lbl,date,open,amt]) => {
      if (!open || !date) return;
      const d = daysDiff(date);
      if (d === null || d <= 7 || d > 30) return;
      notifs.push({ cid:c.id, id:`up-${lbl}-${c.id}`, group:"payments", type:"i", msg:`${lbl} لـ ${c.clientName} ${inDays(d)} (${fmtN(amt,c.currency)})`, time:fmtDate(date) });
    });

    // مواعيد
    if (c.endDate) {
      const d = daysDiff(c.endDate);
      if (d !== null && d >= 0 && d <= 3) {
        notifs.push({ cid:c.id, id:`end-${c.id}`, group:"deadlines", type:d===0?"u":"w", msg:`عقد ${c.clientName} ينتهي ${inDays(d)}`, time:fmtDate(c.endDate) });
      }
      if (d !== null && d < 0 && workLeft(c) > 0) {
        notifs.push({ cid:c.id, id:`expired-${c.id}`, group:"deadlines", type:"u", msg:`انتهى عقد ${c.clientName} وباقي ${[videosLeft(c)>0&&count(videosLeft(c),"video"),designsLeft(c)>0&&count(designsLeft(c),"design")].filter(Boolean).join(" و")}` });
      }
    }

    // المكتملة
    if (c.status === "completed") {
      notifs.push({ cid:c.id, id:`done-${c.id}`, group:"completions", type:"ok", msg:`تم إكمال عقد ${c.clientName} بنجاح` });
    }

    // تنبيه ذكي: عقود بدون تحديث
    if (c.updatedAt) {
      const daysOld = Math.round((now - new Date(c.updatedAt)) / 86400000);
      if (daysOld > 14 && (c.status === "active" || c.status === "pending")) {
        notifs.push({ cid:c.id, id:`stale-${c.id}`, group:"smart", type:"w", msg:`لم يتم تحديث عقد ${c.clientName} ${inDays(-daysOld)}` });
      }
    }
  });
  return notifs;
}

// ─── PDF: بناء العقد المطبوع ──────────────────────────────────────
const esc = s => String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
// ─── تصميم العقد المطبوع (بهوية كتالوج الأسعار: أبيض / أسود / رصاصي + لمسة حمراء) ───
const CONTRACT_CSS = `
@page{size:A4;margin:0}
*{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html,body{background:#fff}
body{font-family:'Tajawal',sans-serif;direction:rtl;color:#111;font-size:13.5px;line-height:1.6}
table{font:inherit;color:inherit}
.sheet{position:relative;z-index:0;width:210mm;height:296.5mm;margin:0 auto;overflow:hidden;padding:9mm 13mm 8mm;display:flex;flex-direction:column;background:linear-gradient(155deg,#fafaf9 0%,#f1f1ef 50%,#e6e6e4 100%)}
.sheet+.sheet{break-before:page;page-break-before:always}
.bg{position:absolute;inset:0;z-index:-1;overflow:hidden}
.bg svg{position:absolute;inset:0;width:100%;height:100%}
.mark{position:absolute;background-repeat:no-repeat;opacity:.075}
.m1{width:540px;height:520px;left:-150px;top:-70px;background-size:2397px auto;background-position:-684px -279px;transform:rotate(-8deg)}
.m2{width:520px;height:460px;right:-170px;bottom:-60px;background-size:2397px auto;background-position:-1368px -279px;transform:rotate(-8deg)}
.flow{flex:1;min-height:0;overflow:hidden;padding:0 12px}
.foot{display:flex;align-items:center;gap:14px;font-size:12px;font-weight:700;padding:8px 12px 0}
.foot i{flex:1;height:1.5px;background:#111}
.hdr{display:flex;justify-content:space-between;align-items:center;padding-bottom:6px}
.hdr img{height:80px;display:block}
.hdr .no{font-size:11.5px;color:#666;margin-top:12px;text-align:left}
.tag{position:relative;z-index:0;display:inline-block;background:#111;color:#fff;font-weight:800;font-size:16px;line-height:1.3;padding:7px 14px 5px}
.tag::before{content:"";position:absolute;z-index:-2;inset:-7px -10px -7px -14px;background:rgba(0,0,0,.2)}
.tag::after{content:"";position:absolute;z-index:-1;inset:0;background:#111}
.h{padding:14px 0 12px}
.g2{display:grid;grid-template-columns:1fr 1fr;gap:16px;padding:8px 0 4px}
.party{border:2px solid #111;background:rgba(255,255,255,.65)}
.party .t{background:#111;color:#fff;font-weight:800;font-size:13.5px;padding:6px 14px 4px}
.party .b{padding:9px 14px 8px}
.party .n{font-size:17px;font-weight:800;line-height:1.4;margin-bottom:2px}
.r{display:flex;gap:6px}
.r span{color:#666;white-space:nowrap}
.r b{font-weight:500;overflow-wrap:anywhere}
.lead{font-weight:700;padding-bottom:4px}
.li{position:relative;padding:2px 18px 2px 0;overflow-wrap:anywhere}
.li::before{content:"";position:absolute;right:1px;top:10px;width:7px;height:7px;background:#111}
.li.red::before{background:#e1251b}
.dots{display:flex;align-items:baseline;gap:10px}
.dots i{flex:1;border-bottom:2px dotted #999}
.dots b{font-size:17px;font-weight:800}
.dots small,.pay small{font-size:11.5px;font-weight:500;color:#666}
.term{font-size:13px;line-height:1.5}
.term::before{top:8px}
.note{white-space:pre-wrap;overflow-wrap:anywhere}
.tbl{padding-top:18px}
table{width:100%;border-collapse:collapse;border:2px solid #111;background:rgba(255,255,255,.65);font-size:12.5px}
th{background:#111;color:#fff;font-weight:700;padding:8px 6px 6px}
td{padding:8px 6px 6px;text-align:center;border-bottom:1px solid #cfcfcd}
tbody tr:nth-child(even) td{background:rgba(0,0,0,.05)}
tfoot td{font-weight:800;background:#d2d2d0;border-top:2px solid #111;border-bottom:0}
.pay{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;padding-top:12px}
.pay div{border:2px solid #111;background:rgba(255,255,255,.65);text-align:center;padding:9px 8px 6px;font-size:12.5px;font-weight:700;line-height:1.4}
.pay b{display:block;font-size:23px;font-weight:900;line-height:1.3}
.pay .k{background:#111;color:#fff}
.pay .red{background:#e1251b;border-color:#e1251b;color:#fff}
.pay .k small,.pay .red small{color:inherit}
.sig{padding-top:24px}
.sig .b{padding:12px 14px 16px}
.sig .f{display:flex;align-items:flex-end;gap:8px;height:38px;font-size:12.5px;font-weight:500}
.sig .f.s{height:64px}
.sig .f i{flex:1;border-bottom:1.5px dotted #777;margin-bottom:5px}
`;

const buildContractHTML = (c, co, opts={}, origin="") => {
  const inc = k => opts[k] !== false;
  const items = getItems(c);
  const cur = (c.currency || "LYD") === "LYD" ? "د.ل" : c.currency === "USD" ? "دولار" : esc(c.currency);
  const full = c.paymentMethod === "100";
  const money = n => { const v = Number(n||0); return v.toLocaleString("en-US",{minimumFractionDigits:Number.isInteger(v)?0:2,maximumFractionDigits:2}); };
  const amt = n => `${money(n)}&nbsp;${cur}`;
  const dt = d => { if(!d) return "—"; const x = new Date(d); return `${String(x.getDate()).padStart(2,"0")}/${String(x.getMonth()+1).padStart(2,"0")}/${x.getFullYear()}`; };
  const ltr = v => `<bdi dir="ltr">${esc(v)}</bdi>`;
  // صيغة المعدود: 3–10 جمع، وغيرها مفرد (6 فيديوهات / 18 فيديو)
  const plural = (n, one, many) => (n>=3 && n<=10) ? many : one;

  const coName = esc(co.name||"شركة فارق للإنتاج"), coPhone = co.phone||"0920953918";
  const of = type => items.filter(i=>i.type===type);
  const sum = (arr, k) => arr.reduce((s,i)=>s+Number(i[k]||0),0);
  const videos = of("video"), designs = of("design"), ads = of("ad");
  const vq = sum(videos,"qty"), dq = sum(designs,"qty");
  const vAmt = sum(videos,"amount"), pAmt = sum(videos,"presenterAmount"), dAmt = sum(designs,"sale"), aAmt = sum(ads,"sale"), aUsd = sum(ads,"usd");
  const vTxt = `عدد ${vq} ${plural(vq,"فيديو","فيديوهات")}`;
  const dTxt = `عدد ${dq} ${plural(dq,"تصميم","تصاميم")} صور`;

  const rows = [];
  if (videos.length) rows.push({ name:"تصوير وإنتاج الفيديوهات", money:"قيمة الفيديوهات", qty:vq, val:vAmt, split:true });
  if (pAmt>0) rows.push({ name:"الوجه الإعلامي", money:"قيمة الوجه الإعلامي", qty:vq, val:pAmt, split:true });
  if (designs.length) rows.push({ name:"تصاميم الصور", money:"قيمة التصاميم", qty:dq, val:dAmt });
  if (ads.length) rows.push({ name:"الإعلانات الممولة", money:"قيمة الإعلانات الممولة", qty:aUsd>0?`${money(aUsd)}$`:"حملة", val:aAmt });
  rows.forEach(r=>{ r.end = r.split && !full ? r.val/2 : 0; r.now = r.val - r.end; });
  const tVal = sum(rows,"val"), tNow = sum(rows,"now"), tEnd = sum(rows,"end");

  const subject = [];
  if (videos.length) subject.push(`تصوير وإنتاج ${vTxt}`);
  if (designs.length) subject.push(`تصميم ${dTxt}`);
  if (ads.length) subject.push(aUsd>0 ? `تنفيذ إعلانات ممولة بقيمة ${ltr(`${money(aUsd)}$`)}` : "تنفيذ الإعلانات الممولة المتفق عليها");

  const payTerm = v => full
    ? "ويلتزم الطرف الثاني بدفع القيمة كاملة عند التوقيع"
    : `ويلتزم الطرف الثاني بدفع 50% مقدّم عند التوقيع بقيمة ${amt(v/2)} ونصف القيمة الأخرى يتم دفعها عند تسليم آخر فيديو أو عند انتهاء مدة العقد`;
  const terms = [];
  if (videos.length) terms.push(`يلتزم الطرف الأول بتصوير وإنتاج ${vTxt} بقيمة ${amt(vAmt)}، ${payTerm(vAmt)}`);
  if (pAmt>0) terms.push(`يلتزم الطرف الأول بتوفير الوجه الإعلامي للظهور في ${vTxt} بقيمة ${amt(pAmt)}، ${payTerm(pAmt)}`);
  if (designs.length) terms.push(`يلتزم الطرف الأول بتسليم ${dTxt}`);
  if (ads.length) terms.push("يلتزم الطرف الأول بتنفيذ الإعلانات الممولة بالقيمة المتفق عليها");
  if (designs.length || ads.length) terms.push(`يلتزم الطرف الثاني بدفع قيمة ${[designs.length&&"التصاميم", ads.length&&"الإعلانات الممولة"].filter(Boolean).join(" و")} بالكامل عند التوقيع`);
  terms.push("يلتزم الطرف الثاني بتوفير المعلومات / المنتجات المطلوبة");
  if (videos.length) terms.push(
    "يحق للطرف الثاني طلب تعديل واحد لكل فيديو",
    "لا يحق للطرف الثاني إلغاء العقد بعد تنفيذ نصف عدد الفيديوهات المتفق عليها",
    "في حالة إلغاء العقد بعد التوقيع وقبل تنفيذ نصف الفيديوهات المتفق عليها لا يتم استرجاع الدفعة المقدمة",
    "يحق للطرف الثاني استخدام الفيديوهات لأغراضه التسويقية",
    "يحق للطرف الأول استخدام الفيديوهات في معرض أعماله",
  );

  // data-keep: العنوان لا ينفصل عن أول سطر بعده عند الانتقال لصفحة جديدة
  const head = t => `<div class="h" data-keep><span class="tag">${t}</span></div>`;
  const row = (l, v) => v ? `<div class="r"><span>${l}:</span><b>${v}</b></div>` : "";
  const party = (t, name, body) => `<div class="party"><div class="t">${t}</div><div class="b"><div class="n">${name}</div>${body}</div></div>`;
  const sign = (t, name) => party(t, name, `<div class="f s">مكان التوقيع:<i></i></div><div class="f">اسم الموقع الثلاثي:<i></i></div><div class="f">منصبه / صفته:<i></i></div>`);
  const logo = `background-image:url('${origin}/logo-black.png')`;

  return `<head><meta charset="UTF-8"/><meta name="viewport" content="width=794"/><title>عقد - ${esc(c.clientName)}</title><style>${tajawalFaces(origin)}${CONTRACT_CSS}</style></head><body>
<div class="sheet">
<div class="bg"><svg viewBox="0 0 794 1121" fill="none" stroke="#000" stroke-opacity=".1"><circle cx="300" cy="420" r="390"/><circle cx="520" cy="900" r="330"/><path d="M110 0V1121M748 0V1121M0 150H794M0 1010H794"/></svg><div class="mark m1" style="${logo}"></div><div class="mark m2" style="${logo}"></div></div>
<div class="flow">
<div class="hdr"><div>${inc("includeLogo")?`<img src="${origin}/logo-black.png" alt=""/>`:""}</div><div><span class="tag">عقد خدمات إنتاج</span><div class="no">عقد رقم: ${ltr(c.id)}</div></div></div>
<div class="g2">
${party("الطرف الأول", coName, row("الهاتف", ltr(coPhone)))}
${party("الطرف الثاني", esc(c.clientName), row("الهاتف", c.clientPhone&&ltr(c.clientPhone)) + row("العنوان", esc(c.clientAddress)))}
</div>
${head("موضوع العقد")}
<div class="lead" data-keep>يلتزم الطرف الأول بتقديم الخدمات الآتية:</div>
${subject.map(t=>`<div class="li red">${t}</div>`).join("")}
${head("مدة العقد")}
<div>${c.endDate ? `تبدأ من <b>${dt(c.startDate)}</b> وتنتهي في <b>${dt(c.endDate)}</b>` : `تبدأ من <b>${dt(c.startDate)}</b>`}</div>
${inc("includePayment") ? `${head("القيمة المالية")}
${rows.map(r=>`<div class="li red dots">${r.money}<i></i><span><b>${money(r.val)}</b> <small>${cur}</small></span></div>`).join("")}` : ""}
${inc("includeTerms") ? `${head("الشروط والأحكام")}
${terms.map(t=>`<div class="li term">${t}</div>`).join("")}` : ""}
${c.notes ? `${head("ملاحظات")}<div class="note">${esc(c.notes)}</div>` : ""}
${inc("includePayment") ? `<div class="tbl" data-keep><table><thead><tr><th>#</th><th>البند</th><th>الكمية</th><th>القيمة (${cur})</th><th>يُدفع عند التوقيع</th><th>عند نهاية المدة</th></tr></thead>
<tbody>${rows.map((r,i)=>`<tr><td>${i+1}</td><td>${r.name}</td><td><bdi dir="ltr">${r.qty}</bdi></td><td>${money(r.val)}</td><td>${money(r.now)}</td><td>${money(r.end)}</td></tr>`).join("")}</tbody>
<tfoot><tr><td></td><td>المجموع</td><td></td><td>${money(tVal)}</td><td>${money(tNow)}</td><td>${money(tEnd)}</td></tr></tfoot></table></div>
<div class="pay" data-keep><div class="k">الإجمالي الكلي<b>${money(tVal)}</b><small>${cur}</small></div><div class="red">يُدفع عند التوقيع<b>${money(tNow)}</b><small>${cur}</small></div><div>عند نهاية المدة<b>${money(tEnd)}</b><small>${cur}</small></div></div>` : ""}
${inc("includeSignature") ? `<div class="g2 sig">${sign("الطرف الأول", coName)}${sign("الطرف الثاني", esc(c.clientName)||"&nbsp;")}</div>` : ""}
</div>
<div class="foot">${ltr(coPhone)}<i></i><span class="pg"></span></div>
</div>
</body>`;
};

// ─── عناصر الواجهة المشتركة ───────────────────────────────────────
// إخفاء المبالغ يسري على كل الشاشات، ما عدا نموذج العقد والأوراق المطبوعة
const Privacy = createContext({ hide:false, toggle:()=>{} });
const useMoney = () => { const { hide } = useContext(Privacy); return (n,cur) => hide?"••••":fmt(n,cur); };
const Sum = ({ m }) => { const money = useMoney(); return curList(m).map(([k,v])=><span key={k} className="sum"><bdi>{money(v,k)}</bdi></span>); };
const EyeBtn = ({ children }) => { const { hide, toggle } = useContext(Privacy); return <button className="lbl" onClick={toggle} aria-label={hide?"إظهار المبالغ":"إخفاء المبالغ"}>{children}<Icon name={hide?"eye_off":"eye"} size={18}/></button>; };

// النوافذ والصفحات: Esc يغلق الأعلى فقط، وTab يبقى داخلها، والتركيز يرجع لمكانه بعد الإغلاق
const layers = [];
function useLayer(onClose) {
  const ref = useRef(null), close = useRef(onClose);
  useEffect(()=>{ close.current = onClose; });
  useEffect(()=>{
    const el = ref.current, before = document.activeElement;
    layers.push(el);
    if (!el.contains(before)) el.focus({ preventScroll:true });
    const onKey = e => {
      if (layers.at(-1)!==el) return;
      if (e.key==="Escape") { e.preventDefault(); e.stopImmediatePropagation(); close.current(); return; }
      if (e.key!=="Tab") return;
      const f = [...el.querySelectorAll("button,a[href],input,select,textarea")].filter(x=>!x.disabled&&x.offsetParent!==null);
      if (!f.length) { e.preventDefault(); return; }
      const a = document.activeElement, out = !el.contains(a)||a===el;
      if (e.shiftKey && (out||a===f[0])) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && (out||a===f.at(-1))) { e.preventDefault(); f[0].focus(); }
    };
    document.addEventListener("keydown",onKey);
    return () => { document.removeEventListener("keydown",onKey); layers.splice(layers.lastIndexOf(el),1); if (before?.isConnected) before.focus({ preventScroll:true }); };
  },[]);
  return ref;
}
const Page = ({ onClose, children }) => <div className="page" ref={useLayer(onClose)} tabIndex={-1}>{children}</div>;
const Avatar = ({ name }) => <span className="av" aria-hidden="true">{(name||"؟").trim().charAt(0)}</span>;
const IcoBox = ({ name, tone="" }) => <span className={`av ${tone}`}><Icon name={name}/></span>;
const StatusBadge = ({ c }) => isLate(c) ? <span className="badge red">متأخر</span> : <span className={`badge ${ST[c.status]}`}>{SL[c.status]}</span>;
const statusText = c => isLate(c) ? { t:"متأخر", k:"red" } : { t:SL[c.status], k:ST[c.status] };
const BackBtn = ({ onClick, icon="chevron_right", label="رجوع" }) => <button className="round" onClick={onClick} aria-label={label}><Icon name={icon}/></button>;

function TopBar({ start, title, end }) {
  return <header className="topbar"><div>{start}</div>{typeof title==="string"?<h1>{title}</h1>:title}<div>{end}</div></header>;
}
function Screen({ onRefresh, refreshing, wide, children }) {
  const { pulling, progress, handlers } = usePullToRefresh(onRefresh||(()=>{}));
  return (
    <main className={`screen${wide?" wide":""}`} {...(onRefresh?handlers:{})}>
      {(pulling||refreshing) && <div className="ptr"><Icon name="refresh" size={16}/>{refreshing?"جارٍ التحديث...":progress>=1?"اترك للتحديث":"اسحب للتحديث"}</div>}
      {children}
    </main>
  );
}
function Empty({ icon, title, sub, cta, onAdd }) {
  return <div className="empty"><IcoBox name={icon}/><b>{title}</b>{sub&&<div>{sub}</div>}{cta&&onAdd&&<button className="btn main" onClick={onAdd}>{cta}</button>}</div>;
}
function SearchBox({ value, onChange, placeholder, inputRef }) {
  return <label className="search"><Icon name="search" size={18}/><input ref={inputRef} className="inp" value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}/></label>;
}
const Bar = ({ value, total, tone="" }) => <div className={`bar ${tone}`}><i style={{ width:`${total>0?Math.min(100,(value/total)*100):0}%` }}/></div>;
function Stepper({ value, total, onChange, label }) {
  return (
    <div className="step" role="group" aria-label={label}>
      <button onClick={()=>{ haptic(); onChange(value+1); }} disabled={value>=total} aria-label="زيادة واحد"><Icon name="plus" size={18}/></button>
      <b>{value}/{total}</b>
      <button onClick={()=>{ haptic(); onChange(value-1); }} disabled={value<=0} aria-label="إنقاص واحد"><Icon name="minus" size={18}/></button>
    </div>
  );
}
function Sheet({ title, onClose, children }) {
  const ref = useLayer(onClose);
  return (
    <div className="shade" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="sheet" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}>
        <div className="hd"><h2>{title}</h2><button className="round" onClick={onClose} aria-label="إغلاق"><Icon name="close" size={18}/></button></div>
        {children}
      </div>
    </div>
  );
}
function ConfirmDialog({ msg, sub, onConfirm, onCancel, confirmLabel="تأكيد الحذف", cancelLabel="رجوع", icon="alert", tone="red" }) {
  const [busy, setBusy] = useState(false);
  const ref = useLayer(onCancel);
  const run = async () => { if (busy) return; setBusy(true); await onConfirm(); setBusy(false); };
  return (
    <div className="shade mid"><div className="sheet" ref={ref} tabIndex={-1} role="alertdialog" aria-modal="true" aria-label={msg}>
      <IcoBox name={icon} tone={tone}/><div><b>{msg}</b>{sub&&<div className="muted">{sub}</div>}</div>
      <div className="btns"><button className="btn" onClick={onCancel}>{cancelLabel}</button><button className={`btn ${tone==="red"?"danger":"paid"}`} disabled={busy} onClick={run}>{confirmLabel}</button></div>
    </div></div>
  );
}
const LeaveDialog = ({ onStay, onLeave }) => <ConfirmDialog msg="الخروج بدون حفظ؟" sub="البيانات التي كتبتها ستضيع" confirmLabel="خروج بدون حفظ" cancelLabel="متابعة الكتابة" onCancel={onStay} onConfirm={onLeave}/>;
const F = ({ label, wide, children }) => <label className={`f${wide?" wide":""}`}><span>{label}</span>{children}</label>;
const Check = ({ on, onChange, children }) => <button type="button" className={`check${on?" on":""}`} role="checkbox" aria-checked={!!on} onClick={()=>onChange(!on)}><i><Icon name="check" size={16}/></i>{children}</button>;
const CurrencySelect = ({ value, onChange }) => <select className="inp" value={value} onChange={e=>onChange(e.target.value)}>{Object.entries(CUR_NAMES).map(([k,l])=><option key={k} value={k}>{l}</option>)}</select>;
const waLink = phone => { const n=(phone||"").replace(/\D/g,""); return n ? `https://wa.me/${n.startsWith("0")&&!n.startsWith("00")?"218"+n.slice(1):n.replace(/^00/,"")}` : null; };

function ContractRow({ c, onClick, showClient=true }) {
  const money = useMoney();
  const s = statusText(c), vc = Number(c.videoCount||0), ds = designsOf(c);
  const d = isOpen(c)&&c.endDate ? daysDiff(c.endDate) : null;
  const cat = contractCat(c);
  const sub = [showClient&&!(cat==="video"&&vc>0)&&!(cat==="design"&&ds.total>0)?KIND_SHORT[cat]:null, vc>0?`${c.videoDone||0}/${vc} فيديو`:null, ds.total>0?`${ds.done}/${ds.total} تصميم`:null, d!==null?(d<0?`انتهى ${inDays(d)}`:`ينتهي ${inDays(d)}`):fmtDate(c.startDate)].filter(Boolean).join(" · ");
  return (
    <button className="row" onClick={onClick}>
      {showClient?<Avatar name={c.clientName}/>:<IcoBox name={cat==="multi"?"contracts":ITEM_ICO[cat]}/>}
      <span className="main"><b>{showClient?(c.clientName||"عميل"):KIND_SHORT[cat]}</b><small>{sub}</small></span>
      <span className="end"><b>{money(revenueOf(c),c.currency)}</b><small className={s.k}>{s.t}</small></span>
    </button>
  );
}

// ─── مركز التنبيهات ───────────────────────────────────────────────
const NOTIF_GROUPS = { payments:["الدفعات","wallet"], deadlines:["المواعيد","clock"], completions:["المكتملة","check"], smart:["تحتاج تحديث","refresh"] };
function NotificationCenter({ notifications, onClose, onMarkAllRead, onDismiss, onOpen }) {
  const unread = notifications.some(n=>!n.read);
  return (
    <Page onClose={onClose}>
      <TopBar start={<BackBtn onClick={onClose}/>} title="التنبيهات" end={unread&&<button className="link" onClick={onMarkAllRead}>قراءة الكل</button>}/>
      <Screen>
        {notifications.length===0 && <Empty icon="bell" title="لا توجد تنبيهات" sub="كل شي تحت السيطرة"/>}
        {Object.entries(NOTIF_GROUPS).map(([k,[label,icon]])=>{
          const list = notifications.filter(n=>(NOTIF_GROUPS[n.group]?n.group:"smart")===k);
          return list.length>0 && (
            <section key={k} className="card list">
              <div className="hd"><h2>{label}</h2></div>
              {list.map(n=>(
                <div key={n.id} className="row">
                  <IcoBox name={icon} tone={n.type==="u"?"red":n.type==="w"?"amber":n.type==="ok"?"green":""}/>
                  <button className="main wrap" onClick={()=>onOpen(n)}><b style={{ fontWeight:n.read?400:500 }}>{n.msg}</b>{n.time&&<small>{n.time}</small>}</button>
                  <button className="muted" style={{ padding:12, marginInlineEnd:-12 }} onClick={()=>onDismiss(n.id)} aria-label="إخفاء التنبيه"><Icon name="close" size={16}/></button>
                </div>
              ))}
            </section>
          );
        })}
      </Screen>
    </Page>
  );
}

// ─── الرئيسية ─────────────────────────────────────────────────────
function Amount({ value, cur="LYD" }) {
  const { hide } = useContext(Privacy);
  const [int, dec] = num(value).split(".");
  return <div className="amt"><em>{CUR[cur]||cur}</em><span>{hide?"••••••":<>{int}{dec&&<i>.{dec}</i>}</>}</span></div>;
}
// الرقم الكبير لعملة واحدة، وباقي العملات تحته
function Total({ m, animate }) {
  const money = useMoney();
  const [loaded, setLoaded] = useState(false);
  useEffect(()=>{ const t=setTimeout(()=>setLoaded(true),100); return ()=>clearTimeout(t); },[]);
  const [[cur,value],...rest] = curList(m);
  const anim = useCountUp(value,900,loaded&&animate);
  return <><Amount value={!animate||anim===value?value:Math.round(anim)} cur={cur}/>{rest.map(([k,v])=><p key={k} className="also"><bdi>{money(v,k)}</bdi></p>)}</>;
}
const collectedOf = contracts => sumCur(contracts,paidOf);
const remainingOf = contracts => sumCur(contracts.filter(c=>c.status!=="cancelled"),c=>Math.max(0,totalOf(c)-paidOf(c)));

function Dashboard({ contracts, clients, goTo, onView, onRefresh, refreshing, onReport }) {
  const { hide } = useContext(Privacy);
  const [allTasks, setAllTasks] = useState(false);
  const tasks = buildTasks(contracts);
  const n = s => contracts.filter(c=>c.status===s).length;
  const recent = [...contracts].sort((a,b)=>Number(b.id)-Number(a.id)).slice(0,4);
  return (
    <Screen onRefresh={onRefresh} refreshing={refreshing} wide={contracts.length>0}>
      <section className="hero"><EyeBtn>إجمالي المحصّل</EyeBtn><Total m={collectedOf(contracts)} animate/></section>
      <div className={contracts.length>0?"cols home":"cols"}>
      <div>
        <button className="strip" style={{ margin:"0 12px" }} onClick={()=>goTo("income_unpaid")}><span>باقي للتحصيل<Icon name="chevron_left" size={16}/></span><b><Sum m={remainingOf(contracts)}/></b></button>
        <div className="card acts">
          <button className="main" onClick={()=>goTo("contracts_new")}><i><Icon name="contract_plus" size={24}/></i>عقد جديد</button>
          <button onClick={()=>goTo("clients_new")}><i><Icon name="user_plus" size={22}/></i>عميل جديد</button>
          <button onClick={()=>goTo("ideas")}><i><Icon name="bulb" size={24}/></i>الأفكار</button>
          <button onClick={onReport}><i><Icon name="download" size={22}/></i>تقرير PDF</button>
        </div>
      </div>

      {contracts.length>0 && (
        <section className="card list todo">
          <div className="hd"><h2>المطلوب منك</h2>{tasks.length>4&&<button className="link" onClick={()=>setAllTasks(p=>!p)}>{allTasks?"عرض أقل":`الكل (${tasks.length})`}</button>}</div>
          {tasks.length===0
            ? <div className="row"><IcoBox name="check" tone="green"/><span className="main"><b>لا شي مستعجل</b><small>لا توجد دفعات أو مواعيد خلال 7 أيام</small></span></div>
            : tasks.slice(0,allTasks?99:4).map(t=>{ const tone=t.days<0?"red":"amber"; return (
              <button key={t.id} className="row" onClick={()=>onView(t.c)}>
                <IcoBox name={t.icon} tone={tone}/>
                <span className="main wrap"><b>{t.title}</b><small className={tone}>{t.sub}</small></span>
                <span className="end"><b dir={t.money?undefined:"ltr"}>{t.money&&hide?"••••":t.end}</b></span>
              </button>
            ); })}
        </section>
      )}

      <section className="card nums">
        {[["active","جارية"],["pending","معلقة"],["completed","مكتملة"]].map(([k,l])=><button key={k} onClick={()=>goTo("contracts",k)}><b>{n(k)}</b><small>{l}</small></button>)}
        <button onClick={()=>goTo("clients")}><b>{clients.length}</b><small>العملاء</small></button>
      </section>

      {recent.length>0
        ? <section className="card list"><div className="hd"><h2>آخر العقود</h2><button className="link" onClick={()=>goTo("contracts")}>عرض الكل</button></div>{recent.map(c=><ContractRow key={c.id} c={c} onClick={()=>onView(c)}/>)}</section>
        : <Empty icon="contracts" title="لا توجد عقود بعد" sub="أضف أول عقد لبدء تتبع عملك" cta="إضافة عقد" onAdd={()=>goTo("contracts_new")}/>}
      </div>
    </Screen>
  );
}

// ─── العقود: قائمة واحدة بفلاتر ───────────────────────────────────
const CONTRACT_FILTERS = [["open","الحالية"],["active","جارية"],["stand_by","انتظار"],["pending","معلقة"],["completed","مكتملة"],["cancelled","ملغية"]];
const matchFilter = (c,k) => k==="open" ? c.status!=="completed"&&c.status!=="cancelled" : c.status===k;
function ContractsScreen({ contracts, onAdd, onView, onRefresh, refreshing, filter, setFilter }) {
  const [kind, setKind] = useState("all");
  const [search, setSearch] = useState("");
  const base = contracts.filter(c=>(kind==="all"||contractCat(c)===kind)&&(!search||c.clientName?.includes(search)||c.clientPhone?.includes(search)));
  const list = base.filter(c=>matchFilter(c,filter)).sort((a,b)=>Number(b.id)-Number(a.id));
  return (
    <Screen onRefresh={onRefresh} refreshing={refreshing}>
      <div className="tools"><SearchBox value={search} onChange={setSearch} placeholder="بحث بالاسم أو الهاتف"/><button className="btn main" onClick={onAdd}><Icon name="plus" size={18}/>جديد</button></div>
      <div>
        <div className="chips">{CONTRACT_FILTERS.map(([k,l])=>{ const n=base.filter(c=>matchFilter(c,k)).length; return <button key={k} className={`chip${filter===k?" on":""}`} onClick={()=>setFilter(k)}>{l}{n>0&&<span>{n}</span>}</button>; })}</div>
        <div className="hd sortbar"><span className="muted">{list.length?count(list.length,"contract"):"لا عقود"}</span><select className="inp pick" aria-label="نوع العقد" value={kind} onChange={e=>setKind(e.target.value)}>{[["all","كل الأنواع"],["video","فيديوهات"],["design","تصاميم"],["ad","إعلانات"],["multi","متعدد"]].map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></div>
      </div>
      {list.length>0
        ? <section className="card list">{list.map(c=><ContractRow key={c.id} c={c} onClick={()=>onView(c)}/>)}</section>
        : contracts.length===0
          ? <Empty icon="contracts" title="لا توجد عقود بعد" sub="أضف أول عقد لبدء تتبع عملك" cta="إضافة عقد" onAdd={onAdd}/>
          : <Empty icon="search" title="لا توجد عقود هنا" sub="غيّر الفلتر أو كلمة البحث"/>}
    </Screen>
  );
}

// ─── صفحة العقد: كل شي في مكان واحد ───────────────────────────────
function Timeline({ events }) {
  return <>{events.map((e,i)=><div key={i} className={`tl ${e.tone||""}`}>{e.label}<small>{fmtDate(e.date)}</small></div>)}</>;
}
function ContractPage({ c, onClose, onEdit, onDelete, onCancel, onToggle, onVideoUpdate, onItemDone, onPdfExported, onGoIdeas, companyProfile, pdfOptions }) {
  const money = useMoney();
  const [menu, setMenu] = useState(false);
  const items = getItems(c), p = pay(c), cur = c.currency||"LYD", parts = payParts(c);
  const profit = items.reduce((s,i)=>s+itemProfit(i),0);
  const vc = Number(c.videoCount||0), vd = Number(c.videoDone||0), left = videosLeft(c);
  const wa = waLink(c.clientPhone);
  const exportPDF = async () => {
    if (await printHTML(buildContractHTML(c, companyProfile||{}, pdfOptions||{}, window.location.origin))) onPdfExported(c.id);
  };
  const act = fn => () => { setMenu(false); fn(); };
  return (
    <Page onClose={onClose}>
      <TopBar start={<BackBtn onClick={onClose}/>} title="تفاصيل العقد" end={<button className="round" onClick={()=>setMenu(true)} aria-label="المزيد"><Icon name="more"/></button>}/>
      <Screen wide>
        <section className="hero">
          <div className="lbl">{c.clientName}<StatusBadge c={c}/></div>
          <Amount value={p.total} cur={cur}/>
          <p>{KIND_SHORT[contractCat(c)]} · {c.startDate?fmtDate(c.startDate):"بدون تاريخ"}{c.endDate?` — ${fmtDate(c.endDate)}`:""}</p>
        </section>
        <div className="card acts">
          <button className="main" onClick={exportPDF}><i><Icon name="download" size={22}/></i>تصدير PDF</button>
          <button onClick={()=>onEdit(c)}><i><Icon name="edit" size={22}/></i>تعديل</button>
          <button disabled={!wa} onClick={()=>window.open(wa,"_blank")}><i><Icon name="whatsapp" size={22}/></i>واتساب</button>
          <button disabled={!c.clientId} onClick={()=>onGoIdeas(c.clientId)}><i><Icon name="bulb" size={24}/></i>الأفكار</button>
        </div>

        <div className="cols two">
        <section className="card list">
          <div className="hd"><h2>الدفع</h2></div>
          {parts.map(b=>{ const tone=!b.paid&&b.days!==null&&isOpen(c)?(b.days<0?"red":b.days<=7?"amber":""):""; return (
            <div key={b.field} className="row">
              <span className="main wrap"><b>{b.label} · {money(b.amt,cur)}</b><small className={tone}>{b.date?`${fmtDate(b.date)}${!b.paid&&b.days!==null?` · ${inDays(b.days)}`:""}`:"بدون موعد"}</small></span>
              <button className={`btn sm${b.paid?" paid":""}`} aria-pressed={b.paid} onClick={()=>{ haptic("medium"); onToggle(c.id,b.field); }}>{b.paid?<><Icon name="check" size={16}/>مدفوعة</>:"تسجيل الاستلام"}</button>
            </div>
          ); })}
        </section>

        {vc>0 && (
          <section className="card stack">
            <div className="hd"><div><h2>الفيديوهات</h2><small className={left?"muted":"t-green"}>{left?`باقي ${count(left,"video")}`:"تم تنفيذ الكل"}</small></div><Stepper label="الفيديوهات المنفذة" value={vd} total={vc} onChange={v=>onVideoUpdate(c.id,v)}/></div>
            <Bar value={vd} total={vc} tone={left?"":"green"}/>
          </section>
        )}

        {items.filter(it=>it.type==="design"&&Number(it.qty)>0).map(it=>{ const total=Number(it.qty), done=Number(it.done||0), rest=Math.max(0,total-done); return (
          <section key={it.id} className="card stack">
            <div className="hd"><div><h2>التصاميم</h2><small className={rest?"muted":"t-green"}>{rest?`باقي ${count(rest,"design")}`:"تم تنفيذ الكل"}</small></div><Stepper label="التصاميم المنفذة" value={done} total={total} onChange={v=>onItemDone(c.id,it.id,v)}/></div>
            <Bar value={done} total={total} tone={rest?"":"green"}/>
          </section>
        ); })}

        <section className="card list">
          <div className="hd"><h2>البنود</h2></div>
          {items.map(it=>(
            <div key={it.id} className="row">
              <IcoBox name={ITEM_ICO[it.type]}/>
              <span className="main wrap">
                <b>{it.type==="video"?count(Number(it.qty||0),"video"):it.type==="design"?count(Number(it.qty||0),"design"):`إعلان ممول · ${num(it.usd)} $`}</b>
                <small>{[money(itemSale(it),cur), Number(it.presenterAmount)>0?`منها للوجه الإعلامي ${money(it.presenterAmount,cur)}`:null, itemProfit(it)>0?`${it.share?`حصة الشركة ${it.share}%:`:"مكسب الشركة"} ${money(itemProfit(it),cur)}`:null].filter(Boolean).join(" · ")}</small>
              </span>
            </div>
          ))}
          {profit>0&&<div className="kv total"><span>مكسب الشركة (داخلي)</span><b>{money(profit,cur)}</b></div>}
        </section>

        {c.notes&&<section className="card stack"><h2 style={{ fontSize:"var(--fs-l)" }}>ملاحظات</h2><div style={{ whiteSpace:"pre-wrap" }}>{c.notes}</div></section>}
        {c.statusHistory?.length>0&&<section className="card stack"><h2 style={{ fontSize:"var(--fs-l)" }}>سجل الحالات</h2><div><Timeline events={c.statusHistory.map(h=>({ label:SL[h.status]||h.status, date:h.date, tone:ST[h.status] }))}/></div></section>}
        </div>
      </Screen>
      {menu&&(
        <Sheet title="خيارات العقد" onClose={()=>setMenu(false)}>
          <div>
            {c.fileUrl&&<button className="menu-item" onClick={act(()=>window.open(c.fileUrl,"_blank"))}><Icon name="file"/>فتح نسخة العقد المرفوعة</button>}
            {c.status!=="cancelled"&&<button className="menu-item" onClick={act(()=>onCancel(c.id))}><Icon name="cancel"/>إلغاء العقد</button>}
            <button className="menu-item t-red" onClick={act(()=>onDelete(c.id))}><Icon name="trash"/>حذف العقد نهائياً</button>
          </div>
        </Sheet>
      )}
    </Page>
  );
}

// ─── نموذج العقد: 3 خطوات ─────────────────────────────────────────
const EC = { clientId:"",clientName:"",clientAddress:"",clientPhone:"",currency:"LYD",startDate:"",endDate:"",deposit50Date:"",deposit50Paid:false,final50Date:"",final50Paid:false,status:"stand_by",notes:"",statusHistory:[],fileUrl:"",fileName:"",paymentMethod:"50_50",items:[] };
const FORM_STEPS = ["العميل والبنود","المدة والدفع","المراجعة"];

const NumF = ({ label, value, onChange, wide }) => <F label={label} wide={wide}><input className="inp" type="number" inputMode="decimal" min="0" value={value} onChange={e=>onChange(e.target.value)}/></F>;

function PackagePicker({ onPick }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(()=>getPackages());
  const [form, setForm] = useState(null);
  const store = l => { savePackages(l); setList(l); };
  const save = () => {
    if (!form.name || !form.videoCount) { alert("أدخل اسم الباقة وعدد الفيديوهات"); return; }
    store(form.id ? list.map(p=>p.id===form.id?form:p) : [...list,{ ...form, id:Date.now().toString() }]);
    setForm(null);
  };
  if (!open) return <button type="button" className="link" onClick={()=>setOpen(true)}>اختيار من الباقات</button>;
  return (
    <div className="stack">
      {list.length===0&&!form&&<div className="muted">لا توجد باقات بعد</div>}
      {list.map(p=>(
        <div key={p.id} className="row" style={{ padding:"4px 0", minHeight:52 }}>
          <button type="button" className="main" onClick={()=>{ onPick(p.videoCount); setOpen(false); }}><b>{p.name}</b><small>{count(Number(p.videoCount||0),"video")}</small></button>
          <button type="button" className="round" onClick={()=>setForm(p)} aria-label={`تعديل ${p.name}`}><Icon name="edit" size={16}/></button>
          <button type="button" className="round t-red" onClick={()=>store(list.filter(x=>x.id!==p.id))} aria-label={`حذف ${p.name}`}><Icon name="trash" size={16}/></button>
        </div>
      ))}
      {form ? (<>
        <div className="grid">
          <F label="اسم الباقة"><input className="inp" value={form.name} onChange={e=>setForm(p=>({...p,name:e.target.value}))}/></F>
          <NumF label="عدد الفيديوهات" value={form.videoCount} onChange={v=>setForm(p=>({...p,videoCount:v}))}/>
        </div>
        <div className="btns"><button type="button" className="btn sm" onClick={()=>setForm(null)}>رجوع</button><button type="button" className="btn sm" onClick={save}>حفظ الباقة</button></div>
      </>) : <div className="btns"><button type="button" className="btn sm" onClick={()=>setOpen(false)}>إغلاق</button><button type="button" className="btn sm" onClick={()=>setForm({ name:"", videoCount:"" })}>باقة جديدة</button></div>}
    </div>
  );
}

function ClientPicker({ clients, onPick, onNew, onClose }) {
  const [q, setQ] = useState("");
  const list = clients.filter(c=>!q||c.name.includes(q)||c.phone?.includes(q));
  return (
    <Sheet title="اختر العميل" onClose={onClose}>
      <SearchBox value={q} onChange={setQ} placeholder="بحث بالاسم أو الهاتف"/>
      <button className="btn full" onClick={()=>onNew(q.trim())}><Icon name="user_plus" size={18}/>عميل جديد</button>
      <div>
        {list.length===0&&<Empty icon="clients" title="لا توجد نتائج" sub="أضفه من زر «عميل جديد»"/>}
        {list.map(c=><button key={c.id} className="row" onClick={()=>onPick(c)}><Avatar name={c.name}/><span className="main"><b>{c.name}</b>{c.phone&&<small>{c.phone}</small>}</span></button>)}
      </div>
    </Sheet>
  );
}

function ContractForm({ contract, clients, onClose, onSave, onSaveClient, defaultCurrency }) {
  const [f, setF] = useState(contract
    ? { ...contract, items:getItems(contract).map(it=>({...it})),
        deposit50Date:contract.deposit50Date||(contract.endDate?contract.startDate:""), final50Date:contract.final50Date||contract.endDate||"" }
    : { ...EC, currency:defaultCurrency||"LYD" });
  const [step, setStep] = useState(0);
  const [dur, setDur] = useState(contract ? detectDuration(contract.startDate, contract.endDate) : null);
  const [initial] = useState(()=>JSON.stringify(f));
  const [picker, setPicker] = useState(false);
  const [newClient, setNewClient] = useState(null);
  const [leaving, setLeaving] = useState(false);
  const askClose = () => JSON.stringify(f)!==initial ? setLeaving(true) : onClose();
  const pick = c => { setErr(""); setF(p=>({...p,clientId:c.id,clientName:c.name,clientPhone:c.phone||"",clientAddress:c.address||""})); setPicker(false); setNewClient(null); };
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);

  const s = (k,v) => setF(p=>({...p,[k]:v}));
  const setItem = (i,patch) => setF(p=>({...p, items:p.items.map((it,j)=>j===i?{...it,...patch}:it)}));
  const addItem = t => { setErr(""); setF(p=>({...p, items:[...p.items, newItem(t)]})); };
  const removeItem = i => setF(p=>({...p, items:p.items.filter((_,j)=>j!==i)}));

  // تاريخ النهاية ومواعيد الدفعات تُحسب من تاريخ البدء والمدة
  const setDates = (start, d) => setF(p=>{
    const end = d===0 ? "" : !start||!d ? p.endDate : d==="2w" ? addWeeks(start,2) : addMonths(start,d);
    return d===0
      ? { ...p, startDate:start, endDate:"", deposit50Date:"", final50Date:"", ...(dur!==0?{ deposit50Paid:false, final50Paid:false }:{}) }
      : { ...p, startDate:start, endDate:end, deposit50Date:start||p.deposit50Date, final50Date:end||p.final50Date };
  });

  const hasVideo = f.items.some(i=>i.type==="video"), hasUpfront = f.items.some(i=>i.type!=="video");
  const dItems = f.items.map(it => it.type==="design" ? {...it,...designCalc(it)} : it.type==="ad" ? {...it,...adCalc(it)} : it);
  const total = dItems.reduce((a,it)=>a+itemSale(it),0);
  const profit = dItems.reduce((a,it)=>a+itemProfit(it),0);
  const dPay = pay({ ...f, items:dItems });
  const money = n => fmt(n,f.currency);

  const checkItem = it => {
    const no = v => !(Number(v)>0);
    if (it.type==="video") return no(it.qty)?"اكتب عدد الفيديوهات":no(it.amount)?"اكتب قيمة الفيديوهات":"";
    if (it.type==="design") return no(it.qty)?"اكتب عدد التصاميم":!it.share&&it.cost===undefined?"اختر حصة الشركة من التصاميم":no(it.sale)?"اكتب قيمة التصاميم":"";
    return no(it.usd)?"اكتب قيمة الإعلان بالدولار":no(it.rate)?"اكتب سعر الدولار في السوق":"";
  };
  const checks = [
    () => !f.clientName?"اختر العميل أولاً":!f.items.length?"أضف بنداً واحداً على الأقل":f.items.map(checkItem).find(Boolean)||"",
    () => dur&&!f.startDate?"اختر تاريخ البدء":dur===null&&!f.endDate&&!contract?"اختر مدة العقد، أو «بدون مدة»":"",
  ];
  // لا ننتقل لخطوة قبل أن تكتمل كل الخطوات التي قبلها
  const go = n => {
    for (let i=0;i<n;i++) { const e=checks[i](); if (e) { setErr(e); setStep(i); return false; } }
    setErr(""); setStep(n); return true;
  };
  const save = async () => {
    if (saving || !go(2)) return;
    const items = normalizeItems(f.items), vid = items.filter(i=>i.type==="video");
    const kind = items.length>1 ? "multi" : items[0].type;
    setSaving(true);
    await onSave({
      ...f, kind,
      items: kind==="video" ? null : items,
      videoCount: vid.reduce((a,i)=>a+i.qty,0),
      videoAmount: vid.reduce((a,i)=>a+i.amount,0),
      presenterAmount: vid.reduce((a,i)=>a+i.presenterAmount,0),
      totalAmount: items.reduce((a,i)=>a+itemSale(i),0),
      id: f.id||null,
    });
    setSaving(false);
  };
  const adders = [["video","فيديوهات"],["design","تصاميم"],["ad","إعلان ممول"]].filter(([t])=>!(t==="video"&&hasVideo));

  return (
    <Page onClose={askClose}>
      <TopBar start={<BackBtn onClick={step>0?()=>{ setErr(""); setStep(step-1); }:askClose}/>} title={contract?"تعديل العقد":"عقد جديد"} end={step>0&&<BackBtn icon="close" label="إغلاق" onClick={askClose}/>}/>
      <main className="screen" key={step}>
        <nav className="steps" aria-label="خطوات العقد">{FORM_STEPS.map((l,i)=><button key={l} className={i===step?"on":i<step?"past":""} aria-current={i===step?"step":undefined} onClick={()=>go(i)}>{l}</button>)}</nav>

        {step===0&&<>
          <button className="card row" style={{ padding:"12px 16px" }} onClick={()=>setPicker(true)}>
            {f.clientName?<Avatar name={f.clientName}/>:<IcoBox name="person"/>}
            <span className="main"><b>{f.clientName||"اختر العميل"}</b><small>{f.clientName?(f.clientPhone||"العميل"):"اضغط للاختيار من القائمة"}</small></span>
            <Icon name="chevron_left" size={18}/>
          </button>
          {f.items.map((it,i)=>(
            <section key={it.id} className="card stack">
              <div className="hd"><h2>{ITEM_LBL[it.type]}</h2><button className="round t-red" onClick={()=>removeItem(i)} aria-label={`حذف بند ${ITEM_LBL[it.type]}`}><Icon name="trash" size={18}/></button></div>
              {it.type==="video"&&<>
                <div className="grid">
                  <NumF label="عدد الفيديوهات" value={it.qty} onChange={v=>setItem(i,{qty:v})}/>
                  <NumF label="قيمة الفيديوهات" value={it.amount} onChange={v=>setItem(i,{amount:v})}/>
                  <NumF wide label="قيمة الوجه الإعلامي (اختياري)" value={it.presenterAmount} onChange={v=>setItem(i,{presenterAmount:v})}/>
                </div>
                <PackagePicker onPick={n=>setItem(i,{qty:n})}/>
              </>}
              {it.type==="design"&&<>
                <div className="grid">
                  <div className="f wide"><span>حصة الشركة</span><div className="seg">{DESIGN_SHARES.map(p=><button key={p} type="button" className={it.share===p?"on":""} aria-pressed={it.share===p} onClick={()=>{ setErr(""); setItem(i,{share:p}); }}>{p}% للشركة</button>)}</div></div>
                  <NumF label="عدد التصاميم" value={it.qty} onChange={v=>setItem(i,{qty:v})}/>
                  <NumF label="قيمة التصاميم" value={it.sale} onChange={v=>setItem(i,{sale:v})}/>
                </div>
                {(it.share||it.cost!==undefined)&&<div><div className="kv"><span>{it.share?`للشركة (${it.share}%)`:"مكسب الشركة (بالحساب القديم)"}</span><b>{money(designCalc(it).profit)}</b></div>{it.share&&<div className="kv"><span>الباقي، لا يدخل التقارير</span><b>{money(designCalc(it).sale-designCalc(it).profit)}</b></div>}</div>}
              </>}
              {it.type==="ad"&&<>
                <div className="grid">
                  <NumF label="القيمة بالدولار" value={it.usd} onChange={v=>setItem(i,{usd:v})}/>
                  <NumF label="سعر الدولار في السوق" value={it.rate} onChange={v=>setItem(i,{rate:v})}/>
                </div>
                <div><div className="kv"><span>التكلفة</span><b>{money(adCalc(it).cost)}</b></div><div className="kv"><span>سعر البيع</span><b>{money(adCalc(it).sale)}</b></div><div className="kv"><span>مكسب الشركة</span><b>{money(adCalc(it).profit)}</b></div></div>
              </>}
            </section>
          ))}
          <section className="card stack">
            <h2 style={{ fontSize:"var(--fs-l)" }}>{f.items.length?"أضف بنداً آخر":"ماذا يشمل العقد؟"}</h2>
            <div className="acts" style={{ gridTemplateColumns:`repeat(${adders.length},1fr)` }}>{adders.map(([t,l])=><button key={t} onClick={()=>addItem(t)}><i><Icon name={ITEM_ICO[t]} size={24}/></i>{l}</button>)}</div>
          </section>
        </>}

        {step===1&&<>
          <section className="card stack">
            <F label="تاريخ البدء"><input className="inp" type="date" value={f.startDate} onChange={e=>setDates(e.target.value,dur)}/></F>
            <div className="f"><span>المدة</span><div className="seg">{[["2w","أسبوعان"],[1,"شهر"],[3,"3 أشهر"],[0,"بدون مدة"]].map(([k,l])=><button key={k} className={dur===k?"on":""} aria-pressed={dur===k} onClick={()=>{ setDates(f.startDate,k); setDur(k); }}>{l}</button>)}</div></div>
            {f.endDate&&<div className="kv"><span>ينتهي في</span><b>{fmtDate(f.endDate)}</b></div>}
            <F label="العملة"><CurrencySelect value={f.currency} onChange={v=>s("currency",v)}/></F>
          </section>
          <section className="card stack">
            <h2 style={{ fontSize:"var(--fs-l)" }}>الدفع</h2>
            {hasVideo&&<div className="seg">
              <button className={f.paymentMethod!=="100"?"on":""} onClick={()=>s("paymentMethod","50_50")}>على دفعتين</button>
              <button className={f.paymentMethod==="100"?"on":""} onClick={()=>setF(p=>({...p,paymentMethod:"100",deposit50Paid:false,final50Paid:false}))}>كامل عند التوقيع</button>
            </div>}
            {hasUpfront&&<small className="muted">التصاميم والإعلانات الممولة تُدفع كاملة عند التوقيع</small>}
            <div>
              <div className="kv"><span>عند التوقيع</span><b>{money(dPay.sign)}</b></div>
              {dPay.fin>0&&<div className="kv"><span>عند نهاية المدة</span><b>{money(dPay.fin)}</b></div>}
            </div>
            <div>
              {dPay.fin>0&&!f.endDate
                ? <Check on={f.final50Paid&&f.deposit50Paid} onChange={v=>setF(p=>({...p,final50Paid:v,deposit50Paid:v}))}>تم استلام المبلغ كاملاً</Check>
                : <>
                  <Check on={f.deposit50Paid} onChange={v=>s("deposit50Paid",v)}>{dPay.fin>0?"تم استلام الدفعة الأولى":"تم استلام المبلغ كاملاً"}</Check>
                  {dPay.fin>0&&<Check on={f.final50Paid} onChange={v=>s("final50Paid",v)}>تم استلام الدفعة الثانية</Check>}
                </>}
            </div>
          </section>
        </>}

        {step===2&&<>
          <section className="card">
            <div className="kv"><span>العميل</span><b>{f.clientName}</b></div>
            {dItems.map(it=><div key={it.id} className="kv"><span>{it.type==="video"?count(Number(it.qty||0),"video"):it.type==="design"?count(Number(it.qty||0),"design"):`إعلان ممول ${num(it.usd)} $`}</span><b>{money(itemSale(it))}</b></div>)}
            <div className="kv"><span>المدة</span><b>{f.startDate?fmtDate(f.startDate):"بدون تاريخ"}{f.endDate?` — ${fmtDate(f.endDate)}`:""}</b></div>
            <div className="kv"><span>عند التوقيع</span><b>{money(dPay.sign)}{f.deposit50Paid?" · مدفوعة":""}</b></div>
            {dPay.fin>0&&<div className="kv"><span>عند نهاية المدة</span><b>{money(dPay.fin)}{f.final50Paid?" · مدفوعة":""}</b></div>}
            {profit>0&&<div className="kv"><span>مكسب الشركة (داخلي)</span><b>{money(profit)}</b></div>}
            <div className="kv total"><span>الإجمالي</span><b>{money(total)}</b></div>
          </section>
          <section className="card stack">
            <div className="f"><span>حالة العقد</span><div className="seg">{["stand_by","active","pending","completed",...(contract?.status==="cancelled"?["cancelled"]:[])].map(k=><button key={k} className={f.status===k?"on":""} aria-pressed={f.status===k} onClick={()=>s("status",k)}>{SL[k]}</button>)}</div></div>
            <F label="ملاحظات (تظهر في العقد المطبوع)"><textarea className="inp" value={f.notes} onChange={e=>s("notes",e.target.value)}/></F>
          </section>
        </>}
      </main>
      <div className="foot">
        {err&&<div className="err" role="alert" style={{ paddingBottom:8 }}>{err}</div>}
        {step<2 ? <button className="btn main full" onClick={()=>go(step+1)}>التالي{total>0?` · ${money(total)}`:""}</button> : <button className="btn main full" disabled={saving} onClick={save}>{saving?"جارٍ الحفظ...":"حفظ العقد"}</button>}
      </div>
      {picker&&<ClientPicker clients={clients} onClose={()=>setPicker(false)} onPick={pick} onNew={name=>setNewClient({ name:/^[\d+\s]*$/.test(name)?"":name, phone:/^[\d+\s]+$/.test(name)?name:"", address:"", notes:"" })}/>}
      {newClient&&<ClientForm client={newClient} onClose={()=>setNewClient(null)} onSave={async c=>{ const saved=await onSaveClient(c); if (saved) pick(saved); }}/>}
      {leaving&&<LeaveDialog onStay={()=>setLeaving(false)} onLeave={onClose}/>}
    </Page>
  );
}

// ─── نموذج العميل ─────────────────────────────────────────────────
function ClientForm({ client, onClose, onSave }) {
  const [f, setF] = useState(client?{...client}:{ name:"",phone:"",address:"",notes:"" });
  const [err, setErr] = useState("");
  const [initial] = useState(()=>JSON.stringify(f));
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const s = (k,v) => setF(p=>({...p,[k]:v}));
  const save = async () => {
    if (saving) return;
    if (!f.name.trim()) { setErr("اكتب اسم العميل"); return; }
    setSaving(true); await onSave({...f,id:f.id||null}); setSaving(false);
  };
  return (<>
    <Sheet title={client?.id?"تعديل العميل":"عميل جديد"} onClose={()=>JSON.stringify(f)!==initial?setLeaving(true):onClose()}>
      <F label="اسم العميل"><input className="inp" value={f.name} onChange={e=>s("name",e.target.value)}/></F>
      <F label="رقم الهاتف"><input className="inp" type="tel" inputMode="tel" value={f.phone} onChange={e=>s("phone",e.target.value)} placeholder="09..."/></F>
      <F label="العنوان"><input className="inp" value={f.address} onChange={e=>s("address",e.target.value)}/></F>
      <F label="ملاحظات"><textarea className="inp" value={f.notes} onChange={e=>s("notes",e.target.value)}/></F>
      {err&&<div className="err" role="alert">{err}</div>}
      <button className="btn main full" disabled={saving} onClick={save}>{saving?"جارٍ الحفظ...":"حفظ"}</button>
    </Sheet>
    {leaving&&<LeaveDialog onStay={()=>setLeaving(false)} onLeave={onClose}/>}
  </>);
}

// ─── البحث ────────────────────────────────────────────────────────
function GlobalSearch({ contracts, clients, onClose, onViewContract, onViewClient }) {
  const [q, setQ] = useState("");
  const inp = useRef();
  useEffect(()=>{ const t=setTimeout(()=>inp.current?.focus(),80); return ()=>clearTimeout(t); },[]);
  const t = q.trim();
  const cls = t ? clients.filter(c=>c.name.includes(t)||c.phone?.includes(t)).slice(0,6) : [];
  const cts = t ? contracts.filter(c=>c.clientName.includes(t)||c.clientPhone?.includes(t)).slice(0,8) : [];
  return (
    <Page onClose={onClose}>
      <TopBar start={<BackBtn onClick={onClose}/>} title="البحث"/>
      <Screen>
        <div className="tools"><SearchBox inputRef={inp} value={q} onChange={setQ} placeholder="اسم عميل أو رقم هاتف"/></div>
        {t&&!cls.length&&!cts.length&&<Empty icon="search" title="لا توجد نتائج" sub="جرّب البحث بكلمة أخرى"/>}
        {cls.length>0&&<section className="card list"><div className="hd"><h2>العملاء</h2></div>{cls.map(c=><button key={c.id} className="row" onClick={()=>onViewClient(c.id)}><Avatar name={c.name}/><span className="main"><b>{c.name}</b><small>{c.phone}</small></span><Icon name="chevron_left" size={18}/></button>)}</section>}
        {cts.length>0&&<section className="card list"><div className="hd"><h2>العقود</h2></div>{cts.map(c=><ContractRow key={c.id} c={c} onClick={()=>onViewContract(c)}/>)}</section>}
      </Screen>
    </Page>
  );
}

// ─── العملاء ──────────────────────────────────────────────────────
function ClientsScreen({ clients, contracts, onAdd, onView, onRefresh, refreshing }) {
  const [search, setSearch] = useState("");
  const list = clients.filter(c=>!search||c.name.includes(search)||c.phone?.includes(search));
  return (
    <Screen onRefresh={onRefresh} refreshing={refreshing}>
      <div className="tools"><SearchBox value={search} onChange={setSearch} placeholder="بحث بالاسم أو الهاتف"/><button className="btn main" onClick={onAdd}><Icon name="plus" size={18}/>جديد</button></div>
      {list.length===0
        ? (clients.length===0?<Empty icon="clients" title="لا يوجد عملاء بعد" sub="أضف أول عميل لتبدأ" cta="إضافة عميل" onAdd={onAdd}/>:<Empty icon="search" title="لا توجد نتائج" sub="جرّب كلمة أخرى"/>)
        : <section className="card list">{list.map(cl=>{
          const cc = contracts.filter(c=>c.clientId===cl.id).sort((a,b)=>Number(b.id)-Number(a.id));
          const ltv = sumCur(cc,revenueOf), st = cc[0]&&statusText(cc[0]);
          return (
            <button key={cl.id} className="row" onClick={()=>onView(cl.id)}>
              <Avatar name={cl.name}/>
              <span className="main"><b>{cl.name}</b><small>{cl.phone||"بدون رقم"}</small></span>
              <span className="end"><b>{cc.length?<Sum m={ltv}/>:"—"}</b><small className={cc.length===1?st.k:""}>{cc.length===1?st.t:cc.length?count(cc.length,"contract"):"لا عقود"}</small></span>
            </button>
          );
        })}</section>}
    </Screen>
  );
}

function ClientPage({ cl, clients, contracts, ideas, initialTab, onClose, onGo, onEdit, onDelete, onViewContract, ideaProps }) {
  const [tab, setTab] = useState(initialTab||"contracts");
  const [menu, setMenu] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const cc = contracts.filter(c=>c.clientId===cl.id).sort((a,b)=>Number(b.id)-Number(a.id));
  const money = useMoney(), ltv = sumCur(cc,revenueOf);
  const wa = waLink(cl.phone);
  const events = cc.flatMap(c=>[
    ...(c.statusHistory||[]).map(h=>({ date:h.date, label:`العقد: ${SL[h.status]||h.status}`, tone:ST[h.status] })),
    ...payParts(c).filter(p=>p.paid).map(p=>({ date:p.date||c.startDate, label:`استلام ${p.label} · ${money(p.amt,c.currency)}`, tone:"green" })),
  ]).sort((a,b)=>new Date(b.date||0)-new Date(a.date||0)).slice(0,12);
  const i = clients.findIndex(c=>c.id===cl.id), prev = clients[i-1], next = clients[i+1];
  return (
    <Page onClose={onClose}>
      <TopBar start={<BackBtn onClick={onClose}/>} title="العميل" end={<button className="round" onClick={()=>setMenu(true)} aria-label="المزيد"><Icon name="more"/></button>}/>
      <Screen onRefresh={ideaProps.onRefresh}>
        <section className="card stack">
          <div className="row" style={{ padding:0 }}><Avatar name={cl.name}/><span className="main wrap"><b style={{ fontSize:"var(--fs-l)", fontWeight:700 }}>{cl.name}</b><small>{[cl.phone,cl.address].filter(Boolean).join(" · ")||"بدون بيانات تواصل"}</small></span></div>
          {cl.notes&&<div className="muted" style={{ whiteSpace:"pre-wrap" }}>{cl.notes}</div>}
          <div className="btns"><button className="btn sm" disabled={!wa} onClick={()=>window.open(wa,"_blank")}><Icon name="whatsapp" size={18}/>واتساب</button><button className="btn sm" onClick={()=>onEdit(cl)}><Icon name="edit" size={18}/>تعديل</button></div>
        </section>
        <section className="card nums three">
          <div><b>{cc.length}</b><small>العقود</small></div><div><b>{cc.filter(c=>c.status==="active").length}</b><small>جارية</small></div><div><b className={curList(ltv).length>1?"tight":""}><Sum m={ltv}/></b><small>الإجمالي</small></div>
        </section>
        <div className="seg">{[["contracts","العقود"],["ideas","الأفكار"],["log","السجل"]].map(([k,l])=><button key={k} className={tab===k?"on":""} onClick={()=>setTab(k)}>{l}</button>)}</div>
        {tab==="contracts"&&(cc.length?<section className="card list">{cc.map(c=><ContractRow key={c.id} c={c} showClient={false} onClick={()=>onViewContract(c)}/>)}</section>:<Empty icon="contracts" title="لا توجد عقود" sub="لم يُضف أي عقد لهذا العميل بعد"/>)}
        {tab==="ideas"&&<IdeasPanel cl={cl} contracts={contracts} ideas={ideas} {...ideaProps}/>}
        {tab==="log"&&(events.length?<section className="card"><Timeline events={events}/></section>:<Empty icon="history" title="السجل فارغ"/>)}
        {tab==="contracts"&&(prev||next)&&<div className="btns"><button className="btn sm" disabled={!prev} onClick={()=>onGo(prev.id)}><Icon name="chevron_right" size={16}/>العميل السابق</button><button className="btn sm" disabled={!next} onClick={()=>onGo(next.id)}>العميل التالي<Icon name="chevron_left" size={16}/></button></div>}
      </Screen>
      {menu&&<Sheet title="خيارات العميل" onClose={()=>setMenu(false)}><button className="menu-item t-red" onClick={()=>{ setMenu(false); setConfirmDel(true); }}><Icon name="trash"/>حذف العميل</button></Sheet>}
      {confirmDel&&<ConfirmDialog msg={`حذف ${cl.name} وأفكاره نهائياً؟`} onCancel={()=>setConfirmDel(false)} onConfirm={async()=>{ const ok=await onDelete(cl.id); setConfirmDel(false); if (ok) onClose(); }}/>}
    </Page>
  );
}

// ─── الأفكار ──────────────────────────────────────────────────────
function pickClientContract(contracts, clientId) {
  const rank = { active:0, pending:1, stand_by:2 };
  return contracts
    .filter(c => c.clientId === clientId && c.status !== "cancelled" && c.status !== "completed")
    .sort((a,b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || Number(b.id) - Number(a.id))[0] || null;
}

function IdeaCard({ idea, canCount, busy, onChange, onToggleDone, onDelete }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(idea.title || "");
  const [script, setScript] = useState(idea.script || "");
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);
  const dirty = title !== (idea.title || "") || script !== (idea.script || "");
  const flush = async () => {
    if (!dirty) return;
    const ok = await onChange({ title, script });
    setFailed(!ok);
    if (ok) { setSaved(true); setTimeout(()=>setSaved(false), 1500); }
  };
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(flush, 800);
    return () => clearTimeout(t);
  }, [title, script]);
  return (
    <section className="card list">
      <button className="row" aria-expanded={open} onClick={()=>{ if (open) flush(); setOpen(p=>!p); }}>
        <IcoBox name={idea.done?"check":"bulb"} tone={idea.done?"green":""}/>
        <span className="main"><b>{idea.title||"فكرة بدون عنوان"}</b><small className={idea.done?"green":""}>{idea.done?`نُفذت${idea.doneAt?` ${fmtDate(idea.doneAt)}`:""}`:idea.script?"السكريبت جاهز":"بدون سكريبت"}</small></span>
        <span style={{ transform:open?"rotate(180deg)":"none" }}><Icon name="chevron_down" size={18}/></span>
      </button>
      {open&&(
        <div className="stack" style={{ padding:"4px 0 12px" }}>
          <F label="عنوان الفكرة"><input className="inp" value={title} onChange={e=>setTitle(e.target.value)} onBlur={flush}/></F>
          <F label="السكريبت"><textarea className="inp" style={{ minHeight:180 }} value={script} onChange={e=>setScript(e.target.value)} onBlur={flush} placeholder="اكتب السكريبت هنا..."/></F>
          <small className={dirty?(failed?"t-red":"muted"):"t-green"} style={{ minHeight:20 }} aria-live="polite">{dirty?(failed?"لم يُحفظ التعديل":"جارٍ الحفظ..."):saved?"تم الحفظ":""}</small>
          {dirty&&failed&&<button className="btn sm" onClick={flush}>إعادة الحفظ</button>}
          {!idea.done&&!canCount&&<small className="t-amber">لا يوجد عقد جارٍ، أو اكتملت فيديوهات العقد</small>}
          <div className="btns"><button className={`btn${idea.done?"":" main"}`} onClick={onToggleDone} disabled={busy||(!idea.done&&!canCount)}>{idea.done?"تراجع عن التنفيذ":"تم التنفيذ"}</button><button className="btn danger" onClick={onDelete}>حذف</button></div>
        </div>
      )}
    </section>
  );
}

function IdeasPanel({ cl, contracts, ideas, onAddIdea, onUpdateIdea, onDeleteIdea, onVideoUpdate }) {
  const [newTitle, setNewTitle] = useState("");
  const [confirmDel, setConfirmDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const ct = pickClientContract(contracts, cl.id);
  const vc = Number(ct?.videoCount||0), vd = Number(ct?.videoDone||0);
  const canCount = !!ct && !(vc>0 && vd>=vc);
  const list = ideas.filter(i=>i.clientId===cl.id).sort((a,b)=>Number(a.done)-Number(b.done));
  const doneN = list.filter(i=>i.done).length;

  const add = async () => { const t=newTitle.trim(); if(!t) return; haptic("light"); if (await onAddIdea(cl.id,t)) setNewTitle(""); };
  const toggleDone = async idea => {
    if (busy) return;
    setBusy(true);
    if (!idea.done) {
      if (canCount) {
        haptic("medium");
        if (await onVideoUpdate(ct.id, vd+1)) await onUpdateIdea(idea.id, { done:true, doneAt:new Date().toISOString(), contractId:ct.id });
      }
    } else {
      const from = contracts.find(c=>c.id===idea.contractId) || ct;
      if (!from || await onVideoUpdate(from.id, Math.max(0, Number(from.videoDone||0)-1))) await onUpdateIdea(idea.id, { done:false, doneAt:null, contractId:null });
    }
    setBusy(false);
  };
  return (
    <div className="stack">
      {ct&&vc>0
        ? <section className="card stack"><div className="hd"><h2>فيديوهات العقد</h2><b dir="ltr">{vd}/{vc}</b></div><Bar value={vd} total={vc} tone={vd>=vc?"green":""}/><small className="muted">{count(list.length,"idea")} · منفذة {doneN} · متبقية {list.length-doneN}</small></section>
        : <small className="muted">أضف عقد فيديوهات لهذا العميل حتى يُحتسب التنفيذ</small>}
      <div className="tools"><input className="inp" style={{ flex:1 }} value={newTitle} onChange={e=>setNewTitle(e.target.value)} onKeyDown={e=>e.key==="Enter"&&add()} placeholder="عنوان فكرة جديدة" aria-label="عنوان فكرة جديدة"/><button className="btn" onClick={add}><Icon name="plus" size={18}/>إضافة</button></div>
      {list.length===0&&<Empty icon="bulb" title="لا توجد أفكار بعد" sub="اكتب أول فكرة لهذا العميل"/>}
      {list.map(idea=><IdeaCard key={idea.id} idea={idea} canCount={canCount} busy={busy} onChange={p=>onUpdateIdea(idea.id,p)} onToggleDone={()=>toggleDone(idea)} onDelete={()=>setConfirmDel(idea.id)}/>)}
      {confirmDel&&<ConfirmDialog msg="حذف هذه الفكرة؟" onCancel={()=>setConfirmDel(null)} onConfirm={async()=>{ await onDeleteIdea(confirmDel); setConfirmDel(null); }}/>}
    </div>
  );
}

// كل العملاء اللي عندهم عقد جارٍ أو معلق، مع تقدم أفكارهم
function IdeasPage({ clients, contracts, ideas, onClose, onOpen }) {
  const list = clients.filter(c=>contracts.some(ct=>ct.clientId===c.id&&isOpen(ct)));
  return (
    <Page onClose={onClose}>
      <TopBar start={<BackBtn onClick={onClose}/>} title="الأفكار"/>
      <Screen>
        {list.length===0?<Empty icon="bulb" title="لا يوجد عملاء بعقود جارية" sub="الأفكار تظهر هنا لما يكون للعميل عقد جارٍ"/>:
        <section className="card list">{list.map(c=>{
          const own = ideas.filter(i=>i.clientId===c.id), left = own.filter(i=>!i.done).length;
          const ct = pickClientContract(contracts,c.id), vc = Number(ct?.videoCount||0);
          return <button key={c.id} className="row" onClick={()=>onOpen(c.id)}><Avatar name={c.name}/><span className="main"><b>{c.name}</b><small>{own.length===0?"لا توجد أفكار بعد":left===0?"كل الأفكار منفذة":`باقي ${count(left,"idea")}`}</small></span><span className="end">{vc>0&&<><b dir="ltr">{ct.videoDone||0}/{vc}</b><small>فيديو</small></>}</span></button>;
        })}</section>}
      </Screen>
    </Page>
  );
}

// ─── الدخل ────────────────────────────────────────────────────────
function exportReport(contracts) {
  const all = m => curList(m).map(([k,v])=>`<bdi>${fmt(v,k)}</bdi>`).join(" + ");
  const rows = contracts.map(c=>`<tr><td>${esc(KIND_LBL[contractCat(c)])}</td><td>${esc(c.clientName)}</td><td>${fmt(totalOf(c),c.currency)}</td><td>${fmt(paidOf(c),c.currency)}</td><td>${SL[c.status]}</td><td>${fmtDate(c.startDate)}</td></tr>`).join("");
  printHTML(`<head><meta charset="UTF-8"/><title>تقرير مالي — فارق</title><style>${tajawalFaces(window.location.origin)}@page{margin:0}body{margin:0;font-family:'Tajawal',sans-serif;direction:rtl;color:#111;padding:32px;}table{width:100%;border-collapse:collapse;font-size:14px;color:inherit;}tr{break-inside:avoid;}.sp td{border:0;height:28px;padding:0;}th,td{border:1px solid #e6c4c2;padding:8px 12px;text-align:right;}th{background:#b5524f;color:#fff;font-weight:700;}h2{margin-bottom:4px;color:#b5524f;}p{color:#666;font-size:13px;}</style></head><body><h2>تقرير مالي — شركة فارق للإنتاج</h2><p>تاريخ التصدير: ${new Date().toLocaleDateString("ar-LY")}</p><p>إجمالي المحصّل: ${all(collectedOf(contracts))} | غير محصّل: ${all(remainingOf(contracts))}</p><table><thead><tr class="sp"><td colspan="6"></td></tr><tr><th>النوع</th><th>العميل</th><th>إجمالي العقد</th><th>المحصّل</th><th>الحالة</th><th>تاريخ البدء</th></tr></thead><tbody>${rows}</tbody><tfoot><tr class="sp"><td colspan="6"></td></tr></tfoot></table></body>`);
}

function IncomeScreen({ contracts, clients, onRefresh, refreshing, onView, tab, setTab }) {
  const money = useMoney();
  const live = contracts.filter(c=>c.status!=="cancelled");
  const collected = collectedOf(contracts);
  const unpaid = live.map(c=>({ c, amt:Math.max(0,totalOf(c)-paidOf(c)), next:payParts(c).find(p=>!p.paid) })).filter(x=>x.amt>0)
    .sort((a,b)=>(a.next?.days??9999)-(b.next?.days??9999));
  const remaining = remainingOf(contracts);
  const got = receipts(contracts).sort((a,b)=>new Date(b.date||0)-new Date(a.date||0));
  const since = new Date(); since.setDate(since.getDate()-30);
  const sumGot = l => l.reduce((m,x)=>{ const k=x.c.currency||"LYD"; m[k]=(m[k]||0)+x.amt; return m; },{});
  const last30 = sumGot(got.filter(r=>r.date&&new Date(r.date)>=since));
  const year = sumGot(got.filter(r=>r.date&&new Date(r.date).getFullYear()===NOW.getFullYear()));
  const sumType = (t,get) => sumCur(live,c=>getItems(c).filter(i=>i.type===t).reduce((a,i)=>a+get(i),0));
  const has = m => Object.values(m).some(v=>v>0);
  const byClient = clients.map(cl=>{ const cc=live.filter(c=>c.clientId===cl.id); return { id:cl.id, name:cl.name, n:cc.length, total:sumCur(cc,totalOf), got:sumCur(cc,paidOf) }; }).filter(x=>has(x.total)).sort((a,b)=>(b.total.LYD||0)-(a.total.LYD||0));
  const types = [["video","الفيديوهات",sumType("video",itemRevenue)],["design","التصاميم",sumType("design",itemRevenue),"حصة الشركة فقط"],["ad","الإعلانات الممولة",sumType("ad",itemRevenue),"مكسب الشركة",sumType("ad",itemProfit)]].filter(t=>has(t[2]));
  const curs = curList(sumCur(live,totalOf)).map(([k])=>k);
  return (
    <Screen onRefresh={onRefresh} refreshing={refreshing} wide={tab==="overview"&&contracts.length>0}>
      <section className="hero"><EyeBtn>إجمالي المحصّل</EyeBtn><Total m={collected}/></section>
      <div className="seg">{[["overview","نظرة عامة"],["unpaid",`غير محصّل (${unpaid.length})`],["clients","حسب العميل"]].map(([k,l])=><button key={k} className={tab===k?"on":""} onClick={()=>setTab(k)}>{l}</button>)}</div>
      {contracts.length===0&&<Empty icon="wallet" title="لا توجد بيانات دخل بعد" sub="أضف عقوداً لبدء تتبع دخلك"/>}

      {tab==="overview"&&contracts.length>0&&<div className="cols two">
        <section className="card stack">
          {curs.map(k=><div key={k}><div className="kv"><span>محصّل</span><b className="t-green">{money(collected[k],k)}</b></div><div className="kv"><span>باقي للتحصيل</span><b>{money(remaining[k],k)}</b></div><Bar value={collected[k]||0} total={(collected[k]||0)+(remaining[k]||0)} tone="green"/></div>)}
        </section>
        <section className="card">
          <div className="kv"><span>استلمت آخر 30 يوم</span><b><Sum m={last30}/></b></div>
          <div className="kv"><span>استلمت سنة {NOW.getFullYear()}</span><b><Sum m={year}/></b></div>
          <div className="kv"><span>قيمة العقود الجارية</span><b><Sum m={sumCur(live.filter(c=>c.status==="active"),revenueOf)}/></b></div>
          <small className="muted">المبالغ المستلمة محسوبة حسب موعد كل دفعة</small>
        </section>
        {types.length>0&&<section className="card list"><div className="hd"><h2>الإيراد حسب النوع</h2></div>{types.map(([k,l,rev,note,prof])=><div key={k} className="row"><IcoBox name={ITEM_ICO[k]}/><span className="main"><b>{l}</b>{note&&<small>{note}{prof&&<> <Sum m={prof}/></>}</small>}</span><span className="end"><b><Sum m={rev}/></b></span></div>)}</section>}
        {got.length>0&&<section className="card list"><div className="hd"><h2>آخر المبالغ المستلمة</h2></div>{got.slice(0,6).map((r,i)=><button key={i} className="row" onClick={()=>onView(r.c)}><Avatar name={r.c.clientName}/><span className="main"><b>{r.c.clientName}</b><small>{r.date?fmtDate(r.date):KIND_SHORT[contractCat(r.c)]}</small></span><span className="end"><b className="green">{money(r.amt,r.c.currency)}</b></span></button>)}</section>}
        <button className="btn full" onClick={()=>exportReport(contracts)}><Icon name="download" size={18}/>تصدير تقرير PDF</button>
      </div>}

      {tab==="unpaid"&&contracts.length>0&&(unpaid.length===0
        ? <Empty icon="check" title="كل المبالغ محصّلة"/>
        : <section className="card list"><div className="hd"><h2>باقي للتحصيل</h2><b><Sum m={remaining}/></b></div>{unpaid.map(({c,amt,next})=>{ const d=next?.days??null, tone=c.status==="stand_by"||d===null?"":d<0?"red":d<=7?"amber":""; return <button key={c.id} className="row" onClick={()=>onView(c)}><Avatar name={c.clientName}/><span className="main"><b>{c.clientName}</b><small className={tone}>{next?.label}{c.status==="stand_by"?" · العقد في الانتظار":d===null?"":d<0?` · متأخرة ${inDays(d)}`:` · ${inDays(d)}`}</small></span><span className="end"><b>{money(amt,c.currency)}</b></span></button>; })}</section>)}

      {tab==="clients"&&byClient.length>0&&<section className="card list">{byClient.map(x=><div key={x.id} style={{ padding:"4px 0 14px" }}><div className="row"><Avatar name={x.name}/><span className="main"><b>{x.name}</b><small>{count(x.n,"contract")}</small></span><span className="end"><b><Sum m={x.total}/></b><small>محصّل <Sum m={x.got}/></small></span></div>{curList(x.total).map(([k,v])=><Bar key={k} value={x.got[k]||0} total={v} tone="green"/>)}</div>)}</section>}
    </Screen>
  );
}

// ─── الإعدادات ────────────────────────────────────────────────────
const Toggle = ({ on, onChange, label }) => <button className={`toggle${on?" on":""}`} role="switch" aria-checked={on} aria-label={label} onClick={()=>onChange(!on)}/>;
function SettingsPage({ settings, onSave, theme, onThemeChange, onClose }) {
  const [f, setF] = useState({ ...settings });
  const [pw, setPw] = useState({ old:"", new1:"", new2:"", err:"", ok:false });
  const patch = p => { const ns={...f,...p}; setF(ns); onSave(ns); };
  const changePw = () => {
    const stored = JSON.parse(localStorage.getItem("fareq_pw")||JSON.stringify(DEFAULT_CREDENTIALS));
    if (pw.old!==stored.pass) { setPw(p=>({...p,err:"كلمة المرور الحالية غلط",ok:false})); return; }
    if (pw.new1!==pw.new2) { setPw(p=>({...p,err:"كلمتا المرور لا تتطابقان",ok:false})); return; }
    if (pw.new1.length<4) { setPw(p=>({...p,err:"كلمة المرور قصيرة جداً",ok:false})); return; }
    localStorage.setItem("fareq_pw",JSON.stringify({...stored,pass:pw.new1}));
    setPw({old:"",new1:"",new2:"",err:"",ok:true});
  };

  const exportBackup = () => {
    const data = { settings:f, version:"1.0", date:new Date().toISOString() };
    const blob = new Blob([JSON.stringify(data,null,2)],{type:"application/json"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href=url; a.download=`fareq_backup_${new Date().toISOString().slice(0,10)}.json`; a.click();
    URL.revokeObjectURL(url);
  };

  const importBackup = () => {
    const input = document.createElement("input"); input.type="file"; input.accept=".json";
    input.onchange = e => {
      const file=e.target.files[0]; if(!file) return;
      const reader=new FileReader();
      reader.onload=ev=>{ try { const d=JSON.parse(ev.target.result); if(d.settings) { setF(d.settings); onSave(d.settings); } alert("تم استيراد النسخة الاحتياطية بنجاح!"); } catch { alert("ملف غير صالح"); } };
      reader.readAsText(file);
    };
    input.click();
  };
  const notify = f.notifyPayments!==false;
  return (
    <Page onClose={onClose}>
      <TopBar start={<BackBtn onClick={onClose}/>} title="الإعدادات"/>
      <Screen>
        <section className="card list">
          <div className="row"><span className="main wrap"><b>الوضع الداكن</b><small>{theme==="dark"?"مفعّل":"الوضع الفاتح مفعّل"}</small></span><Toggle label="الوضع الداكن" on={theme==="dark"} onChange={v=>{ const t=v?"dark":"light"; setF(p=>({...p,theme:t})); onThemeChange(t); }}/></div>
          <div className="row"><span className="main wrap"><b>التنبيهات</b><small>الدفعات ومواعيد انتهاء العقود</small></span><Toggle label="التنبيهات" on={notify} onChange={v=>patch({ notifyPayments:v, notifyExpiry:v })}/></div>
          <div className="row"><span className="main"><b>العملة الافتراضية</b></span><div style={{ width:160 }}><CurrencySelect value={f.defaultCurrency||"LYD"} onChange={v=>patch({ defaultCurrency:v })}/></div></div>
        </section>
        <section className="card stack">
          <div className="hd"><h2>ملف الشركة</h2><small className="muted">يظهر في العقد</small></div>
          <F label="اسم الشركة"><input className="inp" value={f.companyName||""} onChange={e=>patch({ companyName:e.target.value })} placeholder="شركة فارق للإنتاج"/></F>
          <F label="رقم الهاتف"><input className="inp" type="tel" value={f.companyPhone||""} onChange={e=>patch({ companyPhone:e.target.value })} placeholder="0920953918"/></F>
          <F label="وصف الشركة"><input className="inp" value={f.companyDesc||""} onChange={e=>patch({ companyDesc:e.target.value })} placeholder="FAREQ Productions"/></F>
        </section>
        <section className="card stack">
          <div className="hd"><h2>كلمة المرور</h2></div>
          <F label="الحالية"><input className="inp" type="password" autoComplete="current-password" value={pw.old} onChange={e=>setPw(p=>({...p,old:e.target.value,ok:false}))}/></F>
          <F label="الجديدة"><input className="inp" type="password" autoComplete="new-password" value={pw.new1} onChange={e=>setPw(p=>({...p,new1:e.target.value,ok:false}))}/></F>
          <F label="تأكيد الجديدة"><input className="inp" type="password" autoComplete="new-password" value={pw.new2} onChange={e=>setPw(p=>({...p,new2:e.target.value,ok:false}))}/></F>
          {pw.err&&<div className="err" role="alert">{pw.err}</div>}{pw.ok&&<div className="t-green">تم تغيير كلمة المرور</div>}
          <button className="btn" onClick={changePw}>تغيير كلمة المرور</button>
        </section>
        <section className="card stack">
          <div className="hd"><h2>النسخ الاحتياطي</h2><small className="muted">الإعدادات فقط</small></div>
          <div className="btns"><button className="btn" onClick={exportBackup}>تصدير نسخة</button><button className="btn" onClick={importBackup}>استيراد</button></div>
        </section>
        <button className="btn danger full" onClick={()=>{ sessionStorage.removeItem("auth"); window.location.reload(); }}>تسجيل الخروج</button>
      </Screen>
    </Page>
  );
}

// ─── App Root ─────────────────────────────────────────────────────
const NET = "تأكد من الإنترنت وحاول مرة أخرى";
const SAVE_ERR = `تعذر حفظ العقد. ${NET}`, DEL_ERR = `تعذر الحذف. ${NET}`;
const NAV = [["dashboard","الرئيسية","home"],["contracts","العقود","contracts"],["clients","العملاء","clients"],["income","الدخل","wallet"]];

export default function App() {
  const initSettings = getSettings();
  const [contracts, setContracts] = useState([]);
  const [clients, setClients] = useState([]);
  const [ideas, setIdeas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState(false);
  const [toast, setToast] = useState(null);
  useEffect(()=>{ if(!toast) return; const t=setTimeout(()=>setToast(null),6000); return ()=>clearTimeout(t); },[toast]);
  const fail = msg => { setToast({ msg }); return false; };
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState("dashboard");
  const [cm, setCm] = useState(null);
  const [clm, setClm] = useState(null);
  const [pages, setPages] = useState([]); // الصفحات المفتوحة فوق الشاشة الحالية، والأخيرة هي الظاهرة
  const [cFilter, setCFilter] = useState("open");
  const [iTab, setITab] = useState("overview");
  const [hide, setHide] = useState(()=>localStorage.getItem("fareq_hide")==="1");
  const open = p => setPages(s=>[...s,p]);
  const back = () => setPages(s=>s.slice(0,-1));
  const toggleHide = () => { localStorage.setItem("fareq_hide",hide?"0":"1"); setHide(!hide); };
  const [dismissedNotifs, setDismissedNotifs] = useState(()=>getStoredNotifs());
  const [readNotifs, setReadNotifs] = useState(getReadNotifs);
  const markRead = ids => { const all=[...new Set([...readNotifs,...ids])]; setReadNotifs(all); saveReadNotifs(all); };
  const [theme, setTheme] = useState(()=>{
    const saved=initSettings.theme||"dark";
    document.documentElement.setAttribute("data-theme",saved);
    return saved;
  });
  const [settings, setSettings] = useState(initSettings);
  const [confirm, setConfirm] = useState(null);
  const [auth, setAuth] = useState(()=>sessionStorage.getItem("auth")==="ok");
  const [loginF, setLoginF] = useState({ u:"", p:"", err:"" });

  useEffect(()=>{ document.documentElement.setAttribute("data-theme",theme); },[theme]);
  const handleThemeChange = t => { setTheme(t); const ns={...settings,theme:t}; setSettings(ns); saveSettings(ns); };
  const handleSettingsSave = ns => { setSettings(ns); saveSettings(ns); };

  const loadData = async () => {
    const res = await Promise.all([
      supabase.from("contracts").select("*").order("id",{ascending:false}),
      supabase.from("clients").select("*").order("id",{ascending:false}),
      supabase.from("ideas").select("*").order("id",{ascending:false}),
    ]).catch(()=>null);
    if (!res || res.some(x=>x.error)) return false;
    const [c,cl,ig] = res.map(x=>x.data);
    const mapped = (c||[]).map(toApp);
    // عقد منتهي المدة بدون إكمال الدفع أو الفيديوهات أو التصاميم → معلق
    const autoFixed = mapped.map(contract => {
      if(contract.status==="cancelled"||contract.status==="completed"||contract.status==="stand_by") return contract;
      if(contract.endDate){
        const t=new Date(); t.setHours(0,0,0,0);
        const dLeft=Math.round((new Date(contract.endDate)-t)/86400000);
        if(dLeft<0&&((pay(contract).fin>0&&!contract.final50Paid)||workLeft(contract)>0)) return {...contract, status:"pending"};
      }
      return contract;
    });
    setContracts(autoFixed);
    setClients((cl||[]).map(toAppCl));
    setIdeas((ig||[]).map(toAppIdea));
    return true;
  };
  useEffect(()=>{ if(!auth) return; loadData().then(ok=>{ setLoadErr(!ok); setLoading(false); }); },[auth]);
  const retryLoad = async () => { setLoading(true); const ok=await loadData(); setLoadErr(!ok); setLoading(false); };
  const handleRefresh = async () => { setRefreshing(true); if(!await loadData()) fail(`تعذر تحديث البيانات. ${NET}`); setRefreshing(false); };

  const doLogin = () => {
    const creds = JSON.parse(localStorage.getItem("fareq_pw")||JSON.stringify(DEFAULT_CREDENTIALS));
    if (loginF.u===creds.user&&loginF.p===creds.pass) { sessionStorage.setItem("auth","ok"); setAuth(true); }
    else setLoginF(f=>({...f,err:"اسم المستخدم أو كلمة المرور غلط"}));
  };

  const addHist=(c,ns)=>c.status===ns?c.statusHistory||[]:[...(c.statusHistory||[]),{status:ns,date:new Date().toISOString()}];

  const saveContract = async c => {
    const prev = c.id ? contracts.find(x=>x.id===c.id) : null;
    let finalStatus = autoStatus(prev, c);
    if(c.endDate && finalStatus !== "cancelled" && finalStatus !== "completed"){
      const dLeft = daysDiff(c.endDate);
      if(dLeft!==null && dLeft<0 && ((pay(c).fin>0 && !c.final50Paid)||workLeft(c)>0)) finalStatus="pending";
    }
    const mergedC = {...c, status: finalStatus};
    const hist=addHist(prev||mergedC, finalStatus);
    const d2s={...mergedC,statusHistory:hist};
    if (mergedC.id) {
      const {data}=await supabase.from("contracts").update(toDB(d2s)).eq("id",mergedC.id).select().single();
      if(!data){ fail(SAVE_ERR); return; }
      setContracts(p=>p.map(x=>x.id===mergedC.id?toApp(data):x));
    } else {
      const ih=[{status:finalStatus,date:new Date().toISOString()}];
      const {data}=await supabase.from("contracts").insert(toDB({...mergedC,statusHistory:ih})).select().single();
      if(!data){ fail(SAVE_ERR); return; }
      setContracts(p=>[toApp(data),...p]);
    }
    setToast(null);
    setCm(null);
  };

  const delContract=id=>setConfirm({ msg:"هل تريد حذف هذا العقد نهائياً؟", confirmLabel:"تأكيد الحذف",
    onConfirm:async()=>{ const {error}=await supabase.from("contracts").delete().eq("id",id); if(error){ setConfirm(null); fail(DEL_ERR); return; } setContracts(p=>p.filter(c=>c.id!==id)); setPages(s=>s.filter(x=>!(x.k==="contract"&&x.id===id))); setConfirm(null); }
  });

  const cancelContract=id=>setConfirm({ msg:"هل تريد إلغاء هذا العقد؟", confirmLabel:"نعم، إلغاء", icon:"cancel",
    onConfirm:async()=>{ const c=contracts.find(x=>x.id===id); if(!c) return; const hist=addHist(c,"cancelled"); const updated={...c,status:"cancelled",statusHistory:hist}; const {data}=await supabase.from("contracts").update(toDB(updated)).eq("id",id).select().single(); if(data) setContracts(p=>p.map(x=>x.id===id?toApp(data):x)); else fail(SAVE_ERR); setConfirm(null); }
  });

  const togglePay=async(id,field)=>{
    const c=contracts.find(x=>x.id===id); if(!c) return;
    const updated={...c,[field]:!c[field]};
    if(field==="deposit50Paid"&&updated.deposit50Paid&&updated.status==="stand_by"){
      updated.status="active";
    }
    updated.status=autoStatus(c,updated);
    updated.statusHistory=addHist(c,updated.status);
    const {data}=await supabase.from("contracts").update(toDB(updated)).eq("id",id).select().single();
    if(!data) return fail(SAVE_ERR);
    setContracts(p=>p.map(x=>x.id===id?toApp(data):x));
    return true;
  };

  const updateVideoDone=async(id,count)=>{
    const c=contracts.find(x=>x.id===id); if(!c) return;
    const updated={...c,videoDone:count};
    updated.status=autoStatus(c,updated);
    updated.statusHistory=addHist(c,updated.status);
    const {data}=await supabase.from("contracts").update(toDB(updated)).eq("id",id).select().single();
    if(!data) return fail(SAVE_ERR);
    setContracts(p=>p.map(x=>x.id===id?toApp(data):x));
    return true;
  };

  const updateItemDone=async(cid,itemId,done)=>{
    const c=contracts.find(x=>x.id===cid); if(!c) return;
    const items=getItems(c).map(it=>it.id===itemId?{...it,done}:it);
    const updated={...c,items};
    updated.status=autoStatus(c,updated);
    updated.statusHistory=addHist(c,updated.status);
    const {data}=await supabase.from("contracts").update(toDB(updated)).eq("id",cid).select().single();
    if(!data) return fail(SAVE_ERR);
    setContracts(p=>p.map(x=>x.id===cid?toApp(data):x));
  };

  // التصدير لا يغيّر العقد. نسأل عن الدفعة فقط إذا لم تكن مسجلة
  const handlePdfExported=id=>{
    const c=contracts.find(x=>x.id===id); if(!c||c.deposit50Paid||c.status==="cancelled") return;
    const p=payParts(c)[0]; if(!(p.amt>0)) return;
    setConfirm({ msg:p.label==="المبلغ كاملاً"?"هل استلمت المبلغ كاملاً؟":"هل استلمت الدفعة الأولى؟", sub:hide?null:fmt(p.amt,c.currency), icon:"wallet", tone:"green", confirmLabel:"نعم، استلمتها", cancelLabel:"ليس بعد",
      onConfirm:async()=>{ await togglePay(id,"deposit50Paid"); setConfirm(null); } });
  };

  const saveClient=async c=>{
    const t=supabase.from("clients");
    const {data}=await (c.id?t.update(toDBCl(c)).eq("id",c.id):t.insert(toDBCl(c))).select().single();
    if(!data) return fail(`تعذر حفظ العميل. ${NET}`);
    const saved=toAppCl(data);
    setClients(p=>c.id?p.map(x=>x.id===c.id?saved:x):[saved,...p]);
    setToast(null);
    setClm(null);
    return saved;
  };
  const delClient=async id=>{ const {error}=await supabase.from("clients").delete().eq("id",id); if(error) return fail(DEL_ERR); setClients(p=>p.filter(c=>c.id!==id)); setIdeas(p=>p.filter(i=>i.clientId!==id)); return true; };

  const addIdea=async(clientId,title)=>{
    const {data,error}=await supabase.from("ideas").insert(toDBIdea({clientId,title,script:"",done:false,doneAt:null,contractId:null})).select().single();
    if(error||!data) return fail(`تعذر حفظ الفكرة. ${NET}`);
    setIdeas(p=>[toAppIdea(data),...p]);
    return true;
  };
  const updateIdea=async(id,patch)=>{
    const {error}=await supabase.from("ideas").update(toDBIdeaPatch(patch)).eq("id",id);
    if(error) return fail(`تعذر حفظ التعديل. ${NET}`);
    setIdeas(p=>p.map(i=>i.id===id?{...i,...patch}:i));
    return true;
  };
  const delIdea=async id=>{
    const {error}=await supabase.from("ideas").delete().eq("id",id);
    if(error) return fail(DEL_ERR);
    setIdeas(p=>p.filter(i=>i.id!==id));
  };
  const goTo=(t,arg)=>{
    if(t==="contracts_new") setCm("new");
    else if(t==="clients_new") setClm("new");
    else if(t==="ideas") open({ k:"ideas" });
    else if(t==="income_unpaid"){ setITab("unpaid"); setTab("income"); }
    else { if(arg) setCFilter(arg); setTab(t); }
  };

  // ─── التنبيهات (مكان واحد) ───
  const notifications = useMemo(()=>buildNotifications(contracts,hide).filter(n=>!dismissedNotifs.includes(n.id)),[contracts,dismissedNotifs,hide]);
  const notifsWithRead = notifications.map(n=>({...n, read:readNotifs.includes(n.id)}));
  const unreadCount = notifsWithRead.filter(n=>!n.read).length;
  const handleMarkAllRead = () => markRead(notifications.map(n=>n.id));
  const handleDismissNotif = (id) => {
    const newDismissed = [...dismissedNotifs, id];
    setDismissedNotifs(newDismissed);
    saveNotifs(newDismissed);
  };

  const pdfOptions={
    includeTerms:settings.pdfIncludeTerms!==false,
    includePayment:settings.pdfIncludePayment!==false,
    includeSignature:settings.pdfIncludeSignature!==false,
    includeLogo:settings.pdfIncludeLogo!==false,
  };
  const companyProfile={ name:settings.companyName, phone:settings.companyPhone };

  if (!auth) return (
    <div className="login">
      <form onSubmit={e=>{ e.preventDefault(); doLogin(); }}>
        <div className="logo big" role="img" aria-label="فارق للإنتاج"/>
        <div className="stack" style={{ marginTop:32 }}>
          <F label="اسم المستخدم"><input className="inp" autoCapitalize="none" autoComplete="username" value={loginF.u} onChange={e=>setLoginF(f=>({...f,u:e.target.value}))}/></F>
          <F label="كلمة المرور"><input className="inp" type="password" autoComplete="current-password" value={loginF.p} onChange={e=>setLoginF(f=>({...f,p:e.target.value}))}/></F>
          {loginF.err&&<div className="err" role="alert">{loginF.err}</div>}
          <button className="btn main full" style={{ marginTop:8 }}>دخول</button>
        </div>
      </form>
    </div>
  );

  const bar = (title, dot) => (
    <TopBar title={title}
      start={<button className="round" onClick={()=>open({ k:"settings" })} aria-label="الإعدادات"><Icon name="settings"/></button>}
      end={<div className="pill"><button onClick={()=>open({ k:"search" })} aria-label="البحث"><Icon name="search"/></button><button className={dot?"dot":""} onClick={()=>open({ k:"notifs" })} aria-label={dot?`التنبيهات، ${unreadCount} جديدة`:"التنبيهات"}><Icon name="bell"/></button></div>}/>
  );
  const logo = <div className="logo" role="img" aria-label="فارق للإنتاج"/>;

  if (loading) return (
    <div className="app" aria-busy="true">
      {bar(logo,false)}
      <main className="screen"><div className="skel" style={{ height:110 }}/><div className="skel" style={{ height:150 }}/><div className="skel" style={{ height:280 }}/></main>
    </div>
  );

  const toastEl = toast&&<div className="toast" role="alert"><Icon name="alert" size={18}/><span>{toast.msg}</span><button onClick={()=>setToast(null)} aria-label="إغلاق"><Icon name="close" size={16}/></button></div>;
  if (loadErr) return (
    <div className="app">
      {bar(logo,false)}
      <main className="screen"><Empty icon="alert" title="تعذر تحميل البيانات" sub="بياناتك محفوظة. تأكد من الإنترنت وحاول مرة أخرى" cta="إعادة المحاولة" onAdd={retryLoad}/></main>
      {pages.filter(p=>p.k==="settings").map((p,i)=><SettingsPage key={i} settings={settings} onSave={handleSettingsSave} theme={theme} onThemeChange={handleThemeChange} onClose={back}/>)}
    </div>
  );

  const ideaProps = { onAddIdea:addIdea, onUpdateIdea:updateIdea, onDeleteIdea:delIdea, onVideoUpdate:updateVideoDone, onRefresh:handleRefresh };
  const common = { contracts, clients, onRefresh:handleRefresh, refreshing };
  const viewContract = c => open({ k:"contract", id:c.id });
  const viewClient = (id,t) => open({ k:"client", id, tab:t });

  const renderPage = p => {
    if (p.k==="settings") return <SettingsPage settings={settings} onSave={handleSettingsSave} theme={theme} onThemeChange={handleThemeChange} onClose={back}/>;
    if (p.k==="notifs") return <NotificationCenter notifications={notifsWithRead} onClose={back} onMarkAllRead={handleMarkAllRead} onDismiss={handleDismissNotif} onOpen={n=>{ markRead([n.id]); open({ k:"contract", id:n.cid }); }}/>;
    if (p.k==="search") return <GlobalSearch contracts={contracts} clients={clients} onClose={back} onViewContract={viewContract} onViewClient={viewClient}/>;
    if (p.k==="ideas") return <IdeasPage clients={clients} contracts={contracts} ideas={ideas} onClose={back} onOpen={id=>viewClient(id,"ideas")}/>;
    if (p.k==="client") {
      const cl = clients.find(x=>x.id===p.id);
      return cl && <ClientPage key={cl.id} cl={cl} clients={clients} contracts={contracts} ideas={ideas} initialTab={p.tab} ideaProps={ideaProps} onClose={back} onGo={id=>setPages(s=>[...s.slice(0,-1),{ k:"client", id }])} onEdit={setClm} onDelete={delClient} onViewContract={viewContract}/>;
    }
    const c = contracts.find(x=>x.id===p.id);
    return c && <ContractPage c={c} onClose={back} onEdit={setCm} onDelete={delContract} onCancel={cancelContract} onToggle={togglePay} onVideoUpdate={updateVideoDone} onItemDone={updateItemDone} onPdfExported={handlePdfExported} onGoIdeas={id=>viewClient(id,"ideas")} companyProfile={companyProfile} pdfOptions={pdfOptions}/>;
  };

  return (
    <Privacy.Provider value={{ hide, toggle:toggleHide }}>
    <div className="app">
      {bar(tab==="dashboard"?logo:NAV.find(n=>n[0]===tab)[1], unreadCount>0)}
      {tab==="dashboard"&&<Dashboard {...common} goTo={goTo} onView={viewContract} onReport={()=>exportReport(contracts)}/>}
      {tab==="contracts"&&<ContractsScreen {...common} filter={cFilter} setFilter={setCFilter} onAdd={()=>setCm("new")} onView={viewContract}/>}
      {tab==="clients"&&<ClientsScreen {...common} onAdd={()=>setClm("new")} onView={id=>viewClient(id)}/>}
      {tab==="income"&&<IncomeScreen {...common} tab={iTab} setTab={setITab} onView={viewContract}/>}

      <nav className="nav">{NAV.map(([k,l,ic])=><button key={k} className={tab===k?"on":""} aria-current={tab===k?"page":undefined} onClick={()=>setTab(k)}><Icon name={ic} size={22}/>{l}</button>)}</nav>

      {pages.map((p,i)=><div key={i} style={{ display:"contents" }}>{renderPage(p)}</div>)}
      {cm!==null&&<ContractForm contract={cm==="new"?null:cm} clients={clients} onClose={()=>setCm(null)} onSave={saveContract} onSaveClient={saveClient} defaultCurrency={settings.defaultCurrency}/>}
      {clm!==null&&<ClientForm client={clm==="new"?null:clm} onClose={()=>setClm(null)} onSave={saveClient}/>}
      {confirm&&<ConfirmDialog {...confirm} onCancel={()=>setConfirm(null)}/>}
      {toastEl}
    </div>
    </Privacy.Provider>
  );
}
