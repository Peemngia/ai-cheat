import crypto from "node:crypto";
import { promisify } from "node:util";
import * as openai from "./openai.mjs";
import { mcpRequest } from "./mcp.mjs";
import { fileService, blobStore } from "./files.mjs";
import * as totp from "./totp.mjs";
import { verifyIdToken } from "./google.mjs";

const scrypt = promisify(crypto.scrypt);
const G = "https://generativelanguage.googleapis.com";
const DAY = 864e5, SESSION_DAYS = 7;
const DEFAULTS = { openRegister: true, maintenance: false, announcement: "", systemPrompt: "", allowed: [], defaultModel: "", dailyLimit: 50, dailyUploadMB: 500, storageMB: 1024, tools: true, webhookUrl: "", webhookEvents: [] };

class Fail extends Error { constructor(status, msg) { super(msg); this.status = status } }
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const redirect = (location, headers = {}) => new Response(null, { status: 302, headers: { location, ...headers } });
const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); // Thai time
const pub = u => ({ name: u.name, role: u.role, banned: u.banned, limit: u.limit, created: u.created, lastSeen: u.lastSeen, tfa: !!u.tfa, storageMB: u.storageMB ?? null, googleOnly: !!u.googleOnly, hasPassword: !!u.hash });

async function hashPw(pw, salt = crypto.randomBytes(16).toString("hex")) {
  return { salt, hash: (await scrypt(pw, salt, 64)).toString("hex") };
}
async function checkPw(user, pw) {
  const { hash } = await hashPw(pw, user?.salt || "0".repeat(32));
  if (!user?.hash) return false; // บัญชีที่สมัครผ่าน Google แล้วยังไม่ได้ตั้งรหัสผ่านเอง
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(user.hash, "hex"));
}
function validCreds(name, pw) {
  name = String(name || "").trim().toLowerCase();
  if (!/^[a-z0-9_.-]{3,24}$/.test(name)) throw new Fail(400, "ชื่อผู้ใช้ต้องเป็น a-z 0-9 _ . - ยาว 3-24 ตัว");
  if (typeof pw !== "string" || pw.length < 8 || pw.length > 100) throw new Fail(400, "รหัสผ่านต้องยาว 8-100 ตัว");
  return name;
}

export function createHandler(openStore, env = process.env, blobs = blobStore()) {
  return async function handler(req, context = {}) {
    const store = openStore();
    const get = k => store.get(k, { type: "json" });
    const put = (k, v) => store.setJSON(k, v);
    // read-modify-write that survives concurrent requests
    async function update(k, fn) {
      for (let i = 0; i < 8; i++) {
        const cur = await store.getWithMetadata(k, { type: "json" });
        const next = fn(cur ? cur.data : null);
        const res = await store.setJSON(k, next, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
        if (res?.modified !== false) return next;
      }
      throw new Fail(503, "ระบบไม่ว่าง ลองใหม่");
    }
    const list = async prefix => (await Promise.all((await store.list({ prefix })).blobs.map(b => get(b.key)))).filter(Boolean);
    const settings = async () => ({ ...DEFAULTS, ...(await get("settings")) });
    // หลายคีย์: ตัวแปร GEMINI_API_KEY (คั่นด้วยจุลภาค) หรือคีย์ที่แอดมินบันทึก
    const apiKeys = async () => {
      const s = await get("secret/gemini");
      const saved = s?.keys || (s?.key ? [s.key] : []);
      return saved.length ? saved : (env.GEMINI_API_KEY || "").split(/[\s,]+/).filter(Boolean);
    };
    const log = (who, what) => put(`log/${Date.now()}-${crypto.randomBytes(3).toString("hex")}`, { at: Date.now(), who, what });

    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/api\//, "");
    const secure = url.protocol === "https:" ? "; Secure" : "";
    const cookie = (v, age) => ({ "set-cookie": `sid=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}` });
    const sid = (req.headers.get("cookie") || "").match(/(?:^|;\s*)sid=([a-f0-9]{64})/)?.[1];

    async function session() {
      if (!sid) throw new Fail(401, "กรุณาเข้าสู่ระบบ");
      const s = await get("session/" + sha(sid));
      const u = s && s.exp > Date.now() ? await get("user/" + s.name) : null;
      if (!u || u.ver !== s.ver) throw new Fail(401, "เซสชันหมดอายุ เข้าสู่ระบบใหม่");
      if (u.banned) throw new Fail(403, "บัญชีนี้ถูกระงับ");
      return u;
    }
    async function login(u, asRedirectTo) {
      const token = crypto.randomBytes(32).toString("hex"), th = sha(token);
      await put("session/" + th, { name: u.name, ver: u.ver, exp: Date.now() + SESSION_DAYS * DAY });
      // เก็บรายการอุปกรณ์/เซสชันที่ล็อกอินอยู่ ไว้ให้ผู้ใช้ดูและเพิกถอนได้ทีหลัง (สูงสุด 8 รายการล่าสุด)
      const ua = (req.headers.get("user-agent") || "").slice(0, 200);
      const ip = sha(context.ip || "unknown").slice(0, 12);
      await update(`sessions/${u.name}`, v => {
        const list = [[th, { at: Date.now(), ua, ip }], ...Object.entries(v || {}).filter(([h]) => h !== th)].slice(0, 8);
        return Object.fromEntries(list);
      });
      const ck = cookie(token, SESSION_DAYS * 86400);
      return asRedirectTo ? redirect(asRedirectTo, ck) : json({ user: pub(u) }, 200, ck);
    }
    async function fireWebhook(event, data) {
      const s = await settings();
      if (!s.webhookUrl || !s.webhookEvents.includes(event)) return;
      fetch(s.webhookUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event, at: Date.now(), ...data }) }).catch(() => {});
    }
    const providers = async () => (await get("secret/providers")) || [];
    const allModels = async () => [
      ...((await get("models")) || []),
      ...(await providers()).flatMap(p => p.models.map(m => ({ id: `x:${p.id}:${m}`, name: `${p.name} · ${m}` }))),
    ];
    // pinned = งานที่เกี่ยวกับไฟล์บน Google ต้องใช้คีย์แรกเสมอ เพราะไฟล์ผูกกับคีย์ที่อัปโหลด
    async function google(p, init = {}, useKey, pinned) {
      const all = useKey ? [useKey] : await apiKeys();
      if (!all.length) throw new Fail(503, "แอดมินยังไม่ได้ตั้งค่า API key");
      const start = pinned ? 0 : crypto.randomInt(all.length);
      const order = pinned ? [all[0]] : [...all.slice(start), ...all.slice(0, start)];
      let fail;
      for (const key of order) {
        const res = await fetch(G + p, { ...init, headers: { ...init.headers, "x-goog-api-key": key } });
        if (res.ok) return res;
        let m = res.statusText;
        try { m = (await res.json()).error.message } catch {}
        // 502 so a Google auth error is never mistaken for "your login expired"
        fail = new Fail(res.status === 429 ? 429 : 502, `Gemini ${res.status}: ${m}`);
        // ลองคีย์ถัดไปเฉพาะกรณีที่คีย์อื่นอาจใช้ได้
        if (![401, 403, 429, 500, 503].includes(res.status) && !/api.?key/i.test(m)) break;
      }
      throw fail;
    }

    try {
      if (req.method !== "GET") {
        const origin = req.headers.get("origin");
        if (origin && origin !== url.origin) throw new Fail(403, "ต้นทางไม่ถูกต้อง");
      }
      const body = req.method === "GET" || req.method === "PUT" ? {} : await req.json().catch(() => ({}));
      const route = req.method + " " + path;

      const files = fileService(store, blobs, Fail);
      if (route === "GET cron") {
        if (!env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${env.CRON_SECRET}`) throw new Fail(401, "ไม่อนุญาต");
        const deleted = await files.purge();
        if (deleted) await fireWebhook("purge", { deleted });
        return json({ deleted });
      }
      if (route === "GET ping") {
        const started = Date.now();
        let gemini = null;
        if (url.searchParams.has("deep")) {
          await session();
          await google("/v1beta/models?pageSize=1");
          gemini = Date.now() - started;
        }
        return json({ ok: true, gemini });
      }
      if (route === "GET status") {
        const cfg = await settings();
        return json({ needSetup: !(await get("admin-claimed")), openRegister: cfg.openRegister, google: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) });
      }
      if (route === "GET auth-google-start") {
        if (!env.GOOGLE_CLIENT_ID) throw new Fail(503, "แอดมินยังไม่ได้ตั้งค่า Google Sign-In");
        const state = crypto.randomBytes(24).toString("hex");
        await store.setJSON(`oauthstate/${state}`, { exp: Date.now() + 600e3 });
        const redirectUri = `${url.origin}/api/auth-google-callback`;
        const q = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: "code", scope: "openid email profile", state, prompt: "select_account" });
        return redirect("https://accounts.google.com/o/oauth2/v2/auth?" + q);
      }
      if (route === "GET auth-google-callback") {
        const fail = msg => redirect("/?google=" + encodeURIComponent(msg));
        try {
          if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new Error("ยังไม่ได้ตั้งค่า Google Sign-In");
          const state = url.searchParams.get("state") || "";
          const st = await get(`oauthstate/${state}`);
          await store.delete(`oauthstate/${state}`); // ใช้ครั้งเดียว กันการเล่นซ้ำ (replay)
          if (!st || st.exp < Date.now()) throw new Error("ลิงก์เข้าสู่ระบบหมดอายุ ลองใหม่อีกครั้ง");
          const code = url.searchParams.get("code");
          if (!code) throw new Error(url.searchParams.get("error") === "access_denied" ? "ยกเลิกการเข้าสู่ระบบด้วย Google" : "Google ไม่ได้ส่งรหัสกลับมา");
          const redirectUri = `${url.origin}/api/auth-google-callback`;
          const tr = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri, grant_type: "authorization_code" }),
          });
          const tj = await tr.json();
          if (!tr.ok || !tj.id_token) throw new Error(tj.error_description || tj.error || "แลก token กับ Google ไม่สำเร็จ");
          const p = await verifyIdToken(tj.id_token, env.GOOGLE_CLIENT_ID);
          let name = await get(`google/${p.sub}`);
          let u = name && await get("user/" + name);
          if (!u) {
            if (!(await get("admin-claimed"))) throw new Error("ยังไม่มีแอดมิน ให้ผู้ดูแลระบบสมัครด้วยชื่อผู้ใช้และรหัสผ่านก่อน");
            if (!(await settings()).openRegister) throw new Error("ปิดรับสมัครสมาชิกอยู่");
            const ip = sha(context.ip || "unknown").slice(0, 16);
            const n = await update(`ipreg/${today()}/${ip}`, v => (v || 0) + 1);
            if (n > 5) throw new Error("สมัครบ่อยเกินไป ลองพรุ่งนี้");
            const base = (p.email.split("@")[0].toLowerCase().replace(/[^a-z0-9_.-]/g, "") || "user").slice(0, 20) || "user";
            name = base;
            for (let i = 0; await store.get("user/" + name); i++) name = (base + Math.floor(Math.random() * 10000)).slice(0, 24);
            u = { name, hash: null, salt: null, role: "user", banned: false, limit: null, ver: Date.now(), created: Date.now(), lastSeen: Date.now(), googleOnly: true, email: p.email };
            await store.setJSON("user/" + name, u, { onlyIfNew: true });
            await store.setJSON(`google/${p.sub}`, name);
            await log(name, "สมัครสมาชิกผ่าน Google");
            await fireWebhook("register", { name, via: "google" });
          }
          if (u.banned) throw new Error("บัญชีนี้ถูกระงับ");
          u.lastSeen = Date.now(); await put("user/" + name, u);
          await log(name, "เข้าสู่ระบบผ่าน Google");
          return login(u, "/");
        } catch (e) { return fail(e.message || "เข้าสู่ระบบด้วย Google ไม่สำเร็จ") }
      }
      if (route === "POST register") {
        const name = validCreds(body.name, body.password);
        const first = !(await get("admin-claimed"));
        if (first) {
          if (!env.SETUP_CODE) throw new Fail(503, "ตั้งตัวแปร SETUP_CODE ใน Netlify แล้ว Deploy ใหม่ก่อน");
          if (sha(String(body.code || "")) !== sha(env.SETUP_CODE)) throw new Fail(403, "รหัสตั้งค่าแอดมินไม่ถูกต้อง");
        } else {
          if (!(await settings()).openRegister) throw new Fail(403, "ปิดรับสมัครอยู่");
          const ip = sha(context.ip || "unknown").slice(0, 16);
          const n = await update(`ipreg/${today()}/${ip}`, v => (v || 0) + 1);
          if (n > 5) throw new Fail(429, "สมัครบ่อยเกินไป ลองพรุ่งนี้");
        }
        const u = { name, ...(await hashPw(body.password)), role: first ? "admin" : "user", banned: false, limit: null, ver: Date.now(), created: Date.now(), lastSeen: Date.now() };
        const res = await store.setJSON("user/" + name, u, { onlyIfNew: true });
        if (res?.modified === false) throw new Fail(409, "ชื่อนี้มีคนใช้แล้ว");
        if (first) await put("admin-claimed", true);
        await log(name, "สมัครสมาชิก" + (first ? " (แอดมินคนแรก)" : ""));
        await fireWebhook("register", { name });
        return login(u);
      }
      if (route === "POST login") {
        const name = String(body.name || "").trim().toLowerCase().slice(0, 24);
        const fk = "fail/" + sha(name + "|" + (context.ip || ""));
        const f = await get(fk);
        if (f && f.n >= 5 && Date.now() - f.at < 15 * 60e3) throw new Fail(429, "ใส่ผิดหลายครั้ง รอ 15 นาที");
        const u = /^[a-z0-9_.-]{3,24}$/.test(name) ? await get("user/" + name) : null;
        if (!(await checkPw(u, String(body.password || "").slice(0, 100)))) {
          await update(fk, v => ({ n: v && Date.now() - v.at < 15 * 60e3 ? v.n + 1 : 1, at: Date.now() }));
          throw new Fail(401, "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง");
        }
        if (u.banned) throw new Fail(403, "บัญชีนี้ถูกระงับ");
        if (u.tfa && !totp.verify(u.tfa, body.code)) {
          if (!body.code) return json({ need2fa: true }, 401);
          throw new Fail(401, "รหัส 2FA ไม่ถูกต้อง");
        }
        await store.delete(fk);
        u.lastSeen = Date.now(); await put("user/" + name, u);
        await log(name, "เข้าสู่ระบบ");
        return login(u);
      }
      if (route === "POST logout") {
        if (sid) await store.delete("session/" + sha(sid));
        return json({ ok: true }, 200, cookie("", 0));
      }

      /* ----- logged-in users ----- */
      const me = await session();
      const cfg = await settings();
      const isAdmin = me.role === "admin";
      const usageKey = `usage/${today()}/${me.name}`;
      const limit = me.limit ?? cfg.dailyLimit;
      const allowedModel = id => /^([\w.-]+|x:\w+:[\w.\/:-]+)$/.test(id) && (isAdmin || !cfg.allowed.length || cfg.allowed.includes(id));
      const open = () => { if (cfg.maintenance && !isAdmin) throw new Fail(503, "ระบบปิดปรับปรุงชั่วคราว") };

      if (route === "GET me") {
        const usage = (await get(usageKey)) || { requests: 0, tokens: 0 };
        let models = await allModels();
        if (!isAdmin && cfg.allowed.length) models = models.filter(m => cfg.allowed.includes(m.id));
        return json({ user: pub(me), usage, limit: isAdmin ? null : limit, models, defaultModel: cfg.defaultModel, announcement: cfg.announcement, maintenance: cfg.maintenance, tools: cfg.tools });
      }
      /* ไฟล์ของตัวเองเท่านั้น: เจ้าของมาจากเซสชัน */
      const fid = url.searchParams.get("id") || "", part = Number(url.searchParams.get("i"));
      if (route === "POST file-start") {
        open();
        const quotaMB = me.storageMB ?? (await settings()).storageMB;
        await files.start(me.name, body, quotaMB * 1048576 || Infinity);
        return json({ ok: true });
      }
      if (route === "PUT file-part") { open(); await files.write(me.name, fid, part, req); return json({ ok: true }) }
      if (route === "GET file-get") return files.read(me.name, fid, part);
      if (route === "POST file-touch") { await files.touch(await files.find(me.name, String(body.id))); return json({ ok: true }) }
      const prefsKey = `prefs/${me.name}`;
      if (route === "GET prefs") return json({ prefs: (await get(prefsKey)) || {} });
      if (route === "POST prefs") {
        const patch = Object.fromEntries(["roles", "prompts", "global"].filter(k => k in body).map(k => [k, body[k]]));
        if (JSON.stringify(patch).length > 200_000) throw new Fail(413, "ข้อมูลใหญ่เกินไป");
        await update(prefsKey, v => ({ ...v, ...patch }));
        return json({ ok: true });
      }

      /* สำรองแชต: แยกตามบัญชี */
      const idxKey = `chats/${me.name}`;
      const chatKey = id => { if (!/^[\w-]{8,64}$/.test(id)) throw new Fail(400, "รหัสแชตไม่ถูกต้อง"); return `chat/${me.name}/${id}` };
      if (route === "GET chats") return json({ index: (await get(idxKey)) || {} });
      if (route === "GET chat-get") return json({ chat: await get(chatKey(url.searchParams.get("id") || "")) });
      if (route === "POST chat-save") {
        const c = body.chat, key = chatKey(String(c?.id));
        if (!Array.isArray(c.messages)) throw new Fail(400, "ข้อมูลแชตไม่ถูกต้อง");
        if (Buffer.byteLength(JSON.stringify(c)) > 900_000) throw new Fail(413, "แชตนี้ยาวเกินกว่าจะสำรอง");
        await update(idxKey, v => {
          if (!v?.[c.id] && Object.values(v || {}).filter(t => t > 0).length >= 200) throw new Fail(429, "สำรองได้สูงสุด 200 แชต");
          return { ...v, [c.id]: Number(c.updated) || Date.now() };
        });
        await put(key, c);
        return json({ ok: true });
      }
      if (route === "POST chat-delete") {
        await store.delete(chatKey(String(body.id)));
        await update(idxKey, v => ({ ...v, [body.id]: -1 }));
        return json({ ok: true });
      }
      if (route === "POST password") {
        if (!(await checkPw(me, String(body.old || "")))) throw new Fail(403, "รหัสผ่านเดิมไม่ถูกต้อง");
        validCreds(me.name, body.password);
        const u = { ...me, ...(await hashPw(body.password)), ver: me.ver + 1 };
        await put("user/" + me.name, u);
        return login(u); // other devices are signed out
      }
      if (route === "POST password-set") {
        // สำหรับบัญชีที่สมัครผ่าน Google เท่านั้น ให้ตั้งรหัสผ่านไว้ใช้ล็อกอินแบบชื่อผู้ใช้ได้ด้วย (ยังไม่เคยมีรหัสผ่านมาก่อน จึงไม่ต้องใส่รหัสเดิม)
        if (me.hash) throw new Fail(400, "บัญชีนี้มีรหัสผ่านอยู่แล้ว ใช้แบบฟอร์มเปลี่ยนรหัสผ่านแทน");
        validCreds(me.name, body.password);
        const u = { ...me, ...(await hashPw(body.password)), ver: me.ver + 1 };
        await put("user/" + me.name, u);
        return login(u);
      }
      /* ----- ความปลอดภัยบัญชี: ประวัติอุปกรณ์ที่ล็อกอิน + 2FA (TOTP) ----- */
      if (route === "GET sessions") {
        const mine = (await get(`sessions/${me.name}`)) || {};
        const here = sid && sha(sid);
        return json({ sessions: Object.entries(mine).map(([h, v]) => ({ h, ...v, current: h === here })) });
      }
      if (route === "POST session-revoke") {
        const h = String(body.h || "");
        if (sid && h === sha(sid)) throw new Fail(400, "เพิกถอนเซสชันที่ใช้อยู่ตอนนี้ไม่ได้ ให้ออกจากระบบแทน");
        await store.delete("session/" + h);
        await update(`sessions/${me.name}`, v => { const o = { ...v }; delete o[h]; return o });
        return json({ ok: true });
      }
      if (route === "POST 2fa-setup") {
        if (me.tfa) throw new Fail(400, "เปิด 2FA อยู่แล้ว");
        const secret = totp.randomSecret();
        await put(`tfa-pending/${me.name}`, secret);
        return json({ secret, otpauth: totp.otpauth(me.name, secret) });
      }
      if (route === "POST 2fa-confirm") {
        const secret = await get(`tfa-pending/${me.name}`);
        if (!secret) throw new Fail(400, "ยังไม่ได้กดเริ่มตั้งค่า 2FA หรือหมดเวลาแล้ว ลองใหม่");
        if (!totp.verify(secret, body.code)) throw new Fail(401, "รหัสไม่ถูกต้อง เช็กเวลาเครื่องกับแอป authenticator");
        await put("user/" + me.name, { ...me, tfa: secret });
        await store.delete(`tfa-pending/${me.name}`);
        await log(me.name, "เปิดใช้ 2FA");
        return json({ ok: true });
      }
      if (route === "POST 2fa-disable") {
        // บัญชีที่สมัครผ่าน Google และยังไม่เคยตั้งรหัสผ่าน ไม่มีรหัสผ่านให้ยืนยัน จึงข้ามการเช็กนี้ (ยังต้องมีเซสชันที่ล็อกอินอยู่)
        if (me.hash && !(await checkPw(me, String(body.password || "")))) throw new Fail(403, "รหัสผ่านไม่ถูกต้อง");
        await put("user/" + me.name, { ...me, tfa: null });
        await log(me.name, "ปิดใช้ 2FA");
        return json({ ok: true });
      }
      if (route === "POST chat") {
        open();
        const { model, contents } = body;
        if (!allowedModel(String(model))) throw new Fail(403, "ไม่ได้รับอนุญาตให้ใช้โมเดลนี้");
        if (!Array.isArray(contents) || !contents.length) throw new Fail(400, "ไม่มีข้อความ");
        await update(usageKey, v => {
          if (!isAdmin && (v?.requests || 0) >= limit) throw new Fail(429, `ใช้ครบ ${limit} ข้อความของวันนี้แล้ว`);
          return { name: me.name, requests: (v?.requests || 0) + 1, tokens: v?.tokens || 0 };
        });
        const modelKey = `modelstats/${today()}`;
        await update(modelKey, v => ({ ...v, [model]: { requests: ((v || {})[model]?.requests || 0) + 1, tokens: (v || {})[model]?.tokens || 0 } }));
        const fns = isAdmin && Array.isArray(body.functions) ? body.functions.slice(0, 64) : [];
        const system = [cfg.systemPrompt, String(body.system || "").slice(0, 100000)].filter(Boolean).join("\n\n");
        const tools = [];
        if (cfg.tools || isAdmin) { if (body.web) tools.push({ google_search: {} }); if (body.code) tools.push({ code_execution: {} }) }
        if (fns.length) tools.splice(0, tools.length, { functionDeclarations: fns });
        const temperature = Math.min(2, Math.max(0, Number(body.temperature ?? 1) || 0));
        let res, stream;
        if (model.startsWith("x:")) {
          const [, pid, ...rest] = model.split(":"), name = rest.join(":");
          const p = (await providers()).find(p => p.id === pid);
          if (!p || !p.models.includes(name)) throw new Fail(404, "ไม่พบโมเดลนี้แล้ว เลือกโมเดลใหม่");
          res = await openai.call(p, "/chat/completions", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ model: name, messages: openai.toMessages(contents, system, Fail), stream: true, stream_options: { include_usage: true }, ...(temperature !== 1 && { temperature }) }),
          }, Fail);
          stream = res.body.pipeThrough(openai.toGeminiStream());
        } else {
        res = await google(`/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ contents, generationConfig: { temperature }, ...(system && { system_instruction: { parts: [{ text: system }] } }), ...(tools.length && { tools }) }),
        }, undefined, contents.some(c => c.parts?.some(p => p.file_data)));
          stream = res.body;
        }
        let tail = "", tokens = 0;
        const dec = new TextDecoder();
        const counter = new TransformStream({
          transform(chunk, ctl) {
            ctl.enqueue(chunk);
            tail = (tail + dec.decode(chunk, { stream: true })).slice(-4000);
            const all = [...tail.matchAll(/"totalTokenCount":\s*(\d+)/g)];
            if (all.length) tokens = +all.at(-1)[1];
          },
          async flush() {
            if (!tokens) return;
            await update(usageKey, v => ({ ...v, tokens: (v?.tokens || 0) + tokens })).catch(() => {});
            await update(modelKey, v => ({ ...v, [model]: { requests: (v || {})[model]?.requests || 0, tokens: ((v || {})[model]?.tokens || 0) + tokens } })).catch(() => {});
          },
        });
        return new Response(stream.pipeThrough(counter), { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
      }
      if (route === "POST tts") {
        open();
        const text = String(body.text || "").slice(0, 700).trim();
        if (!text) throw new Fail(400, "ไม่มีข้อความให้อ่าน");
        await update(`tts/${today()}/${me.name}`, v => {
          if (!isAdmin && (v || 0) >= 100) throw new Fail(429, "ใช้เสียงอ่านครบโควตาของวันนี้แล้ว");
          return (v || 0) + 1;
        });
        const found = (await (await google("/v1beta/models?pageSize=1000")).json()).models || [];
        const ids = found.map(m => m.name.replace("models/", "")).filter(id => /tts/i.test(id)).sort().reverse();
        const id = ids.find(i => /flash/i.test(i)) || ids[0];
        if (!id) throw new Fail(503, "API key นี้ไม่มีโมเดลเสียงอ่าน");
        const speak = voiceConfig => google(`/v1beta/models/${id}:generateContent`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text }] }], generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig } } }),
        });
        let res;
        try { res = await speak({ prebuiltVoiceConfig: { voiceName: "Kore" } }) }
        catch (e) { if (!/400/.test(e.message)) throw e; res = await speak({ voice: "Kore" }) }
        const audio = (await res.json()).candidates?.[0]?.content?.parts?.find(p => p.inlineData)?.inlineData;
        if (!audio) throw new Fail(502, "โมเดลไม่ได้ส่งเสียงกลับมา");
        return json({ mime: audio.mimeType, data: audio.data });
      }
      if (route === "POST upload-start") {
        open();
        const size = Number(body.size), mime = String(body.mime || "");
        if (!(size > 0 && size <= 2048 * 1048576) || !/^[\w.+-]+\/[\w.+-]+$/.test(mime)) throw new Fail(400, "ไฟล์ไม่ถูกต้องหรือใหญ่เกิน 2GB");
        await update(`upload/${today()}/${me.name}`, v => {
          if (!isAdmin && (v || 0) + size > cfg.dailyUploadMB * 1048576) throw new Fail(429, `เกินโควตาอัปโหลด ${cfg.dailyUploadMB} MB ต่อวัน`);
          return (v || 0) + size;
        });
        const res = await google("/upload/v1beta/files", {
          method: "POST",
          headers: { "content-type": "application/json", origin: url.origin, "X-Goog-Upload-Protocol": "resumable", "X-Goog-Upload-Command": "start", "X-Goog-Upload-Header-Content-Length": String(size), "X-Goog-Upload-Header-Content-Type": mime },
          body: JSON.stringify({ file: { display_name: String(body.name || "file").slice(0, 200) } }),
        }, undefined, true);
        const uploadUrl = res.headers.get("x-goog-upload-url");
        if (!uploadUrl || (await apiKeys()).some(k => uploadUrl.includes(k))) throw new Fail(502, "เริ่มอัปโหลดไม่ได้");
        return json({ url: uploadUrl });
      }
      if (route === "GET file") {
        const name = url.searchParams.get("name") || "";
        if (!/^files\/[\w-]+$/.test(name)) throw new Fail(400, "ชื่อไฟล์ไม่ถูกต้อง");
        return json(await (await google("/v1beta/" + name, {}, undefined, true)).json());
      }

      /* ----- MCP (เฉพาะแอดมิน เพราะใช้ token ของแอดมิน) ----- */
      if (path.startsWith("mcp-")) {
        if (!isAdmin) throw new Fail(403, "เฉพาะแอดมิน");
        const servers = (await get("secret/mcp")) || [];
        if (route === "POST mcp-add") {
          const name = String(body.name || "").trim().slice(0, 40), link = String(body.url || "").trim();
          const entry = { id: crypto.randomBytes(4).toString("hex"), name, url: link, token: String(body.token || "").trim() };
          if (!name || !/^https:\/\/\S+$/.test(link)) throw new Fail(400, "ใส่ชื่อ และ URL ที่ขึ้นต้นด้วย https://");
          try { await mcpRequest(entry, "tools/list") } catch (e) { throw new Fail(502, "เชื่อมต่อไม่ได้: " + e.message) }
          await put("secret/mcp", [...servers, entry].slice(-5));
          return json({ ok: true });
        }
        if (route === "POST mcp-delete") { await put("secret/mcp", servers.filter(s => s.id !== body.id)); return json({ ok: true }) }
        if (route === "GET mcp-tools") {
          const out = await Promise.all(servers.map(async s => {
            try { return { id: s.id, name: s.name, tools: (await mcpRequest(s, "tools/list")).tools || [] } }
            catch (e) { return { id: s.id, name: s.name, tools: [], error: e.message } }
          }));
          return json({ servers: out });
        }
        if (route === "POST mcp-call") {
          const s = servers.find(s => s.id === body.server);
          if (!s) throw new Fail(404, "ไม่พบเซิร์ฟเวอร์ MCP");
          await log(me.name, `MCP ${s.name}: ${String(body.tool).slice(0, 80)}`);
          try { return json({ result: await mcpRequest(s, "tools/call", { name: String(body.tool), arguments: body.args || {} }) }) }
          catch (e) { throw new Fail(502, e.message) }
        }
      }

      /* ----- admin only ----- */
      if (!path.startsWith("admin/")) throw new Fail(404, "ไม่พบ");
      if (!isAdmin) throw new Fail(403, "เฉพาะแอดมิน");

      if (route === "GET admin/files") {
        await files.purge();
        return json({ files: (await files.list("file/")).sort((a, b) => b.used - a.used) });
      }
      if (route === "POST admin/file-delete") {
        await files.remove(await files.find(String(body.owner).replace(/\//g, ""), String(body.id)));
        await log(me.name, `ลบไฟล์ของ ${body.owner}`);
        return json({ ok: true });
      }
      if (route === "GET admin/overview") {
        const users = await list("user/"), usage = await list(`usage/${today()}/`);
        const days = [];
        for (let i = 6; i >= 0; i--) {
          const d = new Date(Date.now() + 7 * 3600e3 - i * DAY).toISOString().slice(0, 10);
          const rows = d === today() ? usage : await list(`usage/${d}/`);
          days.push({ day: d, requests: rows.reduce((a, r) => a + r.requests, 0), tokens: rows.reduce((a, r) => a + r.tokens, 0) });
        }
        const modelDays = [];
        for (let i = 13; i >= 0; i--) {
          const d = new Date(Date.now() + 7 * 3600e3 - i * DAY).toISOString().slice(0, 10);
          modelDays.push({ day: d, stats: (await get(`modelstats/${d}`)) || {} });
        }
        const logKeys = (await store.list({ prefix: "log/" })).blobs.map(b => b.key).sort().reverse().slice(0, 50);
        const keys = await apiKeys();
        return json({
          users: users.map(u => ({ ...pub(u), today: usage.find(r => r.name === u.name) || { requests: 0, tokens: 0 } })),
          days, modelDays, logs: (await Promise.all(logKeys.map(get))).filter(Boolean), settings: cfg,
          models: await allModels(), providers: (await providers()).map(p => ({ id: p.id, name: p.name, base: p.base, count: p.models.length })), key: keys.length ? `${keys.length} คีย์` : "", keys: keys.map(k => "••••" + k.slice(-4)), keyFromEnv: !!env.GEMINI_API_KEY && !(await get("secret/gemini"))?.keys?.length,
        });
      }
      if (route === "POST admin/key-delete") {
                const keys = await apiKeys();
        keys.splice(Number(body.i), 1);
        await put("secret/gemini", { keys });
        await log(me.name, "ลบ API key");
        return json({ ok: true });
      }
      if (route === "POST admin/provider-save") {
        const name = String(body.name || "").trim().slice(0, 40), key = String(body.key || "").trim();
        const base = String(body.base || "").trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
        if (!name || !/^https:\/\/[^\s]+$/.test(base) || !/^[\x21-\x7e]{8,500}$/.test(key)) throw new Fail(400, "กรอกชื่อ, URL ที่ขึ้นต้นด้วย https:// และ key ให้ครบ");
        let models = String(body.models || "").split(/[\s,]+/).filter(Boolean);
        if (!models.length) {
          const j = await (await openai.call({ name, base, key }, "/models", {}, Fail)).json();
          models = (j.data || []).map(m => m.id);
        }
        models = models.filter(m => /^[\w.\/:-]+$/.test(m)).slice(0, 300);
        if (!models.length) throw new Fail(400, "ไม่พบโมเดล ให้พิมพ์ชื่อโมเดลเอง");
        const list = await providers();
        if (list.length >= 10) throw new Fail(400, "เพิ่มได้สูงสุด 10 ผู้ให้บริการ");
        await put("secret/providers", [...list, { id: crypto.randomBytes(4).toString("hex"), name, base, key, models }]);
        await log(me.name, `เพิ่ม API ${name}`);
        return json({ count: models.length });
      }
      if (route === "POST admin/provider-delete") {
        await put("secret/providers", (await providers()).filter(p => p.id !== body.id));
        await log(me.name, "ลบ API");
        return json({ ok: true });
      }
      if (route === "POST admin/scan") {
        // pasted keys often carry quotes or invisible characters; one key per line
        const added = String(body.key || "").replace(/["'`\u200b-\u200d\ufeff]/g, "").split(/[\s,]+/).filter(Boolean);
        if (added.some(k => !/^[\x21-\x7e]{10,300}$/.test(k))) throw new Fail(400, "มี key ที่ตัวอักษรผิดปกติหรือสั้นเกินไป ลองคัดลอกใหม่");
        const old = (await get("secret/gemini"))?.keys;
        const keys = [...new Set([...(old || (env.GEMINI_API_KEY ? [] : await apiKeys())), ...added])];
        if (keys.length > 20) throw new Fail(400, "ใส่ได้สูงสุด 20 คีย์");
        for (const [n, k] of added.entries()) {
          try { await google("/v1beta/models?pageSize=1", {}, k) }
          catch (e) { throw new Fail(502, `คีย์ใหม่ลำดับที่ ${n + 1} (••••${k.slice(-4)}) ใช้ไม่ได้: ${e.message}`) }
        }
        const newKey = added[0];
        let found = [], token = "";
        do {
          const j = await (await google(`/v1beta/models?pageSize=1000&pageToken=${encodeURIComponent(token)}`, {}, newKey)).json();
          found.push(...(j.models || [])); token = j.nextPageToken || "";
        } while (token);
        const models = found
          .filter(m => m.supportedGenerationMethods?.includes("generateContent"))
          .map(m => ({ id: m.name.replace("models/", ""), name: m.displayName || m.name }))
          .filter(m => !/tts|transcribe|live|embed|lyria|veo|imagen|robotics|translate|computer-use|decision|audio|aqa/i.test(m.id))
          .sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
        if (newKey) await put("secret/gemini", { keys }); // saved only after Google accepted it
        await put("models", models);
        await log(me.name, `สแกนโมเดล พบ ${models.length}`);
        return json({ models });
      }
      if (route === "POST admin/settings") {
        const s = { ...cfg };
        for (const [k, d] of Object.entries(DEFAULTS)) {
          if (!(k in body)) continue;
          if (Array.isArray(d)) s[k] = (Array.isArray(body[k]) ? body[k] : []).map(String);
          else if (typeof d === "number") s[k] = Math.max(0, Math.floor(Number(body[k]) || 0));
          else if (typeof d === "boolean") s[k] = !!body[k];
          else s[k] = String(body[k]).slice(0, 20000);
        }
        await put("settings", s);
        await log(me.name, "แก้การตั้งค่าระบบ");
        return json({ settings: s });
      }
      if (route === "GET admin/export") {
        const users = await list("user/"), logKeys = (await store.list({ prefix: "log/" })).blobs.map(b => b.key);
        return json({
          exportedAt: new Date().toISOString(),
          users: users.map(pub),
          settings: cfg,
          logs: (await Promise.all(logKeys.map(get))).filter(Boolean),
          providers: (await providers()).map(p => ({ id: p.id, name: p.name, base: p.base, models: p.models })),
        });
      }
      if (route === "POST admin/user") {
        const name = String(body.name || "");
        const u = /^[a-z0-9_.-]{3,24}$/.test(name) ? await get("user/" + name) : null;
        if (!u) throw new Fail(404, "ไม่พบผู้ใช้");
        const self = name === me.name;
        if (self && ["delete", "ban", "role"].includes(body.action)) throw new Fail(400, "ทำกับบัญชีตัวเองไม่ได้");
        if (body.action === "2fa-disable") {
          u.tfa = null; await put("user/" + name, u);
          await log(me.name, `ปิด 2FA ให้ ${name}`);
          return json({ ok: true });
        }
        if (body.action === "storage") {
          u.storageMB = body.value === "" || body.value == null ? null : Math.max(0, Math.floor(Number(body.value) || 0));
          await put("user/" + name, u);
          await log(me.name, `ตั้งพื้นที่เก็บไฟล์ของ ${name} เป็น ${u.storageMB ?? "ค่าเริ่มต้น"} MB`);
          return json({ ok: true });
        }
        if (body.action === "login-as") {
          if (u.role === "admin") throw new Fail(400, "เข้าสู่ระบบแทนบัญชีแอดมินคนอื่นไม่ได้");
          if (u.banned) throw new Fail(400, "บัญชีนี้ถูกระงับอยู่");
          await log(me.name, `เข้าสู่ระบบแทน ${name} (เพื่อช่วยเหลือผู้ใช้)`);
          return login(u);
        }
        if (body.action === "delete") {
          for (const b of (await store.list({ prefix: `chat/${name}/` })).blobs) await store.delete(b.key);
          await store.delete("chats/" + name);
          await store.delete("prefs/" + name);
          for (const f of await files.list(`file/${name}/`)) await files.remove(f);
          await store.delete("user/" + name);
        }
        else {
          if (body.action === "ban") { u.banned = !u.banned; u.ver++; if (u.banned) await fireWebhook("ban", { name }) }
          else if (body.action === "role") u.role = u.role === "admin" ? "user" : "admin";
          else if (body.action === "limit") u.limit = body.value === "" || body.value == null ? null : Math.max(0, Math.floor(Number(body.value) || 0));
          else if (body.action === "password") { validCreds(name, body.value); Object.assign(u, await hashPw(body.value)); u.ver++ }
          else throw new Fail(400, "คำสั่งไม่ถูกต้อง");
          await put("user/" + name, u);
        }
        await log(me.name, `${body.action} → ${name}`);
        return json({ ok: true });
      }
      throw new Fail(404, "ไม่พบ");
    } catch (e) {
      if (!(e instanceof Fail)) console.error(e);
      return json({ error: e instanceof Fail || e.expose ? e.message : "เซิร์ฟเวอร์ผิดพลาด" }, e.status || 500);
    }
  };
}
