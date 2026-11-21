/**
 * SpaiHub ↔ OpenWA integration validation (S.6).
 * Tests: kill-switch, failure isolation, idempotency, HMAC stub.
 * Live send-text runs only if the OpenWA session is authenticated.
 */
import 'dotenv/config';
import crypto from 'crypto';
import prisma from '../src/utils/prisma.js';
import { isOpenWaConfigured, sendText } from '../src/services/openwa.js';
import { notifyPaymentConfirmed } from '../src/services/whatsappNotify.js';
import { toWhatsAppChatId } from '../src/utils/phone.js';

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function sign(raw, secret) {
  return `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
}

async function testPhoneHelper() {
  assert(toWhatsAppChatId('677123456') === '237677123456@c.us', 'chatId format');
  assert(toWhatsAppChatId('237677123456') === '237677123456@c.us', 'chatId from intl');
  console.log('PASS phone helper');
}

async function testConfigured() {
  assert(isOpenWaConfigured(), 'OPENWA_* must be set in .env for this validation');
  console.log('PASS OpenWA configured');
}

async function testHmacStub() {
  const secret = process.env.OPENWA_WEBHOOK_SECRET?.trim();
  assert(secret, 'OPENWA_WEBHOOK_SECRET required');
  const base = process.env.API_BASE_URL || 'http://localhost:4000';

  const body = JSON.stringify({ event: 'session.status', sessionId: 'validate', data: {} });
  const good = await fetch(`${base}/webhooks/openwa`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-OpenWA-Signature': sign(Buffer.from(body), secret),
    },
    body,
  });
  assert(good.status === 200, `expected 200 got ${good.status}`);

  const bad = await fetch(`${base}/webhooks/openwa`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-OpenWA-Signature': 'sha256=' + '0'.repeat(64),
    },
    body,
  });
  assert(bad.status === 401, `expected 401 got ${bad.status}`);
  console.log('PASS SpaiHub HMAC stub');
}

async function withDbRetry(fn, attempts = 4) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = String(err.message || err);
      if (!/Can't reach database|connection pool|Timed out fetching/i.test(msg)) throw err;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw lastErr;
}

async function testOpenWaClientFailureIsolation() {
  const prevBase = process.env.OPENWA_BASE_URL;
  process.env.OPENWA_BASE_URL = 'http://127.0.0.1:1';
  let threw = false;
  try {
    await sendText({ chatId: '237670000001@c.us', text: 'isolation-test' });
  } catch {
    threw = true;
  } finally {
    process.env.OPENWA_BASE_URL = prevBase;
  }
  assert(threw, 'sendText should throw when OpenWA is unreachable');
  console.log('PASS OpenWA client failure isolation (throws, does not hang forever)');
}

async function testFailureIsolationAndIdempotency() {
  await testOpenWaClientFailureIsolation();

  let tx;
  let created = false;
  try {
    tx = await withDbRetry(() =>
      prisma.transaction.findFirst({
        where: { status: 'SUCCESS' },
        orderBy: { createdAt: 'desc' },
      }),
    );
  } catch (err) {
    console.log('SKIP DB idempotency — Neon unreachable:', err.message.split('\n')[0]);
    return;
  }

  if (!tx) {
    const pkg = await prisma.package.findFirst({ include: { location: true } });
    const router = await prisma.router.findFirst({ where: { isActive: true } });
    if (!pkg || !router) {
      console.log('SKIP failure/idempotency — no package/router/transaction seed data');
      return;
    }
    tx = await prisma.transaction.create({
      data: {
        ownerId: pkg.location.ownerId,
        locationId: pkg.locationId,
        routerId: router.id,
        packageId: pkg.id,
        subscriberPhone: '670000001',
        amountXaf: 100,
        platformFeeXaf: 2,
        ownerCreditXaf: 98,
        status: 'SUCCESS',
        sessionStart: new Date(),
        sessionEnd: new Date(Date.now() + 60 * 60 * 1000),
        campayReference: `openwa-validate-${Date.now()}`,
      },
    });
    created = true;
  }

  // Clear any prior PAYMENT_CONFIRMED row for this tx so the test is deterministic
  await prisma.whatsappNotification.deleteMany({
    where: { transactionId: tx.id, messageType: 'PAYMENT_CONFIRMED' },
  });

  const prevBase = process.env.OPENWA_BASE_URL;
  process.env.OPENWA_BASE_URL = 'http://127.0.0.1:1';

  await notifyPaymentConfirmed(tx);
  const row1 = await prisma.whatsappNotification.findUnique({
    where: {
      transactionId_messageType: {
        transactionId: tx.id,
        messageType: 'PAYMENT_CONFIRMED',
      },
    },
  });
  assert(row1, 'notification row missing');
  assert(row1.status === 'FAILED', `expected FAILED got ${row1.status}`);

  await notifyPaymentConfirmed(tx);
  const count = await prisma.whatsappNotification.count({
    where: { transactionId: tx.id, messageType: 'PAYMENT_CONFIRMED' },
  });
  assert(count === 1, `idempotency failed, count=${count}`);
  console.log('PASS failure isolation + idempotency');

  process.env.OPENWA_BASE_URL = prevBase;

  if (created) {
    await prisma.whatsappNotification.deleteMany({ where: { transactionId: tx.id } });
    await prisma.transaction.delete({ where: { id: tx.id } });
  } else {
    await prisma.whatsappNotification.deleteMany({
      where: { transactionId: tx.id, messageType: 'PAYMENT_CONFIRMED' },
    });
  }
}

async function testLiveSendIfReady() {
  const base = process.env.OPENWA_BASE_URL;
  const key = process.env.OPENWA_API_KEY;
  const sessionId = process.env.OPENWA_SESSION_ID;
  const res = await fetch(`${base}/api/sessions/${sessionId}`, {
    headers: { 'X-API-Key': key },
  });
  const session = await res.json();
  if (session.status !== 'authenticated' && session.status !== 'ready' && session.status !== 'connected') {
    console.log('SKIP live send-text — session status=', session.status, '(scan QR first)');
    return false;
  }

  const phone = process.env.OPENWA_TEST_CHAT_ID || toWhatsAppChatId('670000001');
  // Avoid spamming real numbers unless OPENWA_TEST_CHAT_ID is set
  if (!process.env.OPENWA_TEST_CHAT_ID) {
    console.log('SKIP live send-text — set OPENWA_TEST_CHAT_ID=2376XXXXXXXX@c.us to send');
    return false;
  }

  const result = await sendText({
    chatId: process.env.OPENWA_TEST_CHAT_ID,
    text: `SpaiHub OpenWA validation ${new Date().toISOString()}`,
  });
  assert(result?.messageId, 'send-text missing messageId');
  console.log('PASS live send-text', result.messageId);
  return true;
}

async function main() {
  await testPhoneHelper();
  await testConfigured();
  await testHmacStub();
  await testFailureIsolationAndIdempotency();
  await testLiveSendIfReady();
  console.log('Validation finished');
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error('FAILED', err.message);
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
