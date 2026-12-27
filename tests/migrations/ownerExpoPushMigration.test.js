import { afterAll, beforeAll, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const migrations = new URL('../../prisma/migrations/', import.meta.url);
const pushMigration = '20261215170000_owner_expo_push';
const apply = (db, name) => db.exec(readFileSync(new URL(`${name}/migration.sql`, migrations), 'utf8'));
let db;

beforeAll(async () => {
  db = new PGlite();
  for (const name of readdirSync(migrations, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name < pushMigration)
    .map((entry) => entry.name)
    .sort()) {
    await apply(db, name);
  }
  await db.exec(`
    INSERT INTO "Owner" ("id", "name", "email", "passwordHash", "updatedAt")
      VALUES ('owner-a', 'Owner', 'a@example.test', 'x', now());
    INSERT INTO "OwnerNotificationPrefs" ("ownerId", "lowWalletThresholdXaf")
      VALUES ('owner-a', 1000);
    INSERT INTO "OwnerNotification" ("id", "ownerId", "type", "title", "body", "referenceId")
      VALUES ('notification-a', 'owner-a', 'PAYMENT_RECEIVED', 'Payment', 'Original content', 'payment-a');
  `);
  await apply(db, pushMigration);
}, 60_000);

afterAll(async () => db?.close());

it('preserves existing notifications and preferences and enforces device and event uniqueness and cancellation', async () => {
  const { rows } = await db.query(`
    SELECT "body", "lowWalletThresholdXaf" FROM "OwnerNotification"
    JOIN "OwnerNotificationPrefs" USING ("ownerId")
  `);
  expect(rows).toEqual([{ body: 'Original content', lowWalletThresholdXaf: 1000 }]);
  await db.exec(`
    INSERT INTO "OwnerPushDevice" ("id", "ownerId", "token")
      VALUES ('device-a', 'owner-a', 'ExpoPushToken[a]');
    INSERT INTO "OwnerPushDelivery" ("notificationId", "deviceId") VALUES ('notification-a', 'device-a');
  `);
  await expect(db.exec(`
    INSERT INTO "OwnerPushDevice" ("id", "ownerId", "token")
      VALUES ('device-duplicate', 'owner-a', 'ExpoPushToken[a]');
  `)).rejects.toMatchObject({ code: '23505' });
  await expect(db.exec(`
    INSERT INTO "OwnerPushDelivery" ("notificationId", "deviceId") VALUES ('notification-a', 'device-a');
  `)).rejects.toMatchObject({ code: '23505' });
  await db.exec(`DELETE FROM "OwnerPushDevice" WHERE "id" = 'device-a'`);
  expect((await db.query(`SELECT * FROM "OwnerPushDelivery"`)).rows).toEqual([]);
  expect((await db.query(`SELECT "id" FROM "OwnerNotification"`)).rows).toEqual([{ id: 'notification-a' }]);
});
