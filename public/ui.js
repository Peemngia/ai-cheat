// ไอคอนเส้น, ย้ายตัวเลือกโมเดล, คีย์ลัด, จัดกลุ่มแชต, ปรับขนาดอักษร
{
const P={
 plus:"M12 5v14M5 12h14", up:"M12 19V5M6 11l6-6 6 6", down:"M12 5v14M6 13l6 6 6-6",
 stop:"M7 7h10v10H7z", x:"M6 6l12 12M18 6L6 18", edit:"M4 20h4L19 9l-4-4L4 16z",
 menu:"M4 6h16M4 12h16M4 18h16", zip:"M5 4h14v16H5zM12 4v8M10 8h4", theme:"M20 14A8 8 0 1110 4a7 7 0 0010 10z",
 pin:"M9 4h6l-1 6 3 4H7l3-4zM12 14v6", mic:"M12 4a3 3 0 00-3 3v5a3 3 0 006 0V7a3 3 0 00-3-3zM6 12a6 6 0 0012 0M12 18v3",
 tag:"M4 4h7l9 9-7 7-9-9zM8 8h.01", cmp:"M4 8h14l-4-4M20 16H6l4 4", folder:"M3 6h6l2 2h10v11H3z",
 star:"M12 4l2.4 5 5.6.7-4 3.9 1 5.4-5-2.7-5 2.7 1-5.4-4-3.9 5.6-.7z"
};
const icon=(n,fill)=>{const s=document.createElementNS("http://www.w3.org/2000/svg","svg");s.setAttribute("viewBox","0 0 24 24");s.setAttribute("class","i");const p=document.createElementNS(s.namespaceURI,"path");p.setAttribute("d",P[n]);if(fill)p.style.fill="currentColor";s.append(p);return s};
const MAP={"＋":"plus","↑":"up","↓":"down","⬇":"down","■":"stop","✕":"x","✎":"edit","☰":"menu","▣":"zip","◐":"theme","○":"pin","◉":["pin",1],"♪":"mic","#":"tag","⇆":"cmp","▱":"folder","☆":"star","★":["star",1]};
function paint(){
  for(const b of document.querySelectorAll("button,label.icon"))
    for(const t of [...b.childNodes]){
      const m=t.nodeType===3&&MAP[t.textContent.trim()]; if(!m) continue;
      if(!b.ariaLabel) b.ariaLabel=b.title||m.toString();
      t.replaceWith(icon(...[m].flat()));
    }
}
new MutationObserver(paint).observe(document.body,{childList:true,subtree:true});
for(const [id,n] of [["newChat","plus"]]) $(id).prepend(icon(n));

/* โมเดลและบทบาทอยู่ในกล่องพิมพ์ */
const send=$("send");
for(const e of [$("model"),$("modelStar"),$("role")]) if(e) send.before(e);
if($("modelSearch")) $("setDlg").querySelector("h2").after($("modelSearch"));

/* จัดกลุ่มประวัติแชตตามเวลา */
const base=renderChats;
renderChats=function(){
  base();
  if($("search").value) return;
  const list=[...chats].sort((a,b)=>(b.pinned||0)-(a.pinned||0)||(b.updated||0)-(a.updated||0));
  const today=new Date().setHours(0,0,0,0); let last;
  [...$("chats").querySelectorAll(":scope>.item")].forEach((row,i)=>{
    const c=list[i]; if(!c) return;
    const g=c.pinned?"ปักหมุด":c.updated>=today?"วันนี้":c.updated>=today-6*864e5?"7 วันที่ผ่านมา":"ก่อนหน้านี้";
    if(g!==last) row.before(el("div",{className:"group",textContent:last=g}));
  });
};

/* พับแถบข้าง */
const toggleSide=()=>{ if(matchMedia("(max-width:760px)").matches) document.body.classList.toggle("open"); else store.set("mini",document.body.classList.toggle("mini")) };
$("menu").onclick=toggleSide;
document.body.classList.toggle("mini",store.get("mini",false));

/* ขนาดตัวอักษร */
const setFs=v=>document.documentElement.style.setProperty("--fs",v+"px");
const fs=el("input",{type:"range",min:14,max:20,value:store.get("fs",16),oninput:()=>{setFs(fs.value);store.set("fs",+fs.value)}});
setFs(fs.value); $("temp").closest("label").after(el("label",{},"ขนาดตัวอักษร",fs));

/* แผงคำสั่ง Ctrl+K */
const q=el("input",{placeholder:"ค้นหาแชตหรือคำสั่ง"}), list=el("div",{id:"palList"}), pal=el("dialog",{id:"palette"},q,list);
document.body.append(pal);
let sel=0;
function fill(){
  const cmds=[["แชตใหม่  (Ctrl+Shift+O)",()=>$("newChat").click()],["ซ่อนหรือแสดงแถบข้าง  (Ctrl+B)",toggleSide],
    ["สลับธีม",()=>$("theme").click()],["ตั้งค่า",()=>$("setDlg").showModal()],["บทบาท",()=>$("rolesDlg").showModal()],
    ["คลังพร้อมท์",()=>$("promptsDlg").showModal()],["บันทึกแชตเป็นไฟล์",()=>$("export").click()],
    ...chats.map(c=>[c.title,()=>{stop();chat=c;pending=[];renderAll()}])];
  const hit=cmds.filter(c=>c[0].toLowerCase().includes(q.value.toLowerCase())).slice(0,30);
  sel=Math.max(0,Math.min(sel,hit.length-1));
  list.replaceChildren(...hit.map(([t,f],i)=>el("button",{textContent:t,className:i===sel?"on":"",onclick:()=>{pal.close();f()}})));
  list.children[sel]?.scrollIntoView({block:"nearest"});
}
q.oninput=()=>{sel=0;fill()};
q.onkeydown=e=>{
  if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();sel+=e.key==="ArrowDown"?1:-1;fill()}
  else if(e.key==="Enter"&&!e.isComposing){e.preventDefault();list.children[sel]?.click()}
};
pal.onclick=e=>{ if(e.target===pal) pal.close() };
addEventListener("keydown",e=>{
  if(document.body.classList.contains("locked")) return;
  const mod=e.ctrlKey||e.metaKey;
  if(mod&&e.code==="KeyK"){e.preventDefault(); if(!pal.open){q.value="";sel=0;fill();pal.showModal()}}
  else if(mod&&e.shiftKey&&e.code==="KeyO"){e.preventDefault();$("newChat").click()}
  else if(mod&&e.code==="KeyB"){e.preventDefault();toggleSide()}
  else if(e.key==="Escape"&&aborter&&!document.querySelector("dialog[open]")) stop();
});
paint();
}
