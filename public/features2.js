/* ---------- จัดกลุ่มโมเดลตามค่าย + ค้นหา + ปักหมุดโปรด ---------- */
const favKey=()=>"favModels:"+me.name;
const providerOf=m=>m.id.startsWith("x:")?(m.name.split(" · ")[0]||"อื่น ๆ"):"Gemini (Google)";
const baseRenderModels=renderModels;
renderModels=function(){
  if(!models.length) return baseRenderModels();
  const prev=$("model").value;
  const favs=new Set(store.get(favKey(),[]));
  const q=($("modelSearch")?.value||"").toLowerCase();
  const groups=new Map();
  for(const m of models){
    if(q && !(m.name.toLowerCase().includes(q)||m.id.toLowerCase().includes(q))) continue;
    const g=favs.has(m.id)?"โปรด":providerOf(m);
    (groups.get(g)||groups.set(g,[]).get(g)).push(m);
  }
  const order=[...groups.keys()].sort((a,b)=>a==="โปรด"?-1:b==="โปรด"?1:a==="Gemini (Google)"?-1:b==="Gemini (Google)"?1:a.localeCompare(b));
  $("model").replaceChildren(...order.map(g=>el("optgroup",{label:g},...groups.get(g).map(m=>new Option(`${m.name} (${m.id})`,m.id)))));
  const best=[prev,store.get("model",""),info.defaultModel,"gemini-helium"].find(id=>models.some(m=>m.id===id)&&[...$("model").options].some(o=>o.value===id));
  $("model").value = best || $("model").options[0]?.value || "";
  const star=$("modelStar"); if(star) star.textContent=favs.has($("model").value)?"★":"☆";
};
{ const bar=$("model").parentElement;
  const search=el("input",{id:"modelSearch",placeholder:"ค้นหาโมเดล...",className:"model-search"});
  search.oninput=renderModels;
  const star=el("button",{id:"modelStar",className:"icon",title:"ปักหมุดเป็นโปรด",textContent:"☆",onclick:()=>{
    const favs=new Set(store.get(favKey(),[])), id=$("model").value; if(!id)return;
    favs.has(id)?favs.delete(id):favs.add(id); store.set(favKey(),[...favs]); renderModels();
  }});
  bar.append(search); $("model").after(star);
  $("model").addEventListener("change",()=>{store.set("model",$("model").value); const favs=new Set(store.get(favKey(),[])); star.textContent=favs.has($("model").value)?"★":"☆"});
}

/* ---------- ปักหมุดแชต + ส่งออกเป็น Markdown ---------- */
const baseRenderChats=renderChats;
renderChats=function(){
  const q=$("search").value.toLowerCase();
  const list=chats.filter(c=>c.title.toLowerCase().includes(q)).sort((a,b)=>(b.pinned||0)-(a.pinned||0)||(b.updated||0)-(a.updated||0));
  $("chats").replaceChildren(...list.map(c=>{
    const row=el("div",{className:"item"+(c===chat?" on":"")},
      el("button",{className:"pick",textContent:(c.pinned?"":"")+c.title,onclick:()=>{stop();chat=c;pending=[];renderAll();document.body.classList.remove("open")}}),
      el("button",{textContent:c.pinned?"◉":"○",title:c.pinned?"เลิกปักหมุด":"ปักหมุด",onclick:()=>{c.pinned=c.pinned?0:1;save(c);renderChats()}}),
      el("button",{textContent:"✎",title:"เปลี่ยนชื่อ",onclick:()=>{const t=prompt("ชื่อแชต",c.title)?.trim();if(t){c.title=t.slice(0,60);save(c);renderChats()}}}),
      el("button",{textContent:"⬇",title:"ส่งออกเป็น Markdown",onclick:()=>exportChat(c)}),
      el("button",{textContent:"✕",title:"ลบ",onclick:async()=>{if(!confirm("ลบแชตนี้?"))return;if(c===chat)stop();chats=chats.filter(x=>x!==c);await db("readwrite",s=>s.delete(c.id));cloudDelete(c.id);c===chat?newChat():renderChats()}}),
    );
    return row;
  }));
};
function exportChat(c){
  const md=c.messages.map(m=>`### ${m.role==="user"?"ผู้ใช้":"AI"}\n\n${m.text||""}`).join("\n\n---\n\n");
  const a=el("a",{href:URL.createObjectURL(new Blob([`# ${c.title}\n\n`+md],{type:"text/markdown"})),download:c.title.replace(/[\\/:*?"<>|]/g,"_")+".md"});
  document.body.append(a); a.click(); a.remove();
}

/* ---------- ตัวนับตัวอักษร/โทเคนโดยประมาณ ---------- */
{ const counter=el("small",{className:"charcount"}); $("input").after(counter);
  const upd=()=>{ const n=$("input").value.length; counter.textContent=n?`${n} ตัวอักษร · ~${Math.ceil(n/4)} โทเคน`:"" };
  $("input").addEventListener("input",upd); upd();
}
