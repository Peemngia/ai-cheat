# Nova Chat
เว็บแชต AI ใช้ Gemini API ของคุณเอง เป็นไฟล์ static ล้วน ไม่ต้อง build ไม่มีเซิร์ฟเวอร์

## ลองในเครื่อง
    python -m http.server 8000
แล้วเปิด http://localhost:8000 (อย่าดับเบิลคลิก index.html)

## ขึ้น GitHub (ผ่านเว็บ)
1. แตก zip
2. github.com > New repository > ตั้งชื่อ > Create
3. กด "uploading an existing file" ลากไฟล์และโฟลเดอร์ทั้งหมดข้างในเข้าไป (index.html ต้องอยู่ชั้นบนสุด) > Commit changes

## ลง Netlify
1. app.netlify.com > Add new project > Import an existing project > GitHub
2. เลือก repo, Build command เว้นว่าง, Publish directory = .
3. Deploy

## ข้อจำกัด
- ไฟล์สูงสุด 2GB ต่อไฟล์ รวม 20GB ต่อโปรเจกต์ เก็บบน Google 48 ชั่วโมง (แอปอัปโหลดซ้ำให้ ถ้าเบราว์เซอร์ยังเก็บไฟล์ไว้)
- ไฟล์ใหญ่มากอาจเกินจำนวนโทเคนที่โมเดลรับได้
- zip/docx/xlsx/pptx: อ่านเฉพาะข้อความข้างใน (แตกไฟล์ได้ถึง 200MB)
- ไฟล์ไบนารีที่ไม่รู้จัก: ส่งได้แค่ข้อมูลบางส่วน
- โมเดลที่สแกนเจอบางตัวอาจใช้แชตไม่ได้ หรือไม่มีโควตาฟรี

## ความปลอดภัย
- อย่าใส่ API key ลงในโค้ดหรือ GitHub ให้กรอกในหน้าเว็บเท่านั้น
- ถ้าติ๊ก "จำ key" key จะอยู่ในเบราว์เซอร์นั้น อย่าติ๊กในเครื่องสาธารณะ
