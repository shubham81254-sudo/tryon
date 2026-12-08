import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { getProviderInfo, validateEnv, tryOn } from "./providers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, "public");
const PORT = Number(process.env.PORT) || 3000;

// ---- Read the .env file (no extra packages needed) ----
function loadEnv(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    const quoted = /^(["']).*\1$/.test(value);
    if (quoted) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
loadEnv(path.join(__dirname, ".env"));

// On your laptop the server only listens to your own computer.
// On a hosting service (which sets PORT) it must listen to the internet.
const HOST = process.env.HOST || (process.env.PORT ? "0.0.0.0" : "127.0.0.1");
const ACCESS_CODE = String(process.env.ACCESS_CODE || "").trim();

// ---- Check the settings ----
let info;
try {
  info = getProviderInfo(process.env);
} catch (err) {
  console.error("\n" + err.message + "\n");
  process.exit(1);
}
const problem = validateEnv(process.env, info);
if (problem) {
  console.error("\n" + problem + "\n");
  process.exit(1);
}

let decart = null;
if (info.provider === "decart") {
  const { createDecartClient } = await import("@decartai/sdk");
  decart = createDecartClient({ apiKey: process.env.DECART_API_KEY.trim() });
}

// ---- Helpers ----
function codeIsOk(req) {
  if (!ACCESS_CODE) return true;
  const sent = Buffer.from(String(req.headers["x-access-code"] || ""));
  const real = Buffer.from(ACCESS_CODE);
  return sent.length === real.length && crypto.timingSafeEqual(sent, real);
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}

function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooBig = false;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { tooBig = true; chunks.length = 0; return; }
      chunks.push(c);
    });
    req.on("end", () => {
      if (tooBig) return reject(Object.assign(new Error("The pictures are too large."), { status: 413 }));
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
      catch { reject(Object.assign(new Error("Bad request."), { status: 400 })); }
    });
    req.on("error", reject);
  });
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon",
};

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return sendJson(res, 400, { error: "Bad request." }); }
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return sendJson(res, 403, { error: "Not allowed." });
  fs.readFile(file, (err, data) => {
    if (err) return sendJson(res, 404, { error: "Not found." });
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(data);
  });
}

// ---- Server ----
const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  try {
    if (req.method === "GET" && pathname === "/api/config") {
      return sendJson(res, 200, { ...info, needsCode: Boolean(ACCESS_CODE) });
    }

    if (req.method === "POST" && pathname === "/api/session") {
      if (info.provider !== "ikawn") return sendJson(res, 404, { error: "Live try-on is not enabled for this provider." });
      if (!codeIsOk(req)) return sendJson(res, 401, { error: "Wrong or missing access code." });
      const suppliedKey = String(req.headers["x-ikawn-api-key"] || "").trim();
      const apiKey = suppliedKey || String(process.env.IKAWN_API_KEY || "").trim();
      if (!apiKey) return sendJson(res, 400, { error: "Enter an iKawn API key in API settings." });
      if (apiKey.length > 2048 || apiKey.includes(String.fromCharCode(10)) || apiKey.includes(String.fromCharCode(13))) {
        return sendJson(res, 400, { error: "The API key is invalid." });
      }
      const idempotencyKey = String(req.headers["idempotency-key"] || "");
      if (!/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) return sendJson(res, 400, { error: "Invalid session request." });
      const body = await readJson(req, 4096);
      if (body.capability !== "tryon") return sendJson(res, 400, { error: "Unsupported session capability." });
      const response = await fetch("https://api.ikawn.com/v1/sessions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ capability: "tryon", queue: body.queue !== false }),
      });
      res.writeHead(response.status, {
        "Content-Type": response.headers.get("content-type") || "application/json",
        "Cache-Control": "no-store",
      });
      res.end(await response.text());
      return;
    }

    // Legacy Decart token route.
    if (req.method === "POST" && pathname === "/api/tokens") {
      if (!decart) return sendJson(res, 404, { error: "Live video is not enabled for this provider." });
      if (!codeIsOk(req)) return sendJson(res, 401, { error: "Wrong or missing access code." });
      const token = await decart.tokens.create();
      return sendJson(res, 200, token);
    }

    // Still-photo try-on (fal or custom)
    if (req.method === "POST" && pathname === "/api/tryon") {
      if (info.mode !== "photo") return sendJson(res, 404, { error: "Photo try-on is not enabled for this provider." });
      if (!codeIsOk(req)) return sendJson(res, 401, { error: "Wrong or missing access code." });
      const body = await readJson(req, 40 * 1024 * 1024);
      const image = await tryOn(process.env, body);
      return sendJson(res, 200, { image });
    }

    if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res, pathname);
    return sendJson(res, 405, { error: "Method not allowed." });
  } catch (err) {
    console.error("Request failed:", err?.message || err);
    return sendJson(res, err?.status || 500, { error: String(err?.message || err) });
  }
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`\nPort ${PORT} is busy. An old server is still running. Press Ctrl+C in its terminal, then try again.\n`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`\nProvider: ${info.label}`);
  console.log(`Open http://localhost:${PORT} in Chrome\n`);
  if (HOST === "0.0.0.0" && !ACCESS_CODE) {
    console.warn("WARNING: this server is open to the internet and has no ACCESS_CODE.");
    console.warn("Anyone with the link can use your credits. Set ACCESS_CODE in your settings.\n");
  }
});
