// สำรองข้อความแชตขึ้นเซิร์ฟเวอร์ (ไม่รวมไฟล์แนบและรูป) และเก็บร่างข้อความ
const forCloud=c=>({...c,messages:c.messages.map(({images,files,...m})=>({...m,atts:m.atts?.map(a=>({name:a.name,size:a.size,sid:a.sid,type:a.type,blob:null}))}))});
let syncWarned=false;
async function cloudSave(c){
  try{ await api("chat-save",{chat:forCloud(c)}) }
  catch(e){ if(!syncWarned){ syncWarned=true; toast("สำรองแชตขึ้นเซิร์ฟเวอร์ไม่ได้: "+e.message) } }
}
const localSave=save;
save=async function(c=chat){
  if(!c.messages.length) return;
  c.updated=Date.now();
  await localSave(c);
  uploadAll(c).then(async()=>{ if(chats.includes(c)){ await localSave(c); await cloudSave(c) } });
};
const cloudDelete=id=>api("chat-delete",{id}).catch(()=>toast("ลบบนเซิร์ฟเวอร์ไม่สำเร็จ"));
async function cloudPull(){
  navigator.storage?.persist?.(); // ขอไม่ให้เบราว์เซอร์ลบข้อมูลเอง
  await pullPrefs();
  const {index}=await (await api("chats")).json();
  for(const [id,at] of Object.entries(index)){
    const local=chats.find(c=>c.id===id);
    if(at<0){ if(local && local!==chat){ chats=chats.filter(c=>c!==local); await db("readwrite",s=>s.delete(id)) } continue }
    if(local && (local.updated||0)>=at) continue;
    const remote=(await (await api("chat-get?id="+encodeURIComponent(id))).json()).chat;
    if(!remote || (local && local===chat)) continue;
    // คงไฟล์และรูปที่มีอยู่ในเครื่องนี้ไว้
    remote.messages.forEach((m,i)=>{ const l=local?.messages[i]; if(!l) return;
      m.images=l.images; m.files=l.files; m.atts=m.atts?.map(a=>l.atts?.find(x=>x.name===a.name)||a) });
    if(local) chats[chats.indexOf(local)]=remote; else chats.push(remote);
    await localSave(remote);
  }
  for(const c of chats){ const n=noSid(c); await uploadAll(c); if(!(c.id in index) || (c.updated||0)>index[c.id] || noSid(c)<n){ await localSave(c); await cloudSave(c) } }
  chats.sort((a,b)=>(b.updated||0)-(a.updated||0)); renderChats();
}
const draftKey=()=>"draft:"+me.name;
$("input").addEventListener("input",()=>me&&store.set(draftKey(),$("input").value));
$("send").addEventListener("click",()=>setTimeout(()=>me&&store.set(draftKey(),$("input").value)));
$("input").addEventListener("keydown",()=>setTimeout(()=>me&&store.set(draftKey(),$("input").value)));

/* ---------- ไฟล์แนบบนเซิร์ฟเวอร์ ---------- */
const PART=3*1048576, uploading=new WeakMap();
const noSid=c=>c.messages.flatMap(m=>m.atts||[]).filter(a=>!a.sid).length;
let quotaOut=false; // ฐานข้อมูลเต็มแล้ว หยุดยิงซ้ำจนกว่าจะโหลดหน้าใหม่
async function uploadAtt(a){
  const id=crypto.randomUUID();
  await api("file-start",{id,name:a.name,size:a.blob.size});
  for(let i=0;i*PART<a.blob.size;i++){
    const res=await fetch(`/api/file-part?id=${id}&i=${i}`,{method:"PUT",body:a.blob.slice(i*PART,(i+1)*PART)});
    if(!res.ok) throw await apiError(res);
  }
  a.sid=id; a.type=a.blob.type;
}
async function uploadAll(c){
  for(const m of c.messages) for(const a of m.atts||[]){
    if(quotaOut || !a.blob || a.sid || !a.blob.size) continue;
    if(!uploading.has(a)) uploading.set(a,uploadAtt(a).catch(e=>(quotaOut=/max requests limit/i.test(e.message), toast(`เก็บ ${a.name} บนเซิร์ฟเวอร์ไม่ได้: ${e.message}`))));
    await uploading.get(a);
  }
}
async function fetchAtt(a){
  if(!a.sid) return;
  if(a.blob){ const k="touch:"+a.sid; if(Date.now()-store.get(k,0)>864e5){ store.set(k,Date.now()); api("file-touch",{id:a.sid}).catch(()=>{}) } return }
  const parts=[];
  for(let i=0;i*PART<a.size;i++){
    const res=await fetch(`/api/file-get?id=${a.sid}&i=${i}`);
    if(!res.ok) return; // หมดอายุหรือถูกลบแล้ว
    parts.push(await res.blob());
  }
  a.blob=new File(parts,a.name,{type:a.type||""});
}
const readParts=fileParts;
fileParts=async(a,ctx)=>{ await fetchAtt(a); return readParts(a,ctx) };

/* ---------- บทบาท พร้อมท์ และคำสั่งส่วนตัว ของใครของมัน ---------- */
const localSet=store.set.bind(store);
store.set=(k,v)=>{
  localSet(k,v);
  const m=me && k.match(/^(roles|prompts|global):(.+)$/);
  if(m && m[2]===me.name) api("prefs",{[m[1]]:v}).catch(()=>toast("บันทึกขึ้นเซิร์ฟเวอร์ไม่สำเร็จ"));
};
async function pullPrefs(){
  const {prefs}=await (await api("prefs")).json();
  for(const k of ["roles","prompts","global"]){
    const local=store.get(k+":"+me.name,null);
    if(k in prefs) localSet(k+":"+me.name,prefs[k]); else if(local!==null) await api("prefs",{[k]:local});
  }
  customRoles=store.get("roles:"+me.name,[]); customPrompts=store.get("prompts:"+me.name,[]);
  $("global").value=store.get("global:"+me.name,""); renderRoles(); renderPrompts();
}

/* ---------- แอดมิน: จัดการไฟล์ ---------- */
async function adminFiles(){
  const box=$("adminBody");
  document.querySelectorAll("[data-tab]").forEach(b=>b.ariaPressed=String(b.dataset.tab==="files"));
  try{
    const {files}=await (await api("admin/files")).json();
    box.replaceChildren(el("p",{textContent:`${files.length} ไฟล์ รวม ${fmtSize(files.reduce((a,f)=>a+f.size,0))} (ไม่ใช้ 7 วันจะถูกลบ)`}),
      table(["เจ้าของ","ชื่อไฟล์","ขนาด","ใช้ล่าสุด",""],files.map(f=>[f.owner,f.name,fmtSize(f.size),new Date(f.used).toLocaleString("th-TH"),
        btn("ลบ",async()=>{ if(!confirm("ลบ "+f.name+"?"))return; try{ await api("admin/file-delete",{owner:f.owner,id:f.id}); adminFiles() }catch(e){ toast(e.message) } })])));
  }catch(e){ box.textContent=e.message }
}
addEventListener("DOMContentLoaded",()=>{
  const draw=renderAdmin;
  renderAdmin=()=>adminTab==="files"?adminFiles():draw();
});
