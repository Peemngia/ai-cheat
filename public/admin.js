let adminData, adminTab = "home";
async function openAdmin(tab){
  adminTab=tab; $("adminDlg").showModal(); $("adminBody").textContent="กำลังโหลด...";
  await loadAdmin();
}
async function loadAdmin(){
  try{ adminData=await (await api("admin/overview")).json(); renderAdmin() }catch(e){ $("adminBody").textContent=e.message }
}
async function adminCall(path,body,msg){
  try{ await api(path,body); toast(msg||"บันทึกแล้ว"); await loadAdmin(); await refresh() }catch(e){ toast(e.message) }
}
function table(head,rows){
  return el("div",{className:"tablewrap"},el("table",{},el("tr",{},...head.map(h=>el("th",{textContent:h}))),...rows.map(r=>el("tr",{},...r.map(c=>el("td",{},c))))));
}
const btn=(textContent,onclick,className="")=>el("button",{textContent,onclick,className});
function renderAdmin(){
  const d=adminData, box=$("adminBody"), s=d.settings;
  document.querySelectorAll("[data-tab]").forEach(b=>b.ariaPressed=String(b.dataset.tab===adminTab));
  if(adminTab==="home"){
    const t=d.days.at(-1), card=(a,b)=>el("div",{},el("small",{textContent:a}),el("b",{textContent:b}));
    box.replaceChildren(el("div",{className:"cards"},card("ผู้ใช้ทั้งหมด",d.users.length),card("ข้อความวันนี้",t.requests),card("โทเคนวันนี้",t.tokens.toLocaleString()),card("โมเดล",d.models.length)),
      el("h3",{textContent:"7 วันล่าสุด"}),table(["วันที่","ข้อความ","โทเคน"],d.days.map(x=>[x.day,x.requests,x.tokens.toLocaleString()])));
  }
  if(adminTab==="users"){
    const act=(u,action,value)=>adminCall("admin/user",{name:u.name,action,value});
    box.replaceChildren(table(["ชื่อ","สิทธิ์","สถานะ","วันนี้","โควตา/วัน","เข้าล่าสุด","จัดการ"],d.users.map(u=>[
      u.name,u.role,u.banned?"ระงับ":"ปกติ",u.today.requests,u.role==="admin"?"ไม่จำกัด":u.limit??`${s.dailyLimit} (ค่ากลาง)`,new Date(u.lastSeen).toLocaleString("th-TH"),
      el("span",{},
        btn("โควตา",()=>{const v=prompt("ข้อความต่อวัน (เว้นว่าง = ค่ากลาง)",u.limit??"");if(v!==null)act(u,"limit",v)}),
        btn("พื้นที่ไฟล์",()=>{const v=prompt("พื้นที่เก็บไฟล์ (MB) เฉพาะคนนี้ (เว้นว่าง = ใช้ค่ากลางของระบบ)",u.storageMB??"");if(v!==null)act(u,"storage",v)}),
btn(u.hasPassword?"รีเซ็ตรหัส":"ตั้งรหัสผ่าน",()=>{const v=prompt((u.hasPassword?"รหัสใหม่ของ ":"ตั้งรหัสผ่านให้ ")+u.name+" (8 ตัวขึ้นไป)");if(v)act(u,"password",v)}),
        u.googleOnly?el("span",{textContent:"(สมัครผ่าน Google) "}):"",
        u.tfa?btn("ปิด 2FA",()=>confirm("ปิด 2FA ของ "+u.name+"?")&&act(u,"2fa-disable")):"",
        ...(u.name===me.name?[]:[
          u.role==="admin"?"":btn("เข้าสู่ระบบแทน",async()=>{if(!confirm("เข้าสู่ระบบแทนบัญชี "+u.name+"? คุณจะออกจากบัญชีแอดมินชั่วคราว"))return;
            try{ await api("admin/user",{name:u.name,action:"login-as"}); location.reload() }catch(e){ toast(e.message) }}),
          btn(u.banned?"ปลดระงับ":"ระงับ",()=>act(u,"ban")),
          btn(u.role==="admin"?"ถอดแอดมิน":"ตั้งแอดมิน",()=>confirm("เปลี่ยนสิทธิ์ "+u.name+"?")&&act(u,"role")),
          btn("ลบ",()=>confirm("ลบบัญชี "+u.name+"?")&&act(u,"delete"))]))])));
  }
  if(adminTab==="models"){
    const key=el("textarea",{rows:4,autocomplete:"off",spellcheck:false,placeholder:"วาง Gemini API key ใหม่ บรรทัดละ 1 คีย์ (เว้นว่างเพื่อใช้คีย์เดิม)",disabled:d.keyFromEnv});
    const saved=d.keys.map((k,i)=>el("div",{className:"row"},el("span",{textContent:`คีย์ ${i+1}: ${k}${i===0?" (คีย์หลัก ใช้กับไฟล์ใหญ่)":""}`}),
      d.keyFromEnv?"":btn("ลบ",()=>{ if(confirm("ลบคีย์ "+k+"?")) adminCall("admin/key-delete",{i},"ลบแล้ว") },"btn")));
    const checks=d.models.map(m=>el("label",{className:"modelpick"},el("input",{type:"checkbox",value:m.id,checked:s.allowed.includes(m.id)}),`${m.name} (${m.id})`));
    const def=el("select",{},new Option("อัตโนมัติ",""),...d.models.map(m=>new Option(m.id,m.id)));
    def.value=s.defaultModel;
    const status=el("p",{className:"keystatus",role:"status",textContent:d.key?`บันทึก key แล้ว (${d.key}) · มี ${d.models.length} โมเดล`:"ยังไม่ได้ใส่ key"});
        const scan=btn("บันทึกและสแกนโมเดล",async()=>{
      if(!d.key && !key.value.trim()) return status.textContent="วาง API key ก่อน";
      scan.disabled=true; status.textContent="กำลังตรวจ key และสแกน...";
      try{ const j=await (await api("admin/scan",{key:key.value})).json(); toast(`สำเร็จ พบ ${j.models.length} โมเดล`); await loadAdmin(); await refresh(); render() }
      catch(e){ status.textContent="ไม่สำเร็จ: "+e.message; status.classList.add("error"); scan.disabled=false }
    },"btn primary");
    box.replaceChildren(el("p",{textContent:d.keyFromEnv?"ใช้ key จากตัวแปร GEMINI_API_KEY ใน Vercel (ถ้าจะเปลี่ยน ให้แก้ที่ Vercel)":"key เก็บไว้ที่เซิร์ฟเวอร์ ผู้ใช้มองไม่เห็น"}),key,
      ...saved,el("div",{className:"row keyrow"},scan),status,
      el("h3",{textContent:"โมเดลเริ่มต้น"}),def,
      el("h3",{textContent:"โมเดลที่ผู้ใช้เลือกได้ (ไม่ติ๊กเลย = ทุกโมเดล)"}),...checks,
      btn("บันทึก",()=>adminCall("admin/settings",{defaultModel:def.value,allowed:checks.map(c=>c.firstChild).filter(c=>c.checked).map(c=>c.value)}),"btn primary"));
  }
  if(adminTab==="models"){
    const input=(placeholder,type="text")=>el("input",{placeholder,type,autocomplete:"off"});
    const name=input("ชื่อ เช่น OpenRouter"), base=input("Base URL เช่น https://openrouter.ai/api/v1"), pkey=input("API key","password"),
      names=input("ชื่อโมเดล คั่นด้วยจุลภาค (เว้นว่าง = ดึงทั้งหมด)");
    const add=btn("เพิ่ม API",async()=>{
      add.disabled=true;
      try{ const j=await (await api("admin/provider-save",{name:name.value,base:base.value,key:pkey.value,models:names.value})).json(); toast(`เพิ่มแล้ว ${j.count} โมเดล`); await loadAdmin(); await refresh(); render() }
      catch(e){ toast(e.message); add.disabled=false }
    },"btn primary");
    box.append(el("h3",{textContent:"API ตัวอื่น (รูปแบบ OpenAI)"}),
      ...d.providers.map(p=>el("div",{className:"row"},el("span",{textContent:`${p.name} · ${p.count} โมเดล · ${p.base}`}),
        btn("ลบ",()=>{ if(confirm("ลบ "+p.name+"?")) adminCall("admin/provider-delete",{id:p.id},"ลบแล้ว") },"btn"))),
      name,base,pkey,names,add);
  }
  if(adminTab==="system"){
    const check=(label,v)=>{const i=el("input",{type:"checkbox",checked:v});return [i,el("label",{className:"modelpick"},i,label)]};
    const [reg,regL]=check("เปิดรับสมัครสมาชิก",s.openRegister), [mt,mtL]=check("โหมดปิดปรับปรุง (ใช้ได้เฉพาะแอดมิน)",s.maintenance), [tl,tlL]=check("ให้ผู้ใช้ค้นเว็บและรันโค้ดได้",s.tools);
    const lim=el("input",{type:"number",min:0,value:s.dailyLimit}), up=el("input",{type:"number",min:0,value:s.dailyUploadMB}), sto=el("input",{type:"number",min:0,value:s.storageMB});
    const ann=el("input",{value:s.announcement}), sys=el("textarea",{rows:5,value:s.systemPrompt});
    box.replaceChildren(regL,mtL,tlL,el("label",{},"ข้อความต่อคนต่อวัน",lim),el("label",{},"อัปโหลดไฟล์ใหญ่ต่อคนต่อวัน (MB)",up),
      el("label",{},"ประกาศถึงผู้ใช้",ann),el("label",{},"พร้อมท์ระบบ (บังคับใช้กับทุกคน)",sys),
      el("label",{},"พื้นที่เก็บไฟล์ต่อคน (MB, 0 = ไม่จำกัด)",sto),
      btn("บันทึก",()=>adminCall("admin/settings",{openRegister:reg.checked,maintenance:mt.checked,tools:tl.checked,dailyLimit:lim.value,dailyUploadMB:up.value,storageMB:sto.value,announcement:ann.value,systemPrompt:sys.value}),"btn primary"));
  }
  if(adminTab==="logs") box.replaceChildren(table(["เวลา","ผู้ใช้","เหตุการณ์"],d.logs.map(l=>[new Date(l.at).toLocaleString("th-TH"),l.who,l.what])));
  if(adminTab==="modelstats"){
    const totals=new Map();
    for(const day of d.modelDays) for(const [m,v] of Object.entries(day.stats)) {
      const t=totals.get(m)||{requests:0,tokens:0}; t.requests+=v.requests||0; t.tokens+=v.tokens||0; totals.set(m,t);
    }
    const rows=[...totals].sort((a,b)=>b[1].requests-a[1].requests);
    const max=Math.max(1,...rows.map(r=>r[1].requests));
    box.replaceChildren(el("p",{textContent:"จำนวนครั้งที่เรียกแต่ละโมเดล รวม 14 วันล่าสุด"}),
      ...rows.map(([m,v])=>el("div",{className:"statrow"},
        el("div",{className:"bar",style:`width:${Math.max(2,v.requests/max*100)}%`}),
        el("span",{textContent:`${m} · ${v.requests} ครั้ง · ~${v.tokens.toLocaleString()} โทเคน`}))),
      !rows.length&&el("p",{textContent:"ยังไม่มีข้อมูล"}));
  }
}
document.querySelectorAll("[data-tab]").forEach(b=>b.onclick=()=>{adminTab=b.dataset.tab;if(adminData)renderAdmin()});
