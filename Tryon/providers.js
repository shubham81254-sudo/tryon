// providers.js: everything that talks to a try-on service.
// Uses only built-in Node features (Node 18 or newer).

const PLACEHOLDER = /paste-your|your[-_ ]?key|^$/i;

export function getProviderInfo(env) {
  const provider = String(env.PROVIDER || "ikawn").trim().toLowerCase();
  if (provider === "ikawn") {
    return { provider, mode: "live", usesPrompt: true, label: "iKawn (live try-on)" };
  }
  if (provider === "decart") {
    return { provider, mode: "live", usesPrompt: true, label: "Decart (live video)" };
  }
  if (provider === "fal") {
    return { provider, mode: "photo", usesPrompt: false, label: "fal.ai (photo)" };
  }
  if (provider === "custom") {
    return {
      provider,
      mode: "photo",
      usesPrompt: Boolean(String(env.CUSTOM_PROMPT_FIELD || "").trim()),
      label: String(env.CUSTOM_NAME || "").trim() || "Custom API (photo)",
    };
  }
  throw new Error(`Unknown PROVIDER "${env.PROVIDER}". Use ikawn, decart, fal, or custom.`);
}

// Returns a problem description, or null when the .env settings look fine.
export function validateEnv(env, info) {
  const needKey = (name) => {
    const v = String(env[name] || "").trim();
    return v && !PLACEHOLDER.test(v) ? null : `Put your key in the .env file: ${name}=...`;
  };
  if (info.provider === "decart") return needKey("DECART_API_KEY");
  if (info.provider === "ikawn") return null; // Key is entered in the browser and sent only to this server.
  if (info.provider === "fal") return needKey("FAL_KEY");

  const url = String(env.CUSTOM_URL || "").trim();
  if (!/^https?:\/\//i.test(url)) {
    return "Set CUSTOM_URL in the .env file. It must start with http:// or https://";
  }
  if (env.CUSTOM_EXTRA_JSON) {
    try {
      const o = JSON.parse(env.CUSTOM_EXTRA_JSON);
      if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("not an object");
    } catch {
      return 'CUSTOM_EXTRA_JSON must be a JSON object, for example {"category":"upper_body"}';
    }
  }
  const body = String(env.CUSTOM_BODY || "json").toLowerCase();
  if (!["json", "multipart"].includes(body)) return "CUSTOM_BODY must be json or multipart.";
  const fmt = String(env.CUSTOM_IMAGE_FORMAT || "datauri").toLowerCase();
  if (!["datauri", "base64"].includes(fmt)) return "CUSTOM_IMAGE_FORMAT must be datauri or base64.";
  if (
    String(env.CUSTOM_AUTH_HEADER || "").trim() &&
    PLACEHOLDER.test(String(env.CUSTOM_AUTH_VALUE || "").trim())
  ) {
    return "Put your key in CUSTOM_AUTH_VALUE in the .env file, for example: Bearer abc123";
  }
  return null;
}

// ---------- small helpers ----------
const DATA_URI = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i;

export function parseDataUri(uri) {
  const m = DATA_URI.exec(String(uri || ""));
  if (!m) throw new Error("That picture could not be read. Try a different one.");
  return { mime: m[1].toLowerCase(), base64: m[2] };
}

function sniffMime(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (buf.length >= 4 && buf.toString("ascii", 0, 3) === "GIF") return "image/gif";
  return null;
}

export function getByPath(obj, path) {
  return String(path)
    .split(".")
    .filter(Boolean)
    .reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

const looksLikeBase64Image = (s) =>
  s.length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(s) && Boolean(sniffMime(Buffer.from(s.slice(0, 64), "base64")));

// Looks through a reply for the first thing that looks like a picture.
export function findImage(node, depth = 0) {
  if (node == null || depth > 6) return null;
  if (typeof node === "string") {
    if (/^data:image\//i.test(node) || /^https?:\/\//i.test(node) || looksLikeBase64Image(node)) return node;
    return null;
  }
  const items = Array.isArray(node) ? node : typeof node === "object" ? Object.values(node) : [];
  for (const item of items) {
    const found = findImage(item, depth + 1);
    if (found) return found;
  }
  return null;
}

// Turns a picture (data URI, link, or raw base64) into a data URI the browser can show and save.
export async function toDataUri(value, timeoutMs = 120000) {
  if (value && typeof value === "object" && typeof value.url === "string") value = value.url;
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("The service did not return a picture.");
  }
  const v = value.trim();
  if (/^data:image\//i.test(v)) return v;

  if (/^https?:\/\//i.test(v)) {
    let res;
    try {
      res = await fetch(v, { signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new Error("The try-on finished, but the result picture could not be downloaded.");
    }
    if (!res.ok) throw new Error(`The result picture could not be downloaded (error ${res.status}).`);
    const buf = Buffer.from(await res.arrayBuffer());
    const mime = sniffMime(buf) || (res.headers.get("content-type") || "").split(";")[0].trim();
    if (!mime.startsWith("image/")) throw new Error("The result link did not contain a picture.");
    return `data:${mime};base64,${buf.toString("base64")}`;
  }

  if (looksLikeBase64Image(v)) {
    const buf = Buffer.from(v, "base64");
    return `data:${sniffMime(buf)};base64,${buf.toString("base64")}`;
  }
  throw new Error("The service replied, but no picture could be found in the reply.");
}

const shorten = (t) => String(t || "").replace(/\s+/g, " ").trim().slice(0, 300);

function hintFor(status) {
  if (status === 401 || status === 403) return " Check your API key in the .env file.";
  if (status === 402) return " Your account may be out of credits.";
  if (status === 413) return " The picture may be too large for this service.";
  if (status === 429) return " Too many requests. Wait a moment and try again.";
  return "";
}

async function callProvider(url, init, label, env) {
  const seconds = Number(env.REQUEST_TIMEOUT_SECONDS) > 0 ? Number(env.REQUEST_TIMEOUT_SECONDS) : 120;
  let res;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(seconds * 1000) });
  } catch (err) {
    if (err?.name === "TimeoutError") throw new Error(`${label} took too long to answer. Try again.`);
    throw new Error(`Could not reach ${label}: ${err?.cause?.code || err?.message || "network error"}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${label} returned error ${res.status}.${hintFor(res.status)} ${shorten(text)}`.trim());
  }
  return res;
}

async function readImageResponse(res, resultPath, strict, env) {
  const timeoutMs = (Number(env.REQUEST_TIMEOUT_SECONDS) > 0 ? Number(env.REQUEST_TIMEOUT_SECONDS) : 120) * 1000;
  const type = (res.headers.get("content-type") || "").toLowerCase();
  if (type.startsWith("image/")) {
    const buf = Buffer.from(await res.arrayBuffer());
    return `data:${type.split(";")[0]};base64,${buf.toString("base64")}`;
  }

  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return toDataUri(text.trim(), timeoutMs);
  }

  let found = resultPath ? getByPath(json, resultPath) : undefined;
  if (found == null && !(resultPath && strict)) found = findImage(json);
  if (found == null) {
    throw new Error(
      resultPath
        ? `The picture was not at "${resultPath}" in the reply. Fix CUSTOM_RESULT_PATH in .env. The reply began: ${shorten(text).slice(0, 160)}`
        : `Could not find the picture in the reply. Set CUSTOM_RESULT_PATH in .env. The reply began: ${shorten(text).slice(0, 160)}`
    );
  }
  return toDataUri(found, timeoutMs);
}

// ---------- fal.ai (still photo) ----------
async function tryOnFal(env, { person, garment }) {
  const base = String(env.FAL_BASE_URL || "https://fal.run").replace(/\/+$/, "");
  const model = String(env.FAL_MODEL || "fal-ai/kling/v1-5/kolors-virtual-try-on").replace(/^\/+|\/+$/g, "");
  const body = {
    [String(env.FAL_PERSON_FIELD || "human_image_url").trim()]: person,
    [String(env.FAL_GARMENT_FIELD || "garment_image_url").trim()]: garment,
  };
  const res = await callProvider(
    `${base}/${model}`,
    {
      method: "POST",
      headers: {
        Authorization: `Key ${String(env.FAL_KEY).trim()}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
    },
    "fal.ai",
    env
  );
  return readImageResponse(res, String(env.FAL_RESULT_PATH || "image.url").trim(), false, env);
}

// ---------- custom (any still-photo API) ----------
function dataUriToBlob(uri) {
  const { mime, base64 } = parseDataUri(uri);
  return new Blob([Buffer.from(base64, "base64")], { type: mime });
}

async function tryOnCustom(env, { person, garment, prompt }) {
  const label = String(env.CUSTOM_NAME || "").trim() || "The try-on service";
  const personField = String(env.CUSTOM_PERSON_FIELD || "person_image").trim();
  const garmentField = String(env.CUSTOM_GARMENT_FIELD || "garment_image").trim();
  const promptField = String(env.CUSTOM_PROMPT_FIELD || "").trim();
  const authHeader = String(env.CUSTOM_AUTH_HEADER || "").trim();
  const extra = env.CUSTOM_EXTRA_JSON ? JSON.parse(env.CUSTOM_EXTRA_JSON) : {};

  const headers = { Accept: "application/json, image/*" };
  if (authHeader) headers[authHeader] = String(env.CUSTOM_AUTH_VALUE).trim();

  let body;
  if (String(env.CUSTOM_BODY || "json").toLowerCase() === "multipart") {
    const form = new FormData();
    for (const [k, v] of Object.entries(extra)) form.append(k, typeof v === "string" ? v : JSON.stringify(v));
    form.append(personField, dataUriToBlob(person), "person.jpg");
    form.append(garmentField, dataUriToBlob(garment), "garment.jpg");
    if (promptField && prompt) form.append(promptField, prompt);
    body = form; // fetch sets the multipart headers itself
  } else {
    headers["Content-Type"] = "application/json";
    const asBase64 = String(env.CUSTOM_IMAGE_FORMAT || "datauri").toLowerCase() === "base64";
    const img = (uri) => (asBase64 ? parseDataUri(uri).base64 : uri);
    const payload = { ...extra, [personField]: img(person), [garmentField]: img(garment) };
    if (promptField && prompt) payload[promptField] = prompt;
    body = JSON.stringify(payload);
  }

  const res = await callProvider(String(env.CUSTOM_URL).trim(), { method: "POST", headers, body }, label, env);
  return readImageResponse(res, String(env.CUSTOM_RESULT_PATH || "").trim(), true, env);
}

// ---------- entry point used by the server ----------
export async function tryOn(env, { person, garment, prompt }) {
  parseDataUri(person);
  parseDataUri(garment);
  const info = getProviderInfo(env);
  const cleanPrompt = String(prompt || "").slice(0, 500);
  if (info.provider === "fal") return tryOnFal(env, { person, garment, prompt: cleanPrompt });
  if (info.provider === "custom") return tryOnCustom(env, { person, garment, prompt: cleanPrompt });
  throw new Error("The selected provider does not make still-photo try-ons.");
}
