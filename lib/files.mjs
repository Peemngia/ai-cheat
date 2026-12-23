// ไฟล์แนบบนเซิร์ฟเวอร์: เนื้อไฟล์อยู่ใน Vercel Blob (private) ข้อมูลกำกับอยู่ใน Redis
export const PART = 3 * 1048576, MAX = 2048 * 1048576, KEEP = 7 * 864e5;

export const blobStore = () => ({
  async put(path, data) { const { put } = await import("@vercel/blob"); await put(path, data, { access: "private", allowOverwrite: true, contentType: "application/octet-stream" }) },
  async get(path) { const { get } = await import("@vercel/blob"); return (await get(path, { access: "private" }))?.stream || null },
  async del(paths) { const { del } = await import("@vercel/blob"); await del(paths) },
});

export function fileService(store, blobs, Fail) {
  const key = (owner, id) => {
    if (!/^[\w-]{8,64}$/.test(id)) throw new Fail(400, "รหัสไฟล์ไม่ถูกต้อง");
    return `file/${owner}/${id}`;
  };
  const paths = f => Array.from({ length: f.parts }, (_, i) => `u/${f.owner}/${f.id}/${i}`);
  const list = async prefix => (await Promise.all((await store.list({ prefix })).blobs.map(b => store.get(b.key, { type: "json" })))).filter(Boolean);
  async function remove(f) { await blobs.del(paths(f)); await store.delete(key(f.owner, f.id)) }
  async function find(owner, id) {
    const f = await store.get(key(owner, id), { type: "json" });
    if (!f) throw new Fail(404, "ไฟล์ถูกลบแล้ว");
    return f;
  }
  async function touch(f) {
    if (Date.now() - f.used > 3600e3) await store.setJSON(key(f.owner, f.id), { ...f, used: Date.now() });
  }
  return {
    list, remove, find, touch,
    async purge() {
      const old = (await list("file/")).filter(f => Date.now() - f.used > KEEP);
      for (const f of old) await remove(f);
      return old.length;
    },
    async start(owner, body, quota) {
      const size = Number(body.size), k = key(owner, String(body.id));
      if (!(size > 0 && size <= MAX)) throw new Fail(413, "เก็บบนเซิร์ฟเวอร์ได้ไฟล์ละไม่เกิน 2 GB");
      const used = (await list(`file/${owner}/`)).reduce((a, f) => a + (f.id === body.id ? 0 : f.size), 0);
      if (used + size > quota) throw new Fail(429, "พื้นที่เก็บไฟล์ของคุณเต็ม");
      await store.setJSON(k, { id: body.id, owner, name: String(body.name).slice(0, 200), size, parts: Math.ceil(size / PART), used: Date.now() });
    },
    async write(owner, id, i, req) {
      const f = await find(owner, id), data = Buffer.from(await req.arrayBuffer());
      const want = i === f.parts - 1 ? f.size - i * PART : PART;
      if (!(Number.isInteger(i) && i >= 0 && i < f.parts) || data.length !== want) throw new Fail(400, "ชิ้นไฟล์ไม่ถูกต้อง");
      await blobs.put(paths(f)[i], data);
    },
    async read(owner, id, i) {
      const f = await find(owner, id), stream = paths(f)[i] && await blobs.get(paths(f)[i]);
      if (!stream) throw new Fail(404, "ไม่พบไฟล์");
      await touch(f);
      return new Response(stream, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store" } });
    },
  };
}
