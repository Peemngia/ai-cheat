// Turns any File into Gemini "parts".
const API = "https://generativelanguage.googleapis.com";
const MB = 1024*1024;
const MAX_FILE = 2048*MB;      // Files API limit per file
const INLINE_MAX = 4*MB;       // bigger files are uploaded instead of sent inline
const TEXT_INLINE = 2*MB;
const TTL = 47*3600*1000;      // Google deletes uploads after 48 h
const EXT = {png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp",heic:"image/heic",heif:"image/heif",
  pdf:"application/pdf",mp3:"audio/mp3",wav:"audio/wav",aac:"audio/aac",ogg:"audio/ogg",flac:"audio/flac",aiff:"audio/aiff",m4a:"audio/mp4",
  mp4:"video/mp4",mov:"video/mov",webm:"video/webm",avi:"video/avi",mpeg:"video/mpeg",mpg:"video/mpg",wmv:"video/wmv","3gp":"video/3gpp",flv:"video/x-flv"};
const extOf = n => n.includes(".") ? n.split(".").pop().toLowerCase() : "";
const fmtSize = n => n < 1024 ? n+" B" : n < MB ? (n/1024).toFixed(1)+" KB" : n < 1024*MB ? (n/MB).toFixed(1)+" MB" : (n/1024/MB).toFixed(2)+" GB";
const b64 = blob => new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result.split(",")[1]);r.onerror=()=>no(r.error);r.readAsDataURL(blob)});

function looksText(bytes){
  if(bytes.includes(0)) return false;
  try{ new TextDecoder("utf-8",{fatal:true}).decode(bytes,{stream:true}); return true }catch{ return false }
}
async function toPng(file){
  const img = await createImageBitmap(file);
  const c = document.createElement("canvas"); c.width=img.width; c.height=img.height;
  c.getContext("2d").drawImage(img,0,0);
  return new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(new Error("แปลงรูปไม่ได้")),"image/png"));
}
async function apiError(res){
  let m = res.statusText; try{ m = (await res.json()).error.message }catch{}
  return new Error(res.status+": "+m);
}
async function uploadFile(blob,mime,name,key,onProgress,signal){
  const start = await fetch(API+"/upload/v1beta/files",{method:"POST",signal,headers:{
    "x-goog-api-key":key,"X-Goog-Upload-Protocol":"resumable","X-Goog-Upload-Command":"start",
    "X-Goog-Upload-Header-Content-Length":String(blob.size),"X-Goog-Upload-Header-Content-Type":mime,
    "Content-Type":"application/json"},body:JSON.stringify({file:{display_name:name}})});
  if(!start.ok) throw await apiError(start);
  const url = start.headers.get("X-Goog-Upload-URL");
  if(!url) throw new Error("เซิร์ฟเวอร์ไม่ส่งที่อยู่อัปโหลดกลับมา");
  const CHUNK = 8*MB; let off = 0, info;
  do{
    const piece = blob.slice(off, off+CHUNK), last = off+piece.size >= blob.size;
    const res = await fetch(url,{method:"POST",signal,body:piece,headers:{
      "X-Goog-Upload-Offset":String(off),"X-Goog-Upload-Command":last?"upload, finalize":"upload"}});
    if(!res.ok) throw await apiError(res);
    off += piece.size;
    onProgress(`อัปโหลด ${name} ${Math.round(off/blob.size*100)||100}%`);
    if(last) info = (await res.json()).file;
  }while(!info);
  while(info.state==="PROCESSING"){
    onProgress(`Google กำลังประมวลผล ${name}`);
    await new Promise(r=>setTimeout(r,2000)); signal.throwIfAborted();
    const res = await fetch(API+"/v1beta/"+info.name,{headers:{"x-goog-api-key":key},signal});
    if(!res.ok) throw await apiError(res);
    info = await res.json();
  }
  if(info.state==="FAILED") throw new Error("Google ประมวลผลไฟล์ "+name+" ไม่สำเร็จ");
  return info.uri;
}
// Media part: inline when small, otherwise Files API (cached on the attachment until it expires)
async function mediaPart(att,blob,mime,ctx){
  if(blob.size<=INLINE_MAX && ctx.budget>=blob.size){
    ctx.budget-=blob.size;
    return {inline_data:{mime_type:mime,data:await b64(blob)}};
  }
  const k = ctx.keyTag;
  if(!att.up || att.up.key!==k || Date.now()-att.up.at>TTL)
    att.up = {uri:await uploadFile(blob,mime,att.name,ctx.key,ctx.progress,ctx.signal),at:Date.now(),key:k};
  return {file_data:{mime_type:mime,file_uri:att.up.uri}};
}
function unzipText(buf){
  let total=0; const listed=[], skipped=[];
  const out = fflate.unzipSync(buf,{filter:f=>{
    if(f.name.endsWith("/")) return false;
    listed.push(f.name+" ("+fmtSize(f.originalSize)+")");
    if(/\.(png|jpe?g|gif|webp|ogg|mp3|mp4|wav|ttf|woff2?|dll|so|class|bin|dat)$/i.test(f.name) || f.originalSize>MB || total+f.originalSize>6*MB){ skipped.push(f.name); return false }
    total+=f.originalSize; return true;
  }});
  let s = "รายชื่อไฟล์ข้างใน:\n"+listed.slice(0,2000).join("\n")+"\n";
  for(const [n,b] of Object.entries(out)){
    if(looksText(b.subarray(0,4096))) s += `\n=== ${n} ===\n`+new TextDecoder().decode(b);
    else skipped.push(n);
  }
  if(skipped.length) s += `\n\n(ไม่ได้อ่านเนื้อหา ${skipped.length} ไฟล์ เพราะเป็นไฟล์ไบนารีหรือใหญ่เกินไป)`;
  return s;
}
async function fileParts(att,ctx){
  const f = att.blob, name = att.name, ext = extOf(name);
  if(!f) return [{text:`[ไฟล์ ${name} ไม่ได้ถูกเก็บไว้ในเครื่องแล้ว]`}];
  if(f.size>MAX_FILE) throw new Error(name+" ใหญ่เกิน 2GB ซึ่งเป็นเพดานของ Gemini");
  const head = {text:`ไฟล์แนบ: ${name} (${fmtSize(f.size)})`};
  if(["gif","bmp","avif","ico"].includes(ext)) return [head, await mediaPart(att,await toPng(f),"image/png",ctx)];
  if(EXT[ext]) return [head, await mediaPart(att,f,EXT[ext],ctx)];
  if(f.size<=200*MB){
    const sig = new Uint8Array(await f.slice(0,4).arrayBuffer());
    if(sig[0]===0x50&&sig[1]===0x4b&&sig[2]===3&&sig[3]===4){
      const s = unzipText(new Uint8Array(await f.arrayBuffer()));
      if(s.length<=TEXT_INLINE) return [head,{text:s}];
      return [head, await mediaPart(att,new Blob([s]),"text/plain",ctx)];
    }
  }
  const first = new Uint8Array(await f.slice(0,64*1024).arrayBuffer());
  if(looksText(first)){
    if(f.size<=TEXT_INLINE && ctx.budget>=f.size){ ctx.budget-=f.size; return [head,{text:await f.text()}] }
    return [head, await mediaPart(att,f,"text/plain",ctx)];
  }
  // Unknown binary: the model cannot parse it, so send what can be read
  const hex = [...first.slice(0,256)].map(b=>b.toString(16).padStart(2,"0")).join(" ");
  const sample = new TextDecoder("latin1").decode(await f.slice(0,MB).arrayBuffer());
  const strings = (sample.match(/[\x20-\x7e]{5,}/g)||[]).join("\n").slice(0,20000);
  return [head,{text:`ไฟล์ไบนารีที่โมเดลเปิดตรง ๆ ไม่ได้ ข้อมูลด้านล่างเป็นเพียงบางส่วน ให้บอกผู้ใช้ด้วย\nHEX 256 ไบต์แรก: ${hex}\nข้อความที่พบใน 1MB แรก:\n${strings}`}];
}
