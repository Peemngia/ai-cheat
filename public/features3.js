/* ---------- ความปลอดภัยบัญชี: ประวัติอุปกรณ์ที่ล็อกอิน + 2FA ---------- */
async function renderSecurity(){
  const tfa=$("tfaBox"), sess=$("sessionsBox");
  tfa.replaceChildren(el("p",{textContent:"กำลังโหลด..."}));
  if(me.tfa){
    const pw=el("input",{type:"password",placeholder:"รหัสผ่านเพื่อยืนยัน",autocomplete:"current-password"});
    tfa.replaceChildren(el("p",{textContent:"✅ เปิดใช้ 2FA (ต้องใส่รหัสจากแอป authenticator ตอนเข้าสู่ระบบ) อยู่"}),
      el("div",{className:"row"},pw,btn("ปิดใช้ 2FA",async()=>{
        try{ await api("2fa-disable",{password:pw.value}); toast("ปิด 2FA แล้ว"); me.tfa=false; renderSecurity() }catch(e){ toast(e.message) }
      },"btn")));
  }else{
    const setupBtn=btn("เปิดใช้ 2FA (Google Authenticator ฯลฯ)",async()=>{
      const j=await (await api("2fa-setup",{})).json();
      const code=el("input",{placeholder:"รหัส 6 หลักจากแอป",inputmode:"numeric",maxlength:6});
      tfa.replaceChildren(el("p",{textContent:"สแกน QR หรือพิมพ์คีย์นี้ในแอป authenticator:"}),
        el("p",{},el("b",{textContent:j.secret})),
        el("p",{},el("a",{href:`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(j.otpauth)}`,target:"_blank",rel:"noopener",textContent:"เปิด QR code (ผ่านเว็บภายนอก)"})),
        el("div",{className:"row"},code,btn("ยืนยัน",async()=>{
          try{ await api("2fa-confirm",{code:code.value}); toast("เปิด 2FA แล้ว"); me.tfa=true; renderSecurity() }catch(e){ toast(e.message) }
        },"btn primary")));
    },"btn");
    tfa.replaceChildren(el("p",{textContent:"2FA ยังไม่เปิดใช้ เพิ่มชั้นความปลอดภัยด้วยรหัสจากแอปมือถือ"}),setupBtn);
  }
  try{
    const {sessions}=await (await api("sessions")).json();
    sess.replaceChildren(el("h4",{textContent:"อุปกรณ์ที่เคยเข้าสู่ระบบล่าสุด"}),
      ...sessions.map(s=>el("div",{className:"row"},
        el("span",{textContent:`${new Date(s.at).toLocaleString("th-TH")}${s.current?" (เครื่องนี้)":""} · ${s.ua.slice(0,40)||"ไม่ทราบอุปกรณ์"}`}),
        s.current?"":btn("เพิกถอน",async()=>{ try{ await api("session-revoke",{h:s.h}); renderSecurity() }catch(e){ toast(e.message) } },"btn"))),
      !sessions.length&&el("p",{textContent:"ไม่มีประวัติ"}));
  }catch(e){ sess.textContent=e.message }
}
$("setDlg").addEventListener("close",()=>{});
new MutationObserver(()=>{ if($("setDlg").open) renderSecurity() }).observe($("setDlg"),{attributes:true,attributeFilter:["open"]});

/* ---------- แท็กแชต + ค้นในเนื้อหาแชต ---------- */
const baseRenderChats2=renderChats;
renderChats=function(){
  const raw=$("search").value, q=raw.toLowerCase();
  const hit=c=>c.title.toLowerCase().includes(q) || (c.tag||"").toLowerCase().includes(q) || c.messages.some(m=>m.text?.toLowerCase().includes(q));
  const list=chats.filter(hit).sort((a,b)=>(b.pinned||0)-(a.pinned||0)||(b.updated||0)-(a.updated||0));
  const tags=[...new Set(chats.map(c=>c.tag).filter(Boolean))].sort();
  $("chats").replaceChildren(
    tags.length?el("div",{className:"tagbar"},...tags.map(t=>el("button",{className:"chip",textContent:"#"+t,onclick:()=>{$("search").value=t;renderChats()}}))):"",
    ...list.map(c=>{
    const matched=q && !c.title.toLowerCase().includes(q) && !(c.tag||"").toLowerCase().includes(q);
    return el("div",{className:"item"+(c===chat?" on":"")},
      el("button",{className:"pick",textContent:(c.pinned?"📌 ":"")+c.title+(c.tag?` #${c.tag}`:"")+(matched?" 🔎":""),onclick:()=>{stop();chat=c;pending=[];renderAll();document.body.classList.remove("open")}}),
      el("button",{textContent:c.pinned?"📌":"📍",title:c.pinned?"เลิกปักหมุด":"ปักหมุด",onclick:()=>{c.pinned=c.pinned?0:1;save(c);renderChats()}}),
      el("button",{textContent:"✎",title:"เปลี่ยนชื่อ",onclick:()=>{const t=prompt("ชื่อแชต",c.title)?.trim();if(t){c.title=t.slice(0,60);save(c);renderChats()}}}),
      el("button",{textContent:"🏷",title:"แท็ก",onclick:()=>{const t=prompt("แท็กแชตนี้ (เว้นว่างเพื่อลบแท็ก)",c.tag||"")?.trim().slice(0,20);c.tag=t||"";save(c);renderChats()}}),
      el("button",{textContent:"⬇",title:"ส่งออกเป็น Markdown",onclick:()=>exportChat(c)}),
      el("button",{textContent:"✕",title:"ลบ",onclick:async()=>{if(!confirm("ลบแชตนี้?"))return;if(c===chat)stop();chats=chats.filter(x=>x!==c);await db("readwrite",s=>s.delete(c.id));cloudDelete(c.id);c===chat?newChat():renderChats()}}),
    );
  }));
};

/* ---------- เปรียบเทียบหลายโมเดลพร้อมกัน ---------- */
{ const cmpBtn=el("button",{className:"icon",title:"เปรียบเทียบหลายโมเดล",textContent:"⚖"});
  $("send").before(cmpBtn);
  cmpBtn.onclick=async()=>{
    const q=$("input").value.trim(); if(!q) return toast("พิมพ์คำถามก่อน");
    const box=el("div",{className:"cmpwrap"});
    const picks=models.slice(0,12);
    const checks=picks.map(m=>el("label",{className:"cmpchk"},el("input",{type:"checkbox",value:m.id,checked:[store.get("model",""),$("model").value].includes(m.id)}),m.name));
    const dlg=el("dialog",{},el("h2",{textContent:"เปรียบเทียบโมเดล"}),el("p",{textContent:"เลือกโมเดลที่จะถามคำถามเดียวกันพร้อมกัน (สูงสุด 4)"}),
      el("div",{className:"cmplist"},...checks),el("div",{className:"row end"},btn("ยกเลิก",()=>dlg.close(),"btn"),btn("เริ่มเปรียบเทียบ",()=>{dlg.close();runCompare(q,checks.filter(c=>c.firstChild.checked).slice(0,4).map(c=>c.firstChild.value))},"btn primary")));
    document.body.append(dlg); dlg.showModal(); dlg.addEventListener("close",()=>dlg.remove());
  };
}
async function runCompare(question,ids){
  if(!ids.length) return toast("เลือกอย่างน้อย 1 โมเดล");
  const dlg=el("dialog",{className:"wide"},el("h2",{textContent:"ผลเปรียบเทียบ: "+question}),
    el("div",{className:"cmpgrid"},...ids.map(id=>el("div",{className:"cmpcol"},el("h4",{textContent:id}),el("div",{className:"cmpout"},"กำลังตอบ...")))),
    el("div",{className:"row end"},btn("ปิด",()=>dlg.close(),"btn")));
  document.body.append(dlg); dlg.showModal(); dlg.addEventListener("close",()=>dlg.remove());
  const cols=[...dlg.querySelectorAll(".cmpout")];
  await Promise.all(ids.map(async(id,i)=>{
    try{
      const res=await api("chat",{model:id,contents:[{role:"user",parts:[{text:question}]}],system:BASE_PROMPT,temperature:+store.get("temp",1)});
      const reader=res.body.pipeThrough(new TextDecoderStream()).getReader(); let buf="",text="";
      for(;;){ const {value,done}=await reader.read(); buf+=value||""; const lines=buf.split(/\r?\n/); buf=done?"":lines.pop();
        for(const l of lines){ if(!l.startsWith("data:"))continue; try{const j=JSON.parse(l.slice(5)); if(j.error) throw new Error(j.error.message);
          for(const p of j.candidates?.[0]?.content?.parts||[]) if(p.text) text+=p.text;}catch(e){ if(e.message){cols[i].textContent="ผิดพลาด: "+e.message; return} } }
        cols[i].replaceChildren(); md(cols[i],text);
        if(done) break;
      }
    }catch(e){ cols[i].textContent="ผิดพลาด: "+e.message }
  }));
}

/* ---------- แอดมิน: ตั้งค่า Webhook + ส่งออกข้อมูลทั้งหมด ---------- */
addEventListener("DOMContentLoaded",()=>{
const baseRenderAdmin3=renderAdmin;
renderAdmin=function(){
  baseRenderAdmin3();
  const d=adminData; if(!d||adminTab!=="system") return;
  const box=$("adminBody"), s=d.settings;
  const url=el("input",{placeholder:"https://discord.com/api/webhooks/... หรือ URL ของคุณ",value:s.webhookUrl||""});
  const evs=["register","ban","purge"], boxes=evs.map(e=>el("label",{className:"row"},el("input",{type:"checkbox",value:e,checked:(s.webhookEvents||[]).includes(e)}),
    {register:"มีผู้สมัครใหม่",ban:"มีการแบนผู้ใช้",purge:"ลบไฟล์หมดอายุอัตโนมัติ"}[e]));
  box.append(el("h3",{textContent:"แจ้งเตือนผ่าน Webhook"}),url,...boxes,
    btn("บันทึก Webhook",()=>adminCall("admin/settings",{webhookUrl:url.value,webhookEvents:boxes.filter(b=>b.firstChild.checked).map(b=>b.firstChild.value)})),
    el("h3",{textContent:"ส่งออกข้อมูลระบบ"}),
    btn("ดาวน์โหลดข้อมูลทั้งหมด (.json)",async()=>{
      const j=await (await api("admin/export")).json();
      const a=el("a",{href:URL.createObjectURL(new Blob([JSON.stringify(j,null,2)],{type:"application/json"})),download:"nova-export-"+new Date().toISOString().slice(0,10)+".json"});
      document.body.append(a); a.click(); a.remove();
    },"btn"));
};
});
