// ที่เก็บข้อมูลบน Upstash Redis (REST) ใช้แทน Netlify Blobs
const NS = "nova:";
const CAS = "local v=redis.call('GET',KEYS[1]) if v and redis.sha1hex(v)==ARGV[1] then redis.call('SET',KEYS[1],ARGV[2]) return 1 end return 0";

import crypto from "node:crypto";

export function redisStore(env = process.env) {
  async function cmd(...args) {
    const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
    const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
    if (!url || !token) throw Object.assign(new Error("ยังไม่ได้เชื่อม Upstash Redis (ไม่พบ KV_REST_API_URL / KV_REST_API_TOKEN) เชื่อมแล้วต้อง Redeploy"), { status: 503, expose: true });
    const res = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(args) });
    const j = await res.json();
    if (!res.ok || j.error) throw new Error("Redis: " + (j.error || res.status));
    return j.result;
  }
  return {
    async get(key) {
      const v = await cmd("GET", NS + key);
      return v == null ? null : JSON.parse(v);
    },
    async getWithMetadata(key) {
      const v = await cmd("GET", NS + key);
      return v == null ? null : { data: JSON.parse(v), etag: crypto.createHash("sha1").update(v).digest("hex") };
    },
    async setJSON(key, value, opts = {}) {
      const v = JSON.stringify(value);
      if (opts.onlyIfNew) return { modified: (await cmd("SET", NS + key, v, "NX")) === "OK" };
      if (opts.onlyIfMatch) return { modified: (await cmd("EVAL", CAS, 1, NS + key, opts.onlyIfMatch, v)) === 1 };
      await cmd("SET", NS + key, v);
      return { modified: true };
    },
    async delete(key) { await cmd("DEL", NS + key) },
    async list({ prefix }) {
      const keys = new Set(); // SCAN อาจคืน key ซ้ำได้
      let cursor = "0";
      do {
        const [next, found] = await cmd("SCAN", cursor, "MATCH", NS + prefix + "*", "COUNT", 1000);
        cursor = String(next);
        for (const k of found) keys.add(k.slice(NS.length));
      } while (cursor !== "0");
      return { blobs: [...keys].map(key => ({ key })) };
    },
  };
}
