/* ---------- เข้าสู่ระบบด้วย Google ---------- */
(async()=>{
  const qs=new URLSearchParams(location.search);
  if(qs.has("google")){
    toast("Google: "+qs.get("google"));
    history.replaceState(null,"",location.pathname);
  }
  try{ const s=await (await api("status")).json(); $("googleBtn").hidden=!s.google }catch{}
})();

/* ---------- ตั้งรหัสผ่านสำหรับบัญชีที่สมัครผ่าน Google (ยังไม่มีรหัสผ่าน) ---------- */
function renderPwBox(){
  const has=!!me?.hasPassword;
  $("changePwBox").hidden=!has;
  if(has){ $("pwBox").replaceChildren(); return }
  const pw=el("input",{type:"password",placeholder:"ตั้งรหัสผ่าน (8 ตัวขึ้นไป)",autocomplete:"new-password"});
  $("pwBox").replaceChildren(el("h3",{textContent:"ตั้งรหัสผ่าน"}),
    el("p",{textContent:"บัญชีนี้สมัครผ่าน Google จึงยังไม่มีรหัสผ่าน ตั้งไว้เผื่อเข้าด้วยชื่อผู้ใช้ได้ด้วย"}),
    pw,btn("ตั้งรหัสผ่าน",async()=>{
      try{ await api("password-set",{password:pw.value}); toast("ตั้งรหัสผ่านแล้ว"); me.hasPassword=true; renderPwBox() }catch(e){ toast(e.message) }
    },"btn primary"));
}
new MutationObserver(()=>{ if($("setDlg").open) renderPwBox() }).observe($("setDlg"),{attributes:true,attributeFilter:["open"]});
