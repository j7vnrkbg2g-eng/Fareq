import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { supabase } from "./supabaseclient";

// ─── Utilities ────────────────────────────────────────────────────
const fmt = (n, cur = "LYD") => { const x = Number(n); if (!x) return `0.00 ${cur}`; return `${x.toLocaleString("en-US", { minimumFractionDigits: 2 })} ${cur}`; };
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

// ─── Packages helpers ─────────────────────────────────────────────
const getPackages = () => { try { return JSON.parse(localStorage.getItem("fareq_packages") || "[]"); } catch { return []; } };
const savePackages = p => { try { localStorage.setItem("fareq_packages", JSON.stringify(p)); } catch {} };

const SL = { active:"جارٍ", pending:"معلق", completed:"مكتمل", cancelled:"ملغي", stand_by:"انتظار" };
const SC = { active:"#ffffff", pending:"#d9b86c", completed:"#a99bd6", cancelled:"#d98282", stand_by:"#86bcd6" };
const CARD_ACCENT = {
  active:    { border:"rgba(143,217,174,0.35)",  glow:"rgba(143,217,174,0.10)",  bar:"#ffffff",  shadow:"rgba(143,217,174,0.20)" },
  pending:   { border:"#rgba(217,184,108,0.35)",  glow:"#rgba(217,184,108,0.08)",  bar:"#d9b86c",  shadow:"#rgba(217,184,108,0.18)" },
  completed: { border:"rgba(169,155,214,0.35)",glow:"rgba(169,155,214,0.10)",bar:"#a99bd6",  shadow:"rgba(169,155,214,0.18)" },
  cancelled: { border:"rgba(217,130,130,0.25)",  glow:"rgba(217,130,130,0.06)",  bar:"#d98282",  shadow:"rgba(217,130,130,0.12)" },
  stand_by:  { border:"rgba(134,188,214,0.35)", glow:"rgba(134,188,214,0.10)", bar:"#86bcd6",  shadow:"rgba(134,188,214,0.20)" },
};
const KIND_LBL = { multi:"العقود المتعددة", video:"عقود الفيديوهات", design:"عقود التصاميم", ad:"عقود الاعلانات الممولة" };
const ITEM_LBL = { video:"فيديوهات", design:"تصاميم", ad:"إعلان ممول" };

const nameToGradient = name => {
  if (!name) return ["#ffffff","##ffffff"];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = name.charCodeAt(i) + ((h << 5) - h);
  const palettes = [
    ["#ffffff","#86bcd6"],["#d98a8a","#d9b86c"],["#a99bd6","#86bcd6"],
    ["#d9a06c","#d98289"],["#ffffff","#86c8c8"],["#d996b8","#a99bd6"],
    ["#d9b86c","#ffffff"],["#86a8d9","#a99bd6"],
  ];
  return palettes[Math.abs(h) % palettes.length];
};

const haptic = (type = "light") => {
  if (navigator.vibrate) { const p = { light:30, medium:[30,20,30], heavy:80 }; navigator.vibrate(p[type]||30); }
};

// ═══════════ Contract items & money logic ═══════════
// بنود العقد: فيديو (مع الوجه الإعلامي) / تصميم / إعلان ممول
const adCalc = it => { const cost = Number(it.usd||0)*Number(it.rate||0); const sale = cost*AD_MULT; return { cost, sale, profit: sale-cost }; };
const designCalc = it => { const cost = Number(it.cost||0), sale = Number(it.sale||0); return { cost, sale, profit: (sale-cost)/2 }; };
const normalizeItems = items => items.map(it => {
  const base = { id: it.id||uid(), type: it.type, done: Number(it.done||0) };
  if (it.type==="video") return { ...base, qty:Number(it.qty||0), amount:Number(it.amount||0), presenterAmount:Number(it.presenterAmount||0) };
  if (it.type==="design") { const x = designCalc(it); return { ...base, qty:Number(it.qty||0), cost:x.cost, sale:x.sale, profit:x.profit }; }
  const x = adCalc(it); return { ...base, usd:Number(it.usd||0), rate:Number(it.rate||0), cost:x.cost, sale:x.sale, profit:x.profit };
});
const newItem = type => type==="video" ? { id:uid(), type, qty:"", amount:"", presenterAmount:"" }
  : type==="design" ? { id:uid(), type, qty:"", cost:"", sale:"" }
  : { id:uid(), type, usd:"", rate:"" };
// العقود القديمة (بدون بنود) تُعامل كعقد فيديو
const getItems = c => (c.items && c.items.length) ? c.items
  : [{ id:"legacy", type:"video", qty:Number(c.videoCount||0), amount:Number(c.videoAmount||0), presenterAmount:Number(c.presenterAmount||0), done:Number(c.videoDone||0) }];
const itemSale = it => it.type==="video" ? Number(it.amount||0)+Number(it.presenterAmount||0) : Number(it.sale||0);
const itemRevenue = it => it.type==="video" ? Number(it.amount||0) : Number(it.sale||0);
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
// يكتمل العقد فقط إذا دُفعت كل الدفعات وتنفذت كل الفيديوهات
const isFulfilled = c => {
  const paid = c.deposit50Paid && (pay(c).fin<=0 || c.final50Paid);
  return !!paid && Number(c.videoDone||0) >= Number(c.videoCount||0);
};
// الحالة الجديدة بعد تعديل الدفع أو الفيديوهات: تتغير فقط عندما يتحقق شرط الاكتمال أو يزول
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

// ─── Skeleton ─────────────────────────────────────────────────────
function Skeleton({ w="100%", h=16, r=8, style={} }) {
  return <div style={{ width:w, height:h, borderRadius:r, background:"var(--skel-bg)", backgroundSize:"200% 100%", animation:"skel 1.4s ease-in-out infinite", ...style }} />;
}
function SkeletonCard() {
  return (
    <div style={{ background:"var(--surface)", border:"1px solid var(--card-border)", borderRadius:16, padding:"12px 14px", marginBottom:8, display:"flex", alignItems:"center", gap:12 }}>
      <Skeleton w={38} h={38} r={11} style={{ flexShrink:0 }} />
      <div style={{ flex:1, display:"flex", flexDirection:"column", gap:6 }}>
        <Skeleton w="55%" h={13} /><Skeleton w="35%" h={10} />
      </div>
      <div style={{ display:"flex", flexDirection:"column", gap:5, alignItems:"flex-end" }}>
        <Skeleton w={70} h={13} /><Skeleton w={45} h={10} />
      </div>
    </div>
  );
}
function SkeletonHero() {
  return (
    <div style={{ background:"linear-gradient(135deg,#0f1e3a,#0a1428 50%,#060e1f)", borderRadius:24, padding:"24px 20px 20px", margin:"14px 0 16px", border:"1px solid rgba(143,217,174,0.12)" }}>
      <Skeleton w="40%" h={12} style={{ marginBottom:8 }} />
      <Skeleton w="70%" h={36} style={{ marginBottom:6 }} />
      <Skeleton w="30%" h={10} style={{ marginBottom:20 }} />
      <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:10 }}>
        {[0,1,2,3].map(i=><Skeleton key={i} h={70} r={14} />)}
      </div>
    </div>
  );
}

// ─── Progress Ring ────────────────────────────────────────────────
function ProgressRing({ pct, size=52, stroke=4, color="var(--ac)", track="var(--muted2)" }) {
  const r = (size-stroke)/2, circ = 2*Math.PI*r, offset = circ-(pct/100)*circ;
  return (
    <svg width={size} height={size} style={{ transform:"rotate(-90deg)", flexShrink:0 }}>
      <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
      <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={color} strokeWidth={stroke}
        strokeDasharray={circ} strokeDashoffset={offset} strokeLinecap="round"
        style={{ transition:"stroke-dashoffset .8s cubic-bezier(.34,1.56,.64,1)" }} />
      <text x={size/2} y={size/2} textAnchor="middle" dominantBaseline="central"
        style={{ fill:"var(--text)", fontSize:size*0.22, fontWeight:800, fontFamily:"var(--font)", transform:`rotate(90deg)`, transformOrigin:`${size/2}px ${size/2}px` }}>
        {pct}%
      </text>
    </svg>
  );
}

// ─── Pie Chart ────────────────────────────────────────────────────
function PieChart({ data }) {
  if (!data||data.length===0) return null;
  const total=data.reduce((s,d)=>s+d.value,0); if(!total) return null;
  const colors=["#ffffff","#a99bd6","#d9b86c","#d98289","#86bcd6","#fb923c","#34d399","#f472b6"];
  let cum=0;
  const slices=data.map((d,i)=>{ const pct=d.value/total; const start=cum; cum+=pct; return {...d,pct,start,color:colors[i%colors.length]}; });
  const size=120,cx=60,cy=60,r=48,inner=28;
  const arc=(s,e)=>{
    const a1=s*2*Math.PI-Math.PI/2,a2=e*2*Math.PI-Math.PI/2;
    const x1=cx+r*Math.cos(a1),y1=cy+r*Math.sin(a1),x2=cx+r*Math.cos(a2),y2=cy+r*Math.sin(a2);
    const xi1=cx+inner*Math.cos(a1),yi1=cy+inner*Math.sin(a1),xi2=cx+inner*Math.cos(a2),yi2=cy+inner*Math.sin(a2);
    const lg=e-s>0.5?1:0;
    return `M ${xi1} ${yi1} L ${x1} ${y1} A ${r} ${r} 0 ${lg} 1 ${x2} ${y2} L ${xi2} ${yi2} A ${inner} ${inner} 0 ${lg} 0 ${xi1} ${yi1} Z`;
  };
  return (
    <div style={{ display:"flex", alignItems:"center", gap:14 }}>
      <svg width={size} height={size} style={{ flexShrink:0 }}>
        {slices.map((s,i)=><path key={i} d={arc(s.start,s.start+s.pct)} fill={s.color} opacity={0.9} />)}
      </svg>
      <div style={{ flex:1, display:"flex", flexDirection:"column", gap:5 }}>
        {slices.slice(0,5).map((s,i)=>(
          <div key={i} style={{ display:"flex", alignItems:"center", gap:6 }}>
            <div style={{ width:8, height:8, borderRadius:2, background:s.color, flexShrink:0 }} />
            <div style={{ flex:1, fontSize:10, color:"var(--text2)", fontWeight:600, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{s.name}</div>
            <div style={{ fontSize:10, fontWeight:800, color:"var(--text)" }}>{Math.round(s.pct*100)}%</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Notification Center ──────────────────────────────────────────
function NotificationCenter({ notifications, onClose, onMarkAllRead, onDismiss }) {
  const grouped = useMemo(() => {
    const groups = { payments:[], deadlines:[], completions:[], smart:[] };
    notifications.forEach(n => { if (n.group && groups[n.group]) groups[n.group].push(n); else groups.smart.push(n); });
    return groups;
  }, [notifications]);

  const groupLabels = {
    payments:{ label:"الدفعات", icon:"income", color:"#ffffff" },
    deadlines:{ label:"المواعيد النهائية", icon:"clock", color:"var(--warn)" },
    completions:{ label:"المكتملة", icon:"check", color:"#a99bd6" },
    smart:{ label:"تنبيهات ذكية", icon:"zap", color:"#ffffff" },
  };
  const unread = notifications.filter(n => !n.read).length;

  return (
    <div className="mov" style={{ alignItems:"flex-start", padding:"0" }} onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div style={{ background:"var(--glass-bg)", backdropFilter:"blur(28px)", WebkitBackdropFilter:"blur(28px)", border:"1px solid var(--card-border)", borderRadius:"0 0 24px 24px", width:"100%", maxWidth:480, margin:"0 auto", maxHeight:"85vh", overflow:"hidden", display:"flex", flexDirection:"column", boxShadow:"var(--shadow-float)" }}>
        <div style={{ padding:"18px 18px 12px", borderBottom:"1px solid var(--muted2)", display:"flex", justifyContent:"space-between", alignItems:"center" }}>
          <div>
            <div style={{ fontSize:17, fontWeight:900, color:"var(--text)", display:"flex", alignItems:"center", gap:8 }}>
              <Icon name="alert" size={16} color="var(--ac)"/> التنبيهات
              {unread > 0 && <span style={{ background:"var(--danger)", color:"#fff", fontSize:10, fontWeight:800, padding:"2px 7px", borderRadius:20 }}>{unread}</span>}
            </div>
            <div style={{ fontSize:10, color:"var(--muted)", marginTop:2 }}>{notifications.length} تنبيه</div>
          </div>
          <div style={{ display:"flex", gap:8 }}>
            {unread > 0 && <button className="btn bng" style={{ fontSize:11, padding:"5px 12px" }} onClick={onMarkAllRead}>قراءة الكل</button>}
            <button className="mclose" onClick={onClose}>×</button>
          </div>
        </div>
        <div style={{ overflowY:"auto", flex:1, padding:"12px 14px" }}>
          {notifications.length === 0 && (
            <div style={{ textAlign:"center", padding:"40px 16px", color:"var(--muted)" }}>
              <div style={{ fontSize:40, marginBottom:12 }}>🔕</div>
              <div style={{ fontWeight:700, fontSize:14 }}>لا توجد تنبيهات</div>
            </div>
          )}
          {Object.entries(grouped).map(([key, items]) => {
            if (!items.length) return null;
            return (
              <div key={key} style={{ marginBottom:16 }}>
                <div style={{ display:"flex",alignItems:"center",gap:7,marginBottom:10 }}>
                  <div style={{ width:24,height:24,borderRadius:7,background:`${groupLabels[key].color}18`,border:`1px solid ${groupLabels[key].color}30`,display:"flex",alignItems:"center",justifyContent:"center" }}>
                    <Icon name={groupLabels[key].icon} size={11} color={groupLabels[key].color}/>
                  </div>
                  <span style={{ fontSize:10,fontWeight:700,color:"var(--muted)",letterSpacing:"1px",textTransform:"uppercase" }}>{groupLabels[key].label}</span>
                </div>
                {items.map((n, i) => (
                  <NotifRow key={n.id} n={n} onDismiss={()=>onDismiss(n.id)} delay={i*30}/>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function NotifRow({ n, onDismiss, delay=0 }) {
  const [offset, setOffset] = useState(0);
  const startX = useRef(null);
  const [dismissed, setDismissed] = useState(false);

  const onTStart = e => { startX.current = e.touches[0].clientX; };
  const onTMove = e => {
    if (startX.current === null) return;
    const dx = e.touches[0].clientX - startX.current;
    setOffset(dx);
  };
  const onTEnd = () => {
    if (Math.abs(offset) > 100) {
      setDismissed(true);
      setTimeout(onDismiss, 250);
    } else setOffset(0);
    startX.current = null;
  };

  if (dismissed) return null;
  return (
    <div style={{
      transform:`translateX(${offset}px)`,
      transition:startX.current?"none":"transform .25s, opacity .25s",
      opacity:dismissed?0:1,
      background: n.read ? "var(--surface2)" : "var(--glass-bg)",
      border:`1px solid ${n.read?"var(--card-border)":"var(--ac-border)"}`,
      borderRadius:14, padding:"10px 12px", marginBottom:7, display:"flex", gap:10, alignItems:"flex-start",
      boxShadow: n.read ? "none" : "0 2px 12px var(--ac-glow)",
      animation:`fu .3s ${delay}ms both`,
    }} onTouchStart={onTStart} onTouchMove={onTMove} onTouchEnd={onTEnd}>
      <div style={{ width:8, height:8, borderRadius:"50%", background:n.type==="u"?"var(--danger)":n.type==="w"?"var(--warn)":"var(--ac)", flexShrink:0, marginTop:4, boxShadow:`0 0 6px ${n.type==="u"?"var(--danger)":n.type==="w"?"var(--warn)":"var(--ac)"}` }}/>
      <div style={{ flex:1 }}>
        <div style={{ fontSize:12, color:n.read?"var(--text2)":"var(--text)", fontWeight:n.read?500:700 }}>{n.msg}</div>
        {n.time && <div style={{ fontSize:9, color:"var(--muted)", marginTop:3 }}>{n.time}</div>}
      </div>
      <button onClick={onDismiss} style={{ background:"none", border:"none", color:"var(--muted)", cursor:"pointer", fontSize:16, padding:"0 2px", lineHeight:1 }}>×</button>
    </div>
  );
}

// ─── Empty State ──────────────────────────────────────────────────
function EmptyState({ type, onAdd }) {
  const states = {
    contracts:{
      svg:(
        <svg viewBox="0 0 160 130" width={160} height={130}>
          <rect x={18} y={12} width={88} height={106} rx={12} fill="var(--surface2)" stroke="var(--muted2)" strokeWidth={1.5}/>
          <rect x={18} y={12} width={88} height={26} rx={12} fill="var(--surface3)" stroke="var(--muted2)" strokeWidth={1.5}/>
          <rect x={18} y={26} width={88} height={12} fill="var(--surface3)"/>
          <circle cx={34} cy={25} r={5} fill="var(--muted2)" opacity={0.6}/>
          <circle cx={50} cy={25} r={5} fill="var(--muted2)" opacity={0.4}/>
          <circle cx={66} cy={25} r={5} fill="var(--muted2)" opacity={0.2}/>
          <rect x={32} y={50} width={60} height={6} rx={3} fill="var(--muted2)"/>
          <rect x={32} y={64} width={44} height={5} rx={2.5} fill="var(--muted2)" opacity={0.7}/>
          <rect x={32} y={77} width={52} height={5} rx={2.5} fill="var(--muted2)" opacity={0.5}/>
          <rect x={32} y={90} width={36} height={5} rx={2.5} fill="var(--muted2)" opacity={0.3}/>
          <circle cx={126} cy={96} r={24} fill="var(--ac)" opacity={0.1}/>
          <circle cx={126} cy={96} r={24} stroke="var(--ac)" strokeWidth={1.5} fill="none" strokeDasharray="4 3"/>
          <line x1={118} y1={96} x2={134} y2={96} stroke="var(--ac)" strokeWidth={2.5} strokeLinecap="round"/>
          <line x1={126} y1={88} x2={126} y2={104} stroke="var(--ac)" strokeWidth={2.5} strokeLinecap="round"/>
        </svg>
      ),
      title:"لا توجد عقود بعد",
      sub:"أضف أول عقد لبدء تتبع عملك",
      cta:"+ إضافة عقد"
    },
    clients:{
      svg:(
        <svg viewBox="0 0 160 130" width={160} height={130}>
          <circle cx={58} cy={42} r={22} fill="var(--surface2)" stroke="var(--muted2)" strokeWidth={1.5}/>
          <circle cx={58} cy={36} r={11} fill="var(--muted2)"/>
          <path d="M22 95 Q58 68 94 95" fill="var(--surface2)" stroke="var(--muted2)" strokeWidth={1.5}/>
          <circle cx={128} cy={100} r={22} fill="var(--ac)" opacity={0.1}/>
          <circle cx={128} cy={100} r={22} stroke="var(--ac)" strokeWidth={1.5} fill="none" strokeDasharray="4 3"/>
          <line x1={120} y1={100} x2={136} y2={100} stroke="var(--ac)" strokeWidth={2.5} strokeLinecap="round"/>
          <line x1={128} y1={92} x2={128} y2={108} stroke="var(--ac)" strokeWidth={2.5} strokeLinecap="round"/>
        </svg>
      ),
      title:"لا يوجد عملاء بعد",
      sub:"أضف أول عميل لبدء إدارة قاعدة عملائك",
      cta:"+ إضافة عميل"
    },
    income:{
      svg:(
        <svg viewBox="0 0 160 130" width={160} height={130}>
          <line x1={16} y1={104} x2={148} y2={104} stroke="var(--muted2)" strokeWidth={1.5} strokeLinecap="round"/>
          <line x1={16} y1={104} x2={16} y2={20} stroke="var(--muted2)" strokeWidth={1.5} strokeLinecap="round"/>
          {[0,1,2,3,4,5].map(i=>{
            const h=[28,48,36,64,42,54][i];
            const isLast=i===5;
            return <rect key={i} x={24+i*21} y={104-h} width={14} height={h} rx={4}
              fill={isLast?"var(--ac)":"var(--muted2)"} opacity={isLast?0.85:0.45}/>;
          })}
        </svg>
      ),
      title:"لا توجد بيانات دخل بعد",
      sub:"أضف عقودًا لبدء تتبع دخلك",
      cta:null
    },
    search:{
      svg:(
        <svg viewBox="0 0 160 130" width={160} height={130}>
          <circle cx={68} cy={58} r={36} fill="var(--surface2)" stroke="var(--muted2)" strokeWidth={2}/>
          <circle cx={68} cy={58} r={24} fill="var(--surface3)" stroke="var(--muted2)" strokeWidth={1} opacity={0.6}/>
          <line x1={96} y1={86} x2={128} y2={114} stroke="var(--muted2)" strokeWidth={6} strokeLinecap="round"/>
        </svg>
      ),
      title:"لا توجد نتائج",
      sub:"جرّب البحث بكلمات مختلفة",
      cta:null
    },
  };
  const s = states[type] || states.contracts;
  return (
    <div style={{ textAlign:"center", padding:"48px 16px" }}>
      <div style={{ display:"flex", justifyContent:"center", marginBottom:16, opacity:0.85 }}>{s.svg}</div>
      <div style={{ fontWeight:700, color:"var(--text)", fontSize:15, marginBottom:8, letterSpacing:"-0.3px" }}>{s.title}</div>
      <div style={{ color:"var(--muted)", fontSize:13, marginBottom:s.cta?20:0, lineHeight:1.6 }}>{s.sub}</div>
      {s.cta&&onAdd&&<button className="btn bngf" style={{ fontSize:13, padding:"10px 22px" }} onClick={onAdd}>{s.cta}</button>}
    </div>
  );
}

// ─── CSS ──────────────────────────────────────────────────────────
// ضع هنا كتلة CSS الحالية كما هي، بعد تطبيق تعديل الخط المذكور في الملاحظات
// خط التطبيق والمطبوعات (العقد والتقرير المالي): Tajawal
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
  if (!w) { alert("المتصفح منع فتح نافذة الطباعة. اسمح بالنوافذ المنبثقة ثم حاول مرة أخرى."); return; }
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
  if (w.closed) return;
  paginate(doc);
  w.focus(); w.print();
};

const CSS = `
${tajawalFaces()}
*{box-sizing:border-box;margin:0;padding:0;}
:root {
  --bg:#f0f2f7; --surface:#ffffff; --surface2:#e8ebf4; --surface3:#dde1ef;
  --glass-bg:rgba(255,255,255,0.72); --glass-blur:blur(20px);
  --ac:##ffffff; --ac2:#00a85a; --ac-glow:rgba(111,191,147,0.25); --ac-faint:rgba(111,191,147,0.10); --ac-border:rgba(111,191,147,0.35);
  --text:#0d1b2a; --text2:#4a5568; --muted:#94a3b8; --muted2:#e2e8f0;
  --danger:#d98289; --warn:#f59e0b; --card-border:rgba(255,255,255,0.8); --card-gap:10px; --font:'Tajawal',sans-serif;
  --grad-card:linear-gradient(135deg,#1a2340 0%,#0f1829 60%,#0a1020 100%);
  --grad-accent:linear-gradient(135deg,#ffffff,##ffffff);
  --shadow-card:0 8px 32px rgba(0,0,0,0.12),0 2px 8px rgba(0,0,0,0.08);
  --shadow-float:0 20px 60px rgba(0,0,0,0.15),0 4px 16px rgba(0,0,0,0.1);
  --shadow-inner:inset 0 2px 8px rgba(0,0,0,0.06); --nav-bg:rgba(255,255,255,0.85);
  --skel-bg:linear-gradient(90deg,var(--surface2) 25%,var(--surface3) 50%,var(--surface2) 75%);
}
[data-theme="dark"] {
  --bg:#0a0f1e; --surface:#111827; --surface2:#1a2340; --surface3:#1e2a4a;
  --glass-bg:rgba(17,24,39,0.75); --glass-blur:blur(20px);
  --ac:#ffffff; --ac2:##ffffff; --ac-glow:rgba(143,217,174,0.30); --ac-faint:rgba(143,217,174,0.08); --ac-border:rgba(143,217,174,0.35);
  --text:#f0f4ff; --text2:#94a3b8; --muted:#4a5568; --muted2:#1e2a4a;
  --danger:#d98289; --warn:#d9b86c; --card-border:rgba(255,255,255,0.06);
  --grad-card:linear-gradient(135deg,#1e2d50 0%,#151f38 60%,#0f1829 100%);
  --shadow-card:0 8px 32px rgba(0,0,0,0.4),0 2px 8px rgba(0,0,0,0.3);
  --shadow-float:0 20px 60px rgba(0,0,0,0.5),0 4px 16px rgba(0,0,0,0.4);
  --shadow-inner:inset 0 2px 8px rgba(0,0,0,0.3); --nav-bg:rgba(10,15,30,0.85);
  --skel-bg:linear-gradient(90deg,#1a2340 25%,#1e2a4a 50%,#1a2340 75%);
}

/* ── Keyframes ── */
@keyframes skel { 0%{background-position:200% 0} 100%{background-position:-200% 0} }
@keyframes fu { from{opacity:0;transform:translateY(14px)} to{opacity:1;transform:none} }
@keyframes fu-fast { from{opacity:0;transform:translateY(7px)} to{opacity:1;transform:none} }
@keyframes pulse-glow { 0%,100%{box-shadow:0 0 0 0 rgba(217,130,137,0.4)} 50%{box-shadow:0 0 0 5px rgba(217,130,137,0)} }
@keyframes expandCard { from{opacity:0;max-height:0;transform:translateY(-6px)} to{opacity:1;max-height:700px;transform:none} }
@keyframes spinIn { from{opacity:0;transform:scale(.85)} to{opacity:1;transform:scale(1)} }
@keyframes stagger-in { from{opacity:0;transform:translateY(18px)} to{opacity:1;transform:none} }
@keyframes neon-pulse { 0%,100%{text-shadow:0 0 8px var(--ac),0 0 20px var(--ac)} 50%{text-shadow:0 0 16px var(--ac),0 0 40px var(--ac),0 0 60px var(--ac)} }
@keyframes shimmer-text { 0%{background-position:0% 50%} 50%{background-position:100% 50%} 100%{background-position:0% 50%} }
@keyframes urgent-border { 0%{opacity:0.4} 50%{opacity:1} 100%{opacity:0.4} }
@keyframes wave-shift { 0%{background-position:0% 50%} 50%{background-position:100% 50%} 100%{background-position:0% 50%} }
@keyframes float-in { from{opacity:0;transform:translateY(-16px) scale(.96)} to{opacity:1;transform:none} }
@keyframes slide-up { from{opacity:0;transform:translateY(30px)} to{opacity:1;transform:none} }
@keyframes dot-appear { from{transform:scale(0)} to{transform:scale(1)} }

/* ── Base ── */
html,body{background:var(--bg);color:var(--text);font-family:var(--font);direction:rtl;height:100%;transition:background .3s,color .3s;font-variant-numeric:tabular-nums;font-feature-settings:"tnum";}
::-webkit-scrollbar{width:3px} ::-webkit-scrollbar-track{background:transparent} ::-webkit-scrollbar-thumb{background:var(--ac-border);border-radius:4px}
.app{display:flex;flex-direction:column;height:100dvh;background:var(--bg);overflow:hidden;}
.screen{flex:1;overflow-y:auto;padding:0 14px 100px;scroll-snap-type:y proximity;}
.hero-card,.stat-grid,.card,.sec-hdr,.unpaid-banner,.countdown-box{scroll-snap-align:start;}

/* ── Topbar frosted ── */
.topbar{display:flex;justify-content:space-between;align-items:center;padding:14px 14px 10px;gap:10px;position:sticky;top:0;z-index:50;
  background:var(--glass-bg);backdrop-filter:var(--glass-blur);-webkit-backdrop-filter:var(--glass-blur);
  border-bottom:1px solid var(--card-border);margin:0 -14px;padding-left:14px;padding-right:14px;}
.tb-btn{width:36px;height:36px;border-radius:10px;background:var(--surface2);border:1px solid var(--card-border);display:flex;align-items:center;justify-content:center;cursor:pointer;color:var(--text2);transition:all .2s;flex-shrink:0;}
.tb-btn:hover{border-color:var(--ac-border);color:var(--ac);}

/* ── Hero card with animated wave ── */
.hero-card{background:linear-gradient(135deg,#0f1e3a 0%,#0a1428 50%,#060e1f 100%);border-radius:24px;padding:24px 20px 20px;margin:14px 0 16px;position:relative;overflow:hidden;border:1px solid rgba(143,217,174,0.12);}
/* Colored shadow for hero */
.hero-card-shadow{box-shadow:0 20px 60px rgba(143,217,174,0.12),0 8px 24px rgba(0,0,0,0.5),0 0 0 1px rgba(143,217,174,0.08);}
.hero-card::before{content:'';position:absolute;inset:0;background:linear-gradient(135deg,rgba(143,217,174,0.15) 0%,rgba(0,100,255,0.08) 50%,rgba(143,217,174,0.05) 100%);background-size:400% 400%;animation:wave-shift 8s ease infinite;z-index:0;}
.hero-card::after{content:'';position:absolute;bottom:-40px;left:-40px;width:160px;height:160px;background:radial-gradient(circle,rgba(0,150,255,0.08) 0%,transparent 70%);border-radius:50%;z-index:0;}
.hero-dots{position:absolute;inset:0;opacity:0.1;background-image:radial-gradient(circle,rgba(143,217,174,0.6) 1px,transparent 1px);background-size:20px 20px;pointer-events:none;z-index:0;}
.hero-lbl{font-size:12px;color:rgba(255,255,255,0.55);font-weight:500;margin-bottom:6px;letter-spacing:0.5px;position:relative;z-index:1;}
.hero-greeting{font-size:11px;color:rgba(255,255,255,0.45);font-weight:400;margin-bottom:8px;position:relative;z-index:1;}
.hero-amount{font-size:34px;font-weight:900;line-height:1.1;margin-bottom:4px;position:relative;z-index:1;
  background:linear-gradient(135deg,#ffffff 0%,#ffffff 50%,#ffffff 100%);background-size:200% 200%;
  -webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text;
  animation:shimmer-text 4s ease infinite;}
.hero-change{font-size:11px;color:var(--ac);font-weight:600;display:flex;align-items:center;gap:4px;}
.quick-actions{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:20px;position:relative;z-index:1;}
.qa-btn{display:flex;flex-direction:column;align-items:center;gap:6px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:14px;padding:12px 6px;cursor:pointer;transition:all .2s;backdrop-filter:blur(10px);}
.qa-btn:hover{background:rgba(143,217,174,0.15);border-color:rgba(143,217,174,0.3);transform:translateY(-2px);}
.qa-btn:active{transform:scale(.96);}
.qa-icon{width:34px;height:34px;border-radius:10px;background:rgba(255,255,255,0.1);display:flex;align-items:center;justify-content:center;}
.qa-lbl{font-size:10px;color:rgba(255,255,255,0.7);font-weight:600;}

/* ── Contract Card — redesigned ── */
.cc{border-radius:16px;overflow:hidden;transition:all .25s;position:relative;}
.cc-compact{padding:13px 14px;display:flex;align-items:center;gap:11px;}
.cc-compact-icon{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;border:1px solid;flex-shrink:0;position:relative;}
.cc-compact-body{flex:1;min-width:0;}
.cc-compact-name{font-size:13px;font-weight:700;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.cc-compact-sub{font-size:10px;color:var(--muted);margin-top:1px;font-weight:500;}
.cc-compact-right{display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0;}
.cc-compact-amt{font-size:12px;font-weight:800;}
.cc-expand-btn{width:26px;height:26px;border-radius:8px;background:var(--surface2);border:1px solid var(--card-border);display:flex;align-items:center;justify-content:center;cursor:pointer;transition:all .2s;flex-shrink:0;color:var(--muted);}
.cc-expand-btn:hover{border-color:var(--ac-border);color:var(--ac);}
.cc-expand-btn svg{transition:transform .25s cubic-bezier(.4,0,.2,1);}
.cc-expand-btn.open svg{transform:rotate(180deg);}
.cc-expanded{border-top:1px solid var(--muted2);padding:10px 14px 14px;overflow:hidden;animation:expandCard .32s cubic-bezier(.34,1.2,.64,1) both;}
.cc-actions{display:flex;gap:5px;margin-bottom:10px;flex-wrap:wrap;align-items:center;justify-content:space-between;}

/* Urgent animated border */
@keyframes border-draw { from{stroke-dashoffset:1000} to{stroke-dashoffset:0} }
.urgent-ring{position:absolute;inset:0;border-radius:16px;pointer-events:none;z-index:0;overflow:hidden;}
.urgent-ring svg{position:absolute;inset:0;width:100%;height:100%;}
.urgent-stroke{fill:none;stroke:#d98282;stroke-width:2;animation:urgent-border 1.5s ease-in-out infinite;stroke-dasharray:8 4;}

/* Days remaining watermark */
.days-watermark{position:absolute;bottom:6px;left:10px;font-size:52px;font-weight:900;opacity:0.04;line-height:1;pointer-events:none;color:var(--text);font-family:var(--font);z-index:0;user-select:none;}

/* Video dots progress */
.vdots{display:flex;gap:3px;flex-wrap:wrap;max-width:120px;}
.vdot{width:7px;height:7px;border-radius:50%;transition:all .3s;flex-shrink:0;}
.vdot.done{animation:dot-appear .3s ease both;}

/* Urgency bar */
.urgency-bar{height:3px;border-radius:4px;overflow:hidden;margin-top:4px;}
.urgency-fill{height:100%;border-radius:4px;transition:width .6s ease;}

/* ── Amount / payment boxes ── */
.amt-box{background:var(--surface2);border-radius:10px;padding:8px 12px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;border:1px solid var(--card-border);}
.amt-lbl{font-size:9px;color:var(--muted);font-weight:600;}
.amt-val{font-size:15px;font-weight:700;color:var(--ac);font-variant-numeric:tabular-nums;font-feature-settings:"tnum";}
.payment-amt-shadow{box-shadow:0 4px 14px rgba(143,217,174,0.15);}

/* Payment sections */
.psec{background:var(--surface2);border-radius:12px;padding:10px 12px;border:1px solid var(--card-border);margin-top:6px;}
.pbar{height:4px;background:var(--muted2);border-radius:4px;margin:6px 0 8px;overflow:hidden;}
.pfill{height:100%;border-radius:4px;background:linear-gradient(90deg,var(--ac),#ffffff);box-shadow:0 0 8px var(--ac-glow);transition:width .8s cubic-bezier(.34,1.56,.64,1);}
.pgrid{display:grid;grid-template-columns:1fr 1fr;gap:7px;}
.pitem{background:var(--surface);border-radius:10px;padding:8px 10px;display:flex;justify-content:space-between;align-items:center;gap:6px;border:1px solid var(--card-border);box-shadow:var(--shadow-card);}

/* Payment toggle */
.ptog{padding:4px 10px;border-radius:7px;border:none;font-size:9px;font-weight:800;cursor:pointer;font-family:var(--font);transition:all .25s;white-space:nowrap;position:relative;overflow:hidden;}
.ptog.ok{background:rgba(143,217,174,0.15);color:var(--ac);box-shadow:0 2px 8px rgba(143,217,174,0.2);}
.ptog.no{background:var(--surface2);color:var(--muted);}

/* Video progress */
.vpsec{background:var(--surface2);border-radius:12px;padding:10px 12px;border:1px solid var(--card-border);margin-top:8px;}
.vpbar{height:4px;background:var(--muted2);border-radius:4px;margin:6px 0 8px;overflow:hidden;}
.vpfill{height:100%;border-radius:4px;background:linear-gradient(90deg,var(--ac),#ffffff);transition:width .8s cubic-bezier(.34,1.56,.64,1);}
.vp-btn{padding:5px 13px;border-radius:8px;border:none;background:var(--surface);color:var(--ac);font-size:10px;font-weight:700;cursor:pointer;font-family:var(--font);transition:all .2s;border:1px solid var(--card-border);box-shadow:var(--shadow-card);}
.vp-btn:hover{border-color:var(--ac-border);}

/* ── Glassmorphism card ── */
.glass-card{background:var(--glass-bg);backdrop-filter:var(--glass-blur);-webkit-backdrop-filter:var(--glass-blur);border:1px solid var(--card-border);border-radius:18px;box-shadow:var(--shadow-card);}

/* ── Stat cards ── */
.stat-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:4px;}
.stat-card{background:var(--glass-bg);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid var(--card-border);border-radius:18px;padding:16px;box-shadow:var(--shadow-card);transition:all .25s;}
.stat-card:hover{transform:translateY(-2px);}
.stat-card.wide{grid-column:1/-1;}
.stat-lbl{font-size:11px;color:var(--muted);font-weight:600;margin-bottom:8px;display:flex;align-items:center;gap:6px;}
.stat-val{font-size:20px;font-weight:700;color:var(--text);font-variant-numeric:tabular-nums;font-feature-settings:"tnum";} .stat-val.ac{color:var(--ac);} .stat-val.sm{font-size:14px;}

/* ── Nav ── */
.bnav{position:fixed;bottom:0;left:0;right:0;z-index:100;background:var(--nav-bg);backdrop-filter:blur(24px) saturate(180%);-webkit-backdrop-filter:blur(24px) saturate(180%);border-top:1px solid var(--card-border);display:flex;align-items:center;padding:6px 8px max(6px,env(safe-area-inset-bottom));box-shadow:0 -8px 32px rgba(0,0,0,0.12);gap:4px;}
.bni{display:flex;flex-direction:column;align-items:center;gap:3px;cursor:pointer;padding:7px 6px;border-radius:14px;transition:all .2s;flex:1;position:relative;}
.bni:hover{background:var(--ac-faint);}
.bni-lbl{font-size:9px;color:var(--muted);font-weight:700;transition:color .2s;}
.bni.on .bni-lbl{color:var(--ac);animation:neon-pulse 2s ease-in-out infinite;}
.bni-fab{width:50px;height:50px;border-radius:16px;background:linear-gradient(135deg,#ffffff,##ffffff);display:flex;align-items:center;justify-content:center;margin-bottom:2px;transition:all .2s;cursor:pointer;box-shadow:0 0 20px rgba(143,217,174,0.4),0 4px 20px rgba(111,191,147,0.5);position:relative;overflow:hidden;}
.bni-fab:hover{transform:scale(1.08);box-shadow:0 0 30px rgba(143,217,174,0.5),0 8px 28px rgba(111,191,147,0.6);}
.bni-fab:active{transform:scale(.95);}

/* ── Core card ── */
.card{background:var(--glass-bg);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid var(--card-border);border-radius:18px;padding:16px;box-shadow:var(--shadow-card);margin-bottom:16px;transition:all .25s;}
.card:hover{box-shadow:var(--shadow-float);border-color:var(--ac-border);}

/* ── Transaction cards ── */
.tx-card{background:var(--glass-bg);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid var(--card-border);border-radius:16px;padding:12px 14px;margin-bottom:8px;display:flex;align-items:center;gap:12px;box-shadow:var(--shadow-card);transition:all .2s;cursor:pointer;position:relative;overflow:hidden;}
.tx-card:hover{transform:translateY(-1px);box-shadow:var(--shadow-float);border-color:var(--ac-border);}
.tx-icon{width:44px;height:44px;border-radius:13px;background:linear-gradient(135deg,var(--surface2),var(--surface3));display:flex;align-items:center;justify-content:center;flex-shrink:0;box-shadow:0 4px 12px rgba(0,0,0,0.1);}
.tx-name{font-size:13px;font-weight:600;color:var(--text);}
.tx-sub{font-size:10px;color:var(--muted);margin-top:2px;}
.tx-amt{font-size:13px;font-weight:700;} .tx-amt.pos{color:var(--ac);} .tx-amt.neg{color:var(--danger);}

/* ── Section headers ── */
.sec-hdr{display:flex;justify-content:space-between;align-items:center;margin:24px 0 12px;}
.sec-title{font-size:16px;font-weight:700;color:var(--text);letter-spacing:-0.3px;}
.sec-link{font-size:11px;color:var(--ac);font-weight:700;cursor:pointer;}

/* ── Badges ── */
.badge{display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:20px;font-size:9px;font-weight:800;border:1px solid;}
.badge::before{content:'';width:4px;height:4px;border-radius:50%;background:currentColor;flex-shrink:0;}

/* ── Buttons ── */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:9px 16px;border-radius:12px;border:none;cursor:pointer;font-family:var(--font);font-size:13px;font-weight:700;transition:all .2s;}
.btn:hover{transform:translateY(-1px);} .btn:active{transform:scale(.97);}
.bng{background:var(--glass-bg);backdrop-filter:blur(8px);color:var(--text);border:1px solid var(--card-border);box-shadow:var(--shadow-card);}
.bng:hover{border-color:var(--ac-border);color:var(--ac);}
.bngf{background:linear-gradient(135deg,var(--ac),var(--ac2));color:#000;font-weight:800;box-shadow:0 4px 20px var(--ac-glow);}
.bngf:hover{box-shadow:0 6px 28px var(--ac-glow);}
.bgh{background:var(--surface2);color:var(--muted);border:1px solid var(--card-border);}
.bgh:hover{color:var(--text);}
.btn-danger{background:rgba(217,130,137,0.12);color:var(--danger);border:1px solid rgba(217,130,137,0.2);}
.ico-btn{width:32px;height:32px;border-radius:9px;background:var(--surface2);border:1px solid var(--card-border);color:var(--text2);display:flex;align-items:center;justify-content:center;cursor:pointer;transition:all .2s;flex-shrink:0;box-shadow:var(--shadow-card);}
.ico-btn:hover{color:var(--ac);border-color:var(--ac-border);}
.ico-btn.red:hover{color:var(--danger);border-color:rgba(217,130,137,0.3);}
.ico-btn.wa:hover{color:#ffffff;border-color:rgba(37,211,102,0.3);}

/* ── Modals ── */
.mov{position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:200;display:flex;align-items:flex-end;justify-content:center;padding:0;backdrop-filter:blur(14px);}
.mod{background:var(--glass-bg);backdrop-filter:blur(28px);-webkit-backdrop-filter:blur(28px);border:1px solid var(--card-border);border-top:1px solid rgba(255,255,255,0.12);border-radius:28px 28px 0 0;width:100%;max-width:640px;max-height:92vh;overflow-y:auto;padding:0 24px 40px;box-shadow:var(--shadow-float),0 0 60px var(--ac-glow);animation:slide-up .32s cubic-bezier(.32,1.2,.64,1);}
.mod::before{content:'';display:block;width:40px;height:4px;background:var(--muted2);border-radius:2px;margin:12px auto 20px;}
.mhd{display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;}
.mtitle{font-size:17px;font-weight:900;color:var(--text);display:flex;align-items:center;gap:8px;}
.mclose{width:30px;height:30px;border-radius:9px;background:var(--surface2);border:1px solid var(--card-border);color:var(--muted);font-size:16px;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:all .2s;}
.mclose:hover{color:var(--danger);border-color:rgba(217,130,137,0.3);}
.mft{display:flex;gap:10px;justify-content:flex-end;margin-top:16px;padding-top:12px;border-top:1px solid var(--muted2);}

/* ── Forms ── */
.fgrid{display:grid;grid-template-columns:1fr 1fr;gap:12px;}
.ffl{grid-column:1/-1;} .fg{display:flex;flex-direction:column;gap:5px;}
.flbl{font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.3px;}
.finp,.fsel,.fta{background:var(--surface2);border:1px solid var(--card-border);border-radius:12px;padding:10px 14px;color:var(--text);font-size:13px;font-family:var(--font);outline:none;transition:all .2s;width:100%;}
.finp:focus,.fsel:focus,.fta:focus{border-color:var(--ac-border);box-shadow:0 0 0 3px var(--ac-faint);}
.finp[readonly]{color:var(--muted);cursor:default;}
.fta{min-height:60px;resize:vertical;} .fsel option{background:var(--surface);}
.fck{display:flex;align-items:center;gap:8px;cursor:pointer;}
.fck input{accent-color:var(--ac);width:15px;height:15px;}
.fck label{font-size:12px;color:var(--text2);cursor:pointer;font-weight:500;}
.dur-btns{display:flex;gap:6px;}
.dur-btn{flex:1;padding:9px 5px;border-radius:10px;border:1px solid var(--card-border);background:var(--surface2);color:var(--muted);cursor:pointer;font-family:var(--font);font-size:12px;font-weight:700;transition:all .2s;text-align:center;}
.dur-btn.on{background:var(--ac-faint);color:var(--ac);border-color:var(--ac-border);}

/* ── Search ── */
.sb{background:var(--glass-bg);backdrop-filter:blur(8px);border:1px solid var(--card-border);border-radius:14px;padding:10px 14px;color:var(--text);font-size:13px;font-family:var(--font);outline:none;width:100%;transition:all .2s;box-shadow:var(--shadow-inner);}
.sb:focus{border-color:var(--ac-border);box-shadow:0 0 0 3px var(--ac-faint);}
.sb::placeholder{color:var(--muted);}
.sb-wrap{position:relative;margin-bottom:12px;}
.sb-ico{position:absolute;right:12px;top:50%;transform:translateY(-50%);pointer-events:none;}

/* ── Tabs ── */
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;}
.tab{padding:7px 14px;border-radius:10px;border:1px solid var(--card-border);background:var(--glass-bg);backdrop-filter:blur(8px);color:var(--muted);cursor:pointer;font-family:var(--font);font-size:11px;font-weight:700;transition:all .2s;box-shadow:var(--shadow-card);}
.tab.on{background:var(--ac);color:#000;border-color:var(--ac);box-shadow:0 4px 16px var(--ac-glow);}

/* ── Alerts ── */
.alr{display:flex;align-items:center;gap:9px;padding:10px 14px;border-radius:14px;margin-bottom:8px;font-size:11px;font-weight:700;border:1px solid;animation:fu .3s;}
.au{background:rgba(217,130,137,.06);border-color:rgba(217,130,137,.2);color:var(--danger);}
.aw{background:rgba(217,184,108,.06);border-color:rgba(217,184,108,.2);color:var(--warn);}

/* ── Clients ── */
.clic{background:var(--glass-bg);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid var(--card-border);border-radius:16px;padding:12px 14px;margin-bottom:var(--card-gap);display:flex;align-items:center;gap:12px;transition:all .25s;cursor:pointer;box-shadow:var(--shadow-card);}
.clic:hover{box-shadow:var(--shadow-float);border-color:var(--ac-border);transform:translateX(-2px);}
.cav{width:42px;height:42px;border-radius:50%;border:1px solid var(--card-border);display:flex;align-items:center;justify-content:center;background:var(--surface2);flex-shrink:0;font-size:16px;font-weight:900;color:#000;}
.clic-name{font-weight:700;font-size:14px;color:var(--text);}
.clic-sub{font-size:10px;color:var(--muted);margin-top:2px;font-weight:500;}

/* ── Confirm dialog ── */
.conf-ov{position:fixed;inset:0;z-index:600;background:rgba(0,0,0,.75);display:flex;align-items:center;justify-content:center;padding:20px;backdrop-filter:blur(12px);}
.conf-box{background:var(--glass-bg);backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);border:1px solid var(--card-border);border-radius:22px;padding:26px;max-width:320px;width:100%;text-align:center;box-shadow:var(--shadow-float);animation:spinIn .25s cubic-bezier(.4,0,.2,1);}

/* ── Global search ── */
.gsearch-wrap{position:fixed;inset:0;z-index:500;background:rgba(0,0,0,.88);backdrop-filter:blur(16px);display:flex;flex-direction:column;padding:20px 14px;}
.gsearch-inp{background:var(--glass-bg);backdrop-filter:blur(16px);border:1px solid var(--ac-border);border-radius:16px;padding:14px 16px;color:var(--text);font-size:15px;font-family:var(--font);outline:none;width:100%;box-shadow:0 0 30px var(--ac-glow);}
.gresult{background:var(--glass-bg);backdrop-filter:blur(12px);border:1px solid var(--card-border);border-radius:14px;padding:12px 14px;margin-bottom:7px;cursor:pointer;transition:all .2s;display:flex;align-items:center;gap:12px;box-shadow:var(--shadow-card);}
.gresult:hover{box-shadow:var(--shadow-float);border-color:var(--ac-border);}

/* ── Wallet ── */
.wallet-hero{background:linear-gradient(135deg,#0f1e3a 0%,#0a1428 50%,#060e1f 100%);border-radius:24px;padding:22px 20px 20px;margin:14px 0 16px;position:relative;overflow:hidden;box-shadow:0 20px 60px rgba(169,155,214,0.15),0 8px 24px rgba(0,0,0,0.5);border:1px solid rgba(169,155,214,0.15);}
.wallet-hero::before{content:'';position:absolute;top:-50px;right:-50px;width:180px;height:180px;background:radial-gradient(circle,rgba(169,155,214,0.15) 0%,transparent 70%);border-radius:50%;}
.wallet-tabs{display:flex;background:rgba(255,255,255,0.07);border-radius:12px;padding:3px;margin-bottom:18px;position:relative;z-index:1;border:1px solid rgba(255,255,255,0.1);}
.wallet-tab-btn{flex:1;padding:8px;border:none;border-radius:9px;cursor:pointer;font-family:var(--font);font-size:12px;font-weight:700;transition:all .2s;background:transparent;color:rgba(255,255,255,0.5);}
.wallet-tab-btn.on{background:rgba(169,155,214,0.2);color:#a99bd6;box-shadow:0 0 12px rgba(169,155,214,0.2);}
.wallet-balance-lbl{font-size:12px;color:rgba(255,255,255,0.5);font-weight:500;margin-bottom:4px;position:relative;z-index:1;}
.wallet-balance-amt{font-size:36px;font-weight:900;color:#fff;margin-bottom:16px;position:relative;z-index:1;line-height:1;}
.wallet-actions{display:flex;gap:10px;position:relative;z-index:1;}
.wa-btn{flex:1;padding:11px;border:none;border-radius:14px;cursor:pointer;font-family:var(--font);font-size:12px;font-weight:800;display:flex;align-items:center;justify-content:center;gap:7px;transition:all .2s;}
.wa-btn.income-btn{background:rgba(143,217,174,0.18);color:var(--ac);border:1px solid rgba(143,217,174,0.3);}
.wa-btn.expense-btn{background:rgba(217,130,137,0.15);color:#d98289;border:1px solid rgba(217,130,137,0.25);box-shadow:0 4px 12px rgba(217,130,137,0.15);}
.wa-btn.savings-btn{background:rgba(169,155,214,0.15);color:#a99bd6;border:1px solid rgba(169,155,214,0.25);}
.wa-btn:hover{transform:translateY(-1px);} .wa-btn:active{transform:scale(.97);}
.wallet-tx-card{background:var(--glass-bg);backdrop-filter:blur(12px);border:1px solid var(--card-border);border-radius:16px;padding:13px 14px;margin-bottom:8px;display:flex;align-items:center;gap:12px;box-shadow:var(--shadow-card);transition:all .2s;animation:fu .3s;}
.wallet-tx-card:hover{transform:translateY(-1px);box-shadow:var(--shadow-float);}
.wtx-icon{width:44px;height:44px;border-radius:14px;display:flex;align-items:center;justify-content:center;flex-shrink:0;}
.wtx-icon.green{background:rgba(143,217,174,0.12);box-shadow:0 4px 12px rgba(143,217,174,0.15);}
.wtx-icon.red{background:rgba(217,130,137,0.12);box-shadow:0 4px 12px rgba(217,130,137,0.12);}
.wtx-icon.purple{background:rgba(169,155,214,0.12);box-shadow:0 4px 12px rgba(169,155,214,0.12);}
.wtx-name{font-size:13px;font-weight:700;color:var(--text);}
.wtx-sub{font-size:10px;color:var(--muted);margin-top:2px;}
.wtx-amt{font-size:14px;font-weight:800;} .wtx-amt.pos{color:var(--ac);} .wtx-amt.neg{color:var(--danger);} .wtx-amt.purple{color:#a99bd6;}

/* ── Typography ── */
.pt{font-size:22px;font-weight:900;color:var(--text);margin-bottom:2px;}
.ps{font-size:12px;color:var(--muted);}
.screen-title-wrap{display:inline-flex;align-items:center;position:relative;margin-bottom:2px;}
.screen-title-glow{position:absolute;inset:-8px -16px;background:linear-gradient(135deg,rgba(143,217,174,0.22),rgba(111,191,147,0.08));border-radius:14px;filter:blur(10px);z-index:0;pointer-events:none;}
.pt{font-size:28px;font-weight:700;letter-spacing:-0.5px;color:var(--text);margin-bottom:2px;position:relative;z-index:1;}
.sh{font-size:11px;font-weight:600;color:var(--muted);letter-spacing:1.5px;text-transform:uppercase;margin:24px 0 10px;}
.lmark{width:36px;height:36px;border-radius:10px;background:linear-gradient(135deg,var(--ac),var(--ac2));display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:900;color:#000;box-shadow:0 4px 14px var(--ac-glow);}

/* ── Misc UI ── */
.ptr-indicator{display:flex;justify-content:center;align-items:center;padding:8px 0;color:var(--ac);font-size:12px;font-weight:700;gap:8px;transition:all .2s;}
.unpaid-banner{background:rgba(217,130,137,0.1);border:1px solid rgba(217,130,137,0.25);border-radius:16px;padding:12px 14px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;box-shadow:0 4px 16px rgba(217,130,137,0.12);}
.today-task{background:var(--glass-bg);backdrop-filter:blur(8px);border:1px solid var(--card-border);border-radius:14px;padding:10px 12px;margin-bottom:6px;display:flex;gap:10px;align-items:center;box-shadow:var(--shadow-card);}
.countdown-box{background:#rgba(217,184,108,0.08);border:1px solid #rgba(217,184,108,0.2);border-radius:14px;padding:11px 14px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;box-shadow:0 4px 16px #rgba(217,184,108,0.1);}
.unpaid-row{background:var(--glass-bg);backdrop-filter:blur(8px);border:1px solid var(--card-border);border-radius:14px;padding:11px 14px;margin-bottom:7px;display:flex;justify-content:space-between;align-items:center;box-shadow:var(--shadow-card);animation:fu .3s;}

/* ── Selection mode ── */
.selection-banner{position:sticky;top:0;z-index:40;background:var(--ac);color:#000;padding:10px 14px;display:flex;justify-content:space-between;align-items:center;border-radius:14px;margin-bottom:10px;font-weight:800;font-size:13px;animation:fu-fast .2s;}
.selection-checkbox{width:20px;height:20px;border-radius:6px;border:2px solid var(--ac);background:transparent;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:all .2s;flex-shrink:0;}
.selection-checkbox.checked{background:var(--ac);}

/* ── Settings ── */
.settings-row{display:flex;align-items:center;justify-content:space-between;padding:13px 0;border-bottom:1px solid var(--muted2);}
.settings-row:last-child{border-bottom:none;}
.settings-lbl{font-size:13px;font-weight:600;color:var(--text);}
.settings-sub{font-size:10px;color:var(--muted);margin-top:2px;}
.toggle{width:42px;height:24px;border-radius:12px;background:var(--muted2);border:none;cursor:pointer;position:relative;transition:background .2s;flex-shrink:0;}
.toggle.on{background:var(--ac);box-shadow:0 2px 10px var(--ac-glow);}
.toggle::after{content:'';position:absolute;width:18px;height:18px;border-radius:9px;background:#fff;top:3px;right:3px;transition:transform .2s cubic-bezier(.34,1.56,.64,1);box-shadow:0 2px 4px rgba(0,0,0,0.2);}
.toggle.on::after{transform:translateX(-18px);}

/* ── Cash flow projection ── */
.cashflow-card{border-radius:16px;padding:14px;margin-bottom:8px;border:1px solid;display:flex;justify-content:space-between;align-items:center;}
.cashflow-30{background:rgba(143,217,174,0.06);border-color:rgba(143,217,174,0.2);box-shadow:0 4px 16px rgba(143,217,174,0.08);}
.cashflow-60{background:rgba(134,188,214,0.06);border-color:rgba(134,188,214,0.2);box-shadow:0 4px 16px rgba(134,188,214,0.08);}
.cashflow-90{background:rgba(169,155,214,0.06);border-color:rgba(169,155,214,0.2);box-shadow:0 4px 16px rgba(169,155,214,0.08);}

/* ── Status history timeline ── */
.timeline-dot{width:10px;height:10px;border-radius:50%;flex-shrink:0;}
.timeline-line{width:2px;background:var(--muted2);flex:1;min-height:16px;margin:2px auto;}

/* ── Client swipe carousel ── */
.client-carousel{overflow:hidden;position:relative;}
.client-carousel-inner{display:flex;transition:transform .35s cubic-bezier(.4,0,.2,1);}
.client-slide{flex-shrink:0;width:100%;}

/* ── Stagger ── */
.stagger-item{animation:stagger-in .4s cubic-bezier(.4,0,.2,1) both;}
/* ── Ideas ── */
.idea-card{background:var(--glass-bg);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid var(--card-border);border-radius:16px;margin-bottom:10px;overflow:hidden;position:relative;transition:border-color .25s,box-shadow .25s;box-shadow:var(--shadow-card);animation:stagger-in .4s cubic-bezier(.4,0,.2,1) both;}
.idea-card.open{border-color:var(--ac-border);}
.idea-card.done{border-color:rgba(143,217,174,0.35);box-shadow:0 6px 24px rgba(143,217,174,0.14),0 0 18px rgba(143,217,174,0.08);}
.idea-head{display:flex;align-items:center;gap:11px;padding:13px 14px;cursor:pointer;}
.idea-num{width:34px;height:34px;border-radius:10px;border:1px solid;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:900;flex-shrink:0;}
.idea-title{font-size:13px;font-weight:700;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.idea-sub{font-size:10px;color:var(--muted);margin-top:2px;font-weight:500;}
.idea-body{border-top:1px solid var(--muted2);padding:12px 14px 14px;animation:expandCard .32s cubic-bezier(.34,1.2,.64,1) both;}
.idea-script{min-height:140px;line-height:1.9;font-size:13px;}
.idea-done-btn{flex:1;display:flex;align-items:center;justify-content:center;gap:7px;padding:11px 14px;border-radius:12px;border:1px solid rgba(143,217,174,0.5);background:linear-gradient(135deg,#ffffff,##ffffff);color:#000;font-family:var(--font);font-size:13px;font-weight:800;cursor:pointer;transition:all .2s;box-shadow:0 0 18px rgba(143,217,174,0.45),0 4px 18px rgba(111,191,147,0.35);}
.idea-done-btn:hover{transform:translateY(-1px);box-shadow:0 0 26px rgba(143,217,174,0.6),0 6px 24px rgba(111,191,147,0.45);}
.idea-done-btn:active{transform:scale(.97);}
.idea-done-btn.undo{background:rgba(143,217,174,0.08);color:var(--ac);box-shadow:0 0 12px rgba(143,217,174,0.15);}
.idea-done-btn:disabled{opacity:.4;cursor:not-allowed;box-shadow:none;transform:none;}
.idea-stat{background:var(--surface2);border:1px solid var(--card-border);border-radius:12px;padding:9px 6px;text-align:center;}
.idea-stat-v{font-size:17px;font-weight:900;font-variant-numeric:tabular-nums;}
.idea-stat-l{font-size:9px;color:var(--muted);font-weight:700;margin-top:2px;}
/* ── Fixes + Responsive layout ── */
html,body{overscroll-behavior-y:none;-webkit-text-size-adjust:100%;}
body{display:block !important;place-items:unset !important;margin:0 !important;min-width:0 !important;}
#root{width:100% !important;max-width:none !important;margin:0 !important;padding:0 !important;text-align:initial !important;}
.app{width:100%;}
*{touch-action:manipulation;}
.screen{scroll-snap-type:none !important;overscroll-behavior-y:contain;-webkit-overflow-scrolling:touch;}
.ptr-indicator{position:fixed;top:72px;left:0;right:0;z-index:60;pointer-events:none;width:fit-content;margin:0 auto;padding:6px 14px;background:var(--glass-bg);border:1px solid var(--card-border);border-radius:20px;}

/* منع الزوم التلقائي عند الكتابة في التلفون */
@media (max-width:900px), (pointer:coarse){
  .finp,.fsel,.fta,.sb,.gsearch-inp{font-size:16px !important;}
}

/* تابلت */
@media (min-width:600px) and (max-width:1023px){
  .screen{padding-left:max(14px,calc((100% - 720px)/2));padding-right:max(14px,calc((100% - 720px)/2));}
}

/* كمبيوتر: قائمة جانبية + محتوى واسع */
@media (min-width:1024px){
  .app{padding-right:230px;}
  .topbar{margin:0;}
  .screen{padding-bottom:40px;padding-left:max(40px,calc((100% - 1100px)/2));padding-right:max(40px,calc((100% - 1100px)/2));}
  .bnav{top:0;bottom:0;left:auto;right:0;width:230px;flex-direction:column;align-items:stretch;justify-content:flex-start;gap:6px;padding:90px 14px 20px;border-top:none;border-left:1px solid var(--card-border);box-shadow:-8px 0 32px rgba(0,0,0,0.12);}
  .bni{flex:none;flex-direction:row;justify-content:flex-start;gap:12px;padding:12px 14px;border-radius:14px;}
  .bni.on{background:var(--ac-faint);box-shadow:inset 0 0 0 1px var(--ac-border);}
  .bni-lbl{font-size:13px;}
  .bni-fab{width:36px;height:36px;border-radius:11px;margin-bottom:0;}
  .stat-grid{grid-template-columns:repeat(4,1fr);}
  .mov{align-items:center;padding:20px;}
  .mod{border-radius:28px;max-height:88vh;padding-top:24px;}
  .mod::before{display:none;}
  .gsearch-wrap{padding:40px max(14px,calc((100% - 640px)/2));}
}
.idea-go-btn{width:100%;display:flex;align-items:center;justify-content:center;gap:8px;padding:11px 14px;margin-bottom:10px;border-radius:12px;border:1px solid rgba(217,184,108,0.45);background:linear-gradient(135deg,rgba(217,184,108,0.16),rgba(217,184,108,0.06));color:#d9b86c;font-family:var(--font);font-size:13px;font-weight:800;cursor:pointer;transition:all .2s;box-shadow:0 0 16px rgba(217,184,108,0.18);}
.idea-go-btn:hover{transform:translateY(-1px);box-shadow:0 0 24px rgba(217,184,108,0.32);}
.idea-go-btn:active{transform:scale(.97);}
/* ── Premium polish ── */
:root{
  --bg:#f3f4f8;--surface:#ffffff;--surface2:#f0f2f6;--surface3:#e6e9f0;
  --text:#0f1722;--text2:#566074;--muted:#8a93a6;--muted2:#e6e9f0;
  --line:rgba(15,23,34,0.08);--card-border:rgba(15,23,34,0.07);
  --ac:#0fbf7a;--ac2:#0aa56a;--ac-glow:rgba(15,191,122,0.22);--ac-faint:rgba(15,191,122,0.09);--ac-border:rgba(15,191,122,0.32);
  --glass-bg:rgba(255,255,255,0.88);--nav-bg:rgba(255,255,255,0.88);
  --shadow-card:0 1px 2px rgba(15,23,34,0.04),0 4px 14px rgba(15,23,34,0.05);
  --shadow-float:0 10px 30px rgba(15,23,34,0.10),0 2px 6px rgba(15,23,34,0.05);
  --ease:cubic-bezier(.22,1,.36,1);
}
[data-theme="dark"]{
  --bg:#0b0d12;--surface:#12151c;--surface2:#171b24;--surface3:#1e232e;
  --text:#eef0f6;--text2:#a3abbd;--muted:#6f788c;--muted2:#232835;
  --line:rgba(255,255,255,0.07);--card-border:rgba(255,255,255,0.07);
  --ac:#3be8a5;--ac2:#22cf8c;--ac-glow:rgba(59,232,165,0.22);--ac-faint:rgba(59,232,165,0.08);--ac-border:rgba(59,232,165,0.30);
  --glass-bg:rgba(18,21,28,0.92);--nav-bg:rgba(14,16,22,0.88);
  --shadow-card:0 1px 0 rgba(255,255,255,0.03) inset,0 6px 18px rgba(0,0,0,0.28);
  --shadow-float:0 16px 40px rgba(0,0,0,0.5);
}

/* خلفية فيها عمق خفيف */
.app{background:radial-gradient(900px 420px at 85% -8%,var(--ac-faint),transparent 65%),var(--bg);}

/* بطاقات نظيفة بدون توهج ملوّن */
.card,.stat-card,.tx-card,.clic,.wallet-tx-card,.today-task,.unpaid-row,.cc{
  background:var(--surface) !important;
  border-top-color:var(--line) !important;border-bottom-color:var(--line) !important;border-left-color:var(--line) !important;
  box-shadow:var(--shadow-card) !important;
  backdrop-filter:none !important;-webkit-backdrop-filter:none !important;
}
.clic{border-right-color:var(--line) !important;}
.cc{border-right-color:var(--line) !important;}
.cc>div[style*="width: 3px"],.idea-card>div[style*="width: 3px"]{box-shadow:none !important;opacity:.9;}
.idea-card{background:var(--surface);backdrop-filter:none;-webkit-backdrop-filter:none;border-color:var(--line);}
.idea-card.done{border-color:var(--ac-border);box-shadow:var(--shadow-card);}
.idea-card.open{border-color:var(--ac-border);}
.gresult,.tab,.sb{backdrop-filter:none;-webkit-backdrop-filter:none;}
.sb{background:var(--surface);box-shadow:none;}

/* الرفع عند المرور بالماوس فقط */
@media (hover:hover){
  .tx-card:hover,.clic:hover,.stat-card:hover{transform:translateY(-2px);box-shadow:var(--shadow-float) !important;}
}
@media (hover:none){
  .btn:hover,.tx-card:hover,.clic:hover,.stat-card:hover,.qa-btn:hover,.idea-done-btn:hover,.idea-go-btn:hover{transform:none;}
}

/* الهيرو: هادي وفخم */
.hero-card{background:linear-gradient(160deg,#151b28 0%,#0d111a 100%);border:1px solid rgba(255,255,255,0.07);}
.hero-card-shadow{box-shadow:0 18px 44px rgba(0,0,0,0.35);}
.hero-card::before{animation:none;background:radial-gradient(600px 220px at 85% 0%,rgba(59,232,165,0.16),transparent 70%);background-size:auto;}
.hero-card::after{display:none;}
.hero-dots{opacity:.05;}
.hero-amount{background:none;-webkit-text-fill-color:#fff;color:#fff;animation:none;font-weight:700;letter-spacing:-1px;}
.qa-btn{background:rgba(255,255,255,0.06);border-color:rgba(255,255,255,0.09);}

/* الخطوط */
.screen-title-glow{display:none;}
.clic-name,.tx-name,.cc-compact-name{font-weight:600;}
.tx-sub,.clic-sub,.cc-compact-sub,.ps{font-size:11px;}
.stat-lbl{font-size:11px;font-weight:500;}
.stat-val{font-weight:700;}
.sec-title{font-size:15px;font-weight:600;}

/* الأزرار والتبويبات */
.btn{font-weight:600;transition:transform .2s var(--ease),box-shadow .2s var(--ease),background .2s,border-color .2s,color .2s;}
.bngf{background:linear-gradient(180deg,var(--ac),var(--ac2));color:#04140d;font-weight:700;box-shadow:0 1px 0 rgba(255,255,255,0.28) inset,0 8px 20px var(--ac-glow);}
.bngf:hover{box-shadow:0 1px 0 rgba(255,255,255,0.28) inset,0 10px 26px var(--ac-glow);}
.btn:active,.bni:active,.tx-card:active,.clic:active,.qa-btn:active{transform:scale(.97);}
.tab{font-weight:600;box-shadow:none;}
.tab.on{color:#04140d;box-shadow:0 6px 16px var(--ac-glow);}

/* الخانات */
.finp,.fsel,.fta{background:var(--surface2);border-color:var(--line);}
.finp:focus,.fsel:focus,.fta:focus,.sb:focus{border-color:var(--ac);box-shadow:0 0 0 3px var(--ac-faint);}

/* النوافذ */
.mov{background:rgba(5,7,11,.6);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);}
.mod,.conf-box{background:var(--surface);border-color:var(--line);box-shadow:var(--shadow-float);backdrop-filter:none;-webkit-backdrop-filter:none;}

/* الشريط السفلي */
.bni-lbl{font-size:10px;font-weight:600;}
.bni.on{background:var(--ac-faint);}
.bni.on .bni-lbl{animation:none;text-shadow:none;}
.bni-fab{box-shadow:0 6px 18px var(--ac-glow);}
.bni-fab:hover{box-shadow:0 8px 22px var(--ac-glow);}
@media (max-width:1023px){
  .bnav{left:12px;right:12px;bottom:max(10px,env(safe-area-inset-bottom));border:1px solid var(--line);border-radius:24px;padding:6px 8px;box-shadow:var(--shadow-float);}
  .screen{padding-bottom:120px;}
}

/* أنيميشن أنعم وأسرع */
@keyframes stagger-in{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@keyframes slide-up{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
.stagger-item{animation-duration:.5s;animation-timing-function:var(--ease);}
.mod{animation-duration:.4s;animation-timing-function:var(--ease);}
@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:.01ms !important;animation-iteration-count:1 !important;transition-duration:.01ms !important;}
}
/* ── Responsive ── */
@media(max-width:500px){.fgrid{grid-template-columns:1fr}.ffl{grid-column:1}.pgrid{grid-template-columns:1fr}}
/* ═══════ Glass Brown Minimal ═══════ */
:root,[data-theme="dark"],[data-theme="light"]{
  --bg:#120c09;--surface:rgba(255,255,255,0.04);--surface2:rgba(255,255,255,0.06);--surface3:rgba(255,255,255,0.09);
  --text:#f5efe9;--text2:rgba(245,239,233,0.70);--muted:rgba(245,239,233,0.45);--muted2:rgba(255,255,255,0.06);
  --line:rgba(255,255,255,0.05);--card-border:rgba(255,255,255,0.05);
  --ac:#ffffff;--ac2:#86c79f;--ac-glow:rgba(255,255,255,0.12);--ac-faint:rgba(255,255,255,0.09);--ac-border:rgba(255,255,255,0.22);
  --danger:#e0908f;--warn:#dcc08a;
  --glass-bg:rgba(255,255,255,0.035);--nav-bg:rgba(40,27,20,0.55);
  --shadow-card:none;--shadow-float:0 20px 50px rgba(0,0,0,0.5);--shadow-inner:none;
  --skel-bg:linear-gradient(90deg,rgba(255,255,255,0.04) 25%,rgba(255,255,255,0.09) 50%,rgba(255,255,255,0.04) 75%);
}
html,body,input,select,textarea,button{font-family:var(--font) !important;color-scheme:dark;}
html,body{background:#120c09;}
.app{background:linear-gradient(180deg,#563520 0%,#2e1d13 32%,#150e0a 62%,#0c0806 100%) fixed !important;}

.topbar{background:transparent !important;backdrop-filter:none !important;-webkit-backdrop-filter:none !important;border-bottom:none !important;}
.tb-btn{width:40px;height:40px;border-radius:50%;background:rgba(255,255,255,0.06) !important;border:1px solid rgba(255,255,255,0.07) !important;box-shadow:none;}
.app svg{stroke:rgba(255,255,255,0.92);}
.app svg[stroke="none"]{stroke:none;}

.pt{font-size:26px;font-weight:500;letter-spacing:0;color:#fff;}
.ps,.sh,.stat-lbl,.tx-sub,.clic-sub,.cc-compact-sub,.flbl{color:var(--muted);}
.sh{text-transform:none;letter-spacing:0;font-size:13px;font-weight:500;}
.sec-title,.mtitle{font-weight:500;letter-spacing:0;color:#fff;}
.screen-title-glow{display:none;}

.hero-card,.hero-card-shadow{background:transparent !important;border:none !important;box-shadow:none !important;padding:10px 4px 6px;text-align:center;}
.hero-card::before,.hero-card::after,.hero-dots{display:none !important;}
.hero-lbl,.hero-greeting{color:var(--text2);}
.hero-amount{-webkit-text-fill-color:#fff;color:#fff;background:none;font-size:46px;font-weight:200;letter-spacing:-1px;animation:none;}
.hero-amount span{-webkit-text-fill-color:rgba(255,255,255,0.4) !important;color:rgba(255,255,255,0.4) !important;}
.hero-change{color:var(--ac);justify-content:center;}

.qa-btn{flex-direction:row;justify-content:center;gap:10px;border-radius:999px;padding:13px 14px !important;background:rgba(255,255,255,0.05) !important;border:1px solid rgba(255,255,255,0.07) !important;backdrop-filter:blur(14px);}
.qa-lbl{color:#fff;font-weight:500;font-size:12px !important;}

.card,.stat-card,.tx-card,.clic,.wallet-tx-card,.today-task,.unpaid-row,.cc,.idea-card,.cashflow-card,.gresult{
  background:rgba(255,255,255,0.035) !important;
  border:1px solid rgba(255,255,255,0.05) !important;
  border-radius:26px !important;
  box-shadow:none !important;
  backdrop-filter:blur(24px) !important;-webkit-backdrop-filter:blur(24px) !important;
}
.pitem,.amt-box,.idea-stat,.psec,.vpsec{background:rgba(255,255,255,0.03) !important;border:1px solid rgba(255,255,255,0.04) !important;border-radius:18px !important;box-shadow:none !important;}
.tx-card,.clic{border-right:1px solid rgba(255,255,255,0.05) !important;}
.cc>div[style*="width: 3px"],.idea-card>div[style*="width: 3px"]{display:none !important;}
.days-watermark,.urgent-ring{display:none;}

.tx-icon,.cc-compact-icon,.wtx-icon,.idea-num,.qa-icon{background:rgba(255,255,255,0.06) !important;border:none !important;box-shadow:none !important;border-radius:50% !important;}

.countdown-box{background:linear-gradient(270deg,rgba(255,255,255,0.10),rgba(255,255,255,0.02)) !important;border:1px solid rgba(255,255,255,0.14) !important;border-radius:24px !important;box-shadow:none !important;}
.unpaid-banner,.au{background:linear-gradient(270deg,rgba(224,144,143,0.09),rgba(255,255,255,0.02)) !important;border:1px solid rgba(224,144,143,0.14) !important;border-radius:24px !important;box-shadow:none !important;}
.aw{background:linear-gradient(270deg,rgba(220,192,138,0.09),rgba(255,255,255,0.02)) !important;border:1px solid rgba(220,192,138,0.14) !important;border-radius:24px !important;box-shadow:none !important;}
.cashflow-30,.cashflow-60,.cashflow-90{background:rgba(255,255,255,0.04) !important;border-color:rgba(255,255,255,0.06) !important;box-shadow:none !important;}

.badge{border-color:transparent !important;box-shadow:none !important;background:rgba(255,255,255,0.06) !important;font-weight:500;}

.btn{border-radius:999px;font-weight:500;box-shadow:none;}
.bng,.bgh,.wa-btn{background:rgba(255,255,255,0.05) !important;color:#fff !important;border:1px solid rgba(255,255,255,0.07) !important;box-shadow:none !important;}
.bngf,.idea-done-btn,.idea-go-btn{background:rgba(255,255,255,0.09) !important;color:var(--ac) !important;border:1px solid rgba(255,255,255,0.18) !important;box-shadow:none !important;}
.bngf svg,.idea-done-btn svg,.idea-go-btn svg{stroke:var(--ac) !important;}
.btn-danger{background:rgba(224,144,143,0.10) !important;color:var(--danger) !important;border:1px solid rgba(224,144,143,0.20) !important;}
.btn-danger svg,.ico-btn.red svg{stroke:var(--danger) !important;}
.ico-btn.wa svg{stroke:var(--ac) !important;}
.ico-btn,.mclose{width:34px;height:34px;border-radius:50%;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.07);box-shadow:none;color:#fff;}

.tab{border-radius:999px;background:rgba(255,255,255,0.05) !important;border:1px solid rgba(255,255,255,0.07) !important;color:var(--text2);box-shadow:none;font-weight:500;}
.tab.on,.dur-btn.on,.wallet-tab-btn.on{background:rgba(255,255,255,0.11) !important;color:#fff;border-color:rgba(255,255,255,0.12) !important;box-shadow:none;}
.dur-btn{border-radius:999px;background:rgba(255,255,255,0.05);border-color:rgba(255,255,255,0.07);color:var(--text2);}

.finp,.fsel,.fta,.sb,.gsearch-inp{background:rgba(255,255,255,0.04) !important;border:1px solid rgba(255,255,255,0.06) !important;border-radius:16px;color:#fff;box-shadow:none;}
.finp:focus,.fsel:focus,.fta:focus,.sb:focus{border-color:rgba(255,255,255,0.25) !important;box-shadow:none !important;}
.finp::placeholder,.sb::placeholder,.fta::placeholder{color:var(--muted);}
.fsel option{background:#2a1c14;color:#fff;}

.mov{background:rgba(8,5,3,0.65);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);}
.mod,.conf-box{background:linear-gradient(180deg,#2e1d13,#15100c) !important;border:1px solid rgba(255,255,255,0.06);box-shadow:var(--shadow-float);backdrop-filter:none;border-radius:30px 30px 0 0;}
.conf-box{border-radius:26px;}
.gsearch-wrap{background:rgba(10,6,4,0.9);}

.bnav{background:rgba(40,27,20,0.55) !important;border:1px solid rgba(255,255,255,0.06) !important;border-radius:32px !important;box-shadow:0 14px 40px rgba(0,0,0,0.5) !important;backdrop-filter:blur(30px) !important;-webkit-backdrop-filter:blur(30px) !important;}
.bni{border-radius:24px;}
.bni-lbl{color:var(--muted);font-weight:500;font-size:10px;}
.bni.on{background:rgba(255,255,255,0.08);box-shadow:none;}
.bni.on .bni-lbl{color:#fff;animation:none;text-shadow:none;}
.bni svg{stroke:rgba(255,255,255,0.45) !important;}
.bni.on svg{stroke:#fff !important;}
.bni-fab{width:46px;height:46px;border-radius:50%;background:rgba(255,255,255,0.09) !important;border:1px solid rgba(255,255,255,0.10);box-shadow:none !important;}
.bni-fab svg{stroke:#fff !important;}

.wallet-hero{background:transparent !important;border:none !important;box-shadow:none !important;text-align:center;}
.wallet-hero::before{display:none;}
.wallet-balance-amt{color:#fff;font-weight:200;font-size:44px;}
.wallet-balance-lbl{color:var(--text2);}
.wallet-tabs{background:rgba(255,255,255,0.05);border-color:rgba(255,255,255,0.07);border-radius:999px;}
.wallet-tab-btn{border-radius:999px;color:var(--muted);}

.pfill,.vpfill{background:var(--ac);box-shadow:none;}
.pbar,.vpbar{background:rgba(255,255,255,0.08);}
.toggle{background:rgba(255,255,255,0.12);}
.toggle.on{background:var(--ac);box-shadow:none;}
.screen{padding-bottom:120px;}
/* ═══════ Mono White + Glow + Bounce ═══════ */
:root,[data-theme="dark"],[data-theme="light"]{
  --ac:rgba(255,255,255,0.92);--ac2:#fff;
  --ac-glow:rgba(255,255,255,0.18);--ac-faint:rgba(255,255,255,0.07);--ac-border:rgba(255,255,255,0.22);
}
html,body,body *{font-family:var(--font) !important;}

/* الخلفية: رمادي فاتح ينزل لأسود + نيون خفيف جداً */
html,body{background:#050505;}
.app{background:
  radial-gradient(700px 360px at 85% -5%,rgba(255,255,255,0.10),transparent 70%),
  radial-gradient(500px 300px at 10% 30%,rgba(140,170,255,0.045),transparent 70%),
  linear-gradient(180deg,#4a4a4d 0%,#262628 28%,#101011 60%,#050505 100%) fixed !important;}

/* كل شي أخضر/أزرق/بنفسجي يصير أبيض */
.bngf,.idea-done-btn,.idea-go-btn{color:#fff !important;background:rgba(255,255,255,0.08) !important;border:1px solid rgba(255,255,255,0.18) !important;}
.bngf svg,.idea-done-btn svg,.idea-go-btn svg,.ico-btn.wa svg{stroke:#fff !important;}
.hero-change,.amt-val,.stat-val.ac,.tx-amt.pos{color:rgba(255,255,255,0.92) !important;}
.countdown-box{background:rgba(255,255,255,0.04) !important;border:1px solid rgba(255,255,255,0.08) !important;}
.pfill,.vpfill{background:rgba(255,255,255,0.85) !important;}
.toggle.on{background:rgba(255,255,255,0.5) !important;}

/* الأيقونات والعناوين: أكبر + glow أبيض */
.app svg{stroke:#fff;filter:drop-shadow(0 0 3px rgba(255,255,255,0.35));}
.bni svg{width:26px !important;height:26px !important;stroke:rgba(255,255,255,0.6) !important;}
.bni.on svg{stroke:#fff !important;filter:drop-shadow(0 0 6px rgba(255,255,255,0.7));}
.bni-lbl{font-size:12px !important;color:rgba(255,255,255,0.6);}
.bni.on .bni-lbl{color:#fff;text-shadow:0 0 8px rgba(255,255,255,0.5) !important;}
.bni{padding:9px 6px;}
.pt{font-size:34px !important;font-weight:700;text-shadow:0 0 14px rgba(255,255,255,0.35);}
.sec-title,.mtitle{font-size:19px !important;text-shadow:0 0 10px rgba(255,255,255,0.25);}
.hero-amount{text-shadow:0 0 22px rgba(255,255,255,0.25);}

/* زر العقود زي باقي الأيقونات بدون دائرة */
.bni-fab{width:auto !important;height:auto !important;background:transparent !important;border:none !important;box-shadow:none !important;border-radius:0 !important;margin-bottom:0 !important;}

/* دوائر وأيقونات الكروت: رمادي أبيض */
.tx-icon,.cc-compact-icon,.wtx-icon,.idea-num{color:#fff !important;}

/* الاختيار المحدد يضوي */
.dur-btn.on,.tab.on,.wallet-tab-btn.on,.bni.on{background:rgba(255,255,255,0.14) !important;border-color:rgba(255,255,255,0.45) !important;color:#fff !important;box-shadow:0 0 14px rgba(255,255,255,0.28),inset 0 0 8px rgba(255,255,255,0.08) !important;}

/* باونس خفيف لأي شي يجي عليه الماوس */
.btn,.tab,.dur-btn,.bni,.tb-btn,.ico-btn,.qa-btn,.card,.stat-card,.tx-card,.clic,.cc,.idea-card,.pitem,.wallet-tx-card,.gresult,.settings-row,.mclose,.toggle{transition:transform .35s cubic-bezier(.22,1,.36,1),background .35s,border-color .35s,box-shadow .35s !important;}
.card:hover,.stat-card:hover,.tx-card:hover,.clic:hover,.cc:hover,.idea-card:hover,.wallet-tx-card:hover,.gresult:hover{transform:translateY(-2px) scale(1.008);}
.bni:hover{transform:scale(1.06);}
.bni svg,.tb-btn svg,.ico-btn svg,.qa-btn svg,.btn svg{transition:transform .35s cubic-bezier(.22,1,.36,1),filter .35s;}
.bni:hover svg,.tb-btn:hover svg,.ico-btn:hover svg,.qa-btn:hover svg,.btn:hover svg{transform:scale(1.15);filter:drop-shadow(0 0 7px rgba(255,255,255,0.6));}

/* التنبيهات: صغيرة وكومباكت */
.alr{padding:6px 12px !important;font-size:10.5px !important;border-radius:999px !important;margin-bottom:5px !important;background:rgba(255,255,255,0.04) !important;border:1px solid rgba(255,255,255,0.08) !important;box-shadow:none !important;gap:7px;}
.alr.au{color:#e0908f !important;border-color:rgba(224,144,143,0.25) !important;}
.alr.aw{color:#dcc08a !important;border-color:rgba(220,192,138,0.25) !important;}
.alr svg{width:12px !important;height:12px !important;}
.countdown-box{padding:8px 12px !important;border-radius:18px !important;}
.countdown-box>div:first-child>div:first-child{width:30px !important;height:30px !important;}

/* لوقو */
.logo-img{height:44px;width:auto;background:#fff;border-radius:12px;padding:4px 10px;display:block;object-fit:contain;box-shadow:0 0 18px rgba(255,255,255,0.18);}
.btn,.tab,.dur-btn,.bni,.tb-btn,.ico-btn,.qa-btn,.card,.stat-card,.tx-card,.clic,.cc,.idea-card,.pitem,.wallet-tx-card,.gresult,.mclose,.toggle{animation:none !important;transition:transform .3s ease,background .3s ease,border-color .3s ease !important;}
.btn:hover,.tab:hover,.dur-btn:hover,.bni:hover,.tb-btn:hover,.ico-btn:hover,.qa-btn:hover,.mclose:hover{animation:none !important;transform:scale(1.025);}
.card:hover,.stat-card:hover,.tx-card:hover,.clic:hover,.cc:hover,.idea-card:hover,.pitem:hover,.wallet-tx-card:hover,.gresult:hover{animation:none !important;transform:scale(1.008);}
.bni svg,.tb-btn svg,.ico-btn svg,.qa-btn svg,.btn svg{transition:transform .3s ease !important;}
.bni:hover svg,.tb-btn:hover svg,.ico-btn:hover svg,.qa-btn:hover svg,.btn:hover svg{transform:scale(1.06);filter:none;}
.bnav{background:rgba(30,30,32,0.6) !important;}
.mod,.conf-box{background:linear-gradient(180deg,#232325,#101011) !important;}
.fsel option{background:#1c1c1e !important;}
.gsearch-wrap{background:rgba(5,5,5,0.92) !important;}
.mov{background:rgba(0,0,0,0.65) !important;}
.finp,.fsel,.fta,.sb,.gsearch-inp{background:rgba(255,255,255,0.05) !important;}
.amt-val,.cc-compact-amt,.tx-amt,.tx-amt.pos,.wtx-amt.pos,.stat-val,.stat-val.ac,.stat-val.sm{color:#fff !important;}
.cc-compact-amt,.amt-val{text-shadow:0 0 8px rgba(255,255,255,0.25);}
/* ═══════ Soft Gradient Cards (Transfer Wise style) ═══════ */

/* أحمر: تنبيهات متأخرة / غير مدفوع */
.alr.au,.unpaid-banner,.au{
  background:linear-gradient(270deg,rgba(224,144,143,0.26) 0%,rgba(224,144,143,0.08) 38%,rgba(255,255,255,0.025) 75%) !important;
  border:1px solid rgba(224,144,143,0.20) !important;
  color:#f0aaa9 !important;
}

/* أصفر: تنبيهات قريبة */
.alr.aw,.aw{
  background:linear-gradient(270deg,rgba(220,192,138,0.26) 0%,rgba(220,192,138,0.08) 38%,rgba(255,255,255,0.025) 75%) !important;
  border:1px solid rgba(220,192,138,0.20) !important;
  color:#ecd4a0 !important;
}

/* أبيض: أقرب دفعة قادمة */
.countdown-box{
  background:linear-gradient(270deg,rgba(255,255,255,0.14) 0%,rgba(255,255,255,0.045) 38%,rgba(255,255,255,0.02) 75%) !important;
  border:1px solid rgba(255,255,255,0.12) !important;
}

/* بطاقات العقود حسب الحالة: تدرج من اليمين */
.cc{
  background:linear-gradient(270deg,rgba(255,255,255,0.09) 0%,rgba(255,255,255,0.03) 45%,rgba(255,255,255,0.02) 100%) !important;
}
.cc:has(.badge[style*="255, 214"]),.cc:has(.badge[style*="220, 192"]){
  background:linear-gradient(270deg,rgba(220,192,138,0.20) 0%,rgba(220,192,138,0.06) 40%,rgba(255,255,255,0.02) 80%) !important;
  border-color:rgba(220,192,138,0.18) !important;
}
.cc:has(.badge[style*="224, 144"]),.cc:has(.badge[style*="255, 77"]){
  background:linear-gradient(270deg,rgba(224,144,143,0.20) 0%,rgba(224,144,143,0.06) 40%,rgba(255,255,255,0.02) 80%) !important;
  border-color:rgba(224,144,143,0.18) !important;
}

/* أيقونة التنبيه داخل التدرج */
.alr.au svg{stroke:#f0aaa9 !important;}
.alr.aw svg{stroke:#ecd4a0 !important;}
`;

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
    doc:<><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14,2 14,8 20,8"/></>,
    alert:<><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></>,
    back:<><polyline points="15,18 9,12 15,6"/></>,
    search:<><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></>,
    user_plus:<><path d="M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></>,
    contract_plus:<><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14,2 14,8 20,8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></>,
    calendar:<><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></>,
    clock:<><circle cx="12" cy="12" r="10"/><polyline points="12,6 12,12 16,14"/></>,
    check:<><polyline points="20,6 9,17 4,12"/></>,
    sun:<><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></>,
    moon:<><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></>,
    whatsapp:<><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></>,
    cancel:<><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></>,
    history:<><polyline points="1,4 1,10 7,10"/><path d="M3.51 15a9 9 0 1 0 .49-4.5"/></>,
    file:<><path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z"/><polyline points="13,2 13,9 20,9"/></>,
    person:<><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></>,
    arrow_up:<><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5,12 12,5 19,12"/></>,
    arrow_down:<><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19,12 12,19 5,12"/></>,
    chevron_down:<><polyline points="6,9 12,15 18,9"/></>,
    chevron_left:<><polyline points="15,18 9,12 15,6"/></>,
    chevron_right:<><polyline points="9,18 15,12 9,6"/></>,
    refresh:<><polyline points="23,4 23,10 17,10"/><polyline points="1,20 1,14 7,14"/><path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/></>,
    download:<><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7,10 12,15 17,10"/><line x1="12" y1="15" x2="12" y2="3"/></>,
    trend_up:<><polyline points="23,6 13.5,15.5 8.5,10.5 1,18"/><polyline points="17,6 23,6 23,12"/></>,
    lock:<><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></>,
    database:<><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></>,
    building:<><path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z"/><polyline points="9,22 9,12 15,12 15,22"/></>,
    pen:<><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/></>,
    bell:<><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></>,
    zap:<><polygon points="13,2 3,14 12,14 11,22 21,10 12,10 13,2"/></>,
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
function buildNotifications(contracts) {
  const notifs = [];
  const now = new Date();
  contracts.forEach(c => {
    if (c.status === "cancelled" || c.status === "stand_by") return;
    const vc = Number(c.videoCount||0), vd = Number(c.videoDone||0);

    // دفعات قريبة / مستحقة
    if (!c.final50Paid && c.final50Date && pay(c).fin>0) {
      const d = daysDiff(c.final50Date);
      if (d !== null && d >= 0 && d <= 7) {
        notifs.push({ id:`pay2-${c.id}`, group:"payments", type:d<=2?"u":"w", msg:`الدفعة الثانية لـ ${c.clientName} ${d===0?"اليوم!":d===1?"غداً":"خلال "+d+" أيام"} (${fmt(pay(c).fin,c.currency)})`, time:fmtDate(c.final50Date) });
      }
    }
    if (!c.deposit50Paid && c.deposit50Date) {
      const d = daysDiff(c.deposit50Date);
      if (d !== null && d <= 0) {
        notifs.push({ id:`pay1-${c.id}`, group:"payments", type:"u", msg:`الدفعة الأولى لـ ${c.clientName} لم تُستلم بعد (${fmt(pay(c).sign,c.currency)})`, time:fmtDate(c.deposit50Date) });
      }
    }
    // دفعات قادمة بعد 7 أيام
    [["الدفعة الأولى", c.deposit50Date, !c.deposit50Paid, pay(c).sign],["الدفعة الثانية", c.final50Date, !c.final50Paid && pay(c).fin>0, pay(c).fin]].forEach(([lbl,date,open,amt]) => {
      if (!open || !date) return;
      const d = daysDiff(date);
      if (d === null || d <= 7 || d > 30) return;
      notifs.push({ id:`up-${lbl}-${c.id}`, group:"payments", type:"i", msg:`${lbl} لـ ${c.clientName} خلال ${d} يوماً (${fmt(amt,c.currency)})`, time:fmtDate(date) });
    });

    // مواعيد
    if (c.endDate) {
      const d = daysDiff(c.endDate);
      if (d !== null && d >= 0 && d <= 3) {
        notifs.push({ id:`end-${c.id}`, group:"deadlines", type:d===0?"u":"w", msg:`عقد ${c.clientName} ينتهي ${d===0?"اليوم!":d===1?"غداً":"خلال "+d+" أيام"}`, time:fmtDate(c.endDate) });
      }
      if (d !== null && d < 0 && vc > 0 && vd < vc) {
        notifs.push({ id:`expired-${c.id}`, group:"deadlines", type:"u", msg:`انتهى عقد ${c.clientName} ولم تكتمل الفيديوهات (${vd}/${vc})` });
      }
    }

    // المكتملة
    if (c.status === "completed") {
      notifs.push({ id:`done-${c.id}`, group:"completions", type:"ok", msg:`تم إكمال عقد ${c.clientName} بنجاح` });
    }

    // تنبيه ذكي: عقود بدون تحديث
    if (c.updatedAt) {
      const daysOld = Math.round((now - new Date(c.updatedAt)) / 86400000);
      if (daysOld > 14 && (c.status === "active" || c.status === "pending")) {
        notifs.push({ id:`stale-${c.id}`, group:"smart", type:"w", msg:`لم يتم تحديث عقد ${c.clientName} منذ ${daysOld} يوماً` });
      }
    }
  });
  return notifs;
}

// ─── Contract Modal (اختيار النوع ثم النموذج) ─────────────────────
const EC = { clientId:"",clientName:"",clientAddress:"",clientPhone:"",currency:"LYD",startDate:"",endDate:"",deposit50Date:"",deposit50Paid:false,final50Date:"",final50Paid:false,status:"stand_by",notes:"",statusHistory:[],fileUrl:"",fileName:"",paymentMethod:"50_50",items:[] };

const FI = ({ label, value, onChange, readOnly, accent }) => (
  <div className="fg">
    <label className="flbl">{label}</label>
    <input className="finp" type={readOnly?"text":"number"} value={value} readOnly={readOnly}
      onChange={e=>onChange&&onChange(e.target.value)} style={accent?{color:"var(--ac)",fontWeight:800}:undefined}/>
  </div>
);

function ContractModal({ contract, clients, onClose, onSave, defaultCurrency }) {
  const [kind, setKind] = useState(contract ? (contract.kind || contractCat(contract)) : null);
  const [f, setF] = useState(contract
    ? { ...contract, items: getItems(contract).map(it=>({...it})) }
    : { ...EC, currency: defaultCurrency||"LYD" });
  const [dur, setDur] = useState(contract ? detectDuration(contract.startDate, contract.endDate) : null);
  const [drop, setDrop] = useState(false);
  const [clientSearch, setClientSearch] = useState("");
  const [packages, setPackages] = useState(()=>getPackages());
  const [pkgIdx, setPkgIdx] = useState(null);
  const [pkgForm, setPkgForm] = useState(null);
  const [pkgVal, setPkgVal] = useState({ name:"", videoCount:"" });

  const s = (k,v) => setF(p=>({...p,[k]:v}));
  const setItem = (i,patch) => setF(p=>({...p, items:p.items.map((it,j)=>j===i?{...it,...patch}:it)}));
  const addItem = t => setF(p=>({...p, items:[...p.items, newItem(t)]}));
  const removeItem = i => setF(p=>({...p, items:p.items.filter((_,j)=>j!==i)}));

  useEffect(()=>{ if(f.startDate) s("deposit50Date",f.startDate); },[f.startDate]);
  useEffect(()=>{ if(f.endDate) s("final50Date",f.endDate); },[f.endDate]);

  const pickKind = k => { setKind(k); setF(p=>({...p, items: k==="multi" ? [] : [newItem(k)]})); };

  if (!kind) return (
    <div className="mov" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="mod">
        <div className="mhd"><div className="mtitle"><Icon name="contract_plus" size={17} color="var(--ac)"/>العقد ل ماذا؟</div><button className="mclose" onClick={onClose}>×</button></div>
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10 }}>
          {[["multi","متعدد"],["video","فيديوهات"],["design","تصاميم"],["ad","إعلانات ممولة"]].map(([k,l])=>(
            <button key={k} className="stat-card" onClick={()=>pickKind(k)}
              style={{ cursor:"pointer", minHeight:90, gridColumn:k==="multi"?"1/-1":undefined, fontWeight:700, fontFamily:"var(--font)", color:"var(--text)", fontSize:14, textAlign:"center" }}>{l}</button>
          ))}
        </div>
      </div>
    </div>
  );

  const hasVideo = f.items.some(i=>i.type==="video");
  const hasUpfront = f.items.some(i=>i.type!=="video");
  const dItems = f.items.map(it => it.type==="design" ? {...it,...designCalc(it)} : it.type==="ad" ? {...it,...adCalc(it)} : it);
  const dTotal = dItems.reduce((a,it)=>a+itemSale(it),0);
  const dProfit = dItems.reduce((a,it)=>a+itemProfit(it),0);
  const dPay = pay({ ...f, items: dItems });

  const handleDur = m => {
    setDur(m);
    if (m === 0) { s("endDate",""); s("deposit50Date",""); s("final50Date",""); s("deposit50Paid",false); s("final50Paid",false); }
    else if (m === "2w") { if (f.startDate) s("endDate", addWeeks(f.startDate, 2)); }
    else { if (f.startDate) s("endDate", addMonths(f.startDate, m)); }
  };
  const handleStart = v => {
    s("startDate",v);
    if (dur === "2w" && v) s("endDate", addWeeks(v, 2));
    else if (dur && dur !== 0 && v) s("endDate", addMonths(v, dur));
  };
  const pick = c => {
    setF(p=>({...p,clientId:c.id,clientName:c.name,clientPhone:c.phone||"",clientAddress:c.address||""}));
    setDrop(false); setClientSearch("");
  };
  const filteredClients = clients.filter(c => !clientSearch || c.name.includes(clientSearch) || (c.phone&&c.phone.includes(clientSearch)));

  const savePkg = () => {
    if (!pkgVal.name || !pkgVal.videoCount) { alert("أدخل اسم الباقة وعدد الفيديوهات"); return; }
    const updated = pkgForm==="new"
      ? [...packages, { id:Date.now().toString(), name:pkgVal.name, videoCount:pkgVal.videoCount }]
      : packages.map(p=>p.id===pkgForm?{...p,...pkgVal}:p);
    savePackages(updated); setPackages(updated); setPkgForm(null); setPkgVal({ name:"", videoCount:"" });
  };
  const deletePkg = id => { const u = packages.filter(p=>p.id!==id); savePackages(u); setPackages(u); };

  const save = () => {
    if (!f.clientName) { alert("اختر عميلاً"); return; }
    if (!f.items.length) { alert("أضف بنداً واحداً على الأقل"); return; }
    const items = normalizeItems(f.items);
    const vid = items.filter(i=>i.type==="video");
    onSave({
      ...f, kind,
      items: kind==="video" ? null : items,
      videoCount: vid.reduce((a,i)=>a+i.qty,0),
      videoAmount: vid.reduce((a,i)=>a+i.amount,0),
      presenterAmount: vid.reduce((a,i)=>a+i.presenterAmount,0),
      totalAmount: items.reduce((a,i)=>a+itemSale(i),0),
      id: f.id||null,
    });
  };

  return (
    <div className="mov" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="mod">
        <div className="mhd">
          <div className="mtitle"><Icon name={contract?"edit":"contract_plus"} size={17} color="var(--ac)"/>{contract?"تعديل":"عقد جديد"} · {KIND_LBL[kind]}</div>
          <button className="mclose" onClick={onClose}>×</button>
        </div>

        {/* ── Client picker ── */}
        <div style={{ marginBottom:14, position:"relative" }}>
          <div style={{ display:"flex",alignItems:"center",gap:7,marginBottom:6 }}>
            <span className="flbl">العميل</span>
            {f.clientName&&<span style={{ fontSize:11,color:"var(--ac)",fontWeight:700 }}>✓ {f.clientName}</span>}
          </div>
          <button className="btn bng" style={{ width:"100%",justifyContent:"space-between" }} onClick={()=>{ setDrop(p=>!p); setClientSearch(""); }}>
            <span>{f.clientName||"اختر عميلاً..."}</span>
            <Icon name="clients" size={13} color="var(--ac)"/>
          </button>
          {drop && (
            <div style={{ position:"absolute",top:"100%",insetInline:0,zIndex:50,background:"var(--glass-bg)",backdropFilter:"blur(20px)",border:"1px solid var(--card-border)",borderRadius:16,padding:8,marginTop:6,boxShadow:"var(--shadow-float)" }}>
              <div style={{ position:"relative",marginBottom:6 }}>
                <span style={{ position:"absolute",right:10,top:"50%",transform:"translateY(-50%)" }}><Icon name="search" size={13} color="var(--muted)"/></span>
                <input className="finp" value={clientSearch} onChange={e=>setClientSearch(e.target.value)} placeholder="بحث بالاسم أو الهاتف..." style={{ paddingRight:32,fontSize:12 }} autoFocus/>
              </div>
              <div style={{ maxHeight:150,overflowY:"auto" }}>
                {filteredClients.length===0&&<div style={{ padding:10,color:"var(--muted)",fontSize:12,textAlign:"center" }}>لا توجد نتائج</div>}
                {filteredClients.map(c=>(
                  <div key={c.id} onClick={()=>pick(c)} style={{ padding:"9px 12px",borderRadius:10,cursor:"pointer",fontSize:13,display:"flex",alignItems:"center",gap:10 }}>
                    <GradientAvatar name={c.name} size={28}/>
                    <div><div style={{ fontWeight:600,fontSize:13 }}>{c.name}</div>{c.phone&&<div style={{ fontSize:10,color:"var(--muted)" }}>{c.phone}</div>}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* ── Items ── */}
        {f.items.map((it,i)=>(
          <div key={it.id} className="psec" style={{ marginBottom:10 }}>
            <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8 }}>
              <span className="flbl" style={{ color:"var(--ac)" }}>{ITEM_LBL[it.type]}</span>
              {kind==="multi" && <button className="ico-btn red" onClick={()=>removeItem(i)}><Icon name="trash" size={12} color="var(--danger)"/></button>}
            </div>

            {it.type==="video" && (<>
              <div style={{ marginBottom:8 }}>
                <button className="btn bng" style={{ width:"100%",justifyContent:"space-between" }} onClick={()=>setPkgIdx(pkgIdx===i?null:i)}>
                  <span style={{ fontSize:12 }}>اختر باقة لتعبئة عدد الفيديوهات تلقائياً...</span>
                  <Icon name="chevron_down" size={13} color="var(--ac)"/>
                </button>
                {pkgIdx===i && (
                  <div style={{ marginTop:6,background:"var(--glass-bg)",border:"1px solid var(--card-border)",borderRadius:14,padding:8,maxHeight:220,overflowY:"auto" }}>
                    {packages.length===0 && <div style={{ padding:8,color:"var(--muted)",fontSize:12,textAlign:"center" }}>لا توجد باقات بعد</div>}
                    {packages.map(pkg=>(
                      <div key={pkg.id} style={{ padding:"7px 8px",borderRadius:10,display:"flex",alignItems:"center",gap:8 }}>
                        <div onClick={()=>{ setItem(i,{qty:pkg.videoCount}); setPkgIdx(null); }} style={{ flex:1,cursor:"pointer" }}>
                          <div style={{ fontSize:12,fontWeight:700 }}>{pkg.name}</div>
                          <div style={{ fontSize:10,color:"var(--muted)" }}>{pkg.videoCount} فيديو</div>
                        </div>
                        <button className="ico-btn" style={{ width:24,height:24 }} onClick={()=>{ setPkgForm(pkg.id); setPkgVal({name:pkg.name,videoCount:pkg.videoCount}); }}><Icon name="edit" size={10}/></button>
                        <button className="ico-btn red" style={{ width:24,height:24 }} onClick={()=>deletePkg(pkg.id)}><Icon name="trash" size={10} color="var(--danger)"/></button>
                      </div>
                    ))}
                    <button className="btn bng" style={{ width:"100%",marginTop:6,fontSize:11 }} onClick={()=>{ setPkgForm("new"); setPkgVal({name:"",videoCount:""}); }}>
                      <Icon name="plus" size={11} color="var(--ac)"/>باقة جديدة
                    </button>
                    {pkgForm && (
                      <div style={{ display:"flex",flexDirection:"column",gap:6,marginTop:8 }}>
                        <input className="finp" placeholder="اسم الباقة" value={pkgVal.name} onChange={e=>setPkgVal(p=>({...p,name:e.target.value}))}/>
                        <input className="finp" type="number" placeholder="عدد الفيديوهات" value={pkgVal.videoCount} onChange={e=>setPkgVal(p=>({...p,videoCount:e.target.value}))}/>
                        <div style={{ display:"flex",gap:8 }}>
                          <button className="btn bgh" style={{ flex:1,fontSize:11,padding:6 }} onClick={()=>setPkgForm(null)}>إلغاء</button>
                          <button className="btn bngf" style={{ flex:1,fontSize:11,padding:6 }} onClick={savePkg}>حفظ</button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="fgrid">
                <FI label="عدد الفيديوهات" value={it.qty} onChange={v=>setItem(i,{qty:v})}/>
                <FI label="قيمة الفيديوهات" value={it.amount} onChange={v=>setItem(i,{amount:v})}/>
                <FI label="قيمة الوجه الإعلامي" value={it.presenterAmount} onChange={v=>setItem(i,{presenterAmount:v})}/>
              </div>
            </>)}

            {it.type==="design" && (
              <div className="fgrid">
                <FI label="عدد التصاميم" value={it.qty} onChange={v=>setItem(i,{qty:v})}/>
                <FI label="التكلفة" value={it.cost} onChange={v=>setItem(i,{cost:v})}/>
                <FI label="سعر البيع" value={it.sale} onChange={v=>setItem(i,{sale:v})}/>
                <FI label="مكسب الشركة (تلقائي)" value={designCalc(it).profit.toFixed(2)} readOnly accent/>
              </div>
            )}

            {it.type==="ad" && (
              <div className="fgrid">
                <FI label="القيمة بالدولار" value={it.usd} onChange={v=>setItem(i,{usd:v})}/>
                <FI label="سعر الدولار (السوق السوداء)" value={it.rate} onChange={v=>setItem(i,{rate:v})}/>
                <FI label="التكلفة (تلقائي)" value={adCalc(it).cost.toFixed(2)} readOnly/>
                <FI label="سعر البيع (تلقائي)" value={adCalc(it).sale.toFixed(2)} readOnly accent/>
                <FI label="مكسب الشركة (تلقائي)" value={adCalc(it).profit.toFixed(2)} readOnly accent/>
              </div>
            )}
          </div>
        ))}

        {kind==="multi" && (
          <div style={{ display:"flex",gap:6,flexWrap:"wrap",marginBottom:14 }}>
            {[["video","+ فيديوهات"],["design","+ تصاميم"],["ad","+ إعلان ممول"]].map(([t,l])=>(
              <button key={t} className="btn bng" style={{ fontSize:11,padding:"7px 12px" }} disabled={t==="video"&&hasVideo} onClick={()=>addItem(t)}>{l}</button>
            ))}
          </div>
        )}

        {/* ── Common fields ── */}
        <div className="fgrid">
          <div className="fg"><label className="flbl">العملة</label><select className="fsel" value={f.currency} onChange={e=>s("currency",e.target.value)}><option value="LYD">دينار ليبي</option><option value="SAR">ريال سعودي</option><option value="AED">درهم إماراتي</option><option value="USD">دولار</option></select></div>
          <div className="fg"><label className="flbl">تاريخ البدء</label><input className="finp" type="date" value={f.startDate} onChange={e=>handleStart(e.target.value)}/></div>

          <div className="fg ffl"><label className="flbl">المدة</label>
            <div className="dur-btns">
              <button className={`dur-btn${dur==="2w"?" on":""}`} onClick={()=>handleDur("2w")}>أسبوعين</button>
              <button className={`dur-btn${dur===1?" on":""}`} onClick={()=>handleDur(1)}>شهر</button>
              <button className={`dur-btn${dur===3?" on":""}`} onClick={()=>handleDur(3)}>3 أشهر</button>
              <button className={`dur-btn${dur===0?" on":""}`} onClick={()=>handleDur(0)}>بدون مدة</button>
            </div>
          </div>

          {hasVideo && (
            <div className="fg ffl"><label className="flbl">طريقة دفع الفيديوهات والوجه الإعلامي</label>
              <div style={{ display:"flex",gap:8 }}>
                <button className={`dur-btn${f.paymentMethod!=="100"?" on":""}`} style={{ flex:1 }} onClick={()=>s("paymentMethod","50_50")}>50% عند التوقيع + 50% عند نهاية المدة</button>
                <button className={`dur-btn${f.paymentMethod==="100"?" on":""}`} style={{ flex:1 }} onClick={()=>{ s("paymentMethod","100"); s("deposit50Paid",false); s("final50Paid",false); }}>100% عند التوقيع</button>
              </div>
            </div>
          )}
          {hasUpfront && <div className="ffl" style={{ fontSize:10,color:"var(--muted)" }}>التصاميم والإعلانات الممولة تُدفع 100% عند التوقيع</div>}

          <div className="fg ffl"><label className="flbl">الإجمالي (تلقائي)</label><input className="finp" value={dTotal.toFixed(2)} readOnly style={{ color:"var(--ac)",fontWeight:800 }}/></div>
          {dProfit>0 && <div className="fg ffl"><label className="flbl">مكسب الشركة (داخلي، لا يظهر في العقد)</label><input className="finp" value={dProfit.toFixed(2)} readOnly style={{ color:"var(--ac)",fontWeight:800 }}/></div>}

          {dur!==0 && <div className="fg"><label className="flbl">موعد الدفعة الأولى</label><input className="finp" type="date" value={f.deposit50Date||""} readOnly style={{ color:"var(--muted)" }}/></div>}
          {dur!==0 && dPay.fin>0 && <div className="fg"><label className="flbl">موعد الدفعة الثانية</label><input className="finp" type="date" value={f.final50Date||""} readOnly style={{ color:"var(--muted)" }}/></div>}

          {dPay.fin>0 && !f.endDate ? (
            <div className="fck"><input type="checkbox" id="d_full" checked={f.final50Paid} onChange={e=>{ s("final50Paid",e.target.checked); s("deposit50Paid",e.target.checked); }}/><label htmlFor="d_full">تم استلام الدفعة كاملة</label></div>
          ) : (<>
            <div className="fck"><input type="checkbox" id="d1" checked={f.deposit50Paid} onChange={e=>s("deposit50Paid",e.target.checked)}/><label htmlFor="d1">{dPay.fin>0?"تم استلام الدفعة الأولى":"تم استلام المبلغ كاملاً"}</label></div>
            {dPay.fin>0 && <div className="fck"><input type="checkbox" id="d2" checked={f.final50Paid} onChange={e=>s("final50Paid",e.target.checked)}/><label htmlFor="d2">تم استلام الدفعة الثانية</label></div>}
          </>)}

          <div className="fg ffl"><label className="flbl">الحالة</label><select className="fsel" value={f.status} onChange={e=>s("status",e.target.value)}><option value="stand_by">انتظار</option><option value="pending">معلق</option><option value="active">جارٍ</option><option value="completed">مكتمل</option><option value="cancelled">ملغي</option></select></div>
          <div className="fg ffl"><label className="flbl">ملاحظات</label><textarea className="fta" value={f.notes} onChange={e=>s("notes",e.target.value)}/></div>
        </div>
        <div className="mft"><button className="btn bgh" onClick={onClose}>إلغاء</button><button className="btn bngf" onClick={save}>حفظ العقد</button></div>
      </div>
    </div>
  );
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
.m1{width:540px;height:520px;left:-150px;top:-70px;background-size:3900px auto;background-position:-1425px -480px;transform:rotate(-8deg)}
.m2{width:520px;height:460px;right:-170px;bottom:-60px;background-size:3900px auto;background-position:-2110px -480px;transform:rotate(-8deg)}
.flow{flex:1;min-height:0;overflow:hidden;padding:0 12px}
.foot{display:flex;align-items:center;gap:14px;font-size:12px;font-weight:700;padding:8px 12px 0}
.foot i{flex:1;height:1.5px;background:#111}
.hdr{display:flex;justify-content:space-between;align-items:center;padding-bottom:6px}
.hdr img{height:92px;display:block;margin-right:-34px}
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
  const logo = `background-image:url('${origin}/logo.png')`;

  return `<head><meta charset="UTF-8"/><meta name="viewport" content="width=794"/><title>عقد - ${esc(c.clientName)}</title><style>${tajawalFaces(origin)}${CONTRACT_CSS}</style></head><body>
<div class="sheet">
<div class="bg"><svg viewBox="0 0 794 1121" fill="none" stroke="#000" stroke-opacity=".1"><circle cx="300" cy="420" r="390"/><circle cx="520" cy="900" r="330"/><path d="M110 0V1121M748 0V1121M0 150H794M0 1010H794"/></svg><div class="mark m1" style="${logo}"></div><div class="mark m2" style="${logo}"></div></div>
<div class="flow">
<div class="hdr"><div>${inc("includeLogo")?`<img src="${origin}/logo.png" alt=""/>`:""}</div><div><span class="tag">عقد خدمات إنتاج</span><div class="no">عقد رقم: ${ltr(c.id)}</div></div></div>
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

// ─── Video Dots ───────────────────────────────────────────────────
function VideoDots({ done, total, color }) {
  if (!total || total === 0) return null;
  const count = Math.min(total, 12);
  return (
    <div className="vdots">
      {Array.from({length:count}).map((_,i) => (
        <div key={i} className={`vdot${i < done ? " done" : ""}`}
          style={{ background: i < done ? color : "var(--muted2)", boxShadow: i < done ? `0 0 4px ${color}88` : "none", animationDelay:`${i*50}ms` }} />
      ))}
      {total > 12 && <div style={{ fontSize:8, color:"var(--muted)", alignSelf:"center" }}>+{total-12}</div>}
    </div>
  );
}

// ─── Urgency Bar ──────────────────────────────────────────────────
function UrgencyBar({ endDate }) {
  if (!endDate) return null;
  const d = daysDiff(endDate);
  if (d === null || d > 30) return null;
  const pct = Math.max(0, Math.min(100, 100 - (d / 30) * 100));
  const color = d <= 0 ? "#d98282" : d <= 3 ? "#ff6b35" : d <= 7 ? "#d9b86c" : "#ffffff";
  return (
    <div style={{ marginTop:3 }}>
      <div style={{ fontSize:8, color, fontWeight:700, marginBottom:2 }}>
        {d <= 0 ? "منتهي" : d === 1 ? "يوم واحد" : `${d} أيام`}
      </div>
      <div className="urgency-bar" style={{ background:"var(--muted2)", width:"100%" }}>
        <div className="urgency-fill" style={{ width:`${pct}%`, background:`linear-gradient(90deg,${color},${color}bb)`, boxShadow:`0 0 6px ${color}66` }}/>
      </div>
    </div>
  );
}

// ─── Contract Card ────────────────────────────────────────────────
function ContractCard({ c, onEdit, onDelete, onToggle, onView, onVideoUpdate, onCancel, selected, onSelect, selectionMode, delay=0 }) {
  const [expanded, setExpanded] = useState(false);
  const p = pay(c);
  const f50d = c.final50Date ? daysDiff(c.final50Date) : null;
  const vc = Number(c.videoCount||0), vd = Number(c.videoDone||0);
  const accent = CARD_ACCENT[c.status] || CARD_ACCENT.pending;
  const statusColor = SC[c.status];
  const daysLeft = c.endDate ? daysDiff(c.endDate) : null;
  const isUrgent = daysLeft !== null && daysLeft >= 0 && daysLeft <= 3 && c.status !== "completed" && c.status !== "cancelled";
  const payBoxes = [{ label: p.fin>0?"الدفعة الأولى":"المبلغ كاملاً", amt:p.sign, paid:c.deposit50Paid, date:c.deposit50Date, field:"deposit50Paid", diff:null }];
  if (p.fin>0) payBoxes.push({ label:"الدفعة الثانية", amt:p.fin, paid:c.final50Paid, date:c.final50Date, field:"final50Paid", diff:f50d });

  return (
    <div className="stagger-item" style={{ animationDelay:`${delay}ms` }}><div style={{ marginBottom:10 }}>
      <div>
        <div className="cc" style={{
          border:`1px solid ${accent.border}`,
          background:`linear-gradient(135deg,${accent.glow} 0%,transparent 60%),var(--glass-bg)`,
          backdropFilter:"blur(12px)", WebkitBackdropFilter:"blur(12px)",
          boxShadow:`0 8px 32px ${accent.shadow},0 2px 8px rgba(0,0,0,0.15)`,
        }}>
          {isUrgent && (
            <div style={{ position:"absolute",inset:0,borderRadius:16,pointerEvents:"none",zIndex:0,overflow:"hidden" }}>
              <svg style={{ position:"absolute",inset:0,width:"100%",height:"100%" }} preserveAspectRatio="none">
                <rect x="1" y="1" width="calc(100%-2)" height="calc(100%-2)" rx="15" ry="15"
                  fill="none" stroke="#d98282" strokeWidth="2" strokeDasharray="8 4"
                  style={{ animation:"urgent-border 1.5s ease-in-out infinite" }}/>
              </svg>
            </div>
          )}
          {daysLeft !== null && daysLeft > 0 && daysLeft <= 30 && <div className="days-watermark">{daysLeft}</div>}
          <div style={{ position:"absolute",right:0,top:0,bottom:0,width:3,background:statusColor,borderRadius:"0 16px 16px 0",boxShadow:`0 0 10px ${statusColor}88`,zIndex:1 }}/>

          {selectionMode && (
            <div style={{ position:"absolute",top:10,left:10,zIndex:5 }} onClick={e=>{ e.stopPropagation(); onSelect(c.id); }}>
              <div className={`selection-checkbox${selected?" checked":""}`}>{selected&&<Icon name="check" size={12} color="#000"/>}</div>
            </div>
          )}

          <div className="cc-compact" style={{ paddingLeft:selectionMode?36:14, position:"relative", zIndex:1 }}>
            <div onClick={()=>onView(c)} style={{ cursor:"pointer", flexShrink:0 }}>
              <div style={{ width:40,height:40,borderRadius:12,background:`linear-gradient(135deg,${statusColor}22,${statusColor}11)`,border:`1px solid ${statusColor}44`,display:"flex",alignItems:"center",justifyContent:"center" }}>
                <div style={{ width:28,height:28,borderRadius:"50%",background:`linear-gradient(135deg,${nameToGradient(c.clientName)[0]},${nameToGradient(c.clientName)[1]})`,display:"flex",alignItems:"center",justifyContent:"center" }}>
                  <Icon name="person" size={14} color="#fff"/>
                </div>
              </div>
            </div>

            <div className="cc-compact-body" onClick={()=>onView(c)} style={{ cursor:"pointer" }}>
              <div className="cc-compact-name">{c.clientName||"عميل"}</div>
              <div className="cc-compact-sub" style={{ display:"flex",alignItems:"center",gap:5,flexWrap:"wrap" }}>
                {vc > 0 && <VideoDots done={vd} total={vc} color={statusColor}/>}
                {getItems(c).length>1 && <span style={{ color:"var(--muted)",fontSize:9 }}>{getItems(c).length} بنود</span>}
                {fmtDate(c.startDate) && <span style={{ color:"var(--muted)",fontSize:9 }}>{fmtDate(c.startDate)}</span>}
              </div>
              <UrgencyBar endDate={c.status==="stand_by"?null:c.endDate}/>
            </div>

            <div className="cc-compact-right">
              <span className="badge" style={{ color:statusColor,background:statusColor+"18",borderColor:statusColor+"44",boxShadow:`0 2px 8px ${statusColor}22` }}>{SL[c.status]}</span>
              <div className="cc-compact-amt" style={{ color:"#fff" }}>{fmt(revenueOf(c),c.currency)}</div>
            </div>

            <button className={`cc-expand-btn${expanded?" open":""}`} onClick={e=>{ e.stopPropagation(); setExpanded(p=>!p); }}>
              <Icon name="chevron_down" size={14} color="currentColor"/>
            </button>
          </div>

          {expanded && (
            <div className="cc-expanded" style={{ position:"relative", zIndex:1 }}>
              <div className="cc-actions">
                <div style={{ display:"flex",gap:5 }}>
                  <button className="ico-btn" onClick={()=>onEdit(c)}><Icon name="edit" size={12}/></button>
                  <button className="ico-btn" onClick={()=>onView(c)}><Icon name="doc" size={12}/></button>
                  <WABtn phone={c.clientPhone} sm/>
                  <button className="ico-btn red" onClick={()=>onCancel(c.id)}><Icon name="cancel" size={12} color="var(--danger)"/></button>
                  <button className="ico-btn red" onClick={()=>onDelete(c.id)}><Icon name="trash" size={12} color="var(--danger)"/></button>
                </div>
              </div>
              <div className="amt-box" style={{ boxShadow:`0 4px 14px ${statusColor}22` }}>
                <div className="amt-lbl">الإجمالي</div>
                <div className="amt-val" style={{ color:"#fff" }}>{fmt(p.total,c.currency)}</div>
              </div>
              <div style={{ marginTop:8 }}>
                <div style={{ fontSize:10,color:"var(--muted)",fontWeight:700,marginBottom:8 }}>الدفع</div>
                <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:8 }}>
                  {payBoxes.map(b=>(
                    <div key={b.field} onClick={()=>{ haptic("medium"); onToggle(c.id,b.field); }}
                      style={{
                        background: b.paid ? "rgba(143,217,174,0.08)" : "var(--surface2)",
                        border: `1.5px solid ${b.paid ? "rgba(143,217,174,0.35)" : "var(--card-border)"}`,
                        borderRadius:14, padding:"12px 10px",
                        display:"flex", flexDirection:"column", alignItems:"center", gap:5,
                        cursor:"pointer", transition:"all .2s",
                        boxShadow: b.paid ? "0 2px 14px rgba(143,217,174,0.15)" : "var(--shadow-card)"
                      }}>
                      <div style={{ fontSize:9,color:"var(--muted)",fontWeight:700 }}>{b.label}</div>
                      <div style={{ fontSize:14,fontWeight:900,color:b.paid?"var(--ac)":"var(--text)" }}>{fmt(b.amt,c.currency)}</div>
                      {b.date && <div style={{ fontSize:9,color:!b.paid&&b.diff!==null&&b.diff<=7&&b.diff>=0?"var(--warn)":"var(--muted)" }}>{fmtDate(b.date)}</div>}
                      <div style={{ marginTop:4,fontSize:10,fontWeight:800,padding:"4px 12px",borderRadius:20,
                        background: b.paid ? "rgba(143,217,174,0.18)" : "var(--surface3)",
                        color: b.paid ? "var(--ac)" : "var(--muted)",
                        border: `1px solid ${b.paid ? "rgba(143,217,174,0.3)" : "var(--muted2)"}` }}>
                        {b.paid ? "✓ مدفوع" : "اضغط للتأكيد"}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              {vc > 0 && (
                <div className="vpsec" style={{ marginTop:8 }}>
                  <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8 }}>
                    <span style={{ fontSize:10,color:"var(--muted)",fontWeight:700 }}>الفيديوهات</span>
                    <span style={{ fontSize:11,fontWeight:900,color:"var(--ac)" }}>{vd}/{vc}</span>
                  </div>
                  <div style={{ display:"flex",gap:6 }}>
                    <button className="vp-btn" onClick={()=>onVideoUpdate(c.id,Math.min(vc,vd+1))}>+1</button>
                    <button className="vp-btn" onClick={()=>onVideoUpdate(c.id,Math.min(vc,vd+2))}>+2</button>
                  </div>
                </div>
              )}
              {c.notes&&<div style={{ marginTop:8,fontSize:10,color:"var(--muted)",padding:"7px 10px",background:"var(--surface2)",borderRadius:8,border:"1px solid var(--card-border)" }}><Icon name="doc" size={10}/> {c.notes}</div>}
            </div>
          )}
        </div>
      </div>
    </div></div>
  );
}

// ─── Contract View Modal ──────────────────────────────────────────
function ContractViewModal({ c, onClose, onPdfExported, companyProfile, pdfOptions, onGoIdeas, onItemDone }) {
  const items = getItems(c);
  const p = pay(c);
  const cur = c.currency || "LYD";
  const hasVideoItem = items.some(i=>i.type==="video");
  const profit = items.reduce((s,i)=>s+itemProfit(i),0);
  const vc = Number(c.videoCount||0), vd = Number(c.videoDone||0);

  const exportPDF = () => {
    printHTML(buildContractHTML(c, companyProfile||{}, pdfOptions||{}, window.location.origin));
    onPdfExported(c.id);
  };

  const payBoxes = [{ label:p.fin>0?"الدفعة الأولى":"المبلغ كاملاً", amt:p.sign, paid:c.deposit50Paid, date:c.deposit50Date }];
  if (p.fin>0) payBoxes.push({ label:"الدفعة الثانية", amt:p.fin, paid:c.final50Paid, date:c.final50Date });

  return (
    <div className="mov" style={{ alignItems:"flex-start", overflowY:"auto" }}>
      <div style={{ background:"var(--glass-bg)",backdropFilter:"blur(24px)",border:"1px solid var(--card-border)",borderRadius:22,width:"100%",maxWidth:740,margin:"12px 0",overflow:"hidden",boxShadow:`var(--shadow-float),0 0 40px ${SC[c.status]}22` }}>
        <div style={{ background:"var(--surface2)",padding:"12px 16px",display:"flex",justifyContent:"space-between",alignItems:"center",borderBottom:"1px solid var(--muted2)" }}>
          <span style={{ color:"var(--text)",fontWeight:700,fontSize:14,display:"flex",alignItems:"center",gap:7 }}><Icon name="doc" size={14} color={SC[c.status]}/>تفاصيل العقد</span>
          <div style={{ display:"flex", gap:7 }}>
            {c.fileUrl&&<a href={c.fileUrl} target="_blank" rel="noreferrer" style={{ textDecoration:"none" }}><button className="btn bng" style={{ fontSize:11,padding:"5px 11px" }}><Icon name="file" size={11} color="var(--ac)"/>نسخة العقد</button></a>}
            <button className="btn bngf" style={{ fontSize:11,padding:"6px 13px" }} onClick={exportPDF}><Icon name="doc" size={11} color="#000"/>تصدير PDF</button>
            <button className="mclose" onClick={onClose}>×</button>
          </div>
        </div>
        <div style={{ padding:"16px 18px" }}>
          <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14 }}>
            <div style={{ display:"flex",alignItems:"center",gap:10 }}>
              <GradientAvatar name={c.clientName} size={40} />
              <div><div style={{ fontSize:17,fontWeight:700 }}>{c.clientName}</div><div style={{ fontSize:11,color:"var(--muted)",marginTop:2 }}>{KIND_LBL[contractCat(c)]}</div></div>
            </div>
            <span className="badge" style={{ color:SC[c.status],background:SC[c.status]+"18",borderColor:SC[c.status]+"44" }}>{SL[c.status]}</span>
          </div>
          {c.clientId && hasVideoItem && onGoIdeas && (
            <button className="idea-go-btn" onClick={()=>onGoIdeas(c.clientId)}>
              <Icon name="bulb" size={15} color="#d9b86c"/>أفكار وسكربتات العميل<Icon name="chevron_left" size={13} color="#d9b86c"/>
            </button>
          )}

          <div style={{ display:"flex",flexDirection:"column",gap:6,marginBottom:8 }}>
            {items.map(it=>(
              <div key={it.id} className="pitem">
                <div>
                  <div style={{ fontSize:12,fontWeight:700 }}>{ITEM_LBL[it.type]}{it.type==="video"?` · ${it.qty} فيديو`:it.type==="design"?` · ${it.qty} تصميم`:""}</div>
                  {itemProfit(it)>0 && <div style={{ fontSize:10,color:"var(--muted)" }}>مكسب الشركة (داخلي): {fmt(itemProfit(it),cur)}</div>}
                </div>
                <div style={{ textAlign:"left" }}>
                  <div style={{ fontSize:13,fontWeight:800 }}>{fmt(itemSale(it),cur)}</div>
                  {it.type==="design" && (
                    <div style={{ fontSize:10,color:"var(--muted)",display:"flex",alignItems:"center",gap:6,justifyContent:"flex-end" }}>
                      منفذ {it.done||0}/{it.qty}
                      <button className="vp-btn" onClick={()=>onItemDone && onItemDone(c.id,it.id,Math.min(Number(it.qty||0),Number(it.done||0)+1))}>+1</button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="amt-box payment-amt-shadow"><div className="amt-lbl">الإجمالي</div><div className="amt-val">{fmt(p.total,cur)}</div></div>
          <div className="psec">
            <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8 }}>
              <span style={{ fontSize:10,color:"var(--muted)",fontWeight:700 }}>الدفع</span>
            </div>
            <div className="pgrid">
              {payBoxes.map(b=>(
                <div key={b.label} className="pitem" style={{ boxShadow:b.paid?"0 2px 12px rgba(143,217,174,0.12)":"var(--shadow-card)" }}>
                  <div><div style={{ fontSize:10,color:"var(--muted)",fontWeight:600 }}>{b.label}</div><div style={{ fontSize:12,fontWeight:700 }}>{fmt(b.amt,cur)}</div>{b.date&&<div style={{ fontSize:9,color:"var(--muted)" }}>{fmtDate(b.date)}</div>}</div>
                  <div style={{ fontSize:11,color:b.paid?"var(--ac)":"var(--muted)",fontWeight:800 }}>{b.paid?"✓":"—"}</div>
                </div>
              ))}
            </div>
          </div>
          {vc>0&&<div className="vpsec" style={{ marginTop:8 }}><div style={{ display:"flex",justifyContent:"space-between" }}><span style={{ fontSize:10,color:"var(--muted)",fontWeight:700 }}>الفيديوهات</span><span style={{ fontSize:11,fontWeight:800,color:"var(--ac)" }}>{vd}/{vc}</span></div><div className="vpbar"><div className="vpfill" style={{ width:`${vc>0?(vd/vc)*100:0}%` }}/></div></div>}
          {profit>0 && <div style={{ marginTop:8,fontSize:11,color:"var(--muted)" }}>مكسب الشركة الإجمالي (داخلي): {fmt(profit,cur)}</div>}

          {c.statusHistory&&c.statusHistory.length>0&&(
            <div style={{ marginTop:14 }}>
              <div style={{ fontSize:11,fontWeight:800,color:"var(--muted)",marginBottom:8,display:"flex",alignItems:"center",gap:6 }}><Icon name="history" size={11} color="var(--muted)"/>سجل الحالات</div>
              {c.statusHistory.map((h,i)=>(
                <div key={i} style={{ display:"flex",alignItems:"flex-start",gap:10,padding:"4px 0" }}>
                  <div style={{ display:"flex",flexDirection:"column",alignItems:"center" }}>
                    <div style={{ width:10,height:10,borderRadius:"50%",background:SC[h.status]||"var(--muted)",boxShadow:`0 0 8px ${SC[h.status]||"var(--muted)"}66`,flexShrink:0 }}/>
                    {i<c.statusHistory.length-1&&<div style={{ width:2,background:"var(--muted2)",flex:1,minHeight:16,margin:"2px auto" }}/>}
                  </div>
                  <div style={{ paddingBottom:i<c.statusHistory.length-1?12:0 }}>
                    <div style={{ fontSize:12,fontWeight:700,color:SC[h.status]||"var(--muted)" }}>{SL[h.status]||h.status}</div>
                    <div style={{ fontSize:10,color:"var(--muted)" }}>{new Date(h.date).toLocaleDateString("ar-LY",{year:"numeric",month:"short",day:"numeric"})}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
          {c.notes&&<div style={{ marginTop:10,fontSize:12,color:"var(--text2)",padding:"9px 12px",background:"var(--surface2)",borderRadius:10,border:"1px solid var(--card-border)" }}>📝 {c.notes}</div>}
        </div>
      </div>
    </div>
  );
}

// ─── Client Modal ─────────────────────────────────────────────────
function ClientModal({ client, onClose, onSave }) {
  const [f, setF] = useState(client?{...client}:{ name:"",phone:"",address:"",notes:"" });
  const s = (k,v) => setF(p=>({...p,[k]:v}));
  return (
    <div className="mov" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="mod">
        <div className="mhd"><div className="mtitle"><Icon name={client?"edit":"user_plus"} size={17} color="var(--ac)"/>{client?"تعديل عميل":"عميل جديد"}</div><button className="mclose" onClick={onClose}>×</button></div>
        <div className="fgrid">
          <div className="fg ffl"><label className="flbl">اسم العميل</label><input className="finp" value={f.name} onChange={e=>s("name",e.target.value)} placeholder="الطرف الثاني"/></div>
          <div className="fg ffl"><label className="flbl">رقم الهاتف</label><input className="finp" value={f.phone} onChange={e=>s("phone",e.target.value)} placeholder="09..."/></div>
          <div className="fg ffl"><label className="flbl">العنوان</label><input className="finp" value={f.address} onChange={e=>s("address",e.target.value)}/></div>
          <div className="fg ffl"><label className="flbl">ملاحظات</label><textarea className="fta" value={f.notes} onChange={e=>s("notes",e.target.value)}/></div>
        </div>
        <div className="mft"><button className="btn bgh" onClick={onClose}>إلغاء</button><button className="btn bngf" onClick={()=>{ if(!f.name){alert("أدخل الاسم");return;} onSave({...f,id:f.id||null}); }}>حفظ</button></div>
      </div>
    </div>
  );
}

// ─── WhatsApp button ──────────────────────────────────────────────
function WABtn({ phone, sm }) {
  if (!phone) return null;
  const clean=phone.replace(/\D/g,"");
  const num=clean.startsWith("0")?"218"+clean.slice(1):clean;
  const sz=sm?28:32;
  return (
    <button className="ico-btn wa" onClick={e=>{ e.stopPropagation(); window.open(`https://wa.me/${num}`,"_blank"); }} style={{ width:sz,height:sz }}>
      <Icon name="whatsapp" size={sm?12:14} color="#ffffff" />
    </button>
  );
}

// ─── Gradient Avatar ──────────────────────────────────────────────
function GradientAvatar({ name, size=42 }) {
  const [c1] = nameToGradient(name||"");
  return (
    <div style={{ width:size,height:size,borderRadius:"50%",background:"rgba(255,255,255,0.08)",display:"flex",alignItems:"center",justifyContent:"center",fontWeight:900,fontSize:size*0.38,color:"#fff",flexShrink:0,boxShadow:`0 4px 14px ${c1}66`,userSelect:"none" }}>
      <Icon name="person" size={size*0.5} color="#fff"/>
    </div>
  );
}

// ─── Confirm Dialog ───────────────────────────────────────────────
function ConfirmDialog({ msg, onConfirm, onCancel, confirmLabel="تأكيد الحذف", confirmColor="var(--danger)", icon="alert", iconColor="var(--danger)" }) {
  return (
    <div className="conf-ov">
      <div className="conf-box">
        <Icon name={icon} size={36} color={iconColor} />
        <div style={{ fontWeight:700, fontSize:15, margin:"14px 0 6px", color:"var(--text)" }}>{msg}</div>
        <div style={{ display:"flex", gap:10, marginTop:18 }}>
          <button className="btn bgh" style={{ flex:1 }} onClick={onCancel}>إلغاء</button>
          <button className="btn" style={{ flex:1, background:`${confirmColor}20`, color:confirmColor, border:`1px solid ${confirmColor}40` }} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

// ─── Global Search ────────────────────────────────────────────────
function GlobalSearch({ contracts, clients, onClose, onViewContract, goToClient }) {
  const [q, setQ] = useState("");
  const inp = useRef();
  useEffect(() => { setTimeout(()=>inp.current?.focus(),80); }, []);
  const results = q.trim().length<1 ? [] : [
    ...clients.filter(c=>c.name.includes(q)||c.phone?.includes(q)).map(c=>({ type:"client", label:c.name, sub:c.phone, obj:c })),
    ...contracts.filter(c=>c.clientName.includes(q)||(c.clientPhone&&c.clientPhone.includes(q))).map(c=>({ type:"contract", label:c.clientName, sub:fmt(revenueOf(c),c.currency), obj:c })),
  ].slice(0,10);
  return (
    <div className="gsearch-wrap" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div style={{ display:"flex", gap:10, marginBottom:14, alignItems:"center" }}>
        <Icon name="search" size={18} color="var(--ac)" />
        <input ref={inp} className="gsearch-inp" value={q} onChange={e=>setQ(e.target.value)} placeholder="ابحث عن عميل، عقد، هاتف..." />
        <button className="btn bgh" style={{ padding:"9px 12px", flexShrink:0 }} onClick={onClose}>إغلاق</button>
      </div>
      {q&&results.length===0&&<EmptyState type="search" />}
      {results.map((r,i)=>(
        <div key={i} className="gresult stagger-item" style={{ animationDelay:`${i*40}ms` }}
          onClick={()=>{ r.type==="contract"?onViewContract(r.obj):goToClient(r.obj.id); onClose(); }}>
          <div style={{ width:36,height:36,borderRadius:"50%",background:"var(--surface2)",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0 }}>
            <Icon name={r.type==="contract"?"contracts":"person"} size={15} color="var(--ac)" />
          </div>
          <div style={{ flex:1 }}>
            <div style={{ fontWeight:700, fontSize:13 }}>{r.label}</div>
            <div style={{ fontSize:10, color:"var(--muted)", marginTop:1 }}>{r.type==="contract"?"عقد":"عميل"} · {r.sub}</div>
          </div>
          <Icon name="back" size={14} color="var(--muted)" />
        </div>
      ))}
    </div>
  );
}

// ─── Contracts Screen (تبويبات المربعات + القائمة) ────────────────
function ContractsScreen({ contracts, clients, onAdd, onEdit, onDelete, onToggle, onView, onVideoUpdate, onCancel, onRefresh }) {
  const { pulling, progress, handlers } = usePullToRefresh(onRefresh||(()=>{}));
  const [cat, setCat] = useState(null);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selectionMode, setSelectionMode] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [bulkConfirm, setBulkConfirm] = useState(null);

  const ptr = pulling && (
    <div className="ptr-indicator" style={{ opacity:progress, transform:`translateY(${(1-progress)*-20}px)` }}>
      <Icon name="refresh" size={14} color="var(--ac)"/>{progress>=1 ? "إطلاق للتحديث" : "اسحب للتحديث"}
    </div>
  );
  const count = k => contracts.filter(c=>contractCat(c)===k).length;
  const toggleSel = id => setSelected(p=>{ const n=new Set(p); n.has(id)?n.delete(id):n.add(id); return n; });
  const exitSel = () => { setSelectionMode(false); setSelected(new Set()); };
  const bulkDelete = () => setBulkConfirm({ msg:`حذف ${selected.size} عقد؟`, onConfirm:()=>{ selected.forEach(id=>onDelete(id)); exitSel(); setBulkConfirm(null); } });
  const bulkCancel = () => setBulkConfirm({ msg:`إلغاء ${selected.size} عقد؟`, icon:"cancel", iconColor:"var(--warn)", confirmLabel:"نعم إلغاء", confirmColor:"var(--warn)", onConfirm:()=>{ selected.forEach(id=>onCancel(id)); exitSel(); setBulkConfirm(null); } });

  const tile = (k, label, hint, wide) => (
    <div key={k} className="stat-card" onClick={()=>{ setCat(k); setFilter("all"); setSearch(""); }}
      style={{ gridColumn:wide?"1/-1":undefined, minHeight:wide?120:150, cursor:"pointer", display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:6, textAlign:"center" }}>
      <div className="stat-val" style={{ fontSize:30 }}>{count(k)}</div>
      <div className="stat-lbl" style={{ justifyContent:"center", marginBottom:0 }}>{label}</div>
      {hint && <div style={{ fontSize:10, color:"var(--muted)" }}>{hint}</div>}
    </div>
  );

  if (!cat) return (
    <div className="screen" style={{ paddingTop:8 }} {...handlers}>
      {ptr}
      <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16 }}>
        <div>
          <div className="screen-title-wrap"><div className="screen-title-glow"/><div className="pt">العقود</div></div>
          <div className="ps">{contracts.length} عقد</div>
        </div>
        <button className="btn bngf" onClick={onAdd} style={{ padding:"8px 16px",fontSize:13 }}><Icon name="contract_plus" size={14} color="#000"/>جديد</button>
      </div>
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10 }}>
        {tile("multi","العقود المتعددة","عقود فيها أكثر من بند",true)}
        {tile("video","عقود الفيديوهات")}
        {tile("design","عقود التصاميم")}
        {tile("ad","عقود الاعلانات الممولة",null,true)}
      </div>
    </div>
  );

  const base = contracts.filter(c=>contractCat(c)===cat);
  const tabs = [
    {key:"all",label:"الكل",count:base.filter(c=>c.status!=="completed"&&c.status!=="cancelled").length},
    {key:"stand_by",label:"انتظار",count:base.filter(c=>c.status==="stand_by").length},
    {key:"active",label:"جارٍ",count:base.filter(c=>c.status==="active").length},
    {key:"pending",label:"معلق",count:base.filter(c=>c.status==="pending").length},
    {key:"completed",label:"مكتمل",count:base.filter(c=>c.status==="completed").length},
    {key:"cancelled",label:"ملغي",count:base.filter(c=>c.status==="cancelled").length},
  ];
  const filtered = [...base].sort((a,b)=>Number(b.id)-Number(a.id))
    .filter(c=>{ if(filter==="all") return c.status!=="completed"&&c.status!=="cancelled"; return c.status===filter; })
    .filter(c=>!search||c.clientName?.includes(search)||c.clientPhone?.includes(search));

  return (
    <div className="screen" style={{ paddingTop:8 }} {...handlers}>
      {ptr}
      {selectionMode&&(
        <div className="selection-banner">
          <span>{selected.size} محدد</span>
          <div style={{ display:"flex",gap:8 }}>
            {selected.size>0&&<><button className="btn" style={{ padding:"5px 12px",fontSize:11,background:"rgba(217,130,130,0.2)",color:"var(--danger)",border:"1px solid rgba(217,130,130,0.3)" }} onClick={bulkDelete}>حذف</button><button className="btn" style={{ padding:"5px 12px",fontSize:11,background:"rgba(217,184,108,0.2)",color:"#d9b86c",border:"1px solid rgba(217,184,108,0.3)" }} onClick={bulkCancel}>إلغاء</button></>}
            <button className="btn bgh" style={{ padding:"5px 12px",fontSize:11 }} onClick={exitSel}>خروج</button>
          </div>
        </div>
      )}
      <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,marginBottom:14 }}>
        <div style={{ display:"flex",alignItems:"center",gap:10 }}>
          <button className="btn bng" style={{ padding:"6px 10px",fontSize:12 }} onClick={()=>{ setCat(null); exitSel(); }}><Icon name="back" size={13} color="var(--text2)"/>رجوع</button>
          <div className="pt" style={{ fontSize:20 }}>{KIND_LBL[cat]}</div>
        </div>
        <button className="btn bngf" onClick={onAdd} style={{ padding:"8px 14px",fontSize:12 }}><Icon name="contract_plus" size={13} color="#000"/>جديد</button>
      </div>
      <div className="sb-wrap"><span className="sb-ico"><Icon name="search" size={14} color="var(--muted)"/></span><input className="sb" value={search} onChange={e=>setSearch(e.target.value)} placeholder="بحث بالاسم أو الهاتف..." style={{ paddingRight:36 }}/></div>
      <div className="tabs">{tabs.map(t=><button key={t.key} className={`tab${filter===t.key?" on":""}`} onClick={()=>setFilter(t.key)}>{t.label}{t.count>0&&<span style={{ marginRight:5,background:filter===t.key?"rgba(0,0,0,0.2)":"var(--surface2)",color:filter===t.key?"#000":"var(--muted)",borderRadius:20,padding:"0 6px",fontSize:9,fontWeight:800 }}>{t.count}</span>}</button>)}</div>
      {filtered.length===0
        ? <EmptyState type={base.length===0?"contracts":"search"} onAdd={base.length===0?onAdd:null}/>
        : filtered.map((c,i)=><ContractCard key={c.id} c={c} onEdit={onEdit} onDelete={onDelete} onToggle={onToggle} onView={onView} onVideoUpdate={onVideoUpdate} onCancel={onCancel} delay={i*40} selected={selected.has(c.id)} selectionMode={selectionMode} onSelect={id=>{ if(!selectionMode) setSelectionMode(true); toggleSel(id); }}/>)}
      {bulkConfirm&&<ConfirmDialog {...bulkConfirm} onCancel={()=>setBulkConfirm(null)}/>}
    </div>
  );
}

// ─── Clients Screen ───────────────────────────────────────────────
function ClientsScreen({ clients, contracts, onAdd, onEdit, onDelete, initialSel, onRefresh }) {
  const [search, setSearch] = useState("");
  const [sel, setSel] = useState(initialSel || null);
  const { pulling, progress, handlers } = usePullToRefresh(onRefresh || (()=>{}));
  const { pulling: pullingDetail, progress: progressDetail, handlers: handlersDetail } = usePullToRefresh(onRefresh || (()=>{}));
  useEffect(() => { if (initialSel) setSel(initialSel); }, [initialSel]);
  const filtered = clients.filter(c => !search || c.name.includes(search) || c.phone?.includes(search));

  const buildClientTimeline = (cl) => {
    const events = [];
    contracts.filter(c => c.clientId === cl.id).forEach(c => {
      if (c.statusHistory) c.statusHistory.forEach(h => {
        events.push({ date: h.date, label: SL[h.status] || h.status, color: SC[h.status] || "var(--muted)" });
      });
      if (c.deposit50Paid) events.push({ date: c.deposit50Date || c.startDate, label: "استلام الدفعة الأولى", color: "#ffffff" });
      if (c.final50Paid) events.push({ date: c.final50Date || c.endDate, label: "استلام الدفعة الثانية", color: "#ffffff" });
    });
    return events.sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 8);
  };

  if (sel) {
    const cl = clients.find(c => c.id === sel);
    if (!cl) { setSel(null); return null; }
    const clc = contracts.filter(c => c.clientId === cl.id);
    const ltv = clc.reduce((s, c) => s + revenueOf(c), 0);
    const timeline = buildClientTimeline(cl);
    const [c1] = nameToGradient(cl.name);
    const clientIdx = clients.findIndex(c => c.id === sel);
    const goNext = () => { const next = clients[clientIdx + 1]; if (next) setSel(next.id); };
    const goPrev = () => { const prev = clients[clientIdx - 1]; if (prev) setSel(prev.id); };

    return (
      <div className="screen" style={{ paddingTop: 8 }} {...handlersDetail}>
        {pullingDetail && (
          <div className="ptr-indicator" style={{ opacity: progressDetail, transform: `translateY(${(1 - progressDetail) * -20}px)` }}>
            <Icon name="refresh" size={14} color="var(--ac)" />{progressDetail >= 1 ? "إطلاق للتحديث" : "اسحب للتحديث"}
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
          <button className="btn bng" style={{ padding: "6px 10px", fontSize: 12 }} onClick={() => setSel(null)}>
            <Icon name="back" size={13} color="var(--text2)" />رجوع
          </button>
          <div className="pt" style={{ flex: 1 }}>{cl.name}</div>
          {clientIdx > 0 && <button className="ico-btn" onClick={goPrev}><Icon name="chevron_right" size={14} /></button>}
          {clientIdx < clients.length - 1 && <button className="ico-btn" onClick={goNext}><Icon name="chevron_left" size={14} /></button>}
        </div>

        <div style={{ background: `linear-gradient(135deg,${c1}18,${c1}0d)`, border: `1px solid ${c1}33`, borderRadius: 20, padding: "20px 16px", marginBottom: 14, boxShadow: `0 8px 32px ${c1}22` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 14 }}>
            <GradientAvatar name={cl.name} size={54} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 18, fontWeight: 800, color: "var(--text)" }}>{cl.name}</div>
              {ltv > 0 && <div style={{ fontSize: 11, fontWeight: 700, marginTop: 3, color: c1 }}>إجمالي العقود: {fmt(ltv)}</div>}
              <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 2 }}>{clc.length} عقد · {clc.filter(c => c.status === "active").length} نشط</div>
            </div>
          </div>
          {[
            { icon: "whatsapp", color: "#ffffff", value: cl.phone },
            { icon: "building", color: "#ffffff", value: cl.address },
            { icon: "doc", color: "var(--muted)", value: cl.notes },
          ].filter(f => f.value).map((f, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 0", borderTop: "1px solid var(--muted2)" }}>
              <div style={{ width: 30, height: 30, borderRadius: 9, background: `${f.color}15`, border: `1px solid ${f.color}25`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <Icon name={f.icon} size={13} color={f.color} />
              </div>
              <span style={{ color: "var(--text2)", fontSize: 13, flex: 1, lineHeight: 1.5 }}>{f.value}</span>
            </div>
          ))}
          <div style={{ display: "flex", gap: 8, marginTop: 14, alignItems: "center" }}>
            <WABtn phone={cl.phone} />
            <button className="btn bng" style={{ flex: 1, fontSize: 12, padding: "9px 14px" }} onClick={() => onEdit(cl)}>
              <Icon name="edit" size={13} color="var(--ac)" />تعديل
            </button>
            <button className="ico-btn red" style={{ width: 38, height: 38, borderRadius: 11 }} onClick={() => { if (confirm("حذف العميل؟")) { onDelete(cl.id); setSel(null); } }}>
              <Icon name="trash" size={14} color="var(--danger)" />
            </button>
          </div>
        </div>

        <div className="sec-hdr"><span className="sec-title">عقوده ({clc.length})</span></div>
        {clc.length === 0
          ? <div style={{ color: "var(--muted)", fontSize: 13, textAlign: "center", padding: "16px 0" }}>لا توجد عقود</div>
          : clc.map(c => (
            <div key={c.id} className="tx-card" style={{ borderRight: `3px solid ${SC[c.status]}`, boxShadow: `0 4px 16px ${SC[c.status]}14` }}>
              <div className="tx-icon" style={{ background: `${SC[c.status]}18`, boxShadow: `0 2px 8px ${SC[c.status]}22` }}><Icon name="contracts" size={16} color={SC[c.status]} /></div>
              <div style={{ flex: 1 }}><div className="tx-name">{KIND_LBL[contractCat(c)]}{c.videoCount ? ` · ${c.videoCount} فيديو` : ""}</div><div className="tx-sub">{fmtDate(c.startDate)}</div></div>
              <div><div style={{ fontSize: 13, fontWeight: 800, color: SC[c.status] }}>{fmt(revenueOf(c), c.currency)}</div><span className="badge" style={{ color: SC[c.status], background: SC[c.status] + "18", borderColor: SC[c.status] + "44" }}>{SL[c.status]}</span></div>
            </div>
          ))}

        {timeline.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <div className="sec-hdr"><div style={{ display: "flex", alignItems: "center", gap: 8 }}><span className="sec-title">التسلسل الزمني</span></div></div>
            <div className="card">
              {timeline.map((ev, i) => (
                <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "6px 0" }}>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "center", flexShrink: 0 }}>
                    <div style={{ width: 10, height: 10, borderRadius: "50%", background: ev.color, boxShadow: `0 0 8px ${ev.color}88` }} />
                    {i < timeline.length - 1 && <div style={{ width: 2, height: 20, background: "var(--muted2)", margin: "3px 0" }} />}
                  </div>
                  <div style={{ paddingBottom: i < timeline.length - 1 ? 4 : 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: ev.color }}>{ev.label}</div>
                    <div style={{ fontSize: 10, color: "var(--muted)" }}>{fmtDate(ev.date)}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="screen" style={{ paddingTop: 8 }} {...handlers}>
      {pulling && (
        <div className="ptr-indicator" style={{ opacity: progress, transform: `translateY(${(1 - progress) * -20}px)` }}>
          <Icon name="refresh" size={14} color="var(--ac)" />{progress >= 1 ? "إطلاق للتحديث" : "اسحب للتحديث"}
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div>
          <div className="screen-title-wrap"><div className="screen-title-glow" /><div className="pt">العملاء</div></div>
          <div className="ps">{clients.length} عميل</div>
        </div>
        <button className="btn bngf" onClick={onAdd} style={{ padding: "8px 16px", fontSize: 13 }}><Icon name="user_plus" size={14} color="#000" />عميل</button>
      </div>
      <div className="sb-wrap">
        <span className="sb-ico"><Icon name="search" size={14} color="var(--muted)" /></span>
        <input className="sb" value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث..." style={{ paddingRight: 36 }} />
      </div>
      {filtered.length === 0
        ? <EmptyState type="clients" onAdd={clients.length === 0 ? onAdd : null} />
        : filtered.map((cl, i) => {
          const ltv = contracts.filter(c => c.clientId === cl.id).reduce((s, c) => s + revenueOf(c), 0);
          const lastContract = contracts.filter(c => c.clientId === cl.id).sort((a, b) => Number(b.id) - Number(a.id))[0];
          const [g1] = nameToGradient(cl.name);
          return (
            <div key={cl.id} className="clic stagger-item" style={{ animationDelay: `${i * 40}ms`, borderColor: `${g1}33`, boxShadow: `0 4px 20px ${g1}14` }} onClick={() => setSel(cl.id)}>
              <GradientAvatar name={cl.name} size={42} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="clic-name">{cl.name}</div>
                <div className="clic-sub">{[cl.phone, `${contracts.filter(c => c.clientId === cl.id).length} عقد`, ltv > 0 ? fmt(ltv) : null].filter(Boolean).join(" · ")}</div>
                {lastContract && (
                  <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 3 }}>
                    <div style={{ width: 5, height: 5, borderRadius: "50%", background: SC[lastContract.status], boxShadow: `0 0 4px ${SC[lastContract.status]}` }} />
                    <span style={{ fontSize: 9, color: SC[lastContract.status], fontWeight: 700 }}>{SL[lastContract.status]}</span>
                    <span style={{ fontSize: 9, color: "var(--muted)" }}>· آخر عقد</span>
                  </div>
                )}
              </div>
              <WABtn phone={cl.phone} sm />
            </div>
          );
        })}
    </div>
  );
}

// ─── Income Screen ────────────────────────────────────────────────
function IncomeScreen({ contracts, clients, onRefresh }) {
  const [incomeTab, setIncomeTab] = useState("overview");
  const { pulling, progress, handlers } = usePullToRefresh(onRefresh || (()=>{}));
  const live = contracts.filter(c=>c.status!=="cancelled");
  const sumType = (type, field) => contracts.reduce((s,c)=>s+getItems(c).filter(i=>i.type===type).reduce((a,i)=>a+Number(i[field]||0),0),0);
  const thirtyAgo = new Date(); thirtyAgo.setDate(thirtyAgo.getDate()-30);
  const last30 = contracts.filter(c=>c.startDate&&new Date(c.startDate)>=thirtyAgo).reduce((s,c)=>s+revenueOf(c),0);
  const yearT = contracts.filter(c=>c.startDate&&new Date(c.startDate).getFullYear()===NOW.getFullYear()).reduce((s,c)=>s+revenueOf(c),0);
  const allCollected = contracts.reduce((s,c)=>s+paidOf(c),0);
  const pend = live.reduce((s,c)=>s+Math.max(0,totalOf(c)-paidOf(c)),0);
  const activeT = contracts.filter(c=>c.status==="active").reduce((s,c)=>s+revenueOf(c),0);

  const clientTotals = clients.map(cl=>{
    const clc = contracts.filter(c=>c.clientId===cl.id);
    return { id:cl.id, name:cl.name, total:clc.reduce((s,c)=>s+revenueOf(c),0), collected:clc.reduce((s,c)=>s+paidOf(c),0), count:clc.length };
  }).filter(c=>c.total>0).sort((a,b)=>b.total-a.total);

  const unpaidInvoices = live.map(c=>({ ...c, unpaidAmt:Math.max(0,totalOf(c)-paidOf(c)), unpaidLabel:paidOf(c)===0?"كامل المبلغ":"متبقي من العقد" }))
    .filter(c=>c.unpaidAmt>0).sort((a,b)=>b.unpaidAmt-a.unpaidAmt);

  const stats = [
    {l:"آخر 30 يوم", v:fmt(last30), icon:"clock", color:"var(--muted)"},
    {l:String(NOW.getFullYear()), v:fmt(yearT), icon:"income", color:"var(--muted)"},
    {l:"محصّل", v:fmt(allCollected), icon:"check", ac:true, color:"#ffffff"},
    {l:"متوقع", v:fmt(pend), icon:"calendar", color:"var(--muted)"},
    {l:"فيديوهات (إيراد)", v:fmt(sumType("video","amount")), icon:"contracts", color:"var(--muted)"},
    {l:"تصاميم (إيراد)", v:fmt(sumType("design","sale")), icon:"contracts", color:"var(--muted)"},
    {l:"تصاميم (مكسب)", v:fmt(sumType("design","profit")), icon:"check", color:"var(--muted)"},
    {l:"إعلانات (إيراد)", v:fmt(sumType("ad","sale")), icon:"contracts", color:"var(--muted)"},
    {l:"إعلانات (مكسب)", v:fmt(sumType("ad","profit")), icon:"check", color:"var(--muted)"},
    {l:"العقود النشطة", v:fmt(activeT), icon:"check", color:"var(--muted)"},
  ];

  const exportReport = () => {
    const rows = contracts.map(c=>`<tr><td>${esc(KIND_LBL[contractCat(c)])}</td><td>${esc(c.clientName)}</td><td>${fmt(totalOf(c),c.currency)}</td><td>${fmt(paidOf(c),c.currency)}</td><td>${SL[c.status]}</td><td>${fmtDate(c.startDate)}</td></tr>`).join("");
    printHTML(`<head><meta charset="UTF-8"/><title>تقرير مالي — فارق</title><style>${tajawalFaces(window.location.origin)}@page{margin:0}body{margin:0;font-family:'Tajawal',sans-serif;direction:rtl;color:#111;padding:32px;}table{width:100%;border-collapse:collapse;font-size:14px;color:inherit;}tr{break-inside:avoid;}.sp td{border:0;height:28px;padding:0;}th,td{border:1px solid #e6c4c2;padding:8px 12px;text-align:right;}th{background:#b5524f;color:#fff;font-weight:700;}h2{margin-bottom:4px;color:#b5524f;}p{color:#666;font-size:13px;}</style></head><body><h2>تقرير مالي — شركة فارق للإنتاج</h2><p>تاريخ التصدير: ${new Date().toLocaleDateString("ar-LY")}</p><p>إجمالي المحصّل: ${fmt(allCollected)} | غير محصّل: ${fmt(pend)}</p><table><thead><tr class="sp"><td colspan="6"></td></tr><tr><th>النوع</th><th>العميل</th><th>إجمالي العقد</th><th>المحصّل</th><th>الحالة</th><th>تاريخ البدء</th></tr></thead><tbody>${rows}</tbody><tfoot><tr class="sp"><td colspan="6"></td></tr></tfoot></table></body>`);
  };

  return (
    <div className="screen" style={{ paddingTop:0 }} {...handlers}>
      {pulling && (
        <div className="ptr-indicator" style={{ opacity:progress, transform:`translateY(${(1-progress)*-20}px)` }}>
          <Icon name="refresh" size={14} color="var(--ac)"/>{progress>=1 ? "إطلاق للتحديث" : "اسحب للتحديث"}
        </div>
      )}
      <div className="hero-card hero-card-shadow">
        <div className="hero-dots"/>
        <div style={{ position:"relative",zIndex:1 }}>
          <div className="hero-lbl">إجمالي المحصّل</div>
          <div className="hero-amount">{allCollected.toLocaleString("en-US",{minimumFractionDigits:2})} <span style={{ fontSize:16,fontWeight:400,color:"rgba(255,255,255,0.4)",WebkitTextFillColor:"rgba(255,255,255,0.4)" }}>LYD</span></div>
          <div style={{ display:"flex",gap:10,alignItems:"center" }}>
            <div className="hero-change"><Icon name="check" size={12} color="var(--ac)"/>{String(NOW.getFullYear())} · كل الأنواع</div>
            <button onClick={exportReport} style={{ padding:"4px 10px",borderRadius:8,border:"1px solid rgba(255,255,255,0.2)",background:"rgba(255,255,255,0.1)",color:"rgba(255,255,255,0.8)",cursor:"pointer",fontSize:10,fontWeight:700,fontFamily:"var(--font)",display:"flex",alignItems:"center",gap:5 }}><Icon name="download" size={10} color="rgba(255,255,255,0.8)"/>تصدير PDF</button>
          </div>
        </div>
      </div>

      <div className="tabs" style={{ marginBottom:14 }}>
        {[{key:"overview",label:"نظرة عامة"},{key:"clients",label:"حسب العميل"},{key:"unpaid",label:`غير محصّل (${unpaidInvoices.length})`}].map(t=>(
          <button key={t.key} className={`tab${incomeTab===t.key?" on":""}`} onClick={()=>setIncomeTab(t.key)}>{t.label}</button>
        ))}
      </div>

      {incomeTab==="overview"&&(
        <>
          {pend>0&&(
            <div className="unpaid-banner" style={{ marginBottom:16 }}>
              <div>
                <div style={{ fontSize:10,color:"var(--danger)",fontWeight:700,marginBottom:2 }}>إجمالي غير المحصّل</div>
                <div style={{ fontSize:18,fontWeight:700,color:"var(--danger)",fontVariantNumeric:"tabular-nums" }}>{pend.toLocaleString("en-US",{minimumFractionDigits:2})} LYD</div>
              </div>
              <Icon name="alert" size={22} color="var(--danger)"/>
            </div>
          )}
          <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:10 }}>
            {stats.map((s,i)=>(
              <div key={s.l} className="stat-card stagger-item" style={{ animationDelay:`${i*50}ms`,boxShadow:"0 4px 20px rgba(0,0,0,0.08)",border:"1px solid var(--card-border)" }}>
                <div className="stat-lbl" style={{ color:s.color }}><Icon name={s.icon} size={12} color={s.color}/>{s.l}</div>
                <div className={`stat-val sm${s.ac?" ac":""}`} style={{ color:s.ac?"#ffffff":"var(--text)" }}>{s.v}</div>
              </div>
            ))}
          </div>
          <div className="sec-hdr"><span className="sec-title">المحصّل حديثاً</span></div>
          {contracts.filter(c=>paidOf(c)>0).length===0
            ? <EmptyState type="income"/>
            : contracts.filter(c=>paidOf(c)>0).slice(0,6).map((c,i)=>(
              <div key={c.id} className="tx-card stagger-item" style={{ animationDelay:`${i*40}ms`,boxShadow:"0 4px 16px rgba(143,217,174,0.12)" }}>
                <div className="tx-icon" style={{ boxShadow:"0 2px 10px rgba(143,217,174,0.2)" }}><Icon name="income" size={16} color="var(--ac)"/></div>
                <div style={{ flex:1,minWidth:0 }}><div className="tx-name">{c.clientName}</div><div className="tx-sub">{KIND_LBL[contractCat(c)]}</div></div>
                <div className="tx-amt pos">{fmt(paidOf(c),c.currency)}</div>
              </div>
            ))
          }
        </>
      )}

      {incomeTab==="clients"&&(
        <>
          <div className="card" style={{ marginBottom:12 }}>
            <div style={{ fontSize:13,fontWeight:800,color:"var(--text)",marginBottom:14 }}>توزيع الإيرادات</div>
            <PieChart data={clientTotals.map(c=>({name:c.name,value:c.total}))}/>
          </div>
          {clientTotals.length===0?<EmptyState type="income"/>:clientTotals.map((cl,i)=>(
            <div key={cl.id} className="card stagger-item" style={{ marginBottom:8,animationDelay:`${i*40}ms` }}>
              <div style={{ display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:8 }}>
                <div style={{ display:"flex",alignItems:"center",gap:10 }}><GradientAvatar name={cl.name} size={32}/><div><div style={{ fontSize:14,fontWeight:700 }}>{cl.name}</div><div style={{ fontSize:10,color:"var(--muted)",marginTop:2 }}>{cl.count} عقد</div></div></div>
                <div style={{ textAlign:"left" }}><div style={{ fontSize:14,fontWeight:800,color:"var(--ac)" }}>{fmt(cl.total)}</div><div style={{ fontSize:10,color:"var(--muted)",marginTop:1 }}>محصّل: {fmt(cl.collected)}</div></div>
              </div>
              <div className="pbar"><div className="pfill" style={{ width:`${cl.total>0?(cl.collected/cl.total)*100:0}%` }}/></div>
            </div>
          ))}
        </>
      )}

      {incomeTab==="unpaid"&&(
        <>
          {unpaidInvoices.length===0
            ? <div style={{ textAlign:"center",padding:"30px 0" }}><div style={{ fontSize:32,marginBottom:10 }}>✅</div><div style={{ fontWeight:700,color:"var(--ac)",fontSize:14 }}>كل المدفوعات محصّلة!</div></div>
            : unpaidInvoices.map((c,i)=>(
              <div key={c.id} className="unpaid-row stagger-item" style={{ animationDelay:`${i*40}ms` }}>
                <div>
                  <div style={{ fontSize:13,fontWeight:700,color:"var(--text)" }}>{c.clientName} · {KIND_LBL[contractCat(c)]}</div>
                  <div style={{ fontSize:10,color:"var(--muted)",marginTop:2 }}>{c.unpaidLabel} · {c.final50Date?fmtDate(c.final50Date):fmtDate(c.deposit50Date)}</div>
                </div>
                <div style={{ textAlign:"left" }}>
                  <div style={{ fontSize:14,fontWeight:800,color:"var(--danger)" }}>{fmt(c.unpaidAmt,c.currency)}</div>
                  <span className="badge" style={{ color:SC[c.status],background:SC[c.status]+"18",borderColor:SC[c.status]+"44" }}>{SL[c.status]}</span>
                </div>
              </div>
            ))
          }
        </>
      )}
    </div>
  );
}

// ─── Ideas Screen ─────────────────────────────────────────────────
function pickClientContract(contracts, clientId) {
  const rank = { active:0, pending:1, stand_by:2 };
  return contracts
    .filter(c => c.clientId === clientId && c.status !== "cancelled" && c.status !== "completed")
    .sort((a,b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || Number(b.id) - Number(a.id))[0] || null;
}

function IdeaCard({ idea, index, canCount, busy, onChange, onToggleDone, onDelete, delay=0 }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(idea.title || "");
  const [script, setScript] = useState(idea.script || "");
  const [saved, setSaved] = useState(false);
  const color = idea.done ? "#ffffff" : "#d9b86c";
  const dirty = title !== (idea.title || "") || script !== (idea.script || "");

  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => { onChange({ title, script }); setSaved(true); setTimeout(()=>setSaved(false), 1500); }, 800);
    return () => clearTimeout(t);
  }, [title, script]);

  const flush = () => { if (dirty) onChange({ title, script }); };

  return (
    <div className={`idea-card${idea.done?" done":""}${open?" open":""}`} style={{ animationDelay:`${delay}ms` }}>
      <div style={{ position:"absolute",right:0,top:0,bottom:0,width:3,background:color,boxShadow:`0 0 10px ${color}88`,zIndex:1 }}/>
      <div className="idea-head" onClick={()=>{ if (open) flush(); setOpen(p=>!p); }}>
        <div className="idea-num" style={{ color, borderColor:`${color}55`, background:`${color}14`, boxShadow:`0 0 12px ${color}33` }}>{index+1}</div>
        <div style={{ flex:1, minWidth:0 }}>
          <div className="idea-title" style={{ textDecoration:idea.done?"line-through":"none", opacity:idea.done?0.7:1 }}>{idea.title||"فكرة بدون عنوان"}</div>
          <div className="idea-sub">{idea.script?"السكريبت جاهز":"بدون سكريبت"}{idea.doneAt?` · نُفذت ${fmtDate(idea.doneAt)}`:""}</div>
        </div>
        <span className="badge" style={{ color, background:`${color}18`, borderColor:`${color}44`, boxShadow:`0 2px 8px ${color}22` }}>{idea.done?"تم التنفيذ":"قيد التنفيذ"}</span>
        <div className={`cc-expand-btn${open?" open":""}`}><Icon name="chevron_down" size={14} color="currentColor"/></div>
      </div>

      {open && (
        <div className="idea-body">
          <div className="fg" style={{ marginBottom:10 }}>
            <label className="flbl">عنوان الفكرة</label>
            <input className="finp" value={title} onChange={e=>setTitle(e.target.value)} onBlur={flush} placeholder="عنوان الفكرة"/>
          </div>
          <div className="fg" style={{ marginBottom:12 }}>
            <label className="flbl" style={{ display:"flex", alignItems:"center", gap:6 }}>
              <Icon name="pen" size={11} color="var(--ac)"/>السكريبت
              <span style={{ marginRight:"auto", fontSize:9, fontWeight:700, color:dirty?"var(--warn)":saved?"var(--ac)":"transparent", transition:"color .2s" }}>{dirty?"جارٍ الحفظ...":"✓ تم الحفظ"}</span>
            </label>
            <textarea className="fta idea-script" value={script} onChange={e=>setScript(e.target.value)} onBlur={flush} placeholder="اكتب السكريبت هنا..."/>
          </div>
          {!idea.done && !canCount && (
            <div style={{ fontSize:10, color:"var(--warn)", fontWeight:700, marginBottom:8, display:"flex", alignItems:"center", gap:5 }}>
              <Icon name="alert" size={11} color="var(--warn)"/>لا يوجد عقد جارٍ أو اكتملت فيديوهات العقد
            </div>
          )}
          <div style={{ display:"flex", gap:8 }}>
            <button className={`idea-done-btn${idea.done?" undo":""}`} onClick={onToggleDone} disabled={busy || (!idea.done && !canCount)}>
              <Icon name={idea.done?"refresh":"check"} size={14} color={idea.done?"var(--ac)":"#000"}/>
              {idea.done ? "تراجع عن التنفيذ" : "تم التنفيذ"}
            </button>
            <button className="ico-btn red" style={{ width:42, height:42, borderRadius:12 }} onClick={onDelete}><Icon name="trash" size={14} color="var(--danger)"/></button>
          </div>
        </div>
      )}
    </div>
  );
}

function IdeasScreen({ clients, contracts, ideas, onAddIdea, onUpdateIdea, onDeleteIdea, onVideoUpdate, onRefresh, initialSel }) {
  const [sel, setSel] = useState(initialSel || null);
  const [search, setSearch] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [filter, setFilter] = useState("all");
  const [confirmDel, setConfirmDel] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (initialSel) setSel(initialSel); }, [initialSel]);
  const { pulling, progress, handlers } = usePullToRefresh(onRefresh || (()=>{}));

  const addIdea = async clientId => {
    if (!newTitle.trim()) return;
    haptic("light");
    const t = newTitle.trim();
    setNewTitle("");
    await onAddIdea(clientId, t);
  };

  const toggleDone = async idea => {
    if (busy) return;
    if (!idea.done) {
      const ct = pickClientContract(contracts, idea.clientId);
      if (!ct) { alert("لا يوجد عقد جارٍ لهذا العميل"); return; }
      const vc = Number(ct.videoCount||0), vd = Number(ct.videoDone||0);
      if (vc > 0 && vd >= vc) { alert("اكتملت كل فيديوهات العقد"); return; }
      setBusy(true); haptic("medium");
      await onVideoUpdate(ct.id, vd + 1);
      await onUpdateIdea(idea.id, { done:true, doneAt:new Date().toISOString(), contractId:ct.id });
      setBusy(false);
    } else {
      setBusy(true);
      const ct = contracts.find(c => c.id === idea.contractId) || pickClientContract(contracts, idea.clientId);
      if (ct) await onVideoUpdate(ct.id, Math.max(0, Number(ct.videoDone||0) - 1));
      await onUpdateIdea(idea.id, { done:false, doneAt:null, contractId:null });
      setBusy(false);
    }
  };

  const ptr = pulling && (
    <div className="ptr-indicator" style={{ opacity:progress, transform:`translateY(${(1-progress)*-20}px)` }}>
      <Icon name="refresh" size={14} color="var(--ac)"/>{progress>=1?"إطلاق للتحديث":"اسحب للتحديث"}
    </div>
  );

  const cl = sel ? clients.find(c => c.id === sel) : null;

  if (sel && cl) {
    const [c1, c2] = nameToGradient(cl.name);
    const ct = pickClientContract(contracts, cl.id);
    const vc = Number(ct?.videoCount||0), vd = Number(ct?.videoDone||0);
    const vpct = vc > 0 ? Math.round((vd/vc)*100) : 0;
    const canCount = !!ct && !(vc > 0 && vd >= vc);
    const clIdeas = ideas.filter(i => i.clientId === cl.id);
    const doneN = clIdeas.filter(i => i.done).length;
    const shown = clIdeas.filter(i => filter==="all" ? true : filter==="done" ? i.done : !i.done);
    const tabs = [
      { key:"all", label:"الكل", count:clIdeas.length },
      { key:"todo", label:"قيد التنفيذ", count:clIdeas.length-doneN },
      { key:"done", label:"منفذة", count:doneN },
    ];
    return (
      <div className="screen" style={{ paddingTop:8 }} {...handlers}>
        {ptr}
        <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:16 }}>
          <button className="btn bng" style={{ padding:"6px 10px", fontSize:12 }} onClick={()=>{ setSel(null); setFilter("all"); setNewTitle(""); }}>
            <Icon name="back" size={13} color="var(--text2)"/>رجوع
          </button>
          <div className="pt" style={{ flex:1 }}>{cl.name}</div>
        </div>

        <div style={{ background:`linear-gradient(135deg,${c1}18,${c2}0d)`, border:`1px solid ${c1}33`, borderRadius:20, padding:"18px 16px", marginBottom:14, boxShadow:`0 8px 32px ${c1}22` }}>
          <div style={{ display:"flex", alignItems:"center", gap:14, marginBottom:14 }}>
            <GradientAvatar name={cl.name} size={50}/>
            <div style={{ flex:1 }}>
              <div style={{ fontSize:16, fontWeight:800, color:"var(--text)" }}>{cl.name}</div>
              <div style={{ fontSize:10, color:"var(--muted)", marginTop:3 }}>{ct ? `عقد ${SL[ct.status]}` : "لا يوجد عقد جارٍ"}</div>
            </div>
            {vc > 0 && <ProgressRing pct={vpct} size={52} stroke={4} color={vpct===100?"var(--ac)":c1}/>}
          </div>

          {ct ? (
            <div className="vpsec" style={{ marginTop:0 }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:8 }}>
                <span style={{ fontSize:10, color:"var(--muted)", fontWeight:700 }}>الفيديوهات المنجزة (من العقد)</span>
                <span style={{ fontSize:12, fontWeight:900, color:"var(--ac)" }}>{vd}{vc>0?`/${vc}`:""}</span>
              </div>
              {vc > 0 && <VideoDots done={vd} total={vc} color={SC[ct.status]}/>}
            </div>
          ) : (
            <div className="alr aw" style={{ marginBottom:0 }}><Icon name="alert" size={13} color="currentColor"/>أضف عقداً لهذا العميل حتى يُحتسب التنفيذ</div>
          )}

          <div style={{ display:"grid", gridTemplateColumns:"repeat(3,1fr)", gap:8, marginTop:12 }}>
            <div className="idea-stat"><div className="idea-stat-v" style={{ color:"var(--text)" }}>{clIdeas.length}</div><div className="idea-stat-l">الأفكار</div></div>
            <div className="idea-stat"><div className="idea-stat-v" style={{ color:"#ffffff", textShadow:"0 0 10px rgba(143,217,174,0.5)" }}>{doneN}</div><div className="idea-stat-l">منفذة</div></div>
            <div className="idea-stat"><div className="idea-stat-v" style={{ color:"#d9b86c" }}>{clIdeas.length-doneN}</div><div className="idea-stat-l">متبقية</div></div>
          </div>
        </div>

        <div className="card" style={{ padding:12, marginBottom:12 }}>
          <div style={{ display:"flex", gap:8 }}>
            <input className="finp" value={newTitle} onChange={e=>setNewTitle(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addIdea(cl.id)} placeholder="عنوان فكرة جديدة..."/>
            <button className="btn bngf" style={{ flexShrink:0 }} onClick={()=>addIdea(cl.id)}><Icon name="plus" size={14} color="#000"/>إضافة</button>
          </div>
        </div>

        <div className="tabs">
          {tabs.map(t=><button key={t.key} className={`tab${filter===t.key?" on":""}`} onClick={()=>setFilter(t.key)}>{t.label}<span style={{ marginRight:5, background:filter===t.key?"rgba(0,0,0,0.2)":"var(--surface2)", color:filter===t.key?"#000":"var(--muted)", borderRadius:20, padding:"0 6px", fontSize:9, fontWeight:800 }}>{t.count}</span></button>)}
        </div>

        {shown.length === 0 ? (
          <div style={{ textAlign:"center", padding:"36px 16px" }}>
            <div style={{ width:64, height:64, borderRadius:20, margin:"0 auto 14px", background:"rgba(217,184,108,0.1)", border:"1px solid rgba(217,184,108,0.3)", boxShadow:"0 0 24px rgba(217,184,108,0.2)", display:"flex", alignItems:"center", justifyContent:"center" }}>
              <Icon name="bulb" size={28} color="#d9b86c"/>
            </div>
            <div style={{ fontWeight:700, color:"var(--text)", fontSize:15, marginBottom:6 }}>لا توجد أفكار هنا</div>
            <div style={{ color:"var(--muted)", fontSize:12 }}>أضف أول فكرة لهذا العميل من الأعلى</div>
          </div>
        ) : shown.map((idea, i) => (
          <IdeaCard key={idea.id} idea={idea} index={clIdeas.findIndex(x=>x.id===idea.id)} canCount={canCount} busy={busy} delay={i*40}
            onChange={patch=>onUpdateIdea(idea.id, patch)}
            onToggleDone={()=>toggleDone(idea)}
            onDelete={()=>setConfirmDel(idea.id)}/>
        ))}

        {confirmDel && <ConfirmDialog msg="حذف هذه الفكرة؟" onCancel={()=>setConfirmDel(null)} onConfirm={async()=>{ await onDeleteIdea(confirmDel); setConfirmDel(null); }}/>}
      </div>
    );
  }

  const filteredClients = clients
    .filter(c => contracts.some(ct => ct.clientId === c.id && (ct.status === "active" || ct.status === "pending")))
    .filter(c => !search || c.name.includes(search) || c.phone?.includes(search));
  return (
    <div className="screen" style={{ paddingTop:8 }} {...handlers}>
      {ptr}
      <div style={{ marginBottom:16 }}>
        <div className="screen-title-wrap"><div className="screen-title-glow"/><div className="pt">الأفكار</div></div>
        <div className="ps">{ideas.length} فكرة · {ideas.filter(i=>i.done).length} منفذة</div>
      </div>
      <div className="sb-wrap"><span className="sb-ico"><Icon name="search" size={14} color="var(--muted)"/></span><input className="sb" value={search} onChange={e=>setSearch(e.target.value)} placeholder="بحث عن عميل..." style={{ paddingRight:36 }}/></div>

      {filteredClients.length === 0
        ? <EmptyState type={clients.length===0?"clients":"search"}/>
        : filteredClients.map((c, i) => {
          const [g1] = nameToGradient(c.name);
          const clIdeas = ideas.filter(x => x.clientId === c.id);
          const doneN = clIdeas.filter(x => x.done).length;
          const ct = pickClientContract(contracts, c.id);
          const vc = Number(ct?.videoCount||0), vd = Number(ct?.videoDone||0);
          return (
            <div key={c.id} className="clic stagger-item" style={{ animationDelay:`${i*40}ms`, borderColor:`${g1}33`, boxShadow:`0 4px 20px ${g1}14`, flexDirection:"column", alignItems:"stretch", gap:10 }} onClick={()=>setSel(c.id)}>
              <div style={{ display:"flex", alignItems:"center", gap:12 }}>
                <GradientAvatar name={c.name} size={42}/>
                <div style={{ flex:1, minWidth:0 }}>
                  <div className="clic-name">{c.name}</div>
                  <div className="clic-sub">{clIdeas.length} فكرة · {doneN} منفذة</div>
                </div>
                {ct && vc > 0 && <span className="badge" style={{ color:"#ffffff", background:"rgba(143,217,174,0.1)", borderColor:"rgba(143,217,174,0.3)", boxShadow:"0 0 10px rgba(143,217,174,0.15)" }}>{vd}/{vc} فيديو</span>}
                <Icon name="chevron_left" size={14} color="var(--muted)"/>
              </div>
              {clIdeas.length > 0 && <div className="pbar" style={{ margin:0 }}><div className="pfill" style={{ width:`${(doneN/clIdeas.length)*100}%` }}/></div>}
            </div>
          );
        })}
    </div>
  );
}

// ─── Settings Screen ──────────────────────────────────────────────
function SettingsScreen({ settings, onSave, theme, onThemeChange, onRefresh }) {
  const [f, setF] = useState({ ...settings });
  const { pulling, progress, handlers } = usePullToRefresh(onRefresh || (()=>{}));
  const [pwForm, setPwForm] = useState({ old:"", new1:"", new2:"", err:"", ok:false });
  const s = (k,v) => { const ns={...f,[k]:v}; setF(ns); onSave(ns); };

  const changePw = () => {
    const stored = JSON.parse(localStorage.getItem("fareq_pw")||JSON.stringify(DEFAULT_CREDENTIALS));
    if (pwForm.old!==stored.pass) { setPwForm(p=>({...p,err:"كلمة المرور الحالية غلط",ok:false})); return; }
    if (pwForm.new1!==pwForm.new2) { setPwForm(p=>({...p,err:"كلمتا المرور لا تتطابقان",ok:false})); return; }
    if (pwForm.new1.length<4) { setPwForm(p=>({...p,err:"كلمة المرور قصيرة جداً",ok:false})); return; }
    localStorage.setItem("fareq_pw",JSON.stringify({...stored,pass:pwForm.new1}));
    setPwForm({old:"",new1:"",new2:"",err:"",ok:true});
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

  const Toggle = ({val,onToggle}) => <button className={`toggle${val?" on":""}`} onClick={onToggle}/>;

  return (
    <div className="screen" style={{ paddingTop:8 }} {...handlers}>
      {pulling && (
        <div className="ptr-indicator" style={{ opacity:progress, transform:`translateY(${(1-progress)*-20}px)` }}>
          <Icon name="refresh" size={14} color="var(--ac)"/>{progress>=1 ? "إطلاق للتحديث" : "اسحب للتحديث"}
        </div>
      )}
      <div>
        <div className="screen-title-wrap"><div className="screen-title-glow"/><div className="pt">الإعدادات</div></div>
        <div className="ps">تخصيص التطبيق</div>
      </div>
      <div style={{ marginTop:16 }}><div className="sh">ملف الشركة</div></div>
      <div className="card">
        <div className="fg" style={{ marginBottom:10 }}><label className="flbl">اسم الشركة</label><input className="finp" value={f.companyName||""} onChange={e=>s("companyName",e.target.value)} placeholder="شركة فارق للإنتاج"/></div>
        <div className="fg" style={{ marginBottom:10 }}><label className="flbl">رقم الهاتف</label><input className="finp" value={f.companyPhone||""} onChange={e=>s("companyPhone",e.target.value)} placeholder="0920953918"/></div>
        <div className="fg"><label className="flbl">وصف الشركة</label><input className="finp" value={f.companyDesc||""} onChange={e=>s("companyDesc",e.target.value)} placeholder="FAREQ Productions"/></div>
      </div>
      <div className="sh">التفضيلات</div>
      <div className="card">
        <div className="settings-row">
          <div><div className="settings-lbl">الوضع الداكن</div><div className="settings-sub">المظهر الحالي: {theme==="dark"?"داكن":"فاتح"}</div></div>
          <Toggle val={theme==="dark"} onToggle={()=>onThemeChange(theme==="dark"?"light":"dark")}/>
        </div>
        <div className="settings-row">
          <div><div className="settings-lbl">العملة الافتراضية</div></div>
          <select className="fsel" style={{ width:"auto" }} value={f.defaultCurrency||"LYD"} onChange={e=>s("defaultCurrency",e.target.value)}>
            <option value="LYD">دينار ليبي</option><option value="SAR">ريال سعودي</option><option value="AED">درهم إماراتي</option><option value="USD">دولار</option>
          </select>
        </div>
        <div className="settings-row">
          <div><div className="settings-lbl">التنبيهات</div><div className="settings-sub">تنبيهات الدفعات ومواعيد انتهاء العقود</div></div>
          <Toggle val={f.notifyPayments!==false} onToggle={()=>{ const v=!(f.notifyPayments!==false); s("notifyPayments",v); s("notifyExpiry",v); }}/>
        </div>
      </div>

      <div className="sh">الأمان</div>
      <div className="card">
        <div style={{ fontSize:13,fontWeight:700,marginBottom:10,color:"var(--text)",display:"flex",alignItems:"center",gap:7 }}><Icon name="lock" size={14} color="var(--ac)"/>تغيير كلمة المرور</div>
        <div style={{ display:"flex",flexDirection:"column",gap:8 }}>
          <input className="finp" type="password" placeholder="كلمة المرور الحالية" value={pwForm.old} onChange={e=>setPwForm(p=>({...p,old:e.target.value}))}/>
          <input className="finp" type="password" placeholder="كلمة المرور الجديدة" value={pwForm.new1} onChange={e=>setPwForm(p=>({...p,new1:e.target.value}))}/>
          <input className="finp" type="password" placeholder="تأكيد كلمة المرور" value={pwForm.new2} onChange={e=>setPwForm(p=>({...p,new2:e.target.value}))}/>
          {pwForm.err&&<div style={{ color:"var(--danger)",fontSize:11 }}>{pwForm.err}</div>}
          {pwForm.ok&&<div style={{ color:"var(--ac)",fontSize:11 }}>✓ تم تغيير كلمة المرور</div>}
          <button className="btn bngf" onClick={changePw} style={{ alignSelf:"flex-start" }}>تغيير</button>
        </div>
      </div>
      <div className="sh">النسخ الاحتياطي</div>
      <div className="card">
        <div style={{ display:"flex",gap:10,flexWrap:"wrap" }}>
          <button className="btn bng" onClick={exportBackup} style={{ flex:1 }}><Icon name="download" size={14} color="var(--ac)"/>تصدير نسخة</button>
          <button className="btn bng" onClick={importBackup} style={{ flex:1 }}><Icon name="database" size={14} color="var(--ac)"/>استيراد</button>
        </div>
        <div style={{ fontSize:10,color:"var(--muted)",marginTop:8 }}>يشمل النسخ الاحتياطي: الإعدادات</div>
      </div>
      <div className="sh">الحساب</div>
      <div className="card">
        <button className="btn btn-danger" style={{ width:"100%",justifyContent:"center",gap:8 }} onClick={()=>{ sessionStorage.removeItem("auth"); window.location.reload(); }}>
          <Icon name="lock" size={14} color="var(--danger)"/>تسجيل الخروج
        </button>
      </div>
    </div>
  );
}

// ─── Dashboard ────────────────────────────────────────────────────
function Dashboard({ contracts, clients, goTo, onViewContract, onRefresh, refreshing, onOpenNotifs, notifCount }) {
  const [loaded, setLoaded] = useState(false);
  useEffect(()=>{ const t=setTimeout(()=>setLoaded(true),100); return ()=>clearTimeout(t); },[]);
  const collected = contracts.reduce((s,c)=>s+paidOf(c),0);
  const collectedAnim = useCountUp(collected,900,loaded);
  const recent = [...contracts].sort((a,b)=>Number(b.id)-Number(a.id)).slice(0,4);
  const { pulling, progress, handlers } = usePullToRefresh(onRefresh);

  return (
    <div className="screen" style={{ paddingTop:8 }} {...handlers}>
      {pulling&&<div className="ptr-indicator" style={{ opacity:progress,transform:`translateY(${(1-progress)*-20}px)` }}><Icon name="refresh" size={14} color="var(--ac)"/>{progress>=1?"إطلاق للتحديث":"اسحب للتحديث"}</div>}
      {refreshing&&<div className="ptr-indicator"><Icon name="refresh" size={14} color="var(--ac)"/>جارٍ التحديث...</div>}

      <div className="hero-card hero-card-shadow">
        <div className="hero-dots"/>
        <div style={{ display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:8,position:"relative",zIndex:1 }}>
          <div>
            <div className="hero-lbl">إجمالي المحصّل</div>
            <div className="hero-amount">{collectedAnim.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}<span style={{ fontSize:16,fontWeight:400,color:"rgba(255,255,255,0.4)",WebkitTextFillColor:"rgba(255,255,255,0.4)" }}> LYD</span></div>
          </div>
        </div>
        <div style={{ display:"flex",gap:12,marginBottom:4,position:"relative",zIndex:1 }}>
          <div className="hero-change"><Icon name="check" size={12} color="var(--ac)"/>{contracts.filter(c=>c.status==="active").length} عقد نشط</div>
        </div>
        <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginTop:20,position:"relative",zIndex:1 }}>
          {[
            {label:"عقد جديد",icon:"contract_plus",action:()=>goTo("contracts_new")},
            {label:"عميل جديد",icon:"user_plus",action:()=>goTo("clients_new")},
          ].map(q=>(
            <button key={q.label} className="qa-btn" onClick={q.action} style={{ padding:"14px 10px" }}>
              <div className="qa-icon"><Icon name={q.icon} size={18} color="rgba(255,255,255,0.9)"/></div>
              <span className="qa-lbl" style={{ fontSize:11 }}>{q.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="sec-hdr"><span className="sec-title">التنبيهات</span></div>
      <div className="tx-card" onClick={onOpenNotifs} style={{ cursor:"pointer" }}>
        <div className="tx-icon"><Icon name="bell" size={18} color="var(--ac)"/></div>
        <div style={{ flex:1,minWidth:0 }}>
          <div className="tx-name">التنبيهات</div>
          <div className="tx-sub">الدفعات، المواعيد، والتنبيهات الذكية</div>
        </div>
        {notifCount>0 && <span className="badge" style={{ color:"var(--danger)",background:"rgba(217,130,137,0.12)",borderColor:"rgba(217,130,137,0.3)" }}>{notifCount}</span>}
        <Icon name="chevron_left" size={14} color="var(--muted)"/>
      </div>

      <div className="stat-grid">
        {[
          {l:"نشطة",v:contracts.filter(c=>c.status==="active").length,icon:"check",ac:true,color:"#ffffff"},
          {l:"معلقة",v:contracts.filter(c=>c.status==="pending").length,icon:"clock",color:"var(--muted)"},
          {l:"مكتملة",v:contracts.filter(c=>c.status==="completed").length,icon:"history",color:"var(--muted)"},
          {l:"العملاء",v:clients.length,icon:"clients",color:"var(--muted)"},
        ].map((s,i)=>(
          <div key={s.l} className="stat-card stagger-item" style={{ animationDelay:`${i*60}ms`, boxShadow:`0 4px 20px rgba(0,0,0,0.08),0 2px 8px rgba(0,0,0,0.06)`, border:`1px solid var(--card-border)` }}>
            <div className="stat-lbl" style={{ color:s.color }}><Icon name={s.icon} size={12} color={s.color}/>{s.l}</div>
            <div className={`stat-val${s.ac?" ac":""}`} style={{ color:s.ac?"#ffffff":"var(--text)" }}>{s.v}</div>
          </div>
        ))}
      </div>

      {recent.length>0&&<>
        <div className="sec-hdr"><span className="sec-title">آخر العقود</span><span className="sec-link" onClick={()=>goTo("contracts")}>عرض الكل ←</span></div>
        {recent.map((c,i)=>(
          <div key={c.id} className="tx-card stagger-item" style={{ borderRight:`3px solid ${SC[c.status]}`,background:`linear-gradient(135deg,${SC[c.status]}06,transparent)`,animationDelay:`${i*50}ms`,boxShadow:`0 4px 16px ${SC[c.status]}14` }} onClick={()=>onViewContract(c)}>
            <div className="tx-icon" style={{ background:`${SC[c.status]}18`,border:`1px solid ${SC[c.status]}33`,boxShadow:`0 2px 10px ${SC[c.status]}22` }}><Icon name="contracts" size={18} color={SC[c.status]}/></div>
            <div style={{ flex:1,minWidth:0 }}><div className="tx-name">{c.clientName}</div><div className="tx-sub">{KIND_LBL[contractCat(c)]} · {fmtDate(c.startDate)}</div></div>
            <div style={{ textAlign:"left" }}>
              <div style={{ fontSize:13,fontWeight:800,color:SC[c.status] }}>{fmt(revenueOf(c),c.currency)}</div>
              <span className="badge" style={{ color:SC[c.status],background:SC[c.status]+"18",borderColor:SC[c.status]+"44" }}>{SL[c.status]}</span>
            </div>
          </div>
        ))}
      </>}

      {contracts.length===0&&<EmptyState type="contracts" onAdd={()=>goTo("contracts_new")}/>}
    </div>
  );
}

// ─── App Root ─────────────────────────────────────────────────────
export default function App() {
  const initSettings = getSettings();
  const [contracts, setContracts] = useState([]);
  const [clients, setClients] = useState([]);
  const [ideas, setIdeas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState("dashboard");
  const [cm, setCm] = useState(null);
  const [clm, setClm] = useState(null);
  const [vm, setVm] = useState(null);
  const [showSearch, setShowSearch] = useState(false);
  const [showNotifs, setShowNotifs] = useState(false);
  const [dismissedNotifs, setDismissedNotifs] = useState(()=>getStoredNotifs());
  const [readNotifs, setReadNotifs] = useState([]);
  const [theme, setTheme] = useState(()=>{
    const saved=initSettings.theme||"dark";
    document.documentElement.setAttribute("data-theme",saved);
    return saved;
  });
  const [settings, setSettings] = useState(initSettings);
  const [confirm, setConfirm] = useState(null);
  const [selClient, setSelClient] = useState(null);
  const [ideasClient, setIdeasClient] = useState(null);
  const [auth, setAuth] = useState(()=>sessionStorage.getItem("auth")==="ok");
  const [loginF, setLoginF] = useState({ u:"", p:"", err:"" });

  useEffect(()=>{ document.documentElement.setAttribute("data-theme",theme); },[theme]);
  const handleThemeChange = t => { setTheme(t); const ns={...settings,theme:t}; setSettings(ns); saveSettings(ns); };
  const handleSettingsSave = ns => { setSettings(ns); saveSettings(ns); };

  const loadData = async () => {
    const [{ data:c },{ data:cl },{ data:ig }] = await Promise.all([
      supabase.from("contracts").select("*").order("id",{ascending:false}),
      supabase.from("clients").select("*").order("id",{ascending:false}),
      supabase.from("ideas").select("*").order("id",{ascending:false}),
    ]);
    const mapped = (c||[]).map(toApp);
    // عقد منتهي المدة بدون إكمال الدفع أو الفيديوهات → معلق
    const autoFixed = mapped.map(contract => {
      if(contract.status==="cancelled"||contract.status==="completed"||contract.status==="stand_by") return contract;
      if(contract.endDate){
        const t=new Date(); t.setHours(0,0,0,0);
        const dLeft=Math.round((new Date(contract.endDate)-t)/86400000);
        const vc=Number(contract.videoCount||0),vd=Number(contract.videoDone||0);
        if(dLeft<0&&((pay(contract).fin>0&&!contract.final50Paid)||(vc>0&&vd<vc))) return {...contract, status:"pending"};
      }
      return contract;
    });
    setContracts(autoFixed);
    setClients((cl||[]).map(toAppCl));
    setIdeas((ig||[]).map(toAppIdea));
  };
  useEffect(()=>{ if(!auth) return; loadData().then(()=>setLoading(false)); },[auth]);
  const handleRefresh = async () => { setRefreshing(true); await loadData(); setRefreshing(false); };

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
      const vc=Number(c.videoCount||0),vd=Number(c.videoDone||0);
      if(dLeft!==null && dLeft<0 && ((pay(c).fin>0 && !c.final50Paid)||(vc>0&&vd<vc))) finalStatus="pending";
    }
    const mergedC = {...c, status: finalStatus};
    const hist=addHist(prev||mergedC, finalStatus);
    const d2s={...mergedC,statusHistory:hist};
    if (mergedC.id) {
      const {data}=await supabase.from("contracts").update(toDB(d2s)).eq("id",mergedC.id).select().single();
      if(data) setContracts(p=>p.map(x=>x.id===mergedC.id?toApp(data):x));
    } else {
      const ih=[{status:finalStatus,date:new Date().toISOString()}];
      const {data}=await supabase.from("contracts").insert(toDB({...mergedC,statusHistory:ih})).select().single();
      if(data) setContracts(p=>[toApp(data),...p]);
    }
    setCm(null);
  };

  const delContract=id=>setConfirm({ msg:"هل تريد حذف هذا العقد نهائياً؟", confirmLabel:"تأكيد الحذف", confirmColor:"var(--danger)",
    onConfirm:async()=>{ await supabase.from("contracts").delete().eq("id",id); setContracts(p=>p.filter(c=>c.id!==id)); setConfirm(null); }
  });

  const cancelContract=id=>setConfirm({ msg:"هل تريد إلغاء هذا العقد؟", confirmLabel:"نعم، إلغاء", confirmColor:"var(--warn)", icon:"cancel", iconColor:"var(--warn)",
    onConfirm:async()=>{ const c=contracts.find(x=>x.id===id); if(!c) return; const hist=addHist(c,"cancelled"); const updated={...c,status:"cancelled",statusHistory:hist}; const {data}=await supabase.from("contracts").update(toDB(updated)).eq("id",id).select().single(); if(data) setContracts(p=>p.map(x=>x.id===id?toApp(data):x)); setConfirm(null); }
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
    if(data) setContracts(p=>p.map(x=>x.id===id?toApp(data):x));
  };

  const updateVideoDone=async(id,count)=>{
    const c=contracts.find(x=>x.id===id); if(!c) return;
    const updated={...c,videoDone:count};
    updated.status=autoStatus(c,updated);
    updated.statusHistory=addHist(c,updated.status);
    const {data}=await supabase.from("contracts").update(toDB(updated)).eq("id",id).select().single();
    if(data) setContracts(p=>p.map(x=>x.id===id?toApp(data):x));
  };

  const updateItemDone=async(cid,itemId,done)=>{
    const c=contracts.find(x=>x.id===cid); if(!c) return;
    const items=getItems(c).map(it=>it.id===itemId?{...it,done}:it);
    const {data}=await supabase.from("contracts").update(toDB({...c,items})).eq("id",cid).select().single();
    if(data) setContracts(p=>p.map(x=>x.id===cid?toApp(data):x));
  };

  const handlePdfExported=async id=>{
    const c=contracts.find(x=>x.id===id); if(!c) return;
    const hist=addHist(c,"active");
    const updated={...c,deposit50Paid:true,status:"active",statusHistory:hist};
    const {data}=await supabase.from("contracts").update(toDB(updated)).eq("id",id).select().single();
    if(data) setContracts(p=>p.map(x=>x.id===id?toApp(data):x));
  };

  const saveClient=async c=>{ if(c.id){ const {data}=await supabase.from("clients").update(toDBCl(c)).eq("id",c.id).select().single(); if(data) setClients(p=>p.map(x=>x.id===c.id?toAppCl(data):x)); } else { const {data}=await supabase.from("clients").insert(toDBCl(c)).select().single(); if(data) setClients(p=>[toAppCl(data),...p]); } setClm(null); };
  const delClient=async id=>{ await supabase.from("clients").delete().eq("id",id); setClients(p=>p.filter(c=>c.id!==id)); setIdeas(p=>p.filter(i=>i.clientId!==id)); };

  const addIdea=async(clientId,title)=>{
    const {data,error}=await supabase.from("ideas").insert(toDBIdea({clientId,title,script:"",done:false,doneAt:null,contractId:null})).select().single();
    if(error){ alert("تعذر حفظ الفكرة"); return; }
    if(data) setIdeas(p=>[toAppIdea(data),...p]);
  };
  const updateIdea=async(id,patch)=>{
    setIdeas(p=>p.map(i=>i.id===id?{...i,...patch}:i));
    const {error}=await supabase.from("ideas").update(toDBIdeaPatch(patch)).eq("id",id);
    if(error) alert("تعذر حفظ التعديل");
  };
  const delIdea=async id=>{
    await supabase.from("ideas").delete().eq("id",id);
    setIdeas(p=>p.filter(i=>i.id!==id));
  };
  const goToClient=id=>{ setSelClient(id); setTab("clients"); };
  const goToIdeas=id=>{ setIdeasClient(id); setVm(null); setTab("ideas"); };
  const goTo=t=>{ if(t==="contracts_new"){setTab("contracts");setTimeout(()=>setCm("new"),100);} else if(t==="clients_new"){setTab("clients");setTimeout(()=>setClm("new"),100);} else setTab(t); };

  // ─── التنبيهات (مكان واحد) ───
  const notifications = useMemo(()=>buildNotifications(contracts).filter(n=>!dismissedNotifs.includes(n.id)),[contracts,dismissedNotifs]);
  const notifsWithRead = notifications.map(n=>({...n, read:readNotifs.includes(n.id)}));
  const unreadCount = notifsWithRead.filter(n=>!n.read).length;
  const handleMarkAllRead = () => setReadNotifs(notifications.map(n=>n.id));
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

  const nav=[
    {key:"dashboard",label:"الرئيسية",icon:"dashboard"},
    {key:"clients",label:"العملاء",icon:"clients"},
    {key:"ideas",label:"الأفكار",icon:"bulb"},
    {key:"contracts",label:"العقود",icon:"contracts"},
    {key:"income",label:"الدخل",icon:"income"},
    {key:"settings",label:"الإعدادات",icon:"settings"},
  ];

  const cssEl=<style dangerouslySetInnerHTML={{ __html:CSS }}/>;

  if (!auth) return (
    <>
      {cssEl}
      <div style={{ display:"flex",alignItems:"center",justifyContent:"center",height:"100dvh",background:"var(--bg)",padding:24 }}>
        <div style={{ background:"var(--glass-bg)",backdropFilter:"blur(20px)",border:"1px solid var(--card-border)",borderRadius:24,padding:32,width:"100%",maxWidth:360,boxShadow:"0 20px 60px rgba(143,217,174,0.1),var(--shadow-float)" }}>
          <div style={{ textAlign:"center",marginBottom:28 }}>
            <img src="/logo.png" alt="فارق للإنتاج" className="logo-img" style={{ height:70,margin:"0 auto 8px" }}/>
            <div style={{ fontSize:20,fontWeight:900,color:"var(--text)" }}>فارق للإنتاج</div>
            <div style={{ fontSize:12,color:"var(--muted)",marginTop:4 }}>تسجيل الدخول</div>
          </div>
          <div style={{ display:"flex",flexDirection:"column",gap:12 }}>
            <input className="finp" placeholder="اسم المستخدم" value={loginF.u} onChange={e=>setLoginF(f=>({...f,u:e.target.value}))}/>
            <input className="finp" type="password" placeholder="كلمة المرور" value={loginF.p} onChange={e=>setLoginF(f=>({...f,p:e.target.value}))} onKeyDown={e=>e.key==="Enter"&&doLogin()}/>
            {loginF.err&&<div style={{ color:"var(--danger)",fontSize:12,textAlign:"center" }}>{loginF.err}</div>}
            <button className="btn bngf" style={{ width:"100%",marginTop:4 }} onClick={doLogin}>دخول</button>
          </div>
        </div>
      </div>
    </>
  );

  if (loading) return (
    <>
      {cssEl}
      <div style={{ display:"flex",flexDirection:"column",height:"100dvh",background:"var(--bg)",overflow:"hidden" }}>
        <div style={{ padding:"14px 14px 10px",display:"flex",justifyContent:"space-between",alignItems:"center",background:"var(--glass-bg)",backdropFilter:"blur(20px)",borderBottom:"1px solid var(--card-border)" }}>
          <div style={{ display:"flex",gap:10,alignItems:"center" }}><Skeleton w={36} h={36} r={11} style={{ flexShrink:0 }}/><div><Skeleton w={40} h={14} style={{ marginBottom:4 }}/><Skeleton w={28} h={10}/></div></div>
          <div style={{ display:"flex",gap:8 }}><Skeleton w={38} h={38} r={12}/><Skeleton w={38} h={38} r={12}/></div>
        </div>
        <div style={{ flex:1,overflow:"hidden",padding:"8px 14px" }}>
          <SkeletonHero/>
          <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:12 }}>{[0,1,2,3].map(i=><Skeleton key={i} h={72} r={18}/>)}</div>
          <Skeleton w="40%" h={15} style={{ marginBottom:12 }}/>
          {[0,1,2,3].map(i=><SkeletonCard key={i}/>)}
        </div>
      </div>
    </>
  );

  return (
    <>
      {cssEl}
      <div className="app">
        <div className="topbar" style={{ position:"relative" }}>
          <div style={{ position:"absolute",left:"50%",transform:"translateX(-50%)" }}><img src="/logo.png" alt="فارق للإنتاج" className="logo-img"/></div>
          <div style={{ display:"flex",gap:8,alignItems:"center",marginRight:"-6px" }}>
            <button className="tb-btn" onClick={()=>setShowSearch(true)}><Icon name="search" size={16} color="var(--text2)"/></button>
            <button className="tb-btn" onClick={()=>handleThemeChange(theme==="dark"?"light":"dark")}><Icon name={theme==="dark"?"sun":"moon"} size={16} color="var(--text2)"/></button>
          </div>
        </div>

        {tab==="dashboard"&&<Dashboard contracts={contracts} clients={clients} goTo={goTo} onViewContract={setVm} onRefresh={handleRefresh} refreshing={refreshing} onOpenNotifs={()=>setShowNotifs(true)} notifCount={unreadCount}/>}
        {tab==="contracts"&&<ContractsScreen contracts={contracts} clients={clients} onAdd={()=>setCm("new")} onEdit={setCm} onDelete={delContract} onToggle={togglePay} onView={setVm} onVideoUpdate={updateVideoDone} onCancel={cancelContract} onRefresh={handleRefresh}/>}
        {tab==="clients"&&<ClientsScreen clients={clients} contracts={contracts} onAdd={()=>setClm("new")} onEdit={c=>setClm(c)} onDelete={delClient} initialSel={selClient} onRefresh={handleRefresh}/>}
        {tab==="income"&&<IncomeScreen contracts={contracts} clients={clients} onRefresh={handleRefresh}/>}
        {tab==="settings"&&<SettingsScreen settings={settings} onSave={handleSettingsSave} theme={theme} onThemeChange={handleThemeChange} onRefresh={handleRefresh}/>}
        {tab==="ideas"&&<IdeasScreen clients={clients} contracts={contracts} ideas={ideas} onAddIdea={addIdea} onUpdateIdea={updateIdea} onDeleteIdea={delIdea} onVideoUpdate={updateVideoDone} onRefresh={handleRefresh} initialSel={ideasClient}/>}

        <nav className="bnav">
          {nav.map(n=>(
            <div key={n.key} className={`bni${tab===n.key?" on":""}`}
              onClick={()=>{ setTab(n.key); if(n.key!=="clients") setSelClient(null); if(n.key!=="ideas") setIdeasClient(null); }}>
              {n.key==="contracts"
                ? <div className="bni-fab"><Icon name={n.icon} size={20} color="#000"/></div>
                : <Icon name={n.icon} size={20} color={tab===n.key?"var(--ac)":"var(--muted)"}/>
              }
              <div className="bni-lbl">{n.label}</div>
            </div>
          ))}
        </nav>

        {cm!==null&&<ContractModal contract={cm==="new"?null:cm} clients={clients} onClose={()=>setCm(null)} onSave={saveContract} defaultCurrency={settings.defaultCurrency}/>}
        {clm!==null&&<ClientModal client={clm==="new"?null:clm} onClose={()=>setClm(null)} onSave={saveClient}/>}
        {vm&&<ContractViewModal c={vm} onClose={()=>setVm(null)} onPdfExported={handlePdfExported} companyProfile={companyProfile} pdfOptions={pdfOptions} onGoIdeas={goToIdeas} onItemDone={updateItemDone}/>}
        {showSearch&&<GlobalSearch contracts={contracts} clients={clients} onClose={()=>setShowSearch(false)} onViewContract={c=>{ setVm(c); setShowSearch(false); }} goToClient={id=>{ goToClient(id); setShowSearch(false); }}/>}
        {showNotifs&&<NotificationCenter notifications={notifsWithRead} onClose={()=>setShowNotifs(false)} onMarkAllRead={handleMarkAllRead} onDismiss={handleDismissNotif}/>}
        {confirm&&<ConfirmDialog msg={confirm.msg} onConfirm={confirm.onConfirm} onCancel={()=>setConfirm(null)} confirmLabel={confirm.confirmLabel} confirmColor={confirm.confirmColor} icon={confirm.icon} iconColor={confirm.iconColor}/>}
      </div>
    </>
  );
}