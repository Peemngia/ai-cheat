// เสียง, แอนิเมชันปุ่ม, สีธีม, จอกว้าง, แจ้งเตือน, ค้นในแชต, คำตอบที่บันทึก, สถิติ, ประวัติข้อความ
{
/* เสียง (สร้างจาก WebAudio ไม่ต้องมีไฟล์) */
let ac;
function tone(freqs,dur=.07){
  if(!store.get("sound",true)) return;
  try{
    ac||=new AudioContext(); if(ac.state==="suspended") ac.resume();
    freqs.forEach((f,i)=>{ const o=ac.createOscillator(), g=ac.createGain(), t=ac.currentTime+i*dur;
      o.frequency.value=f; g.gain.setValueAtTime(store.get("volume",.4)*.15,t); g.gain.exponentialRampToValueAtTime(.001,t+dur);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t+dur) });
  }catch{}
}
/* แอนิเมชันและเสียงตอนกดปุ่ม */
const calm=matchMedia("(prefers-reduced-motion:reduce)");
document.addEventListener("click",e=>{
  const b=e.target.closest("button,.btn,label.icon"); if(!b) return;
  b.id==="send" ? tone([520,780]) : tone([620],.04);
  if(!calm.matches) b.animate([{transform:"scale(.9)",boxShadow:"0 0 0 0 var(--accent)"},{transform:"scale(1)",boxShadow:"0 0 0 7px transparent"}],{duration:280,easing:"ease-out"});
},true);
/* ตอบเสร็จ: เสียง และแจ้งเตือนเมื่อสลับไปแท็บอื่น */
const baseGen=generate;
generate=async function(){
  const c=chat; await baseGen();
  const m=c.messages.at(-1); tone(m?.error?[300,200]:[660,880,1100],.11);
  if(document.hidden&&store.get("notify",false)&&window.Notification?.permission==="granted") new Notification("Nova Chat",{body:m?.error||"ตอบเสร็จแล้ว"});
};

/* ตั้งค่าเพิ่ม */
const applyLook=()=>{
  const a=store.get("accent",""), r=document.documentElement;
  a?r.style.setProperty("--accent",a):r.style.removeProperty("--accent");
  document.body.classList.toggle("wide-chat",store.get("wide",false));
};
const check=(label,key,def,after)=>{
  const c=el("input",{type:"checkbox",checked:store.get(key,def),onchange:()=>{store.set(key,c.checked);after?.(c)}});
  return el("label",{className:"row"},c,label);
};
const vol=el("input",{type:"range",min:0,max:1,step:.1,value:store.get("volume",.4),onchange:()=>{store.set("volume",+vol.value);tone([700,900])}});
const swatches=el("div",{className:"row"},...["","#3fb6a8","#e0699f","#d99a2b","#4caf6a"].map(c=>
  el("button",{className:"swatch",title:c||"สีเดิม",ariaLabel:c||"สีเดิม",style:`background:${c||"#8290ff"}`,onclick:()=>{store.set("accent",c);applyLook()}})));
$("temp").closest("label").after(el("h3",{textContent:"หน้าตาและเสียง"}),swatches,
  check("เสียงตอนกดปุ่มและตอบเสร็จ","sound",true),el("label",{},"ความดัง",vol),
  check("ขยายความกว้างของแชต","wide",false,applyLook),
  check("แจ้งเตือนเมื่อตอบเสร็จ","notify",false,c=>c.checked&&window.Notification?.requestPermission()));
applyLook();

/* ปุ่มบนแถบหัว */
const tool=(text,fn)=>{ const b=el("button",{className:"chip",textContent:text,onclick:fn}); $("ping").before(b); return b };
const marksKey=()=>"marks:"+me.name;
const dlg=el("dialog",{id:"infoDlg"}); document.body.append(dlg);
const show=(title,...nodes)=>{ dlg.replaceChildren(el("h2",{textContent:title}),...nodes,el("div",{className:"row end"},el("button",{className:"btn",textContent:"ปิด",onclick:()=>dlg.close()}))); if(!dlg.open) dlg.showModal() };

/* ค้นในแชตนี้ */
const find=el("input",{id:"find",placeholder:"ค้นในแชตนี้ แล้วกด Enter",hidden:true}); $("scroll").before(find);
let at=-1;
find.oninput=()=>at=-1;
find.onkeydown=e=>{
  if(e.key==="Escape") return void(find.hidden=true);
  if(e.key!=="Enter"||!find.value) return;
  const q=find.value.toLowerCase(), hit=[...$("msgs").children].filter(n=>n.textContent.toLowerCase().includes(q));
  if(!hit.length) return toast("ไม่พบ");
  at=(at+1)%hit.length; hit[at].scrollIntoView({block:"center",behavior:"smooth"});
  hit[at].animate([{background:"var(--line)"},{background:"transparent"}],1200);
};
tool("ค้นในแชต",()=>{ find.hidden=!find.hidden; if(!find.hidden) find.focus() });

/* คำตอบที่บันทึกไว้ */
function showMarks(){
  const list=store.get(marksKey(),[]);
  show("คำตอบที่บันทึก",...(list.length?list.map((m,i)=>el("div",{className:"mark"},el("b",{textContent:m.title}),el("p",{textContent:m.text.slice(0,240)}),
    el("button",{className:"chip",textContent:"คัดลอก",onclick:()=>navigator.clipboard.writeText(m.text).then(()=>toast("คัดลอกแล้ว"))}),
    el("button",{className:"chip",textContent:"ลบ",onclick:()=>{list.splice(i,1);store.set(marksKey(),list);showMarks()}}))):[el("p",{textContent:"กด \"บันทึกคำตอบ\" ใต้คำตอบเพื่อเก็บไว้ที่นี่"})]));
}
tool("ที่บันทึก",showMarks);
const baseBubble=bubble;
bubble=function(m,i){
  const box=baseBubble(m,i);
  if(m.role==="model"&&m.text) box.querySelector(".acts").append(el("button",{textContent:"บันทึกคำตอบ",onclick:()=>{
    store.set(marksKey(),[{title:chat.title,text:m.text},...store.get(marksKey(),[])].slice(0,100)); toast("บันทึกคำตอบแล้ว") }}));
  return box;
};
tool("สถิติ",()=>{
  const all=chats.flatMap(c=>c.messages);
  show("สถิติของคุณ",...[["แชตทั้งหมด",chats.length],["ข้อความทั้งหมด",all.length],["คำถามของคุณ",all.filter(m=>m.role==="user").length],["ข้อความในแชตนี้",chat.messages.length],["ตัวอักษรในแชตนี้",chat.messages.reduce((n,m)=>n+(m.text?.length||0),0)]]
    .map(([k,v])=>el("p",{textContent:`${k}: ${v.toLocaleString("th-TH")}`})));
});

/* ลูกศรขึ้นในช่องว่าง: เรียกคำถามก่อนหน้า */
let back=0;
$("input").addEventListener("keydown",e=>{
  if(e.key!=="ArrowUp"&&e.key!=="ArrowDown") return void(back=0);
  if($("input").value&&!back) return;
  const h=chat.messages.filter(m=>m.role==="user"&&m.text).map(m=>m.text).reverse(); if(!h.length) return;
  e.preventDefault(); back=Math.max(0,Math.min(h.length,back+(e.key==="ArrowUp"?1:-1))); $("input").value=back?h[back-1]:""; grow();
});
}
