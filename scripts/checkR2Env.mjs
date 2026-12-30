import 'dotenv/config';
const keys = ['R2_ENDPOINT', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_PUBLIC_URL'];
for (const k of keys) {
  const v = process.env[k]?.trim() || '';
  console.log(`${k}=${v ? 'set(' + v.length + ' chars)' : 'EMPTY'}`);
}
import { isR2Configured } from '../src/services/objectStorage.js';
console.log('isR2Configured', isR2Configured());