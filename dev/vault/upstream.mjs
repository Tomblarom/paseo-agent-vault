import { readFileSync } from "node:fs";
import { createServer } from "node:https";

const tool = {
  name: "fixture_ping",
  description: "Return a constant fixture response.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
};

const server = createServer({
  key: readFileSync("/fixture-tls/key.pem"),
  cert: readFileSync("/fixture-tls/cert.pem"),
}, async (req, res) => {
  if (req.headers.authorization !== "Bearer synthetic-upstream-value") {
    res.writeHead(401).end();
    return;
  }
  if (req.url === "/check" && req.method === "GET") {
    res.writeHead(200, { "content-type": "application/json" }).end('{"fixture":"ok"}');
    return;
  }
  if (req.url !== "/mcp" || req.method !== "POST") {
    res.writeHead(405, { allow: "POST" }).end();
    return;
  }

  let message;
  try {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 8192) {
        res.writeHead(413).end();
        return;
      }
    }
    message = JSON.parse(body);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") {
    res.writeHead(400).end();
    return;
  }
  if (message.id === undefined) {
    res.writeHead(202).end();
    return;
  }

  let result;
  switch (message.method) {
    case "initialize":
      result = {
        protocolVersion: message.params?.protocolVersion ?? "2025-11-25",
        capabilities: { tools: {} },
        serverInfo: { name: "fixture", version: "1.0.0" },
      };
      break;
    case "tools/list":
      result = { tools: [tool] };
      break;
    case "tools/call":
      if (message.params?.name === tool.name) {
        result = { content: [{ type: "text", text: "fixture-ok" }] };
      }
      break;
  }
  const reply = result ?? { code: -32601, message: "Unknown fixture operation" };
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
    jsonrpc: "2.0",
    id: message.id,
    [result ? "result" : "error"]: reply,
  }));
});
server.listen(443, "0.0.0.0");
