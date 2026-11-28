/**
 * Session cookie attributes under COOKIE_SAMESITE / COOKIE_SECURE.
 * Env is read once at import, so each configuration boots the real app in its own child process.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Signs up, logs in, checks /me and a socket, logs out; prints the raw Set-Cookie headers as JSON.
const probe = `
const { startServer, ApiClient, uniqueName, prisma } = await import("./tests/helpers.js");
const server = await startServer();
const json = { "content-type": "application/json", "x-genix-client": "web" };
const username = uniqueName("ck"), password = "correct-horse-1";
try {
  await fetch(server.baseUrl + "/api/auth/signup", { method: "POST", headers: json, body: JSON.stringify({ username, password, confirmPassword: password }) });
  const login = await fetch(server.baseUrl + "/api/auth/login", { method: "POST", headers: json, body: JSON.stringify({ username, password }) });
  const loginCookie = login.headers.get("set-cookie");
  const cookie = loginCookie.split(";")[0];
  const me = await fetch(server.baseUrl + "/api/auth/me", { headers: { cookie } });
  const client = new ApiClient(server.baseUrl);
  client.cookie = cookie;
  const socket = await client.connect();
  const socketConnected = socket.socket.connected;
  client.closeAll();
  const logout = await fetch(server.baseUrl + "/api/auth/logout", { method: "POST", headers: { cookie, "x-genix-client": "web" } });
  console.log(JSON.stringify({ loginStatus: login.status, loginCookie, meStatus: me.status, socketConnected, logoutCookie: logout.headers.get("set-cookie") }));
} finally {
  await server.stop();
  await prisma.$disconnect();
}
`;

function run(extraEnv) {
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", probe], {
    cwd: serverDir,
    env: { ...process.env, ...extraEnv },
    encoding: "utf8",
    timeout: 30_000,
  });
  const line = res.stdout.trim().split("\n").at(-1) ?? "";
  return { code: res.status, stderr: res.stderr, result: line.startsWith("{") ? JSON.parse(line) : null };
}

const attrs = (setCookie) => setCookie.split(";").map((p) => p.trim().toLowerCase());

describe("session cookie SameSite", () => {
  test("default is SameSite=Lax, HttpOnly (unchanged behavior)", () => {
    const { code, stderr, result } = run({ COOKIE_SAMESITE: "", COOKIE_SECURE: "false" });
    assert.equal(code, 0, stderr);
    assert.equal(result.loginStatus, 200);
    const a = attrs(result.loginCookie);
    assert.ok(a[0].startsWith("genix_session="));
    assert.ok(a.includes("httponly"));
    assert.ok(a.includes("samesite=lax"));
    assert.ok(a.includes("path=/"));
    assert.ok(!a.includes("secure"));
    assert.equal(result.meStatus, 200);
    assert.equal(result.socketConnected, true);
    assert.ok(attrs(result.logoutCookie).includes("samesite=lax"));
  });

  test("COOKIE_SAMESITE=lax sets SameSite=Lax; Secure follows COOKIE_SECURE", () => {
    const { code, stderr, result } = run({ COOKIE_SAMESITE: "lax", COOKIE_SECURE: "true" });
    assert.equal(code, 0, stderr);
    const a = attrs(result.loginCookie);
    assert.ok(a.includes("samesite=lax"));
    assert.ok(a.includes("secure"));
    assert.ok(a.includes("httponly"));
  });

  test("COOKIE_SAMESITE=none with secure cookies sets SameSite=None; Secure; HttpOnly", () => {
    const { code, stderr, result } = run({ COOKIE_SAMESITE: "none", COOKIE_SECURE: "true" });
    assert.equal(code, 0, stderr);
    assert.equal(result.loginStatus, 200);
    const a = attrs(result.loginCookie);
    assert.ok(a.includes("samesite=none"));
    assert.ok(a.includes("secure"));
    assert.ok(a.includes("httponly"));
    assert.ok(a.includes("path=/"));
    assert.equal(result.meStatus, 200);
    assert.equal(result.socketConnected, true);
    // Logout must clear with matching attributes or the browser keeps the cookie.
    const out = attrs(result.logoutCookie);
    assert.ok(out[0] === "genix_session=");
    assert.ok(out.includes("samesite=none"));
    assert.ok(out.includes("secure"));
  });

  test("COOKIE_SAMESITE=none without secure cookies refuses to start", () => {
    const { code, stderr } = run({ COOKIE_SAMESITE: "none", COOKIE_SECURE: "false" });
    assert.equal(code, 1);
    assert.match(stderr, /COOKIE_SAMESITE=none requires secure cookies/);
  });

  test("an unknown COOKIE_SAMESITE value refuses to start", () => {
    const { code, stderr } = run({ COOKIE_SAMESITE: "sometimes", COOKIE_SECURE: "true" });
    assert.equal(code, 1);
    assert.match(stderr, /COOKIE_SAMESITE/);
  });
});
