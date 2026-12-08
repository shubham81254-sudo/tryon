import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export async function checkCredits(key, request = fetch) {
  const response = await request('https://api.decart.ai/v1/credits', {
    headers: { 'x-api-key': key },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const messages = {
      401: 'Key not accepted. Check that it is complete and has not been revoked.',
      403: 'This key cannot read credits. Use a permanent API key, not a client token.',
      429: 'Too many requests. Wait a moment before checking again.',
      503: 'Decart credit service is unavailable. Try again later.',
    };
    throw new Error(messages[response.status] || `Balance check failed (HTTP ${response.status}).`);
  }
  const data = await response.json();
  if (!Number.isFinite(data.credits) || data.credits < 0) throw new Error('Decart returned an unexpected balance response.');
  return { credits: data.credits, quota: data.key_quota };
}

function savedKey() {
  try {
    const text = readFileSync(new URL('./.env', import.meta.url), 'utf8');
    const match = text.match(/^\s*(?:export\s+)?DECART_API_KEY\s*=\s*(.*)$/m);
    let value = match?.[1]?.trim() || '';
    if (value.startsWith('"') || value.startsWith("'")) value = value.slice(1, value.indexOf(value[0], 1));
    else value = value.split(/\s+#/)[0].trim();
    return value;
  } catch { return ''; }
}

function readHiddenKey() {
  return new Promise(resolve => {
    let value = '';
    const input = process.stdin;
    const finish = result => {
      input.off('data', onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write('\n');
      resolve(result);
    };
    const onData = chunk => {
      // Terminals may wrap pasted text in bracketed-paste markers.
      const text = chunk.toString().replace(/\x1b\[20[01]~/g, '');
      for (const char of text) {
        if (char === '\u0003' || char === '\u0004') { finish(null); return; }
        if (char === '\r' || char === '\n') { finish(value.trim()); return; }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else if (char >= ' ' && char !== '\u001b') value += char;
      }
    };
    input.setRawMode(true);
    input.resume();
    input.on('data', onData);
  });
}

async function main() {
  if (!process.stdin.isTTY || !process.stdin.setRawMode) {
    console.error('Open an interactive VS Code terminal and run: npm run credits');
    process.exitCode = 1;
    return;
  }
  console.log('Decart credit checker (local only)');
  console.log('Keys are hidden and never saved. No video generation is started.');
  while (true) {
    process.stdout.write('\nPaste API key, then Enter (blank = use .env; q = quit): ');
    let key = await readHiddenKey();
    if (key === null || key.toLowerCase() === 'q') break;
    key ||= savedKey();
    if (!key) { console.log('No key entered or found in .env.'); continue; }
    console.log('Checking balance...');
    try {
      const result = await checkCredits(key);
      console.log(`Credits remaining: ${result.credits.toLocaleString('en-IN')}`);
      if (result.quota) {
        console.log('This balance is the remaining allowance for this capped key.');
        if (result.quota.resets_at) console.log(`Allowance resets: ${result.quota.resets_at}`);
      } else console.log('Keys from the same account usually share this balance.');
    } catch (error) {
      // Do not print raw provider responses or network errors that could include credentials.
      console.log(error instanceof TypeError || error.name === 'TimeoutError'
        ? 'Could not reach Decart. Check your connection and try again.'
        : error.message.startsWith('Key not accepted') || error.message.startsWith('This key') || error.message.startsWith('Too many') || error.message.startsWith('Decart ') || error.message.startsWith('Balance check')
          ? error.message : 'Unable to check balance. Please try again.');
    }
    key = '';
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('Credit checker stopped unexpectedly.'); process.exitCode = 1; });
}
