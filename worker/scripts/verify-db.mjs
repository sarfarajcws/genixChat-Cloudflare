#!/usr/bin/env node
/**
 * Read-only check that DATABASE_URL points at a Genix Chat database the Worker can use.
 * Only runs SELECTs. Usage:  DATABASE_URL='postgresql://...' node scripts/verify-db.mjs
 */
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL first.");
  process.exit(2);
}
const expected = {
  users: ["id", "username", "password_hash", "created_at"],
  sessions: ["id", "user_id", "created_at", "expires_at"],
  rooms: ["id", "code", "name", "owner_id", "max_users", "password_hash"],
  room_members: ["room_id", "user_id"],
  room_bans: ["room_id", "user_id"],
  room_invites: ["id", "room_id", "token_hash"],
};

const client = new pg.Client({ connectionString: url });
await client.connect();
let bad = 0;
for (const [table, cols] of Object.entries(expected)) {
  const { rows } = await client.query("select column_name from information_schema.columns where table_schema='public' and table_name=$1", [table]);
  const have = new Set(rows.map((r) => r.column_name));
  const missing = cols.filter((c) => !have.has(c));
  if (!have.size) { console.log(`✗ ${table}: table missing`); bad++; continue; }
  const { rows: n } = await client.query(`select count(*)::int as n from "${table}"`);
  console.log(`${missing.length ? "✗" : "✓"} ${table}: ${n[0].n} rows${missing.length ? `, missing columns: ${missing.join(", ")}` : ""}`);
  if (missing.length) bad++;
}
const { rows: h } = await client.query("select count(*)::int as n, count(*) filter (where password_hash like '$argon2id$%')::int as argon from users");
console.log(`users with argon2id hashes: ${h[0].argon}/${h[0].n}`);
await client.end();
process.exit(bad ? 1 : 0);
