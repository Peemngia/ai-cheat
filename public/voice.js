// พิมพ์ด้วยเสียง (อัดเสียงแล้วให้ Gemini ถอดความ ใช้ได้ทุกเบราว์เซอร์รวม Brave) และอ่านคำตอบออกเสียง
{
function wav(samples,rate){
  const v=new DataView(new ArrayBuffer(44+samples.length*2)), str=(o,s)=>[...s].forEach((c,i)=>v.setUint8(o+i,c.charCodeAt(0)));
  str(0,"RIFF"); v.setUint32(4,36+samples.length*2,true); str(8,"WAVEfmt "); v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true);
  v.setUint32(24,rate,true); v.setUint32(28,rate*2,true); v.setUint16(32,2,true); v.setUint16(34,16,true); str(36,"data"); v.setUint32(40,samples.length*2,true);
  samples.forEach((x,i)=>v.setInt16(44+i*2,Math.max(-1,Math.min(1,x))*32767,true));
  return new Blob([v],{type:"audio/wav"});
}
async function transcribe(blob){
  const ac=new AudioContext(), src=await ac.decodeAudioData(await blob.arrayBuffer()); ac.close();
  const off=new OfflineAudioContext(1,Math.ceil(src.duration*16000),16000), node=off.createBufferSource();
  node.buffer=src; node.connect(off.destination); node.start();
  const data=await b64(wav((await off.startRendering()).getChannelData(0),16000));
  const model=[$("model").value,...[...$("model").options].map(o=>o.value)].find(v=>v&&!v.startsWith("x:"));
  if(!model) throw new Error("ต้องมีโมเดล Gemini อย่างน้อยหนึ่งตัว");
  const res=await api("chat",{model,temperature:0,system:"ถอดคำพูดในเสียงเป็นข้อความตามที่พูด ตอบเฉพาะข้อความที่ถอดได้",
    contents:[{role:"user",parts:[{inline_data:{mime_type:"audio/wav",data}},{text:"ถอดความ"}]}]});
  return (await res.text()).split("\n").filter(l=>l.startsWith("data:")).flatMap(l=>{
    const j=JSON.parse(l.slice(5)); if(j.error) throw new Error(j.error.message);
    return j.candidates?.[0]?.content?.parts?.filter(p=>!p.thought).map(p=>p.text||"")||[] }).join("").trim();
}
const mic=el("button",{className:"chip",textContent:"ไมค์",title:"พิมพ์ด้วยเสียง"});
$("file").closest("label").after(mic);
let rec=null, timer;
mic.onclick=async()=>{
  if(rec) return rec.stop();
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder) return toast("เบราว์เซอร์นี้อัดเสียงไม่ได้");
  mic.disabled=true;
  try{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true}), chunks=[];
    rec=new MediaRecorder(stream);
    rec.ondataavailable=e=>chunks.push(e.data);
    rec.onstop=async()=>{
      clearTimeout(timer); stream.getTracks().forEach(t=>t.stop()); rec=null;
      mic.setAttribute("aria-pressed","false"); mic.disabled=true; mic.textContent="กำลังถอดเสียง";
      try{
        const t=await transcribe(new Blob(chunks,{type:chunks[0]?.type}));
        if(t){ $("input").value+=($("input").value?" ":"")+t; $("input").dispatchEvent(new Event("input")) } else toast("ไม่ได้ยินคำพูด");
      }catch(e){ toast("ถอดเสียงไม่สำเร็จ: "+e.message) }
      mic.disabled=false; mic.textContent="ไมค์";
    };
    rec.start(); mic.textContent="หยุดอัด"; mic.setAttribute("aria-pressed","true");
    timer=setTimeout(()=>rec?.stop(),60000);
  }catch(e){ rec=null; toast(e.name==="NotAllowedError"?"ยังไม่ได้อนุญาตให้ใช้ไมค์ กดไอคอนข้างช่อง URL เพื่ออนุญาต":"เปิดไมค์ไม่ได้: "+e.message) }
  mic.disabled=false;
};

/* อ่านออกเสียง: ใช้เสียงไทยในเครื่องถ้ามี ไม่มีก็ใช้เสียงของ Gemini */
let run=0, player, current;
function stopSpeak(){ run++; window.speechSynthesis?.cancel(); player?.pause(); if(current) current.textContent="อ่าน"; current=null }
const split=t=>t.replace(/```[\s\S]*?```/g," มีโค้ด ").replace(/https?:\/\/\S+/g," ลิงก์ ").replace(/[*_`#>|\[\]()~-]/g," ").replace(/\s+/g," ").trim().match(/.{1,300}(\s|$)|.{1,300}/g)||[];
const thai=()=>window.speechSynthesis?.getVoices().find(v=>v.lang.toLowerCase().startsWith("th"));
window.speechSynthesis?.getVoices();
const local=(text,voice)=>new Promise((ok,no)=>{ const u=new SpeechSynthesisUtterance(text); u.voice=voice; u.lang=voice.lang; u.onend=ok; u.onerror=e=>no(new Error(e.error)); speechSynthesis.speak(u) });
async function cloud(text,id){
  const {mime,data}=await (await api("tts",{text})).json(); if(id!==run) return;
  let bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0)), blob=new Blob([bytes],{type:"audio/wav"});
  if(!/wav/i.test(mime)){ const pcm=new Int16Array(bytes.buffer,0,bytes.length>>1); blob=wav(Float32Array.from(pcm,x=>x/32767),+(/rate=(\d+)/.exec(mime)?.[1])||24000) }
  const url=URL.createObjectURL(blob); player=new Audio(url);
  await new Promise((ok,no)=>{ player.onended=player.onpause=ok; player.onerror=()=>no(new Error("เล่นเสียงไม่ได้")); player.play().catch(no) });
  URL.revokeObjectURL(url);
}
const baseBubble=bubble;
bubble=function(m,i){
  const box=baseBubble(m,i);
  if(m.role!=="model"||!m.text) return box;
  const b=el("button",{textContent:"อ่าน",onclick:async()=>{
    const same=current===b; stopSpeak(); if(same) return;
    const id=run, voice=thai(); current=b; b.textContent="หยุด";
    try{ for(const part of split(m.text)){ if(id!==run) return; voice?await local(part,voice):await cloud(part,id) } }
    catch(e){ if(id===run) toast("อ่านออกเสียงไม่สำเร็จ: "+e.message) }
    if(id===run) stopSpeak();
  }});
  box.querySelector(".acts").append(b);
  return box;
};
}
