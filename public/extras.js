// สแกนโมเดลอัตโนมัติ, เขียนต่อ, แตกแชต, ถามจากข้อความที่เลือก, คำสั่ง / เรียกพร้อมท์
{
/* แอดมินมี key แต่ยังไม่มีโมเดล: สแกนให้เอง */
let scanned=false; const baseRefresh=refresh;
refresh=async function(){
  await baseRefresh();
  if(scanned||me.role!=="admin"||models.length) return;
  scanned=true;
  try{ await api("admin/scan",{}); await baseRefresh(); if(chat&&!chat.messages.length) render(); toast("สแกนโมเดลให้แล้ว") }
  catch(e){ toast("สแกนโมเดลอัตโนมัติไม่สำเร็จ: "+e.message) }
};

/* ปุ่มเขียนต่อ และแตกแชตจากข้อความ */
const baseBubble=bubble;
bubble=function(m,i){
  const box=baseBubble(m,i), acts=box.querySelector(".acts");
  if(m.role==="model"){
    if(i===chat.messages.length-1 && /ต่อ|ตัดก่อนตอบจบ/.test(m.error||""))
      acts.before(el("button",{className:"btn",textContent:"เขียนต่อ",onclick:()=>{if(aborter)return;$("input").value="ต่อ";send()}}));
    acts.append(el("button",{textContent:"แตกเป็นแชตใหม่",onclick:()=>{
      if(aborter)return;
      chat={id:crypto.randomUUID(),title:("สาขา: "+chat.title).slice(0,60),role:chat.role,messages:chat.messages.slice(0,i+1).map(x=>({...x}))};
      pending=[]; save(); renderAll(); toast("สร้างแชตใหม่จากจุดนี้แล้ว");
    }}));
  }
  return box;
};

/* เลือกข้อความในคำตอบ แล้วถามต่อ */
let picked="";
const quote=el("button",{className:"btn primary",id:"quote",textContent:"ถามจากข้อความนี้",hidden:true,onclick:()=>{
  $("input").value=picked.split("\n").map(l=>"> "+l).join("\n")+"\n\n"+$("input").value;
  quote.hidden=true; grow(); $("input").focus();
}});
document.body.append(quote);
document.addEventListener("selectionchange",()=>{
  const s=getSelection(), t=s.toString().trim();
  const ok=t && s.anchorNode?.parentElement?.closest(".msg.model");
  quote.hidden=!ok; if(ok) picked=t.slice(0,4000);
});
quote.onmousedown=e=>e.preventDefault();

/* พิมพ์ / เพื่อเรียกพร้อมท์ */
const menu=el("div",{id:"slash",hidden:true}); $("composer").prepend(menu);
let hits=[], sel=0;
const use=p=>{ $("input").value=p.text; menu.hidden=true; grow(); $("input").focus() };
function draw(){
  menu.replaceChildren(...hits.map((p,i)=>el("button",{className:i===sel?"on":"",textContent:p.name,title:p.text,onclick:()=>use(p)})));
  menu.hidden=!hits.length; menu.children[sel]?.scrollIntoView({block:"nearest"});
}
$("input").addEventListener("input",()=>{
  const v=$("input").value;
  hits=v.startsWith("/")&&!v.includes("\n")?[...PROMPTS,...customPrompts].filter(p=>p.name.toLowerCase().includes(v.slice(1).toLowerCase())):[];
  sel=0; draw();
});
$("composer").addEventListener("keydown",e=>{
  if(menu.hidden||e.isComposing) return;
  if(e.key==="ArrowDown"||e.key==="ArrowUp") sel=(sel+(e.key==="ArrowDown"?1:-1)+hits.length)%hits.length, draw();
  else if(e.key==="Enter"||e.key==="Tab") use(hits[sel]);
  else if(e.key==="Escape") menu.hidden=true;
  else return;
  e.preventDefault(); e.stopPropagation();
},true);
$("send").addEventListener("click",()=>menu.hidden=true);
}
