/**
 * Integration test harness: boots the real app + Socket.IO on an ephemeral port
 * against the database in DATABASE_URL (use a disposable database).
 */
import { once } from "node:events";
import http from "node:http";
import { io as ioClient } from "socket.io-client";

process.env.NODE_ENV = "test";
// V2 suites assert "destroyed at zero online"; grace-period tests reconfigure the runtime explicitly.
process.env.EMPTY_ROOM_GRACE_MS ??= "0";

const { createApp } = await import("../src/app.js");
const { initSocket } = await import("../src/realtime/socket.js");
const { prisma } = await import("../src/lib/prisma.js");

export { prisma };

export async function startServer() {
  const server = http.createServer(createApp());
  const io = initSocket(server);
  server.listen(0);
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    baseUrl,
    async stop() {
      await new Promise((r) => io.close(() => r()));
    },
  };
}

let counter = 0;
export const uniqueName = (prefix = "u") =>
  `${prefix}_${Date.now().toString(36).slice(-5)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 5)}`.slice(0, 24);

/** A tiny API client with its own cookie jar (one "browser"). */
export class ApiClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookie = "";
    this.sockets = [];
  }

  async request(method, path, body) {
    const res = await fetch(this.baseUrl + path, {
      method,
      headers: {
        "x-genix-client": "web", // CSRF header the real client sends
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(this.cookie ? { cookie: this.cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) {
      const [pair] = setCookie.split(";");
      this.cookie = pair.endsWith("=") ? "" : pair;
    }
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  get = (p) => this.request("GET", p);
  post = (p, b) => this.request("POST", p, b);
  del = (p) => this.request("DELETE", p);

  async signupAndLogin(username = uniqueName(), password = "correct-horse-1") {
    const s = await this.post("/api/auth/signup", { username, password, confirmPassword: password });
    if (s.status !== 201) throw new Error(`signup failed: ${JSON.stringify(s.body)}`);
    const l = await this.post("/api/auth/login", { username, password });
    if (l.status !== 200) throw new Error(`login failed: ${JSON.stringify(l.body)}`);
    this.user = l.body.user;
    return this.user;
  }

  /** Opens a new "device" socket sharing this client's session. */
  async connect() {
    const socket = ioClient(this.baseUrl, {
      transports: ["websocket"],
      extraHeaders: this.cookie ? { cookie: this.cookie } : {},
      reconnection: false,
      forceNew: true,
    });
    this.sockets.push(socket);
    await new Promise((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    return new TestSocket(socket);
  }

  closeAll() {
    this.sockets.forEach((s) => s.disconnect());
  }
}

/** Wraps a socket with ack helpers and an event log for assertions. */
export class TestSocket {
  constructor(socket) {
    this.socket = socket;
    this.events = [];
    socket.onAny((event, payload) => this.events.push({ event, payload }));
  }

  emit(event, payload) {
    return new Promise((resolve) => this.socket.emit(event, payload, resolve));
  }

  enter(code) {
    return this.emit("room:enter", { code });
  }

  /** Resolves with the first matching event (already received or upcoming). */
  waitFor(event, predicate = () => true, timeout = 2000) {
    const found = this.events.find((e) => e.event === event && predicate(e.payload));
    if (found) return Promise.resolve(found.payload);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.socket.off(event, handler);
        reject(new Error(`Timed out waiting for ${event}`));
      }, timeout);
      const handler = (payload) => {
        if (!predicate(payload)) return;
        clearTimeout(timer);
        this.socket.off(event, handler);
        resolve(payload);
      };
      this.socket.on(event, handler);
    });
  }

  clearEvents() {
    this.events = [];
  }

  disconnect() {
    this.socket.disconnect();
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
