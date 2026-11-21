/**
 * Merge OpenWA Phase 0 credentials into SpaiHub backend/.env (no stdout of secrets).
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const credsPath = path.resolve(
  __dirname,
  '../../../openWA/OpenWA/data/spaihub-credentials.local.json',
);
const envPath = path.resolve(__dirname, '../.env');

const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
const secret = process.env.OPENWA_WEBHOOK_SECRET || crypto.randomBytes(24).toString('hex');

const pairs = {
  OPENWA_BASE_URL: creds.OPENWA_BASE_URL || 'http://localhost:2785',
  OPENWA_API_KEY: creds.OPENWA_API_KEY,
  OPENWA_SESSION_ID: creds.OPENWA_SESSION_ID,
  OPENWA_WEBHOOK_SECRET: secret,
};

let env = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
if (!env.endsWith('\n') && env.length) env += '\n';

for (const [key, value] of Object.entries(pairs)) {
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  if (re.test(env)) env = env.replace(re, line);
  else env += `${line}\n`;
}

fs.writeFileSync(envPath, env);
// Persist secret next to OpenWA creds for HMAC scripts
const out = { ...creds, OPENWA_WEBHOOK_SECRET: secret };
fs.writeFileSync(credsPath, JSON.stringify(out, null, 2));
console.log('Updated SpaiHub .env OPENWA_* keys (values not printed)');
