// Files that the AI hands back: parsing, building, preview and zip
const EXT_OF = {javascript:"js",python:"py",typescript:"ts",lua:"lua",luau:"lua",markdown:"md",bash:"sh",shell:"sh",csharp:"cs","c++":"cpp",kotlin:"kt",ruby:"rb",rust:"rs",text:"txt",plaintext:"txt",yaml:"yml",powershell:"ps1"};
const safePath = p => p.replace(/\\/g,"/").split("/").map(s=>s.replace(/[\x00-\x1f<>:"|?*]/g,"_")).filter(s=>s&&s!=="."&&s!=="..").join("/").slice(0,200);

// ```lang:path/name.ext  →  {name, content}
function filesIn(text){
  const found = new Map();
  marked.walkTokens(marked.lexer(text),t=>{
    if(t.type!=="code" || !t.lang) return;
    const info=t.lang.trim(), i=info.indexOf(":"); if(i<0) return;
    const name=safePath(info.slice(i+1).trim()); if(name) found.set(name,{name,content:t.text});
  });
  return [...found.values()];
}
const messageFiles = m => [
  ...filesIn(m.text||""),
  ...(m.images||[]).map((f,i)=>({name:`image-${i+1}.${f.mime_type.split("/")[1].split("+")[0]}`,b64:f.data,mime:f.mime_type})),
  ...(m.files||[]).map((f,i)=>({name:`output-${i+1}.${({"text/csv":"csv","text/plain":"txt","application/pdf":"pdf","application/json":"json"})[f.mime_type]||"bin"}`,b64:f.data,mime:f.mime_type})),
];

const xml = s => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
function ooxml(main,type,extra){
  const parts = {
    "[Content_Types].xml":`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${type}</Types>`,
    "_rels/.rels":`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${main}"/></Relationships>`,
    ...extra,
  };
  return fflate.zipSync(Object.fromEntries(Object.entries(parts).map(([k,v])=>[k,fflate.strToU8(HEAD+v)])));
}
function makeDocx(src){
  const paras = src.split("\n").map(line=>{
    let size=22, bold=false, m;
    if(m=line.match(/^(#{1,3})\s+(.*)/)){ size=[36,30,26][m[1].length-1]; bold=true; line=m[2] }
    else line=line.replace(/^(\s*)[-*]\s+/,"$1• ");
    const runs = line.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map(s=>{
      const b = bold || /^\*\*.*\*\*$/.test(s);
      return `<w:r><w:rPr>${b?"<w:b/><w:bCs/>":""}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr><w:t xml:space="preserve">${xml(s.replace(/^\*\*|\*\*$/g,""))}</w:t></w:r>`;
    }).join("");
    return `<w:p>${runs}</w:p>`;
  }).join("");
  return ooxml("word/document.xml",'<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
    {"word/document.xml":`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras}</w:body></w:document>`});
}
function parseCsv(s){
  const rows=[[]]; let cell="", q=false;
  s=s.replace(/\r\n?/g,"\n").replace(/\n+$/,"");
  for(let i=0;i<s.length;i++){
    const c=s[i];
    if(q){ if(c==='"'){ if(s[i+1]==='"'){ cell+='"'; i++ } else q=false } else cell+=c }
    else if(c==='"' && !cell) q=true;
    else if(c===","){ rows.at(-1).push(cell); cell="" }
    else if(c==="\n"){ rows.at(-1).push(cell); cell=""; rows.push([]) }
    else cell+=c;
  }
  rows.at(-1).push(cell); return rows;
}
function makeXlsx(src){
  const rows = parseCsv(src).map(r=>"<row>"+r.map(v=>/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(v)?`<c><v>${v}</v></c>`:`<c t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`).join("")+"</row>").join("");
  const ns="http://schemas.openxmlformats.org/spreadsheetml/2006/main", rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return ooxml("xl/workbook.xml",'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>',{
    "xl/workbook.xml":`<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels":`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml":`<worksheet xmlns="${ns}"><sheetData>${rows}</sheetData></worksheet>`,
  });
}
function svgToPng(svg){
  return new Promise((ok,no)=>{
    const img=new Image();
    img.onload=()=>{ const c=document.createElement("canvas"); c.width=img.width||1024; c.height=img.height||1024; c.getContext("2d").drawImage(img,0,0,c.width,c.height); c.toBlob(b=>b?ok(b):no(new Error("แปลง PNG ไม่ได้")),"image/png") };
    img.onerror=()=>no(new Error("ไฟล์ SVG ไม่ถูกต้อง"));
    img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
  });
}
// The real bytes of a file, as they will be downloaded
async function fileBytes(f){
  if(f.b64) return Uint8Array.from(atob(f.b64),c=>c.charCodeAt(0));
  const ext=extOf(f.name);
  if(ext==="docx") return makeDocx(f.content);
  if(ext==="xlsx") return makeXlsx(f.content);
  if(ext==="png" && /<svg[\s>]/i.test(f.content)) return new Uint8Array(await (await svgToPng(f.content)).arrayBuffer());
  if(["pdf","pptx","jpg","jpeg","zip","exe","apk","mp3","mp4","gif","webp"].includes(ext)) throw new Error("สร้างไฟล์ ."+ext+" จากข้อความไม่ได้");
  return fflate.strToU8((ext==="csv"?"\ufeff":"")+f.content); // BOM so Excel reads Thai
}
function saveBlob(name,data){ const a=el("a",{href:URL.createObjectURL(new Blob([data])),download:name}); a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000) }
async function downloadFile(f){
  try{
    if(extOf(f.name)==="pdf" && !f.b64) return showPreview(f,[f]);
    saveBlob(f.name.split("/").pop(),await fileBytes(f));
  }catch(e){ toast(e.message) }
}
async function downloadZip(files,zipName="files.zip"){
  if(!files.length) return toast("ยังไม่มีไฟล์ให้แพ็ก");
  const out={}, failed=[];
  for(let f of files){
    try{
      // PDF cannot be built here; keep the source so nothing is lost
      if(extOf(f.name)==="pdf" && !f.b64) f={name:f.name+".md",content:f.content};
      out[f.name]=await fileBytes(f);
    }catch{ failed.push(f.name) }
  }
  saveBlob(zipName,fflate.zipSync(out));
  toast(`แพ็กแล้ว ${Object.keys(out).length} ไฟล์`+(failed.length?` (ข้าม ${failed.join(", ")})`:""));
}

/* ---------- preview ---------- */
const page = body => `<!doctype html><meta charset="utf-8"><style>body{font:15px/1.7 system-ui;margin:20px;color:#222;background:#fff}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:3px 10px}pre{white-space:pre-wrap;overflow-wrap:anywhere}img,svg{max-width:100%}@media print{button{display:none}}</style>${body}`;
function previewHtml(f,all){
  const ext=extOf(f.name);
  if(f.b64){
    if(f.mime.startsWith("image/")) return page(`<img src="data:${xml(f.mime)};base64,${f.b64}">`);
    if(/^text\/|json/.test(f.mime)) return page(`<pre>${xml(new TextDecoder().decode(Uint8Array.from(atob(f.b64),c=>c.charCodeAt(0))))}</pre>`);
    return page("<p>ไฟล์ชนิดนี้ดูตัวอย่างไม่ได้ กดดาวน์โหลดเพื่อเปิด</p>");
  }
  if(ext==="html"||ext==="htm"){
    // pull sibling css/js from the same answer into the page
    const dir=f.name.includes("/")?f.name.slice(0,f.name.lastIndexOf("/")+1):"";
    const sib=ref=>all.find(x=>x.name===safePath(dir+ref.split(/[?#]/)[0]))?.content;
    return f.content
      .replace(/<link\b[^>]*?href=["']([^"']+)["'][^>]*>/gi,(t,h)=>/stylesheet/i.test(t)&&sib(h)!=null?`<style>${sib(h)}</style>`:t)
      .replace(/<script\b([^>]*?)\ssrc=["']([^"']+)["']([^>]*)><\/script>/gi,(t,a,h,b)=>sib(h)!=null?`<script${a}${b}>${sib(h).replace(/<\/script/gi,"<\\/script")}<\/script>`:t);
  }
  if(ext==="svg"||(ext==="png"&&/<svg[\s>]/i.test(f.content))) return page(f.content);
  if(ext==="csv"||ext==="xlsx") return page("<table>"+parseCsv(f.content).slice(0,1000).map(r=>"<tr>"+r.map(c=>`<td>${xml(c)}</td>`).join("")+"</tr>").join("")+"</table>");
  if(["md","docx","pdf"].includes(ext)) return page((ext==="pdf"?'<button onclick="print()">🖨 พิมพ์ / บันทึกเป็น PDF</button>':"")+DOMPurify.sanitize(marked.parse(f.content,{breaks:true})));
  let text=f.content; if(ext==="json") try{ text=JSON.stringify(JSON.parse(text),null,2) }catch{}
  return page(`<pre>${xml(text)}</pre>`);
}
function showPreview(f,all){ $("previewName").textContent=f.name; preview(previewHtml(f,all)) }
function fileCards(m){
  const files=messageFiles(m); if(!files.length) return null;
  const box=el("div",{className:"files"});
  for(const f of files) box.append(el("div",{className:"file"},
    el("span",{className:"ext",textContent:extOf(f.name).slice(0,5)||"file"}),
    el("b",{textContent:f.name,title:f.name}),
    el("button",{className:"chip",textContent:"👁 ดูตัวอย่าง",onclick:()=>showPreview(f,files)}),
    el("button",{className:"chip",textContent:extOf(f.name)==="pdf"&&!f.b64?"🖨 ทำ PDF":"⬇ โหลด",onclick:()=>downloadFile(f)})));
  if(files.length>1) box.append(el("button",{className:"btn primary",textContent:`📦 แพ็กทั้งหมด ${files.length} ไฟล์ (.zip)`,onclick:()=>downloadZip(files)}));
  return box;
}
// newest version of every file in the conversation
const chatFiles = () => [...new Map(chat.messages.filter(m=>m.role==="model").flatMap(messageFiles).map(f=>[f.name,f])).values()];
