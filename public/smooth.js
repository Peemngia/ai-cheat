// พิมพ์ข้อความแบบไหลลื่น และเลื่อนตามโดยไม่กระตุก
let following=true;
{ const s=$("scroll"), near=()=>s.scrollHeight-s.scrollTop-s.clientHeight<80;
  let lastY=0;
  const down=el("button",{className:"tobottom",textContent:"↓",title:"ไปล่างสุด",hidden:true,onclick:()=>{following=true;s.scrollTo({top:s.scrollHeight,behavior:"smooth"})}});
  s.after(down);
  s.addEventListener("wheel",e=>{if(e.deltaY<0)following=false},{passive:true});
  s.addEventListener("touchstart",e=>lastY=e.touches[0].clientY,{passive:true});
  s.addEventListener("touchmove",e=>{if(e.touches[0].clientY>lastY+4)following=false},{passive:true});
  s.addEventListener("scroll",()=>{if(near())following=true;else if(!aborter)following=false;down.hidden=near()},{passive:true});
}
function typer(node){
  let text="", shown=0, raf=0, painted=0, done;
  const s=$("scroll"), old=[];
  function draw(){
    const blocks=marked.lexer(text.slice(0,shown),{breaks:true});
    if(!old.length) node.replaceChildren();
    // วาดใหม่เฉพาะย่อหน้าที่เปลี่ยน
    blocks.forEach((b,i)=>{
      if(old[i]?.raw===b.raw) return;
      if(!old[i]){ old[i]={div:el("div")}; node.append(old[i].div) }
      old[i].raw=b.raw; md(old[i].div,b.raw);
    });
    while(old.length>blocks.length) old.pop().div.remove();
  }
  function frame(t){
    raf=0;
    if(!node.isConnected){ done?.(); return }
    if(shown<text.length && t-painted>32){ shown=Math.min(text.length,shown+Math.max(3,Math.ceil((text.length-shown)/8))); painted=t; draw() }
    const gap=s.scrollHeight-s.clientHeight-s.scrollTop;
    if(following && gap>1) s.scrollTop+=Math.max(1,gap*.2);
    if(shown<text.length || (following && gap>2)) raf=requestAnimationFrame(frame); else done?.();
  }
  return {
    push(v){ text=v; raf ||= requestAnimationFrame(frame) },
    finish(){ return new Promise(ok=>{ if(!text||document.hidden) return ok(); done=ok; setTimeout(ok,1500); raf ||= requestAnimationFrame(frame) }) },
  };
}
