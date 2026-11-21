import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { MIKROTIK_CAPABILITIES } from '../../src/adapters/mikrotik/capabilities.js';

/**
 * Runs the real migration SQL in an in-process Postgres (PGlite): the whole history up to the
 * router-adapter migrations, seeded with MikroTik-era rows, then the new migrations and their
 * rollbacks. This proves existing rows keep working and that the migrations are additive.
 */

const here = dirname(fileURLToPath(import.meta.url));
const prismaDir = join(here, '..', '..', 'prisma');
const migrationsDir = join(prismaDir, 'migrations');

const FOUNDATION = '20261121030000_router_adapter_foundation';
const PROFILES = '20261121040000_capability_profiles';
const COA_WG = '20261121050000_radius_coa_wg';

const migrationNames = readdirSync(migrationsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const readMigration = (name) => readFileSync(join(migrationsDir, name, 'migration.sql'), 'utf8');
const readRollback = (name) => readFileSync(join(prismaDir, 'rollbacks', `${name}.down.sql`), 'utf8');

let db;

async function applyMigration(name) {
  await db.exec(readMigration(name));
  await db.query('INSERT INTO "_prisma_migrations" ("migration_name") VALUES ($1)', [name]);
}

async function columns(table) {
  const res = await db.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
    [table]
  );
  return res.rows.map((r) => r.column_name);
}

async function tables() {
  const res = await db.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`);
  return res.rows.map((r) => r.table_name);
}

async function enumLabels(name) {
  const res = await db.query(
    `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = $1 ORDER BY e.enumsortorder`,
    [name]
  );
  return res.rows.map((r) => r.enumlabel);
}

async function seedLegacyRows() {
  await db.exec(`
    INSERT INTO "Owner" ("id","name","email","passwordHash","updatedAt")
      VALUES ('o1','Owner One','o1@example.test','x',now());
    INSERT INTO "Location" ("id","ownerId","name","address","updatedAt")
      VALUES ('l1','o1','Cafe','Douala',now());
    INSERT INTO "Router" ("id","locationId","name","routerToken","updatedAt")
      VALUES ('r1','l1','Cafe router','token-legacy-1',now()),
             ('r2','l1','Cafe router 2','token-legacy-2',now());
    INSERT INTO "Package" ("id","locationId","name","durationMinutes","priceXaf","updatedAt")
      VALUES ('p1','l1','1 hour',60,200,now());
    INSERT INTO "Transaction" ("id","ownerId","locationId","routerId","packageId","subscriberPhone",
        "subscriberMac","amountXaf","platformFeeXaf","ownerCreditXaf","updatedAt")
      VALUES ('t1','o1','l1','r1','p1','237670000000','AA:BB:CC:DD:EE:FF',200,20,180,now());
    INSERT INTO "RouterCommand" ("id","routerId","type","payload")
      VALUES ('c1','r1','GRANT_ACCESS','{"username":"670000000"}'),
             ('c2','r1','KICK_USER','{"username":"670000000"}');
  `);
}

beforeAll(async () => {
  db = new PGlite();
  // Prisma creates this table itself on a real database. Only the name column matters here.
  await db.exec(`CREATE TABLE "_prisma_migrations" ("migration_name" TEXT NOT NULL)`);
  for (const name of migrationNames.filter((n) => n < FOUNDATION)) {
    await applyMigration(name);
  }
  await seedLegacyRows();
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe('migration files', () => {
  it('every new migration has a down migration that removes its own history row', () => {
    for (const name of [FOUNDATION, PROFILES, COA_WG]) {
      const down = readRollback(name);
      expect(down).toContain(`DELETE FROM "_prisma_migrations" WHERE "migration_name" = '${name}'`);
    }
  });

  it('the capabilities default in SQL and schema.prisma equals the MikroTik profile', () => {
    const sql = readMigration(FOUNDATION);
    const sqlJson = sql.match(/"capabilities" JSONB NOT NULL DEFAULT '(\{.*?\})'/)?.[1];
    expect(JSON.parse(sqlJson)).toEqual(MIKROTIK_CAPABILITIES);

    const schema = readFileSync(join(prismaDir, 'schema.prisma'), 'utf8');
    const schemaRaw = schema.match(/capabilities\s+Json\s+@default\("(.*)"\)/)?.[1];
    expect(JSON.parse(schemaRaw.replace(/\\"/g, '"'))).toEqual(MIKROTIK_CAPABILITIES);
  });

  it('the new migrations contain no destructive statements', () => {
    for (const name of [FOUNDATION, PROFILES, COA_WG]) {
      const sql = readMigration(name);
      expect(sql, name).not.toMatch(/\bDROP\s+(TABLE|COLUMN|TYPE)\b/i);
      expect(sql, name).not.toMatch(/\bDELETE\s+FROM\b/i);
      expect(sql, name).not.toMatch(/\bTRUNCATE\b/i);
    }
  });
});

describe('router adapter foundation migration', () => {
  it('applies on top of existing data and backfills MikroTik defaults', async () => {
    await applyMigration(FOUNDATION);

    const routers = await db.query(
      `SELECT "id","adapterType","vendorProfile","capabilities","radiusSecretRef","agentTokenRef" FROM "Router" ORDER BY "id"`
    );
    expect(routers.rows).toHaveLength(2);
    for (const row of routers.rows) {
      expect(row.adapterType).toBe('mikrotik');
      expect(row.vendorProfile).toBeNull();
      expect(row.radiusSecretRef).toBeNull();
      expect(row.agentTokenRef).toBeNull();
      expect(row.capabilities).toEqual(MIKROTIK_CAPABILITIES);
    }

    const tx = await db.query(`SELECT "adapterType","enforcementMode","routerSessionId" FROM "Transaction"`);
    expect(tx.rows).toEqual([{ adapterType: 'mikrotik', enforcementMode: 'ROUTER', routerSessionId: null }]);

    const cmds = await db.query(`SELECT "id","executed","expiresAt","result" FROM "RouterCommand" ORDER BY "id"`);
    expect(cmds.rows.map((r) => [r.id, r.executed, r.expiresAt, r.result])).toEqual([
      ['c1', false, null, null],
      ['c2', false, null, null],
    ]);
  });

  it('existing legacy queries and inserts keep working with no new columns supplied', async () => {
    const pending = await db.query(
      `SELECT "id" FROM "RouterCommand" WHERE "routerId" = 'r1' AND "executed" = false ORDER BY "createdAt","id"`
    );
    expect(pending.rows).toHaveLength(2);

    await db.exec(`
      INSERT INTO "Router" ("id","locationId","name","routerToken","updatedAt")
        VALUES ('r3','l1','New legacy-style router','token-legacy-3',now());
      INSERT INTO "RouterCommand" ("id","routerId","type","payload")
        VALUES ('c3','r3','UPDATE_ACCESS_POLICY','{}');
    `);
    const r3 = await db.query(`SELECT "adapterType" FROM "Router" WHERE "id" = 'r3'`);
    expect(r3.rows[0].adapterType).toBe('mikrotik');
  });

  it('adds the SET_LIMITS command type without changing the existing ones', async () => {
    expect(await enumLabels('RouterCommandType')).toEqual([
      'GRANT_ACCESS',
      'KICK_USER',
      'UPDATE_ACCESS_POLICY',
      'REBIND_MAC',
      'SET_LIMITS',
    ]);
    expect(await enumLabels('EnforcementMode')).toEqual(['ROUTER', 'ACCOUNTING_FALLBACK', 'NONE']);
    expect(await enumLabels('UsageSource')).toEqual(['RADIUS_ACCT', 'AGENT', 'ROUTER_API']);
  });

  it('enforces usage ledger idempotency and the agent token uniqueness', async () => {
    const insertUsage = (id, eventId) =>
      db.query(
        `INSERT INTO "UsageRecord" ("id","eventId","routerId","username","kind","source","recordedAt")
         VALUES ($1,$2,'r1','670000000','interim','RADIUS_ACCT',now())`,
        [id, eventId]
      );
    await insertUsage('u1', 'evt-1');
    await expect(insertUsage('u2', 'evt-1')).rejects.toThrow();

    await db.query(`UPDATE "Router" SET "agentTokenRef" = 'hash-a' WHERE "id" = 'r1'`);
    await expect(db.query(`UPDATE "Router" SET "agentTokenRef" = 'hash-a' WHERE "id" = 'r2'`)).rejects.toThrow();
  });

  it('cascades usage rows when a router is deleted', async () => {
    await db.exec(`DELETE FROM "UsageRecord" WHERE "routerId" = 'r3'`);
    await db.query(
      `INSERT INTO "UsageRecord" ("id","eventId","routerId","username","kind","source","recordedAt")
       VALUES ('u9','evt-9','r3','x','interim','AGENT',now())`
    );
    await db.exec(`DELETE FROM "RouterCommand" WHERE "routerId" = 'r3'; DELETE FROM "Router" WHERE "id" = 'r3'`);
    const left = await db.query(`SELECT 1 FROM "UsageRecord" WHERE "id" = 'u9'`);
    expect(left.rows).toHaveLength(0);
  });
});

describe('capability profiles migration', () => {
  it('applies and creates the override and audit tables', async () => {
    await applyMigration(PROFILES);
    expect(await tables()).toEqual(expect.arrayContaining(['CapabilityProfileOverride', 'CapabilityAudit']));
    expect(await columns('Router')).toContain('capabilitiesOverriddenAt');

    const r = await db.query(`SELECT "capabilitiesOverriddenAt" FROM "Router" WHERE "id" = 'r1'`);
    expect(r.rows[0].capabilitiesOverriddenAt).toBeNull();
  });
});

describe('radius coa wireguard migration', () => {
  it('adds nullable NAS IP and WireGuard columns without touching existing rows', async () => {
    await applyMigration(COA_WG);
    for (const col of ['radiusClientIp', 'wireguardPublicKey', 'wireguardTunnelIp']) {
      expect(await columns('Router')).toContain(col);
    }
    const r = await db.query(
      `SELECT "radiusClientIp","wireguardPublicKey","wireguardTunnelIp" FROM "Router" WHERE "id" = 'r1'`
    );
    expect(r.rows[0]).toEqual({
      radiusClientIp: null,
      wireguardPublicKey: null,
      wireguardTunnelIp: null,
    });
  });
});

describe('rollbacks', () => {
  it('rolls back the profiles migration and leaves earlier data alone', async () => {
    await db.exec(readRollback(PROFILES));
    expect(await tables()).not.toContain('CapabilityAudit');
    expect(await tables()).not.toContain('CapabilityProfileOverride');
    expect(await columns('Router')).not.toContain('capabilitiesOverriddenAt');
    expect(await columns('Router')).toContain('adapterType');
    const history = await db.query(`SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = $1`, [PROFILES]);
    expect(history.rows).toHaveLength(0);
  });

  it('rolls back the foundation migration and restores the original schema', async () => {
    // SET_LIMITS commands cannot exist when the enum label is removed (documented in the file).
    await db.exec(`DELETE FROM "UsageRecord"`);
    await db.exec(readRollback(FOUNDATION));

    const routerCols = await columns('Router');
    for (const col of ['adapterType', 'vendorProfile', 'capabilities', 'radiusSecretRef', 'agentTokenRef']) {
      expect(routerCols).not.toContain(col);
    }
    expect(await tables()).not.toContain('UsageRecord');
    expect(await enumLabels('RouterCommandType')).toEqual([
      'GRANT_ACCESS',
      'KICK_USER',
      'UPDATE_ACCESS_POLICY',
      'REBIND_MAC',
    ]);

    // MikroTik-era rows are intact.
    const routers = await db.query(`SELECT "id","routerToken" FROM "Router" ORDER BY "id"`);
    expect(routers.rows.map((r) => r.id)).toEqual(expect.arrayContaining(['r1', 'r2']));
    const cmds = await db.query(`SELECT "id","type" FROM "RouterCommand" WHERE "routerId" = 'r1' ORDER BY "id"`);
    expect(cmds.rows).toEqual([
      { id: 'c1', type: 'GRANT_ACCESS' },
      { id: 'c2', type: 'KICK_USER' },
    ]);
  });

  it('can re-apply both migrations after a rollback', async () => {
    await applyMigration(FOUNDATION);
    await applyMigration(PROFILES);
    const routers = await db.query(`SELECT "adapterType" FROM "Router"`);
    expect(routers.rows.every((r) => r.adapterType === 'mikrotik')).toBe(true);
  });
});
