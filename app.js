const $ = id => document.getElementById(id);
const store = {
  get(k,d){ try{ return JSON.parse(localStorage.getItem(k)) ?? d }catch{ return d } },
  set(k,v){ try{ localStorage.setItem(k,JSON.stringify(v)) }catch{} },
};
let key = store.get("key","") || "", models = store.get("models",[]);
let customRoles = store.get("roles",[]), customPrompts = store.get("prompts",[]);
let chats = [], chat, pending = [], aborter = null, editingRole = null;

/* ---------- storage ---------- */
let dbp;
function db(mode,fn){
  dbp ||= new Promise((ok,no)=>{const r=indexedDB.open("nova",1);r.onupgradeneeded=()=>r.result.createObjectStore("chats",{keyPath:"id"});r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
  return dbp.then(d=>new Promise((ok,no)=>{const t=d.transaction("chats",mode),req=fn(t.objectStore("chats"));t.oncomplete=()=>ok(req.result);t.onerror=t.onabort=()=>no(t.error)}));
}
async function save(c=chat){
  if(!c.messages.length) return;
  if(!chats.includes(c)) chats.unshift(c);
  try{ await db("readwrite",s=>s.put(c)) }
  catch{ // storage full: keep the text, drop the file contents
    const slim = {...c,messages:c.messages.map(m=>({...m,atts:m.atts?.map(a=>({...a,blob:null}))}))};
    try{ await db("readwrite",s=>s.put(slim)); toast("พื้นที่เบราว์เซอร์เต็ม ไฟล์แนบจะไม่ถูกเก็บถาวร") }catch{ toast("บันทึกแชตไม่สำเร็จ") }
  }
  renderChats();
}

/* ---------- UI helpers ---------- */
let toastT;
function toast(s){ $("toast").textContent=s; $("toast").classList.add("on"); clearTimeout(toastT); toastT=setTimeout(()=>$("toast").classList.remove("on"),4000) }
function el(tag,props={},...kids){ const e=Object.assign(document.createElement(tag),props); e.append(...kids); return e }
function download(name,text){ const a=el("a",{href:URL.createObjectURL(new Blob([text])),download:name}); a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000) }
function md(node,text){
  node.innerHTML = DOMPurify.sanitize(marked.parse(text,{breaks:true}),{FORBID_TAGS:["style","form","input","button"],FORBID_ATTR:["style","id","name"]});
  node.querySelectorAll("a").forEach(a=>{a.target="_blank";a.rel="noopener noreferrer"});
}
function decorate(node){
  node.querySelectorAll("pre>code").forEach(code=>{
    const lang = (code.className.match(/language-([\w+-]+)/)||[])[1]||"";
    const raw = code.textContent; hljs.highlightElement(code);
    const bar = el("div",{className:"codebar"},el("span",{textContent:lang||"code"}));
    const btn=(t,fn)=>bar.append(el("button",{textContent:t,onclick:fn}));
    if(/^(html|svg)$/i.test(lang)) btn("▶ ดูตัวอย่าง",()=>preview(raw));
    btn("ดาวน์โหลด",()=>download("code."+({javascript:"js",python:"py",typescript:"ts",lua:"lua",luau:"lua"}[lang]||lang||"txt"),raw));
    btn("คัดลอก",()=>navigator.clipboard.writeText(raw).then(()=>toast("คัดลอกแล้ว")));
    code.parentElement.before(bar);
  });
}
function preview(html){
  const f=$("frame"); f.onload=()=>{ f.onload=null; f.contentWindow.postMessage(html,"*") };
  f.src="preview.html?"+Date.now(); $("previewDlg").showModal();
}

/* ---------- roles & prompts ---------- */
const allRoles = () => [...ROLES,...customRoles];
function renderRoles(){
  $("role").replaceChildren(...allRoles().map(r=>new Option(`${r.icon} ${r.name}`,r.id)));
  $("role").value = allRoles().some(r=>r.id===chat.role) ? chat.role : "b0";
  $("roleList").replaceChildren(...allRoles().map(r=>{
    const row=el("div",{className:"item"},el("button",{className:"pick",textContent:`${r.icon} ${r.name}`,onclick:()=>{chat.role=r.id;renderRoles();render();save();$("rolesDlg").close()}}));
    if(r.id[0]==="c") row.append(
      el("button",{textContent:"แก้",onclick:()=>{editingRole=r;$("roleName").value=r.name;$("roleText").value=r.text;$("roleFormTitle").textContent="แก้บทบาท"}}),
      el("button",{textContent:"ลบ",onclick:()=>{if(!confirm("ลบบทบาทนี้?"))return;customRoles=customRoles.filter(x=>x!==r);store.set("roles",customRoles);renderRoles()}}));
    return row;
  }));
}
function renderPrompts(){
  $("promptList").replaceChildren(...[...PROMPTS,...customPrompts].map(p=>{
    const row=el("div",{className:"item"},el("button",{className:"pick",textContent:p.name,title:p.text,onclick:()=>{$("input").value+=p.text;$("promptsDlg").close();$("input").focus();grow()}}));
    if(p.id[0]==="c") row.append(el("button",{textContent:"ลบ",onclick:()=>{if(!confirm("ลบพร้อมท์นี้?"))return;customPrompts=customPrompts.filter(x=>x!==p);store.set("prompts",customPrompts);renderPrompts()}}));
    return row;
  }));
}

/* ---------- models ---------- */
function renderModels(){
  if(!models.length) return $("model").replaceChildren(new Option("ใส่ API key ก่อน",""));
  $("model").replaceChildren(...models.map(m=>new Option(m.label,m.id)));
  const saved=store.get("model","");
  const best=models.find(m=>m.id==="gemini-helium")||models.find(m=>/^gemini-[\d.]+-flash$/.test(m.id))||models[0];
  $("model").value = models.some(m=>m.id===saved)?saved:best.id;
}
async function scan(){
  key=$("key").value.trim(); if(!key) return toast("ใส่ API key ก่อน");
  $("scanMsg").textContent="กำลังสแกน...";
  try{
    let found=[], token="";
    do{
      const res=await fetch(`${API}/v1beta/models?pageSize=1000&pageToken=${encodeURIComponent(token)}`,{headers:{"x-goog-api-key":key}});
      if(!res.ok) throw await apiError(res);
      const j=await res.json(); found.push(...(j.models||[])); token=j.nextPageToken||"";
    }while(token);
    models=found.filter(m=>m.supportedGenerationMethods?.includes("generateContent"))
      .map(m=>({id:m.name.replace("models/",""),label:m.displayName?`${m.displayName} (${m.name.replace("models/","")})`:m.name,out:m.outputTokenLimit}))
      .sort((a,b)=>b.id.localeCompare(a.id,undefined,{numeric:true}));
    store.set("models",models); store.set("key",$("remember").checked?key:""); renderModels();
    $("scanMsg").textContent=`พบ ${models.length} โมเดลที่ใช้แชตได้`;
  }catch(e){ $("scanMsg").textContent="สแกนไม่สำเร็จ: "+e.message }
}

/* ---------- chats ---------- */
function newChat(){ stop(); chat={id:crypto.randomUUID(),title:"แชตใหม่",role:$("role").value||"b0",messages:[]}; pending=[]; renderAll() }
function renderChats(){
  const q=$("search").value.toLowerCase();
  $("chats").replaceChildren(...chats.filter(c=>c.title.toLowerCase().includes(q)).map(c=>
    el("div",{className:"item"+(c===chat?" on":"")},
      el("button",{className:"pick",textContent:c.title,onclick:()=>{stop();chat=c;pending=[];renderAll();document.body.classList.remove("open")}}),
      el("button",{textContent:"✕",title:"ลบ",onclick:async()=>{if(!confirm("ลบแชตนี้?"))return;if(c===chat)stop();chats=chats.filter(x=>x!==c);await db("readwrite",s=>s.delete(c.id));c===chat?newChat():renderChats()}}))));
}
function attChip(a,onRemove){
  const chip=el("div",{className:"att"});
  if(a.blob && /^image\//.test(a.blob.type)) chip.append(el("img",{src:a.url||=URL.createObjectURL(a.blob),alt:""}));
  else chip.append(el("span",{className:"ext",textContent:extOf(a.name).slice(0,5)||"?"}));
  chip.append(el("div",{},el("b",{textContent:a.name}),el("small",{textContent:fmtSize(a.size)})));
  if(onRemove) chip.append(el("button",{textContent:"✕",onclick:onRemove}));
  return chip;
}
function renderPending(){ $("atts").replaceChildren(...pending.map(a=>attChip(a,()=>{pending=pending.filter(x=>x!==a);renderPending()}))) }
function addFiles(list){
  for(const f of list){
    if(f.size>MAX_FILE){ toast(f.name+" ใหญ่เกิน 2GB (เพดานของ Gemini)"); continue }
    // url is kept off the stored object
    pending.push({name:f.name,size:f.size,blob:f});
  }
  renderPending();
}
function bubble(m,i){
  const body=el("div",{className:"body"});
  const box=el("div",{className:"msg "+m.role},body);
  if(m.atts?.length) body.append(el("div",{className:"atts"},...m.atts.map(a=>attChip(a))));
  const text=el("div",{className:"text"}); body.append(text);
  if(m.role==="user") text.textContent=m.text;
  else { md(text,m.text); decorate(text) }
  for(const img of m.images||[]) body.append(el("img",{className:"gen",src:`data:${img.mime_type};base64,${img.data}`,alt:"รูปจาก AI"}));
  if(m.sources?.length) body.append(el("div",{className:"sources"},...m.sources.map(s=>el("a",{href:/^https:/.test(s.uri)?s.uri:"#",target:"_blank",rel:"noopener",textContent:s.title||s.uri}))));
  if(m.error) body.append(el("div",{className:"error",textContent:m.error}));
  const acts=el("div",{className:"acts"},el("button",{textContent:"คัดลอก",onclick:()=>navigator.clipboard.writeText(m.text).then(()=>toast("คัดลอกแล้ว"))}));
  if(m.role==="user") acts.append(el("button",{textContent:"แก้แล้วส่งใหม่",onclick:()=>{if(aborter)return;$("input").value=m.text;pending=[...(m.atts||[])];chat.messages.splice(i);render();renderPending();grow();$("input").focus()}}));
  else if(i===chat.messages.length-1) acts.append(el("button",{textContent:"ตอบใหม่",onclick:()=>{if(aborter)return;chat.messages.pop();generate()}}));
  body.append(acts);
  return box;
}
function render(){
  if(!chat.messages.length){
    const h=new Date().getHours(), hi=h<12?"สวัสดีตอนเช้า":h<18?"สวัสดีตอนบ่าย":"สวัสดีตอนเย็น";
    $("msgs").replaceChildren(el("div",{className:"hello"},el("h1",{textContent:"✦ "+hi}),el("p",{textContent:"วันนี้ให้ช่วยอะไรดี"}),
      el("div",{className:"suggest"},...PROMPTS.slice(0,4).map(p=>el("button",{className:"chip",textContent:p.name,onclick:()=>{$("input").value=p.text;grow();$("input").focus()}})))));
    if(!key) $("msgs").firstChild.append(el("button",{className:"btn primary",textContent:"ใส่ API key เพื่อเริ่ม",onclick:()=>$("setDlg").showModal()}));
  } else $("msgs").replaceChildren(...chat.messages.map(bubble));
  $("scroll").scrollTop=$("scroll").scrollHeight;
}
function renderAll(){ renderChats(); renderRoles(); render(); renderPending() }

/* ---------- sending ---------- */
function stop(){ aborter?.abort() }
async function history(ctx){
  const out=[];
  // newest first, so recent files get the inline budget
  for(let i=ctx.msgs.length-1;i>=0;i--){
    const m=ctx.msgs[i], parts=[];
    for(const a of m.atts||[]) parts.push(...await fileParts(a,ctx));
    if(m.text) parts.push({text:m.text});
    if(parts.length) out.unshift({role:m.role==="user"?"user":"model",parts});
  }
  return out;
}
async function generate(){
  const c=chat, msgs=[...c.messages], model=$("model").value;
  const reply={role:"model",text:"",images:[],sources:[]}; c.messages.push(reply);
  const ctl=aborter=new AbortController();
  $("send").textContent="■"; render();
  const node=$("msgs").lastChild.querySelector(".text");
  const status=s=>{ node.innerHTML=""; node.append(el("span",{className:"status",textContent:s})) };
  status("กำลังคิด...");
  try{
    const ctx={msgs,key,keyTag:key.slice(-6),budget:12*MB,progress:status,signal:ctl.signal};
    const contents=await history(ctx);
    const role=allRoles().find(r=>r.id===c.role)||ROLES[0];
    const system=[BASE_PROMPT,role.text,store.get("global","")].filter(Boolean).join("\n\n");
    const tools=[];
    if($("web").ariaPressed==="true") tools.push({google_search:{}});
    if($("code").ariaPressed==="true") tools.push({code_execution:{}});
    const res=await fetch(`${API}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,{method:"POST",signal:ctl.signal,
      headers:{"Content-Type":"application/json","x-goog-api-key":key},
      body:JSON.stringify({contents,system_instruction:{parts:[{text:system}]},generationConfig:{temperature:+store.get("temp",1)},...(tools.length&&{tools})})});
    if(!res.ok) throw await apiError(res);
    status("กำลังคิด...");
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf="", painted=0, finish="";
    const take=line=>{
      if(!line.startsWith("data:")) return;
      const j=JSON.parse(line.slice(5));
      if(j.error) throw new Error(j.error.message);
      if(j.promptFeedback?.blockReason) throw new Error("คำขอถูกบล็อก: "+j.promptFeedback.blockReason);
      const cand=j.candidates?.[0]; if(!cand) return;
      for(const p of cand.content?.parts||[]){
        if(p.thought) continue;
        if(p.text) reply.text+=p.text;
        const code=p.executableCode, out=p.codeExecutionResult, img=p.inlineData;
        if(code) reply.text+=`\n\n\`\`\`${(code.language||"").toLowerCase()}\n${code.code}\n\`\`\`\n`;
        if(out) reply.text+=`\n\nผลการรัน:\n\`\`\`\n${out.output||""}\n\`\`\`\n`;
        if(img?.mimeType?.startsWith("image/")) reply.images.push({mime_type:img.mimeType,data:img.data});
      }
      for(const g of cand.groundingMetadata?.groundingChunks||[]) if(g.web && !reply.sources.some(s=>s.uri===g.web.uri)) reply.sources.push(g.web);
      if(cand.finishReason) finish=cand.finishReason;
    };
    for(;;){
      const {value,done}=await reader.read();
      buf+=value||"";
      const lines=buf.split(/\r?\n/); buf=done?"":lines.pop();
      lines.forEach(take);
      if(reply.text && (done || Date.now()-painted>80)){
        const s=$("scroll"), stick=s.scrollHeight-s.scrollTop-s.clientHeight<120;
        md(node,reply.text); painted=Date.now(); if(stick) s.scrollTop=s.scrollHeight;
      }
      if(done) break;
    }
    if(finish && finish!=="STOP") reply.error = finish==="MAX_TOKENS" ? "คำตอบยาวเกินเพดาน พิมพ์ว่า \"ต่อ\" เพื่อให้เขียนต่อ" : "หยุดตอบเพราะ: "+finish;
  }catch(e){
    reply.error = e.name==="AbortError" ? "หยุดแล้ว" : "เกิดข้อผิดพลาด " + e.message + (/^40[34]/.test(e.message)?" (ลองเลือกโมเดลอื่น หรือตรวจ API key)":/^429/.test(e.message)?" (เกินโควตา รอสักครู่หรือเปลี่ยนโมเดล)":"");
  }
  if(aborter===ctl){ aborter=null; $("send").textContent="↑" }
  if(chat===c) render();
  if(c===chat || chats.includes(c)) await save(c);
}
function send(){
  if(aborter) return stop();
  const text=$("input").value.trim();
  if(!text && !pending.length) return;
  if(!key || !$("model").value){ $("setDlg").showModal(); return toast("ใส่ API key แล้วกดสแกนโมเดลก่อน") }
  chat.messages.push({role:"user",text,atts:pending.map(({url,...a})=>a)});
  if(chat.messages.length===1) chat.title=(text||pending[0].name).slice(0,40);
  $("input").value=""; pending=[]; grow(); renderPending(); save(); generate();
}
function grow(){ const t=$("input"); t.style.height="auto"; t.style.height=Math.min(t.scrollHeight,200)+"px" }

/* ---------- events ---------- */
$("send").onclick=send;
$("input").oninput=grow;
$("input").onkeydown=e=>{ if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing&&matchMedia("(pointer:fine)").matches){ e.preventDefault(); if(!aborter) send() } };
$("input").onpaste=e=>{ if(e.clipboardData.files.length){ e.preventDefault(); addFiles(e.clipboardData.files) } };
$("file").onchange=e=>{ addFiles(e.target.files); e.target.value="" };
let depth=0; const hasFiles=e=>e.dataTransfer?.types.includes("Files");
addEventListener("dragenter",e=>{ if(hasFiles(e)){ depth++; $("drop").classList.add("on") } });
addEventListener("dragleave",e=>{ if(hasFiles(e) && --depth<=0) $("drop").classList.remove("on") });
addEventListener("dragover",e=>{ if(hasFiles(e)) e.preventDefault() });
addEventListener("drop",e=>{ if(hasFiles(e)){ e.preventDefault(); depth=0; $("drop").classList.remove("on"); addFiles(e.dataTransfer.files) } });
$("newChat").onclick=()=>{ newChat(); document.body.classList.remove("open") };
$("search").oninput=renderChats;
$("menu").onclick=()=>document.body.classList.toggle("open");
$("shade").onclick=()=>document.body.classList.remove("open");
document.querySelectorAll("[data-open]").forEach(b=>b.onclick=()=>$(b.dataset.open).showModal());
document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>b.closest("dialog").close());
$("previewDlg").onclose=()=>$("frame").src="about:blank";
$("model").onchange=e=>store.set("model",e.target.value);
$("role").onchange=e=>{ chat.role=e.target.value; save() };
for(const id of ["web","code"]) $(id).onclick=e=>e.currentTarget.ariaPressed=String(e.currentTarget.ariaPressed!=="true");
$("scan").onclick=scan;
$("key").value=key; $("remember").checked=!!key;
$("key").onchange=()=>{ key=$("key").value.trim(); store.set("key",$("remember").checked?key:"") };
$("remember").onchange=$("key").onchange;
$("global").value=store.get("global",""); $("global").oninput=e=>store.set("global",e.target.value);
$("temp").value=store.get("temp",1); $("tempOut").textContent=$("temp").value;
$("temp").oninput=e=>{ store.set("temp",+e.target.value); $("tempOut").textContent=e.target.value };
$("roleSave").onclick=()=>{
  const name=$("roleName").value.trim(), text=$("roleText").value.trim();
  if(!name||!text) return toast("ใส่ชื่อและรายละเอียดบทบาท");
  if(editingRole) Object.assign(editingRole,{name,text}); else customRoles.push({id:"c"+Date.now(),icon:"⭐",name,text});
  store.set("roles",customRoles); editingRole=null; $("roleName").value=$("roleText").value=""; $("roleFormTitle").textContent="เพิ่มบทบาท"; renderRoles();
};
$("pSave").onclick=()=>{
  const name=$("pName").value.trim(), text=$("pText").value.trim();
  if(!name||!text) return toast("ใส่ชื่อและข้อความ");
  customPrompts.push({id:"c"+Date.now(),name,text}); store.set("prompts",customPrompts); $("pName").value=$("pText").value=""; renderPrompts();
};
$("export").onclick=()=>chat.messages.length ? download("chat.md",chat.messages.map(m=>`## ${m.role==="user"?"คุณ":"AI"}\n\n${(m.atts||[]).map(a=>"[ไฟล์: "+a.name+"]\n").join("")}${m.text}`).join("\n\n")) : toast("ยังไม่มีข้อความ");
const setTheme=t=>{ document.documentElement.dataset.theme=t; store.set("theme",t) };
setTheme(store.get("theme",matchMedia("(prefers-color-scheme:dark)").matches?"dark":"light"));
$("theme").onclick=()=>setTheme(document.documentElement.dataset.theme==="dark"?"light":"dark");

(async()=>{
  try{ chats=(await db("readonly",s=>s.getAll())).reverse() }catch{}
  chat={id:crypto.randomUUID(),title:"แชตใหม่",role:"b0",messages:[]};
  renderModels(); renderPrompts(); renderAll();
})();
