// MCP client แบบ Streamable HTTP: ลองสเปก 2026-07-28 (stateless) ก่อน ถ้าเซิร์ฟเวอร์เป็นรุ่นเก่าค่อย initialize
async function post(s, msg, headers = {}) {
  const res = await fetch(s.url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(25000),
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(s.token && { authorization: "Bearer " + s.token }), ...headers },
    body: JSON.stringify(msg),
  });
  const text = await res.text();
  let j;
  const events = /event-stream/.test(res.headers.get("content-type") || "")
    ? text.split(/\r?\n\r?\n/).map(e => e.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5)).join("\n")).filter(Boolean) : [text];
  for (const e of events) { try { const x = JSON.parse(e); if (x.id === msg.id) j = x } catch {} }
  if (msg.id && (!res.ok || !j || j.error)) throw new Error(`MCP ${res.status}: ${j?.error?.message || text.slice(0, 200)}`);
  return { result: j?.result, session: res.headers.get("mcp-session-id") };
}

export async function mcpRequest(s, method, params = {}) {
  const V = "2026-07-28";
  try {
    const _meta = { "io.modelcontextprotocol/protocolVersion": V, "io.modelcontextprotocol/clientCapabilities": {} };
    return (await post(s, { jsonrpc: "2.0", id: 1, method, params: { ...params, _meta } },
      { "mcp-protocol-version": V, "mcp-method": method, ...(params.name && { "mcp-name": params.name }) })).result;
  } catch (first) {
    if (/MCP (401|403)/.test(first.message)) throw first;
    const init = await post(s, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "nova-chat", version: "1" } } });
    const h = { "mcp-protocol-version": init.result.protocolVersion, ...(init.session && { "mcp-session-id": init.session }) };
    await post(s, { jsonrpc: "2.0", method: "notifications/initialized" }, h);
    return (await post(s, { jsonrpc: "2.0", id: 2, method, params }, h)).result;
  }
}
