import { createHandler } from "../lib/handler.mjs";
import { redisStore } from "../lib/redis.mjs";

const handler = createHandler(() => redisStore());

export default {
  fetch(req) {
    // vercel.json ส่ง /api/xxx มาที่ไฟล์นี้พร้อม ?__path=xxx จึงต้องประกอบ URL เดิมกลับ
    const url = new URL(req.url, "http://localhost");
    const path = url.searchParams.get("__path");
    if (path !== null) { url.pathname = "/api/" + path; url.searchParams.delete("__path") }
    url.host = req.headers.get("x-forwarded-host") || req.headers.get("host") || url.host;
    url.protocol = (req.headers.get("x-forwarded-proto") || "https") + ":";
    const request = new Request(url, {
      method: req.method, headers: req.headers, signal: req.signal,
      ...(req.body && { body: req.body, duplex: "half" }),
    });
    const ip = req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0].trim();
    return handler(request, { ip });
  },
};
