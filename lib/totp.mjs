// TOTP (RFC 6238) ไม่พึ่งไลบรารีภายนอก ใช้กับแอป authenticator ทั่วไปได้ (Google Authenticator, Authy ฯลฯ)
import crypto from "node:crypto";
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function randomSecret(bytes = 20) {
  let bits = "", out = "";
  for (const b of crypto.randomBytes(bytes)) bits += b.toString(2).padStart(8, "0");
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function decode(b32) {
  let bits = "";
  for (const c of b32.toUpperCase().replace(/[^A-Z2-7]/g, "")) bits += B32.indexOf(c).toString(2).padStart(5, "0");
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function code(secret, counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 0xf;
  return ((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).toString().padStart(6, "0");
}
export function verify(secret, input, step = 30, window = 1) {
  const n = Math.floor(Date.now() / 1000 / step), want = String(input || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(want)) return false;
  for (let i = -window; i <= window; i++) if (code(secret, n + i) === want) return true;
  return false;
}
export function otpauth(name, secret, issuer = "Nova Chat") {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(name)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&digits=6&period=30`;
}
