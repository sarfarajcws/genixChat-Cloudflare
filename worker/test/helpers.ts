import argon2 from "argon2";
import pg from "pg";
import { io, type Socket } from "socket.io-client";

export const BASE = process.env.WORKER_URL ?? "http://127.0.0.1:8787";
export const ORIGIN = "http://localhost:5173";
export const PEPPER = process.env.TEST_PEPPER ?? "test-pepper-test-pepper-test-pepper-0123456";
export const DB_URL = process.env.TEST_DATABASE_URL ?? "postgresql://postgres@127.0.0.1:5433/genix";

export const pool = new pg.Pool({ connectionString: DB_URL, max: 4 });

export const uid = () => Math.random().toString(36).slice(2, 8);

/** Minimal browser-like client: cookie jar + the headers the real frontend sends. */
export class Client {
  cookie = "";
  constructor(public name = `u${uid()}`) {}

  async req(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
    const headers: Record<string, string> = { Origin: ORIGIN, "X-Genix-Client": "web", ...extra };
    if (body !== undefined && !(body instanceof Uint8Array)) headers["Content-Type"] = "application/json";
    if (this.cookie) headers.Cookie = this.cookie;
    const res = await fetch(BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) {
      const pair = set.split(";")[0];
      this.cookie = pair.endsWith("=") ? "" : pair;
    }
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* not json */
    }
    return { status: res.status, json, res, text };
  }

  get = (p: string) => this.req("GET", p);
  post = (p: string, b?: unknown) => this.req("POST", p, b ?? {});
  patch = (p: string, b: unknown) => this.req("PATCH", p, b);
  del = (p: string) => this.req("DELETE", p);

  async signupAndLogin(password = "correct horse battery") {
    const s = await this.post("/api/auth/signup", { username: this.name, password, confirmPassword: password });
    if (s.status !== 201) throw new Error(`signup failed ${s.status} ${s.text}`);
    const l = await this.post("/api/auth/login", { username: this.name, password });
    if (l.status !== 200) throw new Error(`login failed ${l.status} ${l.text}`);
    return l.json.user as { id: string; username: string };
  }

  connect(): Promise<Socket> {
    const socket = io(BASE, {
      transports: ["websocket"],
      extraHeaders: { Cookie: this.cookie, Origin: ORIGIN },
      reconnection: false,
      forceNew: true,
    });
    return new Promise((resolve, reject) => {
      socket.once("connect", () => resolve(socket));
      socket.once("connect_error", (e) => reject(e));
    });
  }
}

export const emit = (socket: Socket, event: string, payload: unknown): Promise<any> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`ack timeout for ${event}`)), 8000);
    socket.emit(event, payload, (r: unknown) => {
      clearTimeout(t);
      resolve(r);
    });
  });

export const waitFor = <T = any>(socket: Socket, event: string, pred: (p: any) => boolean = () => true, ms = 8000): Promise<T> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      socket.off(event, h);
      reject(new Error(`timeout waiting for ${event}`));
    }, ms);
    const h = (p: any) => {
      if (pred(p)) {
        clearTimeout(t);
        socket.off(event, h);
        resolve(p);
      }
    };
    socket.on(event, h);
  });

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Hashes exactly like the OLD Express server (native `argon2` package, same parameters). */
export const legacyUserHash = (pw: string) => argon2.hash(pw, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
export const legacyRoomHash = (pw: string) =>
  argon2.hash(pw, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1, secret: Buffer.from(PEPPER) });
