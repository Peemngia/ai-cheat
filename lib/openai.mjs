// ผู้ให้บริการที่ใช้ API รูปแบบ OpenAI: แปลงข้อความขาไป และแปลงสตรีมขากลับให้เหมือน Gemini
export function toMessages(contents, system, Fail) {
  const out = system ? [{ role: "system", content: system }] : [];
  for (const c of contents) {
    const parts = [];
    for (const p of c.parts || []) {
      const d = p.inline_data || p.inlineData;
      if (p.file_data || (d && !/^image\//.test(d.mime_type || d.mimeType))) throw new Fail(400, "โมเดลนี้รับได้เฉพาะข้อความและรูปเล็ก ไฟล์แบบนี้ให้ใช้โมเดล Gemini");
      if (d) parts.push({ type: "image_url", image_url: { url: `data:${d.mime_type || d.mimeType};base64,${d.data}` } });
      else if (p.text && !p.thought) parts.push({ type: "text", text: p.text });
    }
    if (!parts.length) continue;
    const role = c.role === "model" ? "assistant" : "user";
    const plain = role === "assistant" || parts.every(p => p.type === "text");
    out.push({ role, content: plain ? parts.map(p => p.text || "").join("\n") : parts });
  }
  return out;
}

export function toGeminiStream() {
  const dec = new TextDecoder(), enc = new TextEncoder();
  let buf = "";
  const line = (l, ctl) => {
    if (!l.startsWith("data:")) return;
    let j; try { j = JSON.parse(l.slice(5)) } catch { return } // รวมถึง [DONE]
    const ch = j.choices?.[0], text = ch?.delta?.content;
    const out = {};
    if (j.error) out.error = { message: j.error.message };
    if (text || ch?.finish_reason) out.candidates = [{ content: { parts: text ? [{ text }] : [] }, ...(ch.finish_reason && { finishReason: ch.finish_reason === "length" ? "MAX_TOKENS" : "STOP" }) }];
    if (j.usage) out.usageMetadata = { totalTokenCount: j.usage.total_tokens };
    if (Object.keys(out).length) ctl.enqueue(enc.encode(`data: ${JSON.stringify(out)}\n\n`));
  };
  return new TransformStream({
    transform(chunk, ctl) {
      const lines = (buf + dec.decode(chunk, { stream: true })).split("\n");
      buf = lines.pop();
      for (const l of lines) line(l.trim(), ctl);
    },
    flush(ctl) { line(buf.trim(), ctl) },
  });
}

export async function call(provider, path, init, Fail) {
  const res = await fetch(provider.base + path, { ...init, redirect: "error", headers: { ...init?.headers, authorization: `Bearer ${provider.key}` } });
  if (!res.ok) {
    let m = res.statusText;
    try { m = (await res.json()).error.message } catch {}
    throw new Fail(res.status === 429 ? 429 : 502, `${provider.name} ${res.status}: ${m}`);
  }
  return res;
}
