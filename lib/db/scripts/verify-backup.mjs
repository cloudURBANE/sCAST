#!/usr/bin/env node
// Offline backup verifier — restore rehearsal in an in-memory Postgres (PGlite).
//
// Answers, without touching any real database:
//   1. Does the backup's app data (public + drizzle schemas) actually restore?
//   2. How does the backup's schema differ from what the CURRENT code expects
//      (fresh DB + every migration in lib/db/migrations)?
//   3. Do the pending migrations apply cleanly on top of the restored backup,
//      and does the result then match the code exactly?
//   4. How many rows per table survive the restore?
//
// Optional: --live <ENV_VAR_NAME> also introspects a real Postgres (read-only
// transaction, schema + row counts only) and diffs it against the code too.
//
// Usage (from huge_monorepo/lib/db):
//   node scripts/verify-backup.mjs <path-to-dump.sql> [--report out.md] [--live DATABASE_URL]
//
// The report contains only schema names and row counts — never row contents.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));
const APP_SCHEMAS = ["public", "drizzle"];

// ---------- args ----------
const args = process.argv.slice(2);
const VALUE_FLAGS = ["--report", "--live", "--fixups"];
const dumpPath = args.find((a, i) => !a.startsWith("--") && !VALUE_FLAGS.includes(args[i - 1]));
const flag = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : null);
const reportPath = flag("--report");
const liveVar = flag("--live");
const fixupsPath = flag("--fixups");
if (!dumpPath) {
  console.error("usage: node scripts/verify-backup.mjs <dump.sql> [--fixups fixups.sql] [--report out.md] [--live ENV_VAR]");
  process.exit(2);
}

// ---------- dump parser ----------
// Splits a plain-format pg_dump / pg_dumpall file into statements and COPY
// blocks, respecting dollar-quoted bodies.
function parseDump(text) {
  const lines = text.split(/\r?\n/);
  const items = [];
  let buf = [];
  let dollarTag = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!dollarTag && buf.length === 0) {
      if (line.startsWith("--") || line.trim() === "" || line.startsWith("\\")) continue;
      if (/^COPY .* FROM stdin;$/.test(line)) {
        const data = [];
        while (++i < lines.length && lines[i] !== "\\.") data.push(lines[i]);
        items.push({ kind: "copy", sql: line, data });
        continue;
      }
    }
    buf.push(line);
    for (const m of line.matchAll(/\$[A-Za-z_]*\$/g)) {
      if (!dollarTag) dollarTag = m[0];
      else if (m[0] === dollarTag) dollarTag = null;
    }
    if (!dollarTag && /;\s*$/.test(line)) {
      items.push({ kind: "stmt", sql: buf.join("\n") });
      buf = [];
    }
  }
  return items;
}

const inApp = (sql) => APP_SCHEMAS.some((s) => sql.includes(` ${s}.`) || sql.includes(`(${s}.`) || sql.includes(`'${s}.`));

// Keep only what's needed to rebuild app tables + data. Supabase internals
// (auth/storage/realtime/vault), ownership and grants are not app data.
function selectStatement(sql) {
  const s = sql.trim();
  if (/^(GRANT|REVOKE|COMMENT|CREATE POLICY|ALTER DEFAULT PRIVILEGES|CREATE PUBLICATION|ALTER PUBLICATION|CREATE EVENT TRIGGER)/i.test(s)) return false;
  if (/OWNER TO/i.test(s)) return false;
  if (/^CREATE SCHEMA drizzle/i.test(s)) return true;
  if (/^SELECT pg_catalog\.setval\('(public|drizzle)\./.test(s)) return true;
  if (/^(CREATE|ALTER)\s+(TABLE|SEQUENCE|TYPE|INDEX|UNIQUE INDEX|FUNCTION|OR REPLACE FUNCTION|TRIGGER|VIEW)/i.test(s) && inApp(s)) {
    // triggers on non-app tables reference app functions occasionally; require target in app schema
    if (/^CREATE TRIGGER/i.test(s) && !/ON (public|drizzle)\./.test(s)) return false;
    if (/^CREATE (UNIQUE )?INDEX/i.test(s) && !/ON (ONLY )?(public|drizzle)\./.test(s)) return false;
    if (/^CREATE (OR REPLACE )?(FUNCTION|TABLE|SEQUENCE|TYPE|VIEW)/i.test(s) && !/^CREATE (OR REPLACE )?(FUNCTION|TABLE|SEQUENCE|TYPE|VIEW) (public|drizzle)\./i.test(s)) return false;
    if (/^ALTER TABLE/i.test(s) && !/^ALTER TABLE (ONLY )?(public|drizzle)\./i.test(s)) return false;
    return true;
  }
  return false;
}

// Supabase installs extensions into the `extensions` schema; PGlite puts them in public.
const fixup = (sql) => sql.replace(/\bextensions\./g, "public.");

async function restore(dumpText) {
  const db = new PGlite({ extensions: { pg_trgm, pgcrypto } });
  await db.exec(`CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS pgcrypto;`);
  const items = parseDump(dumpText);
  const failures = [];
  const loaded = {};
  let applied = 0;
  for (const it of items) {
    if (it.kind === "copy") {
      const m = it.sql.match(/^COPY ([a-z_]+)\.("?[a-zA-Z_]+"?)/);
      if (!m || !APP_SCHEMAS.includes(m[1])) continue;
      const table = `${m[1]}.${m[2].replace(/"/g, "")}`;
      try {
        const body = it.data.length ? it.data.join("\n") + "\n" : "";
        await db.query(it.sql.replace("FROM stdin;", "FROM '/dev/blob';"), [], { blob: new Blob([body]) });
        loaded[table] = it.data.length;
      } catch (e) {
        failures.push({ what: `COPY ${table} (${it.data.length} rows)`, error: e.message });
      }
      continue;
    }
    if (!selectStatement(it.sql)) continue;
    try {
      await db.exec(fixup(it.sql));
      applied++;
    } catch (e) {
      failures.push({ what: it.sql.split("\n")[0].slice(0, 140), error: e.message });
    }
  }
  return { db, failures, loaded, applied };
}

// ---------- introspection (works on PGlite and node-postgres) ----------
async function introspect(q) {
  const cols = await q(`
    SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE')
    ORDER BY table_name, ordinal_position`);
  // Compare indexes/constraints by DEFINITION, not name: pg_dump-era names
  // (tenants_slug_key) and drizzle names (tenants_slug_unique) differ for the
  // exact same rule, which is not a real gap.
  const idx = await q(`SELECT tablename, regexp_replace(regexp_replace(indexdef, '^CREATE (UNIQUE )?INDEX \\S+ ', 'CREATE \\1INDEX '), '(public|extensions)\\.', '', 'g') AS def FROM pg_indexes WHERE schemaname = 'public'`);
  const cons = await q(`
    SELECT cl.relname AS table_name, c.contype, regexp_replace(pg_get_constraintdef(c.oid), 'public\\.', '', 'g') AS def
    FROM pg_constraint c JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
    WHERE n.nspname = 'public' AND c.contype IN ('p','u','f')`);
  let migrations = [];
  try {
    migrations = (await q(`SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at`)).map((r) => String(r.created_at));
  } catch { /* no drizzle schema */ }
  const tables = {};
  for (const c of cols) {
    (tables[c.table_name] ??= {})[c.column_name] = {
      type: c.data_type === "USER-DEFINED" || c.data_type === "ARRAY" ? c.udt_name : c.data_type,
      nullable: c.is_nullable === "YES",
      default: normDefault(c.column_default),
    };
  }
  return {
    tables,
    indexes: new Set(idx.map((r) => `${r.tablename}.${r.def}`)),
    constraints: new Set(cons.map((r) => `${r.table_name}.${r.def}`)),
    migrations,
  };
}
const normDefault = (d) => (d == null ? null : String(d).replace(/\bextensions\./g, "").replace(/\bpublic\./g, "").replace(/::[a-z ]+(\[\])?/gi, ""));

async function rowCounts(q, tables) {
  const out = {};
  for (const t of tables) out[t] = Number((await q(`SELECT count(*)::int AS n FROM public."${t}"`))[0].n);
  return out;
}

function diff(expected, actual) {
  const d = { missingTables: [], extraTables: [], missingCols: [], extraCols: [], changedCols: [], missingIdx: [], extraIdx: [], missingCons: [], extraCons: [] };
  for (const t of Object.keys(expected.tables)) {
    if (!actual.tables[t]) { d.missingTables.push(t); continue; }
    for (const [c, spec] of Object.entries(expected.tables[t])) {
      const a = actual.tables[t][c];
      if (!a) d.missingCols.push(`${t}.${c} ${spec.type}${spec.nullable ? "" : " NOT NULL"}`);
      else {
        const ch = [];
        if (a.type !== spec.type) ch.push(`type ${a.type} → ${spec.type}`);
        if (a.nullable !== spec.nullable) ch.push(spec.nullable ? "NOT NULL → nullable" : "nullable → NOT NULL");
        if (a.default !== spec.default) ch.push(`default ${a.default ?? "none"} → ${spec.default ?? "none"}`);
        if (ch.length) d.changedCols.push(`${t}.${c}: ${ch.join("; ")}`);
      }
    }
  }
  for (const t of Object.keys(actual.tables)) {
    if (!expected.tables[t]) { d.extraTables.push(t); continue; }
    for (const c of Object.keys(actual.tables[t])) if (!expected.tables[t][c]) d.extraCols.push(`${t}.${c}`);
  }
  const live = (s) => !d.missingTables.includes(s.split(".")[0]) && !d.extraTables.includes(s.split(".")[0]);
  for (const i of expected.indexes) if (!actual.indexes.has(i) && live(i)) d.missingIdx.push(i);
  for (const i of actual.indexes) if (!expected.indexes.has(i) && live(i)) d.extraIdx.push(i);
  for (const c of expected.constraints) if (!actual.constraints.has(c) && live(c)) d.missingCons.push(c);
  for (const c of actual.constraints) if (!expected.constraints.has(c) && live(c)) d.extraCons.push(c);
  return d;
}
const isClean = (d) => Object.values(d).every((v) => v.length === 0);

function renderDiff(d) {
  const sec = (title, list) => (list.length ? `\n**${title} (${list.length})**\n${list.map((x) => `- ${x}`).join("\n")}\n` : "");
  if (isClean(d)) return "\n_No differences._\n";
  return [
    sec("Tables the code expects but are missing", d.missingTables),
    sec("Columns the code expects but are missing", d.missingCols),
    sec("Columns whose type/nullability/default differ (actual → expected)", d.changedCols),
    sec("Constraints missing", d.missingCons),
    sec("Indexes missing", d.missingIdx),
    sec("Extra tables (present but unknown to current code — legacy, harmless unless dropped)", d.extraTables),
    sec("Extra columns (legacy)", d.extraCols),
    sec("Extra constraints", d.extraCons),
    sec("Extra indexes", d.extraIdx),
  ].join("");
}

// ---------- main ----------
const pgq = (db) => async (sql) => (await db.query(sql)).rows;
const out = [];
const log = (s = "") => { out.push(s); console.log(s); };

log(`# Backup verification report`);
log(`\n- Dump: \`${dumpPath}\``);
log(`- Run: ${new Date().toISOString()}`);
log(`- Code migrations: \`${migrationsFolder}\``);

// 1. Expected schema from code
const fresh = new PGlite({ extensions: { pg_trgm, pgcrypto } });
await fresh.exec(`CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS pgcrypto;`);
await migrate(drizzle(fresh), { migrationsFolder });
const expected = await introspect(pgq(fresh));
const journal = JSON.parse(readFileSync(`${migrationsFolder}/meta/_journal.json`, "utf8")).entries;
log(`- Code expects ${Object.keys(expected.tables).length} tables across ${journal.length} migrations (latest: ${journal.at(-1).tag})`);

// 2. Restore backup
const { db: restored, failures, loaded, applied } = await restore(readFileSync(dumpPath, "utf8"));
log(`\n## 1. Restore rehearsal\n`);
log(`- DDL statements applied: ${applied}`);
log(`- Tables with data loaded: ${Object.keys(loaded).length}`);
log(`- Failures: ${failures.length}`);
for (const f of failures) log(`  - \`${f.what}\` → ${f.error}`);

const before = await introspect(pgq(restored));
const appliedTags = journal.filter((j) => before.migrations.includes(String(j.when))).map((j) => j.tag);
const pendingTags = journal.filter((j) => !before.migrations.includes(String(j.when))).map((j) => j.tag);
log(`\n- Migrations already in backup: ${appliedTags.join(", ") || "none"}`);
log(`- Migrations pending on top of backup: ${pendingTags.join(", ") || "none"}`);

log(`\n## 2. Backup schema vs current code (before pending migrations)\n`);
log(renderDiff(diff(expected, before)));

// 3. Apply pending migrations
log(`## 3. Apply pending migrations to restored backup\n`);
let migrateOk = true;
try {
  await migrate(drizzle(restored), { migrationsFolder });
  log(`- ✅ Migrations applied cleanly.`);
} catch (e) {
  migrateOk = false;
  log(`- ❌ Migration failed: ${e.message}`);
}
// Sign-up smoke test: the exact upsert shape oauth.ts uses to create a user.
// Runs in a rolled-back transaction so the restored data is untouched.
async function signupWorks(db) {
  try {
    await db.exec("BEGIN");
    const t = (await db.query(`SELECT id FROM public.tenants LIMIT 1`)).rows[0];
    if (!t) return "no tenant row";
    await db.query(
      `INSERT INTO public.users (tenant_id, email) VALUES ($1, 'restore-smoke@example.invalid')
       ON CONFLICT (tenant_id, email) DO UPDATE SET email = excluded.email RETURNING id`,
      [t.id],
    );
    return true;
  } catch (e) {
    return e.message;
  } finally {
    await db.exec("ROLLBACK").catch(() => {});
  }
}
const signupBefore = await signupWorks(restored);
log(`\n- New-user sign-up upsert (oauth.ts shape) after migrations: ${signupBefore === true ? "✅ works" : `❌ fails — ${signupBefore}`}`);

let fixupsOk = true;
if (fixupsPath) {
  log(`\n### Apply fixups \`${fixupsPath}\`\n`);
  try {
    await restored.exec(readFileSync(fixupsPath, "utf8"));
    log(`- ✅ Fixups applied.`);
  } catch (e) {
    fixupsOk = false;
    log(`- ❌ Fixups failed: ${e.message}`);
  }
  const signupAfter = await signupWorks(restored);
  log(`- New-user sign-up upsert after fixups: ${signupAfter === true ? "✅ works" : `❌ fails — ${signupAfter}`}`);
  if (signupAfter !== true) fixupsOk = false;
} else if (signupBefore !== true) {
  fixupsOk = false;
}

const after = await introspect(pgq(restored));
const afterDiff = diff(expected, after);
log(`\n### Restored + migrated${fixupsPath ? " + fixups" : ""} vs current code\n`);
log(renderDiff(afterDiff));

// 4. Row counts
const counts = await rowCounts(pgq(restored), Object.keys(after.tables).sort());
log(`## 4. Row counts after restore\n`);
log(`| Table | Rows | In current code? |\n|---|---:|---|`);
for (const [t, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) log(`| ${t} | ${n} | ${expected.tables[t] ? "yes" : "legacy"} |`);

// 5. Optional live comparison
if (liveVar) {
  const url = process.env[liveVar];
  log(`\n## 5. Live database (\`${liveVar}\`) vs current code\n`);
  if (!url) log(`- \`${liveVar}\` is not set — skipped.`);
  else {
    const pg = (await import("pg")).default;
    const client = new pg.Client({ connectionString: url.replace(/[?&]sslmode=[^&]*/g, ""), ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 10000 });
    try {
      await client.connect();
      await client.query("BEGIN READ ONLY");
      const lq = async (sql) => (await client.query(sql)).rows;
      const live = await introspect(lq);
      const livePending = journal.filter((j) => !live.migrations.includes(String(j.when))).map((j) => j.tag);
      log(`- Reachable. Migrations pending on live: ${livePending.join(", ") || "none"}`);
      log(renderDiff(diff(expected, live)));
      const lc = await rowCounts(lq, Object.keys(live.tables).sort());
      log(`| Table | Live rows | Backup rows |\n|---|---:|---:|`);
      for (const t of Object.keys({ ...lc, ...counts }).sort()) log(`| ${t} | ${lc[t] ?? "—"} | ${counts[t] ?? "—"} |`);
      await client.query("ROLLBACK");
    } catch (e) {
      log(`- ❌ Could not introspect live DB: ${e.message}`);
    } finally {
      await client.end().catch(() => {});
    }
  }
}

const verdict = failures.length === 0 && migrateOk && fixupsOk && isClean({ ...afterDiff, extraTables: [], extraCols: [], extraIdx: [], extraCons: [] });
log(`\n## Verdict\n`);
log(verdict
  ? `✅ Backup restores cleanly and, after pending migrations, matches the schema the current code expects.`
  : `⚠️ Backup needs attention — see failures/differences above.`);

if (reportPath) writeFileSync(reportPath, out.join("\n") + "\n");
process.exit(verdict ? 0 : 1);
