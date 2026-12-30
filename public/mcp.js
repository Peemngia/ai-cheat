// MCP: ให้โมเดล Gemini เรียกเครื่องมือจากเซิร์ฟเวอร์ภายนอก (ถามยืนยันทุกครั้งก่อนเรียก)
{
const chip=el("button",{className:"chip",textContent:"MCP",hidden:true,title:"ใช้เครื่องมือ MCP"});
chip.setAttribute("aria-pressed","false"); $("code").after(chip);
chip.onclick=()=>chip.setAttribute("aria-pressed",String(chip.getAttribute("aria-pressed")!=="true"));
const list=el("div"), nm=el("input",{placeholder:"ชื่อ"}), url=el("input",{placeholder:"https://example.com/mcp"}), tk=el("input",{type:"password",placeholder:"Bearer token (ถ้ามี)",autocomplete:"off"});
let cache;
const load=async()=>cache=(await (await base("mcp-tools")).json()).servers;
async function draw(){
  list.textContent="กำลังตรวจเซิร์ฟเวอร์";
  try{
    await load();
    list.replaceChildren(...cache.map(s=>el("div",{className:"row"},el("span",{className:"grow",textContent:`${s.name}: ${s.error||s.tools.length+" เครื่องมือ"}`}),
      el("button",{className:"btn",textContent:"ลบ",onclick:async()=>{ if(!confirm("ลบ "+s.name+"?"))return; await base("mcp-delete",{id:s.id}); draw() }}))));
  }catch(e){ list.textContent=e.message }
}
const add=el("button",{className:"btn primary",textContent:"เชื่อมต่อ",onclick:async()=>{
  add.disabled=true;
  try{ await base("mcp-add",{name:nm.value,url:url.value,token:tk.value}); nm.value=url.value=tk.value=""; toast("เชื่อมต่อ MCP แล้ว"); draw() }catch(e){ toast(e.message) }
  add.disabled=false;
}});
const box=el("div",{id:"mcpBox",hidden:true},el("h3",{textContent:"เซิร์ฟเวอร์ MCP"}),list,nm,url,tk,add);
$("setDlg").querySelector(".row.end").before(box);
new MutationObserver(()=>{ if($("setDlg").open&&me.role==="admin") draw() }).observe($("setDlg"),{attributes:true,attributeFilter:["open"]});

const base=api;
const baseRefresh=refresh;
refresh=async function(){ await baseRefresh(); chip.hidden=box.hidden=me.role!=="admin" };

api=async function(path,body,signal){
  if(path!=="chat"||chip.getAttribute("aria-pressed")!=="true"||body.model.startsWith("x:")) return base(path,body,signal);
  const map=new Map(), functions=[];
  for(const [i,s] of (cache||await load()).entries()) for(const t of s.tools){
    const name=`s${i}_${t.name}`.replace(/[^\w.-]/g,"_").slice(0,64);
    map.set(name,{server:s.id,tool:t.name,label:`${s.name} / ${t.name}`});
    functions.push({name,description:(t.description||"").slice(0,1000),parametersJsonSchema:t.inputSchema||{type:"object"}});
  }
  if(!functions.length){ toast("ยังไม่มีเครื่องมือ MCP เพิ่มในหน้าตั้งค่า"); return base(path,body,signal) }
  let contents=body.contents, res=await base(path,{...body,contents,functions},signal);
  const enc=new TextEncoder();
  return new Response(new ReadableStream({async start(out){
    const send=j=>out.enqueue(enc.encode("data: "+JSON.stringify(j)+"\n\n"));
    const say=text=>send({candidates:[{content:{parts:[{text}]}}]});
    try{
      for(let round=0;;round++){
        const parts=[], reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf="";
        for(;;){
          const {value,done}=await reader.read(); buf+=value||"";
          const lines=buf.split(/\r?\n/); buf=done?"":lines.pop();
          for(const l of lines) if(l.startsWith("data:")){ const j=JSON.parse(l.slice(5)); parts.push(...(j.candidates?.[0]?.content?.parts||[])); send(j) }
          if(done) break;
        }
        const calls=parts.filter(p=>p.functionCall); if(!calls.length) break;
        if(round>=5){ say("\n\nหยุด: เรียกเครื่องมือเกิน 5 รอบ"); break }
        const results=[];
        for(const {functionCall:f} of calls){
          const t=map.get(f.name); let response;
          if(!t) response={error:"unknown tool"};
          else if(!confirm(`อนุญาตให้ AI เรียก ${t.label}?\n\n${JSON.stringify(f.args||{},null,2).slice(0,800)}`)) response={error:"ผู้ใช้ไม่อนุญาต"};
          else {
            say(`\n\nเรียกเครื่องมือ: ${t.label}\n\n`);
            try{ const r=(await (await base("mcp-call",{server:t.server,tool:t.tool,args:f.args},signal)).json()).result; response={result:JSON.stringify(r).slice(0,100000)} }
            catch(e){ response={error:e.message} }
          }
          results.push({functionResponse:{name:f.name,...(f.id&&{id:f.id}),response}});
        }
        contents=[...contents,{role:"model",parts},{role:"user",parts:results}];
        res=await base(path,{...body,contents,functions},signal);
      }
    }catch(e){ if(e.name==="AbortError") return out.error(e); send({error:{message:e.message}}) }
    out.close();
  }}));
};
}
