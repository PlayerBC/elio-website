import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Audit only files served to a browser. Never print credential values in CI logs.
const root = resolve(import.meta.dirname, '../dist');
const { config } = await import(pathToFileURL(join(root, 'assets/admin/config.js')).href);
assert.deepEqual(Object.keys(config).sort(), ['supabasePublishableKey', 'supabaseUrl']);
assert.ok(/^sb_publishable_[\w-]+$/.test(config.supabasePublishableKey), 'Use a Supabase publishable key in the browser');
assert.ok(/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(config.supabaseUrl), 'Unexpected API origin');

function containsServerCredential(text) {
  if (/sb_secret_[\w-]{12,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:ghp_|github_pat_|re_)[A-Za-z0-9_-]{28,}/.test(text)) return true;
  for (const token of text.matchAll(/\beyJ[\w-]+\.([\w-]+)\.[\w-]+/g)) {
    try {
      const payload = JSON.parse(Buffer.from(token[1], 'base64url'));
      if (payload.role === 'service_role') return true;
    } catch { /* Ignore strings without a JWT payload. */ }
  }
  return false;
}

const violations = [];
let scanned = 0;
async function checkDirectory(dir) {
  for (const entry of await readdir(dir, {withFileTypes:true})) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink() || /^(?:\.git|\.env(?:\..*)?|.*\.(?:pem|key|p12|sql))$/i.test(entry.name)) {
      violations.push(relative(root, path));
    } else if (entry.isDirectory()) {
      await checkDirectory(path);
    } else if (!/\.(?:woff2?|ttf|png|webp|jpe?g|ico|mp4|webm|wasm)$/i.test(entry.name)) {
      scanned++;
      if (containsServerCredential(await readFile(path, 'utf8'))) violations.push(relative(root, path));
    }
  }
}
await checkDirectory(root);
assert.deepEqual(violations, [], 'Review unexpected files or server credentials in the public build');
console.log('PASS public configuration and server-credential safeguards on ' + scanned + ' text assets.');

