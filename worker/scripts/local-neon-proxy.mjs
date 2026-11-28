#!/usr/bin/env node
/**
 * Local stand-in for Neon's HTTP SQL endpoint, so `wrangler dev` can talk to a plain local
 * PostgreSQL (for example the one from the repo's docker-compose.yml). Development only.
 *
 *   DATABASE_URL=postgresql://genix:genix@localhost:5432/genix node scripts/local-neon-proxy.mjs
 *
 * The Worker detects a localhost DATABASE_URL and sends its `@neondatabase/serverless` HTTP queries
 * to http://localhost:4444/sql (override with LOCAL_NEON_PROXY). This file implements just enough
 * of the protocol: single queries and non-interactive transactions (`{ queries: [...] }`), with
 * raw text values and array row mode, exactly like Neon's own endpoint.
 */
import http from "node:http";
import pg from "pg";

const url = process.env.DATABASE_URL ?? "postgresql://genix:genix@localhost:5432/genix";
const port = Number(process.env.PORT ?? 4444);
const pool = new pg.Pool({ connectionString: url, max: 10 });

// Return every value as its raw text form, like Neon's `Neon-Raw-Text-Output: true`.
const rawTypes = { getTypeParser: () => (value) => value };

function toResult(res) {
  return {
    command: res.command,
    rowCount: res.rowCount,
    rows: res.rows,
    rowAsArray: true,
    fields: res.fields.map((f) => ({
      name: f.name,
      tableID: f.tableID,
      columnID: f.columnID,
      dataTypeID: f.dataTypeID,
      dataTypeSize: f.dataTypeSize,
      dataTypeModifier: f.dataTypeModifier,
      format: "text",
    })),
  };
}

const run = (client, { query, params }) => client.query({ text: query, values: params ?? [], rowMode: "array", types: rawTypes });

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }).end();
    return;
  }
  if (req.url !== "/sql" || req.method !== "POST") {
    res.writeHead(404).end();
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    res.writeHead(400).end();
    return;
  }

  const client = await pool.connect();
  try {
    let payload;
    if (Array.isArray(body.queries)) {
      await client.query("BEGIN");
      try {
        const results = [];
        for (const q of body.queries) results.push(toResult(await run(client, q)));
        await client.query("COMMIT");
        payload = { results };
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      }
    } else {
      payload = toResult(await run(client, body));
    }
    res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" }).end(JSON.stringify(payload));
  } catch (err) {
    res
      .writeHead(400, { "content-type": "application/json", "access-control-allow-origin": "*" })
      .end(JSON.stringify({ message: err.message, code: err.code, severity: err.severity, detail: err.detail, constraint: err.constraint }));
  } finally {
    client.release();
  }
});

server.listen(port, "127.0.0.1", () => console.log(`local Neon HTTP proxy on http://127.0.0.1:${port}/sql -> ${url.replace(/:[^:@/]*@/, ":***@")}`));
