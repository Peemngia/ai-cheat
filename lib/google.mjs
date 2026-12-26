// ยืนยันตัวตนด้วย Google (OpenID Connect) โดยไม่พึ่งไลบรารีภายนอก
import crypto from "node:crypto";

const b64u = buf => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = s => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

let jwksCache = null, jwksAt = 0;
async function getJwks() {
  if (jwksCache && Date.now() - jwksAt < 3600e3) return jwksCache;
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  if (!res.ok) throw new Error("ดึงกุญแจของ Google ไม่ได้");
  jwksCache = (await res.json()).keys; jwksAt = Date.now();
  return jwksCache;
}

export async function verifyIdToken(idToken, clientId) {
  const parts = String(idToken).split(".");
  if (parts.length !== 3) throw new Error("id_token ผิดรูปแบบ");
  const [h, p, s] = parts;
  const header = JSON.parse(fromB64u(h)), payload = JSON.parse(fromB64u(p));
  if (header.alg !== "RS256") throw new Error("อัลกอริทึมเซ็นไม่รองรับ");
  let jwks = await getJwks();
  let jwk = jwks.find(k => k.kid === header.kid);
  if (!jwk) { jwksCache = null; jwk = (await getJwks()).find(k => k.kid === header.kid) } // กุญแจอาจเพิ่งหมุนไป ลองดึงใหม่ครั้งเดียว
  if (!jwk) throw new Error("ไม่พบกุญแจที่ตรงกับ id_token นี้");
  const key = crypto.createPublicKey({ key: { kty: jwk.kty, n: jwk.n, e: jwk.e }, format: "jwk" });
  const ok = crypto.createVerify("RSA-SHA256").update(`${h}.${p}`).verify(key, fromB64u(s));
  if (!ok) throw new Error("ลายเซ็น id_token ไม่ถูกต้อง");
  if (!["https://accounts.google.com", "accounts.google.com"].includes(payload.iss)) throw new Error("ผู้ออก token ไม่ถูกต้อง");
  if (payload.aud !== clientId) throw new Error("token นี้ไม่ได้ออกให้แอปนี้");
  if (payload.exp * 1000 < Date.now()) throw new Error("id_token หมดอายุ");
  if (!payload.email_verified) throw new Error("อีเมล Google นี้ยังไม่ได้ยืนยัน");
  return payload;
}
