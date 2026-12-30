const $ = id => document.getElementById(id);
const store = {
  get(k,d){ try{ return JSON.parse(localStorage.getItem(k)) ?? d }catch{ return d } },
  set(k,v){ try{ localStorage.setItem(k,JSON.stringify(v)) }catch{} },
};
let me = null, models = [], info = {};
let customRoles = [], customPrompts = [];
let chats = [], chat, pending = [], aborter = null, editingRole = null;

/* ---------- storage ---------- */
let dbp;
function db(mode,fn){
  dbp ||= new Promise((ok,no)=>{const r=indexedDB.open("nova-"+me.name,1);r.onupgradeneeded=()=>r.result.createObjectStore("chats",{keyPath:"id"});r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
  return dbp.then(d=>new Promise((ok,no)=>{const t=d.transaction("chats",mode),req=fn(t.objectStore("chats"));t.oncomplete=()=>ok(req.result);t.onerror=t.onabort=()=>no(t.error)}));
}
async function save(c=chat){
  if(!c.messages.length) return;
  if(!chats.includes(c)) chats.unshift(c);
  try{ await db("readwrite",s=>s.put(c)) }
  catch{
    // ตัดเฉพาะไฟล์ที่อ่านไม่ได้ก่อน แล้วลองบันทึกใหม่
    for(const m of c.messages) for(const a of m.atts||[]) if(a.blob) await a.blob.slice(0,1).arrayBuffer().catch(()=>a.blob=null);
    try{ await db("readwrite",s=>s.put(c)); return renderChats() }catch{}
    const slim = {...c,messages:c.messages.map(m=>({...m,atts:m.atts?.map(a=>({...a,blob:null}))}))};
    try{ await db("readwrite",s=>s.put(slim)); toast("พื้นที่เบราว์เซอร์เต็ม ไฟล์แนบจะไม่ถูกเก็บถาวร") }catch{ toast("บันทึกแชตไม่สำเร็จ") }
  }
  renderChats();
}

/* ---------- UI helpers ---------- */
let toastT;
function toast(s){
  const t=$("toast"); t.textContent=s;
  // re-opening puts it in the top layer, above any open dialog
  if(t.matches(":popover-open")) t.hidePopover(); t.showPopover();
  clearTimeout(toastT); toastT=setTimeout(()=>t.hidePopover(),6000);
}
function el(tag,props={},...kids){ const e=Object.assign(document.createElement(tag),props); e.append(...kids); return e }
function download(name,text){ const a=el("a",{href:URL.createObjectURL(new Blob([text])),download:name}); a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000) }
function md(node,text){
  node.innerHTML = DOMPurify.sanitize(marked.parse(text,{breaks:true}),{FORBID_TAGS:["style","form","input","button"],FORBID_ATTR:["style","id","name"]});
  node.querySelectorAll("a").forEach(a=>{a.target="_blank";a.rel="noopener noreferrer"});
}
function decorate(node){
  node.querySelectorAll("pre>code").forEach(code=>{
    const info = (code.className.match(/language-(\S+)/)||[])[1]||"";
    const [lang,...rest] = info.split(":"), fname = safePath(rest.join(":"));
    const raw = code.textContent; code.className = lang ? "language-"+lang : ""; hljs.highlightElement(code);
    const bar = el("div",{className:"codebar"},el("span",{textContent:fname||lang||"code"}));
    const btn=(t,fn)=>bar.append(el("button",{textContent:t,onclick:fn}));
    if(!fname){
      const f={name:"code."+(EXT_OF[lang]||lang||"txt"),content:raw};
      if(/^(html|svg|markdown|md|csv|json)$/i.test(lang)) btn("▷ ดูตัวอย่าง",()=>showPreview(f,[f]));
      btn("ดาวน์โหลด",()=>downloadFile(f));
    }
    btn("คัดลอก",()=>navigator.clipboard.writeText(raw).then(()=>toast("คัดลอกแล้ว")));
    code.parentElement.before(bar);
  });
}
function preview(html){
  const f=$("frame"); f.onload=()=>{ f.onload=null; f.contentWindow.postMessage(html,"*") };
  f.src="preview.html?"+Date.now(); $("previewDlg").showModal();
}

/* ---------- roles & prompts ---------- */
const allRoles = () => [...ROLES,...customRoles.map(r=>Object.assign(r,{icon:"★"}))];
function renderRoles(){
  $("role").replaceChildren(...allRoles().map(r=>new Option(r.name,r.id)));
  $("role").value = allRoles().some(r=>r.id===chat.role) ? chat.role : "b0";
  $("roleList").replaceChildren(...allRoles().map(r=>{
    const row=el("div",{className:"item"},el("button",{className:"pick",textContent:r.name,onclick:()=>{chat.role=r.id;renderRoles();render();save();$("rolesDlg").close()}}));
    if(r.id[0]==="c") row.append(
      el("button",{textContent:"แก้",onclick:()=>{editingRole=r;$("roleName").value=r.name;$("roleText").value=r.text;$("roleFormTitle").textContent="แก้บทบาท"}}),
      el("button",{textContent:"ลบ",onclick:()=>{if(!confirm("ลบบทบาทนี้?"))return;customRoles=customRoles.filter(x=>x!==r);store.set("roles:"+me.name,customRoles);renderRoles()}}));
    return row;
  }));
}
function renderPrompts(){
  $("promptList").replaceChildren(...[...PROMPTS,...customPrompts].map(p=>{
    const row=el("div",{className:"item"},el("button",{className:"pick",textContent:p.name,title:p.text,onclick:()=>{$("input").value+=p.text;$("promptsDlg").close();$("input").focus();grow()}}));
    if(p.id[0]==="c") row.append(el("button",{textContent:"ลบ",onclick:()=>{if(!confirm("ลบพร้อมท์นี้?"))return;customPrompts=customPrompts.filter(x=>x!==p);store.set("prompts:"+me.name,customPrompts);renderPrompts()}}));
    return row;
  }));
}

/* ---------- models ---------- */
function renderModels(){
  if(!models.length) return $("model").replaceChildren(new Option(me?.role==="admin"?"สแกนโมเดลในแผงแอดมิน":"รอแอดมินเพิ่มโมเดล",""));
  $("model").replaceChildren(...models.map(m=>new Option(`${m.name} (${m.id})`,m.id)));
  const best=[store.get("model",""),info.defaultModel,"gemini-helium"].find(id=>models.some(m=>m.id===id));
  $("model").value = best || models[0].id;
}
async function refresh(){
  info = await (await api("me")).json();
  me = info.user; models = info.models;
  $("who").textContent = `${me.name} · วันนี้ ${info.usage.requests}${info.limit==null?"":"/"+info.limit} ข้อความ`;
  $("adminBtn").hidden = $("keyBtn").hidden = me.role!=="admin";
  const note = [info.maintenance&&"ระบบอยู่ในโหมดปิดปรับปรุง",info.announcement].filter(Boolean).join(" · ");
  $("banner").textContent = note; $("banner").hidden = !note;
  for(const id of ["web","code"]){ $(id).hidden = !info.tools && me.role!=="admin"; if($(id).hidden) $(id).ariaPressed="false" }
  renderModels();
}

/* ---------- ping ---------- */
async function ping(deep){
  const t=performance.now(), box=$("ping"), label=box.querySelector("span");
  try{
    const j=await (await api(deep?"ping?deep=1":"ping")).json();
    const ms=Math.round(performance.now()-t);
    box.dataset.level = ms<300?"good":ms<900?"mid":"bad"; label.textContent=ms+" ms";
    box.title=`ปิงถึงเซิร์ฟเวอร์ ${ms} ms (กดเพื่อวัด Gemini)`;
    if(deep) toast(`เซิร์ฟเวอร์ไป-กลับ ${ms} ms · เซิร์ฟเวอร์ถึง Gemini ${j.gemini} ms`);
  }catch(e){ box.dataset.level="bad"; label.textContent="ออฟไลน์"; if(deep) toast(e.message) }
}

/* ---------- chats ---------- */
function newChat(){ stop(); chat={id:crypto.randomUUID(),title:"แชตใหม่",role:$("role").value||"b0",messages:[]}; pending=[]; renderAll() }
function renderChats(){
  const q=$("search").value.toLowerCase();
  $("chats").replaceChildren(...chats.filter(c=>c.title.toLowerCase().includes(q)).map(c=>
    el("div",{className:"item"+(c===chat?" on":"")},
      el("button",{className:"pick",textContent:c.title,onclick:()=>{stop();chat=c;pending=[];renderAll();document.body.classList.remove("open")}}),
      el("button",{textContent:"✎",title:"เปลี่ยนชื่อ",onclick:()=>{const t=prompt("ชื่อแชต",c.title)?.trim();if(t){c.title=t.slice(0,60);save(c)}}}),
      el("button",{textContent:"✕",title:"ลบ",onclick:async()=>{if(!confirm("ลบแชตนี้?"))return;if(c===chat)stop();chats=chats.filter(x=>x!==c);await db("readwrite",s=>s.delete(c.id));cloudDelete(c.id);c===chat?newChat():renderChats()}}))));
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
    const att={name:f.name,size:f.size,blob:f};
    pending.push(att);
    // คัดลอกไฟล์เข้าหน่วยความจำ เพื่อให้ยังอ่านได้แม้ไฟล์ต้นฉบับถูกแก้ ย้าย หรือลบ
    if(f.size<=100*MB) f.arrayBuffer().then(b=>att.blob=new File([b],f.name,{type:f.type}))
      .catch(()=>toast("อ่านไฟล์ "+f.name+" ไม่ได้ ลองคัดลอกไฟล์ไว้ในเครื่องแล้วแนบใหม่"));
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
  const cards=m.role==="model"&&fileCards(m); if(cards) body.append(cards);
  for(const img of m.images||[]) body.append(el("img",{className:"gen",src:`data:${img.mime_type};base64,${img.data}`,alt:"รูปจาก AI"}));
  if(m.sources?.length) body.append(el("div",{className:"sources"},...m.sources.map(s=>el("a",{href:/^https:/.test(s.uri)?s.uri:"#",target:"_blank",rel:"noopener",textContent:s.title||s.uri}))));
  if(m.error) body.append(el("div",{className:"error",textContent:m.error}));
  const acts=el("div",{className:"acts"},el("button",{textContent:"คัดลอก",onclick:()=>navigator.clipboard.writeText(m.text).then(()=>toast("คัดลอกแล้ว"))}));
  if(m.role==="user") acts.append(el("button",{textContent:"แก้แล้วส่งใหม่",onclick:()=>{if(aborter)return;$("input").value=m.text;pending=[...(m.atts||[])];chat.messages.splice(i);render();renderPending();grow();$("input").focus()}}));
  else if(i===chat.messages.length-1) acts.append(el("button",{textContent:"ตอบใหม่",onclick:()=>{if(aborter)return;chat.messages.pop();generate()}}));
  if(m.time?.first) acts.append(el("small",{textContent:`${m.model} · เริ่มตอบ ${(m.time.first/1000).toFixed(1)}s · รวม ${(m.time.total/1000).toFixed(1)}s`}));
  body.append(acts);
  return box;
}
function render(){
  if(!chat.messages.length){
    const h=new Date().getHours(), hi=h<12?"สวัสดีตอนเช้า":h<18?"สวัสดีตอนบ่าย":"สวัสดีตอนเย็น";
    $("msgs").replaceChildren(el("div",{className:"hello"},el("h1",{textContent:hi}),el("p",{textContent:"วันนี้ให้ช่วยอะไรดี"}),
      el("div",{className:"suggest"},...PROMPTS.slice(0,4).map(p=>el("button",{className:"chip",textContent:p.name,onclick:()=>{$("input").value=p.text;grow();$("input").focus()}})))));
    if(!models.length && me?.role==="admin") $("msgs").firstChild.append(el("button",{className:"btn primary",textContent:"ตั้ง API key และสแกนโมเดล",onclick:()=>openAdmin("models")}));
  } else $("msgs").replaceChildren(...chat.messages.map(bubble));
  $("scroll").scrollTop=$("scroll").scrollHeight;
}
function renderAll(){ renderChats(); renderRoles(); render(); renderPending() }

/* ---------- sending ---------- */
function stop(){ aborter?.abort() }
async function buildHistory(ctx){
  const out=[];
  // newest first, so recent files get the inline budget
  for(let i=ctx.msgs.length-1;i>=0;i--){
    const m=ctx.msgs[i], parts=[];
    for(const a of m.atts||[]){
      try{ parts.push(...await fileParts(a,ctx)) }
      catch(e){
        if(e.name!=="NotReadableError" && e.name!=="NotFoundError") throw e;
        // ไฟล์ในข้อความล่าสุดต้องแจ้งผู้ใช้ ส่วนไฟล์เก่าข้ามไปเพื่อให้แชตต่อได้
        if(i===ctx.msgs.length-1) throw new Error("อ่านไฟล์ "+a.name+" ไม่ได้ กด \"แก้แล้วส่งใหม่\" เอาไฟล์ออกแล้วแนบใหม่");
        a.blob=null; parts.push({text:`[ไฟล์ ${a.name} อ่านไม่ได้แล้ว]`});
      }
    }
    if(m.text) parts.push({text:m.text});
    if(parts.length) out.unshift({role:m.role==="user"?"user":"model",parts});
  }
  return out;
}
async function generate(){
  const c=chat, msgs=[...c.messages], model=$("model").value;
  const reply={role:"model",text:"",images:[],sources:[],model};
  const started=performance.now(); let first=0; c.messages.push(reply);
  const ctl=aborter=new AbortController();
  $("send").textContent="■"; render();
  const node=$("msgs").lastChild.querySelector(".text");
  const status=s=>{ node.innerHTML=""; node.append(el("span",{className:"status",textContent:s})) };
  status("กำลังคิด...");
  try{
    const ctx={msgs,model,budget:2.5*MB,progress:status,signal:ctl.signal};
    const contents=await buildHistory(ctx);
    const role=allRoles().find(r=>r.id===c.role)||ROLES[0];
    const system=[BASE_PROMPT,role.text,store.get("global:"+me.name,"")].filter(Boolean).join("\n\n");
    // โมเดลคนใช้เยอะ: ลองตัวเดิมซ้ำ (เว้นช่วงนานขึ้นเรื่อย ๆ) แล้วค่อยสลับโมเดลสำรอง
    // โมเดลที่เพิ่งเจอ error นี้ จะถูกข้ามไปก่อนชั่วคราว ไม่ให้ทุกคนต้องรอซ้ำ
    const cooldown=JSON.parse(sessionStorage.busyModels||"{}");
    const notBusy=v=>!cooldown[v]||Date.now()-cooldown[v].t>cooldown[v].d;
    const rank=store.get("fallbackOrder",[]);
    const opts=[...$("model").options].map(o=>o.value).filter(v=>v!==model && !/image|tts|audio|live|embed/.test(v));
    // ไฟล์ที่แนบ (PDF, วิดีโอ, เสียง, ไฟล์ใหญ่) ผูกกับบัญชี Gemini เท่านั้น สลับได้แค่โมเดล Gemini ด้วยกัน
    const hasFile=contents.some(c=>c.parts?.some(p=>p.file_data||p.fileData||(p.inline_data||p.inlineData)?.data?.length>200000));
    const ok=v=>!hasFile||!v.startsWith("x:");
    const spare=[...opts.filter(v=>ok(v)&&notBusy(v)).sort((a,b)=>(rank.indexOf(b)+1||-99)-(rank.indexOf(a)+1||-99)||(/flash/.test(a)===/flash/.test(b)?0:/flash/.test(a)?-1:1)),
                 ...opts.filter(v=>ok(v)&&!notBusy(v))].slice(0,4);
    const plan=notBusy(model)?[model,model,model,model,...spare]:[...spare,model];
    const markBusy=(v,d=45000)=>{cooldown[v]={t:Date.now(),d}; sessionStorage.busyModels=JSON.stringify(cooldown)};
    let finish="", typing;
    for(let n=0;;n++){
    try{
    const res=await api("chat",{model:plan[n],contents,system,temperature:+store.get("temp",1),
      web:$("web").ariaPressed==="true",code:$("code").ariaPressed==="true"},ctl.signal);
    status("กำลังคิด...");
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf="";
    typing=typer(node); following=true;
    const take=line=>{
      if(!line.startsWith("data:")) return;
      const j=JSON.parse(line.slice(5));
      if(j.error) throw new Error(j.error.message);
      if(j.promptFeedback?.blockReason) throw new Error("คำขอถูกบล็อก: "+j.promptFeedback.blockReason);
      const cand=j.candidates?.[0]; if(!cand) return;
      for(const p of cand.content?.parts||[]){
        if(p.thought) continue;
        if(p.text){ reply.text+=p.text; first ||= performance.now()-started }
        const code=p.executableCode, out=p.codeExecutionResult, img=p.inlineData;
        if(code) reply.text+=`\n\n\`\`\`${(code.language||"").toLowerCase()}\n${code.code}\n\`\`\`\n`;
        if(out) reply.text+=`\n\nผลการรัน:\n\`\`\`\n${out.output||""}\n\`\`\`\n`;
        if(img) (img.mimeType.startsWith("image/")?reply.images:(reply.files||=[])).push({mime_type:img.mimeType,data:img.data});
      }
      for(const g of cand.groundingMetadata?.groundingChunks||[]) if(g.web && !reply.sources.some(s=>s.uri===g.web.uri)) reply.sources.push(g.web);
      if(cand.finishReason) finish=cand.finishReason;
    };
    for(;;){
      const {value,done}=await reader.read();
      buf+=value||"";
      const lines=buf.split(/\r?\n/); buf=done?"":lines.pop();
      lines.forEach(take);
      if(reply.text) typing.push(reply.text);
      if(done) break;
    }
    reply.model=plan[n];
    break;
    }catch(e){
      // "คนใช้เยอะชั่วคราว" ลองโมเดลเดิมซ้ำได้ / "โควตาเต็ม" ของโมเดลนี้มักไม่หายเร็ว ควรสลับโมเดลทันที
      const busy=/high demand|overloaded|unavailable|\b503\b|try again later/i.test(e.message);
      const quota=/\b429\b|quota|rate.?limit|resource.?exhausted/i.test(e.message);
      if(!(busy||quota) || reply.text || reply.images.length || reply.files || ctl.signal.aborted) throw e;
      // โควตาเต็ม: ข้ามรอบที่จะลองโมเดลเดิมซ้ำทั้งหมด ไปโมเดลถัดไปที่ต่างออกไปทันที
      if(quota){ let i=n+1; while(i<plan.length && plan[i]===plan[n]) i++; plan.splice(n+1,i-n-1) }
      const sameNext=plan[n+1]===plan[n] && !quota;
      if(quota) markBusy(plan[n],60000); else if(!sameNext) markBusy(plan[n]);
      if(n+1>=plan.length) throw new Error(e.message+` (ลองแล้ว ${new Set(plan).size} โมเดล: ${[...new Set(plan)].join(", ")})`);
      const retryIn=+(/retry in (\d+(?:\.\d+)?)s/i.exec(e.message)?.[1]);
      const wait=!sameNext?0.5:retryIn?Math.min(65,retryIn+1):Math.min(20,2**n)+Math.random()*2;
      status(!sameNext?`เปลี่ยนไปใช้โมเดลสำรอง ${plan[n+1]}...`:`${quota?"โควตาโมเดลนี้เต็มชั่วคราว":"โมเดลคนใช้เยอะ"} กำลังลองใหม่ใน ${wait.toFixed(0)} วินาที...`);
      await new Promise((ok,no)=>{ const t=setTimeout(ok,wait*1000); ctl.signal.addEventListener("abort",()=>{ clearTimeout(t); no(new DOMException("","AbortError")) },{once:true}) });
      finish="";
    }
    }
    if(reply.model!==model) toast("ตอบด้วยโมเดลสำรอง: "+reply.model);
    await typing.finish();
    if(!finish) reply.error="การเชื่อมต่อถูกตัดก่อนตอบจบ (เกิน 60 วินาที?) พิมพ์ว่า \"ต่อ\"";
    else if(finish!=="STOP") reply.error = finish==="MAX_TOKENS" ? "คำตอบยาวเกินเพดาน พิมพ์ว่า \"ต่อ\" เพื่อให้เขียนต่อ" : "หยุดตอบเพราะ: "+finish;
  }catch(e){
    reply.error = e.name==="AbortError" ? "หยุดแล้ว" : "เกิดข้อผิดพลาด: " + (e.status===413 ? "คำขอใหญ่เกินไป ลองลดไฟล์แนบ หรือเริ่มแชตใหม่" : e.status===500 ? "เซิร์ฟเวอร์ขัดข้อง (500: "+e.message+") ดูรายละเอียดใน Netlify Function logs" : e.message);
  }
  reply.time = {first:Math.round(first), total:Math.round(performance.now()-started)};
  refresh().catch(()=>{});
  if(aborter===ctl){ aborter=null; $("send").textContent="↑" }
  if(chat===c){ const top=$("scroll").scrollTop; render(); if(!following) $("scroll").scrollTop=top }
  if(c===chat || chats.includes(c)) await save(c);
}
function send(){
  if(aborter) return stop();
  const text=$("input").value.trim();
  if(!text && !pending.length) return;
  if(!$("model").value) return toast("ยังไม่มีโมเดลให้ใช้")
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
$("global").oninput=e=>store.set("global:"+me.name,e.target.value);
$("temp").value=store.get("temp",1); $("tempOut").textContent=$("temp").value;
$("temp").oninput=e=>{ store.set("temp",+e.target.value); $("tempOut").textContent=e.target.value };
$("roleSave").onclick=()=>{
  const name=$("roleName").value.trim(), text=$("roleText").value.trim();
  if(!name||!text) return toast("ใส่ชื่อและรายละเอียดบทบาท");
  if(editingRole) Object.assign(editingRole,{name,text}); else customRoles.push({id:"c"+Date.now(),icon:"★",name,text});
  store.set("roles:"+me.name,customRoles); editingRole=null; $("roleName").value=$("roleText").value=""; $("roleFormTitle").textContent="เพิ่มบทบาท"; renderRoles();
};
$("pSave").onclick=()=>{
  const name=$("pName").value.trim(), text=$("pText").value.trim();
  if(!name||!text) return toast("ใส่ชื่อและข้อความ");
  customPrompts.push({id:"c"+Date.now(),name,text}); store.set("prompts:"+me.name,customPrompts); $("pName").value=$("pText").value=""; renderPrompts();
};
$("export").onclick=()=>chat.messages.length ? download("chat.md",chat.messages.map(m=>`## ${m.role==="user"?"คุณ":"AI"}\n\n${(m.atts||[]).map(a=>"[ไฟล์: "+a.name+"]\n").join("")}${m.text}`).join("\n\n")) : toast("ยังไม่มีข้อความ");
const setTheme=t=>{ document.documentElement.dataset.theme=t; store.set("theme",t) };
setTheme(store.get("theme",matchMedia("(prefers-color-scheme:dark)").matches?"dark":"light"));
$("theme").onclick=()=>setTheme(document.documentElement.dataset.theme==="dark"?"light":"dark");

/* ---------- account ---------- */
let registering=false, needSetup=false;
function authMode(reg){
  registering=reg; $("authTitle").textContent=reg?(needSetup?"สร้างบัญชีแอดมิน":"สมัครสมาชิก"):"เข้าสู่ระบบ";
  $("authSwitch").textContent=reg?"มีบัญชีแล้ว":"สมัครสมาชิก"; $("aCode").hidden=!(reg&&needSetup); $("authMsg").textContent="";
}
$("authSwitch").onclick=()=>authMode(!registering);
$("authForm").onsubmit=async e=>{
  e.preventDefault(); $("authMsg").textContent="";
  try{ await api(registering?"register":"login",{name:$("aName").value,password:$("aPass").value,code:$("aCode").value}); $("aPass").value=$("aCode").value=""; await start() }
  catch(err){ $("authMsg").textContent=err.message }
};
$("logout").onclick=async()=>{ stop(); await api("logout",{}).catch(()=>{}); location.reload() };
$("pwSave").onclick=async()=>{
  try{ await api("password",{old:$("oldPw").value,password:$("newPw").value}); $("oldPw").value=$("newPw").value=""; toast("เปลี่ยนรหัสแล้ว") }catch(e){ toast(e.message) }
};
$("backup").onclick=()=>download("nova-backup.json",JSON.stringify(chats.map(c=>({...c,messages:c.messages.map(m=>({...m,atts:m.atts?.map(a=>({name:a.name,size:a.size,blob:null}))}))}))));
$("restore").onchange=async e=>{
  try{
    const data=JSON.parse(await e.target.files[0].text());
    for(const c of data){
      if(typeof c.title!=="string"||!Array.isArray(c.messages)) throw 0;
      const copy={id:crypto.randomUUID(),title:c.title,role:String(c.role),messages:c.messages.map(m=>({role:m.role==="user"?"user":"model",text:String(m.text||""),atts:(m.atts||[]).map(a=>({name:String(a.name),size:+a.size,blob:null}))}))};
      await save(copy);
    }
    toast("นำเข้าแล้ว");
  }catch{ toast("ไฟล์สำรองไม่ถูกต้อง") }
  e.target.value="";
};
$("zipAll").onclick=()=>downloadZip(chatFiles(),"chat-files.zip");
$("keyBtn").onclick=()=>{ $("setDlg").close(); openAdmin("models") };
$("adminBtn").onclick=()=>openAdmin("home");
$("ping").onclick=()=>ping(true);

async function start(){
  if(document.readyState==="loading") await new Promise(ok=>addEventListener("DOMContentLoaded",ok));
  await refresh();
  // roles, prompts and settings are kept per account
  customRoles=store.get("roles:"+me.name,[]); customPrompts=store.get("prompts:"+me.name,[]);
  $("global").value=store.get("global:"+me.name,"");
  try{ chats=(await db("readonly",s=>s.getAll())).sort((a,b)=>(b.updated||0)-(a.updated||0)) }catch{}
  chat={id:crypto.randomUUID(),title:"แชตใหม่",role:"b0",messages:[]};
  document.body.classList.remove("locked");
  $("input").value=store.get("draft:"+me.name,"");
  cloudPull().catch(e=>toast("ดึงแชตจากเซิร์ฟเวอร์ไม่ได้: "+e.message));
  renderPrompts(); renderAll(); ping(); setInterval(()=>document.hidden||ping(),20000);
}
(async()=>{
  try{ await start() }
  catch{
    try{ const s=await (await api("status")).json(); needSetup=s.needSetup; $("authSwitch").hidden=!s.openRegister&&!needSetup; authMode(needSetup) }
    catch(e){ $("authMsg").textContent="ติดต่อเซิร์ฟเวอร์ไม่ได้: "+e.message }
  }
})();
