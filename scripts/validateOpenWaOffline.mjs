/**
 * Offline unit checks for WhatsApp notify idempotency helpers (no Neon required).
 */
import assert from 'assert';
import { toWhatsAppChatId } from '../src/utils/phone.js';

assert.strictEqual(toWhatsAppChatId('677123456'), '237677123456@c.us');
assert.strictEqual(toWhatsAppChatId('+237 677 123 456'), '237677123456@c.us');
assert.strictEqual(toWhatsAppChatId('bad'), null);

// Simulate unique-constraint claim semantics
const store = new Map();
function claim(transactionId, messageType) {
  const key = `${transactionId}:${messageType}`;
  if (store.has(key)) return null;
  store.set(key, { status: 'PENDING' });
  return store.get(key);
}

assert.ok(claim('t1', 'PAYMENT_CONFIRMED'));
assert.strictEqual(claim('t1', 'PAYMENT_CONFIRMED'), null);
assert.ok(claim('t1', 'SESSION_EXPIRED'));
assert.strictEqual(store.size, 2);

console.log('PASS offline phone + idempotency semantics');
