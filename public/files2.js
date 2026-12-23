// โฟลเดอร์ ไฟล์ไบนารี ไฟล์บีบอัด และปุ่มลัด
const FOLDER_MAX=500*MB, BIN_CHARS=1e6, ZIP_CHARS=3e6;

/* ---------- วิเคราะห์ EXE/DLL: ส่วนประกอบ ฟังก์ชันที่เรียกใช้และส่งออก ---------- */
function peInfo(b){
  try{
    const v=new DataView(b.buffer,b.byteOffset,b.byteLength), u16=o=>v.getUint16(o,true), u32=o=>v.getUint32(o,true);
    if(u16(0)!==0x5a4d) return "";
    const pe=u32(60), opt=pe+24, wide=u16(opt)===0x20b, dir=opt+(wide?112:96), secs=[];
    for(let i=0,o=opt+u16(pe+20);i<Math.min(u16(pe+6),96);i++,o+=40)
      secs.push({name:String.fromCharCode(...b.subarray(o,o+8)).replace(/\0/g,""),size:u32(o+8),va:u32(o+12),raw:u32(o+16),ptr:u32(o+20)});
    const at=rva=>{const s=secs.find(s=>rva>=s.va&&rva<s.va+Math.max(s.size,s.raw)); return s?s.ptr+rva-s.va:-1};
    const str=o=>{let s=""; while(o>=0&&o<b.length&&b[o]&&s.length<256) s+=String.fromCharCode(b[o++]); return s};
    let out="ส่วนประกอบ: "+secs.map(s=>`${s.name} (${fmtSize(s.raw)})`).join(", ")+"\n";
    let d=u32(dir+8)?at(u32(dir+8)):-1;
    for(let n=0;d>=0&&n<300&&u32(d+12);n++,d+=20){
      const names=[], size=wide?8:4; let t=at(u32(d)||u32(d+16));
      for(;t>=0&&names.length<2000;t+=size){
        const lo=u32(t), hi=wide?u32(t+4):0; if(!lo&&!hi) break;
        const ordinal=wide?hi>>>31:lo>>>31;
        names.push(ordinal?"#"+(lo&0xffff):str(at(lo)+2));
      }
      out+=`\nนำเข้าจาก ${str(at(u32(d+12)))}: ${names.join(", ")}`;
    }
    const x=u32(dir)?at(u32(dir)):-1;
    if(x>=0){
      const names=[], table=at(u32(x+32));
      for(let i=0;i<Math.min(u32(x+24),5000);i++) names.push(str(at(u32(table+i*4))));
      out+=`\n\nฟังก์ชันส่งออก: ${names.join(", ")}`;
    }
    return out;
  }catch{ return "(อ่านโครงสร้าง PE ได้ไม่ครบ ไฟล์อาจถูกบีบอัดหรือเสีย)" }
}
const describe=(b,max)=>`${identify(b)}\n${peInfo(b).slice(0,max/2)}\nข้อความในไฟล์:\n${strings(b,max)}`;

/* ---------- แนบโฟลเดอร์: รวมเป็น zip ไฟล์เดียว ---------- */
async function packFolder(name,items){
  const files={}; let total=0, bad=0;
  for(const [path,f] of items){
    if(total+f.size>FOLDER_MAX){ toast("โฟลเดอร์ใหญ่เกิน 200 MB จึงใส่ได้ไม่ครบ"); break }
    try{ files[path]=new Uint8Array(await f.arrayBuffer()); total+=f.size }catch{ bad++ }
  }
  if(bad) toast(`อ่านไม่ได้ ${bad} ไฟล์ในโฟลเดอร์ ${name}`);
  if(Object.keys(files).length) addFiles([new File([fflate.zipSync(files,{level:1})],name+".zip",{type:"application/zip"})]);
}
async function walk(entry,path,out){
  if(out.length>=3000) return;
  if(entry.isFile) return void await new Promise(ok=>entry.file(f=>{out.push([path+f.name,f]);ok()},ok));
  const reader=entry.createReader();
  for(;;){
    const list=await new Promise(ok=>reader.readEntries(ok,()=>ok([])));
    if(!list.length) break;
    for(const e of list) await walk(e,path+entry.name+"/",out);
  }
}
addEventListener("drop",e=>{
  if(!hasFiles(e)) return;
  const entries=[...e.dataTransfer.items].map(i=>i.webkitGetAsEntry?.()).filter(Boolean);
  if(!entries.some(x=>x.isDirectory)) return;
  const loose=[...e.dataTransfer.files].filter(f=>entries.some(x=>x.isFile&&x.name===f.name));
  e.preventDefault(); e.stopImmediatePropagation(); depth=0; $("drop").classList.remove("on");
  addFiles(loose);
  for(const d of entries.filter(x=>x.isDirectory)) (async()=>{ const out=[]; await walk(d,"",out); await packFolder(d.name,out) })();
},true);
{ const pick=el("input",{type:"file",hidden:true,webkitdirectory:true});
  pick.onchange=()=>{ const list=[...pick.files]; if(list.length) packFolder(list[0].webkitRelativePath.split("/")[0],list.map(f=>[f.webkitRelativePath,f])); pick.value="" };
  $("file").closest("label").after(el("label",{className:"icon",title:"แนบโฟลเดอร์"},"📁",pick));
}

/* ---------- อ่านไฟล์ไบนารีและไฟล์บีบอัด ---------- */
function strings(b,max){
  const s=new TextDecoder("latin1").decode(b.subarray(0,32*MB));
  const ascii=s.match(/[\x20-\x7e]{5,}/g)||[];
  const wide=(s.match(/(?:[\x20-\x7e]\0){5,}/g)||[]).map(x=>x.replace(/\0/g,""));
  return [...new Set([...ascii,...wide])].join("\n").slice(0,max);
}
function identify(b){
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength), is=s=>[...s].every((c,i)=>b[i]===c.charCodeAt(0));
  if(is("MZ") && b.length>64){
    const p=v.getUint32(60,true);
    if(p+24<b.length){
      const m=v.getUint16(p+4,true), dll=v.getUint16(p+22,true)&0x2000;
      return `โปรแกรม Windows (${dll?"DLL":"EXE"}) ${m===0x8664?"64 บิต":m===0x14c?"32 บิต":"สถาปัตยกรรมอื่น"} เวลาในส่วนหัว ${new Date(v.getUint32(p+8,true)*1000).toISOString()}`;
    }
  }
  if(is("\x7fELF")) return `โปรแกรม Linux/Android (ELF) ${b[4]===2?"64":"32"} บิต`;
  if(is("Rar!")) return "ไฟล์ RAR (เว็บนี้ยังแตกไม่ได้ ให้แปลงเป็น ZIP)";
  if(is("7z\xbc\xaf")) return "ไฟล์ 7z (เว็บนี้ยังแตกไม่ได้ ให้แปลงเป็น ZIP)";
  if(is("SQLite")) return "ฐานข้อมูล SQLite";
  return "ไฟล์ไบนารีไม่ทราบชนิด";
}
function decodeText(b){
  if(b[0]===255&&b[1]===254) return new TextDecoder("utf-16le").decode(b);
  if(b[0]===254&&b[1]===255) return new TextDecoder("utf-16be").decode(b);
  return looksText(b.subarray(0,4096)) ? new TextDecoder().decode(b) : null;
}
unzipText=buf=>{
  let total=0; const listed=[];
  const out=fflate.unzipSync(buf,{filter:f=>{
    if(f.name.endsWith("/")) return false;
    listed.push(f.name+" ("+fmtSize(f.originalSize)+")");
    if(f.originalSize>100*MB || total+f.originalSize>FOLDER_MAX) return false;
    total+=f.originalSize; return true;
  }});
  let s="รายชื่อไฟล์ข้างใน:\n"+listed.slice(0,2000).join("\n")+"\n", bin="", cut=0;
  for(const [n,b] of Object.entries(out)){
    const t=decodeText(b);
    if(t===null){ if(bin.length<ZIP_CHARS/2) bin+=`\n=== ${n} ===\n${describe(b,20000)}\n`; else cut++ }
    else if(s.length+t.length<ZIP_CHARS) s+=`\n=== ${n} ===\n${t}`;
    else cut++;
  }
  return s+bin+(cut?`\n(ไม่ได้ใส่เนื้อหา ${cut} ไฟล์ เพราะยาวเกิน)`:"");
};
const innerParts=fileParts;
fileParts=async(a,ctx)=>{
  try{
    await fetchAtt(a);
    const f=a.blob, ext=extOf(a.name);
    if(f && !f.size) return [{text:`[ไฟล์ ${a.name} เป็นไฟล์ว่าง]`}];
    if(f && !EXT[ext] && !["gif","bmp","avif","ico"].includes(ext) && f.size<=MAX_FILE){
      const head={text:`ไฟล์แนบ: ${a.name} (${fmtSize(f.size)})`};
      let b=new Uint8Array(await f.slice(0,4*MB).arrayBuffer());
      const zip=b[0]===0x50&&b[1]===0x4b, gz=b[0]===0x1f&&b[1]===0x8b;
      if(gz && f.size<=20*MB){
        b=fflate.gunzipSync(new Uint8Array(await f.arrayBuffer()));
        const t=decodeText(b) ?? `${identify(b)}\n${strings(b,20000)}`;
        return [head,{text:"เนื้อหาหลังแตก gzip:\n"+t.slice(0,800000)}];
      }
      const utf16=(b[0]===255&&b[1]===254)||(b[0]===254&&b[1]===255);
      if(utf16 && f.size<=TEXT_INLINE) return [head,{text:decodeText(b)}];
      if(!zip && !utf16 && !looksText(b.subarray(0,65536))){
        const all=new Uint8Array(await f.slice(0,32*MB).arrayBuffer());
        const max=ctx.model?.startsWith("x:")?1e5:BIN_CHARS;
        const text=`โมเดลไม่ได้รันหรือถอดรหัสไฟล์นี้ ข้อมูลด้านล่างดึงมาจากตัวไฟล์ อย่าเดาส่วนที่ไม่เห็น\n${describe(all,max)}`;
        return [head, text.length<=2e5 ? {text} : await mediaPart(a,new Blob([text]),"text/plain",ctx)];
      }
    }
    return await innerParts(a,ctx);
  }catch(e){
    if(e.name==="AbortError" || e.status) throw e;
    toast(`อ่านไฟล์ ${a.name} ไม่ได้ จึงข้ามไป`);
    return [{text:`[ไฟล์ ${a.name} อ่านไม่ได้]`}];
  }
};

/* ---------- ปุ่มลัด: Ctrl+K ค้นหาแชต, Esc หยุดตอบ ---------- */
addEventListener("keydown",e=>{
  if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==="k"){ e.preventDefault(); $("search").focus() }
  else if(e.key==="Escape") aborter?.abort();
});
