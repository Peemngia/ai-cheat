# Nova Chat (Netlify)

1. push โฟลเดอร์นี้ขึ้น GitHub (แบบ Private)
2. Netlify > Add new project > Import an existing project > GitHub (ไม่ต้องแก้ค่า build)
3. ตั้ง environment variable: SETUP_CODE (รหัสลับยาว ๆ) และ GEMINI_API_KEY (ไม่บังคับ)
4. Trigger deploy ใหม่ แล้วเปิดเว็บ สร้างบัญชีแอดมินด้วย SETUP_CODE

ข้อจำกัด: คำตอบหนึ่งครั้งไม่เกิน 60 วินาที, คำขอหนึ่งครั้งไม่เกินประมาณ 6 MB
