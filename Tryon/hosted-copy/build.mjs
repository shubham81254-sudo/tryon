import fs from 'node:fs';
const assets = Object.fromEntries(['index.html', 'sss.css', 'app.js', 'collections.js', 'theme.js', 'motion.js'].map(name => ['/' + name, fs.readFileSync(new URL('./public/' + name, import.meta.url), 'utf8')]));
const images = Object.fromEntries(['bag', 'leaves', 'lanterns'].map(name => ['/images/' + name + '-cutout-web.png', fs.readFileSync(new URL('./public/images/' + name + '-cutout-web.png', import.meta.url)).toString('base64')]));
const worker = `const assets = ${JSON.stringify(assets)};
const images = ${JSON.stringify(images)};
const json = (data, status = 200) => Response.json(data, {status, headers: {'Cache-Control': 'no-store'}});
export default {
 async fetch(request, env) {
  const url = new URL(request.url);
  try {
   if (url.pathname === '/api/config' && request.method === 'GET') return json({provider:'ikawn', mode:'live', usesPrompt:true, label:'iKawn (live try-on)', needsCode:!!env.ACCESS_CODE});
   if (url.pathname === '/api/session' && request.method === 'POST') {
    if (env.ACCESS_CODE && request.headers.get('x-access-code') !== env.ACCESS_CODE) return json({error:'Wrong or missing access code.'},401);
    const suppliedKey = request.headers.get('x-ikawn-api-key');
    const apiKey = (suppliedKey === null ? env.IKAWN_API_KEY || '' : suppliedKey).trim();
    if (!apiKey) return json({error:'Enter an iKawn API key in Live connection settings.'},400);
    if (apiKey.length > 2048 || apiKey.includes(String.fromCharCode(10)) || apiKey.includes(String.fromCharCode(13))) return json({error:'The API key is invalid.'},400);
    const idempotencyKey = request.headers.get('Idempotency-Key') || '';
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) return json({error:'Invalid session request.'},400);
    let input;
    try { input = await request.json(); } catch { return json({error:'Invalid session request.'},400); }
    if (input?.capability !== 'tryon') return json({error:'Unsupported session capability.'},400);
    const upstream = await fetch('https://api.ikawn.com/v1/sessions', {method:'POST',headers:{'Authorization':'Bearer '+apiKey,'Content-Type':'application/json','Idempotency-Key':idempotencyKey},body:JSON.stringify({capability:'tryon',queue:input.queue !== false}),redirect:'manual'});
    const body = await upstream.text();
    return new Response(body, {status:upstream.status, headers:{'Content-Type':upstream.headers.get('Content-Type') || 'application/json','Cache-Control':'no-store'}});
   }
   if (url.pathname.startsWith('/api/')) return json({error:'Not found.'},404);
   if (!['GET','HEAD'].includes(request.method)) return json({error:'Method not allowed.'},405);
   const pathname = url.pathname === '/' ? '/index.html' : url.pathname;
   if (Object.hasOwn(images, pathname)) return new Response(request.method === 'HEAD' ? null : Uint8Array.from(atob(images[pathname]), c => c.charCodeAt(0)), {headers:{'Content-Type':'image/png','Cache-Control':'public, max-age=3600'}});
   if (!(pathname in assets)) return json({error:'Not found.'},404);
   const type = pathname.endsWith('.html') ? 'text/html' : pathname.endsWith('.css') ? 'text/css' : 'text/javascript';
   return new Response(request.method === 'HEAD' ? null : assets[pathname], {headers:{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-cache'}});
  } catch (err) {
   let detail = String(err?.message || 'Unknown error');
   for (const secret of [request.headers.get('x-ikawn-api-key'), env.IKAWN_API_KEY, env.ACCESS_CODE]) {
    if (typeof secret === 'string' && secret) detail = detail.split(secret).join('[redacted]');
   }
   console.error('Live session request failure:', String(err?.name || 'Error'), detail.slice(0,300));
   return json({error:'Could not create a live try-on session. Check the hosted API key and try again.'},502);
  }
 }
};`;
fs.mkdirSync(new URL('./dist/server/', import.meta.url), {recursive:true});
fs.writeFileSync(new URL('./dist/server/index.js', import.meta.url), worker);
console.log('Built hosted live try-on backend and original frontend.');
