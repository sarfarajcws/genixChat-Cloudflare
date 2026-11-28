import { afterAll, expect, it } from "vitest";
import { Client, emit, pool } from "./helpers";

afterAll(() => pool.end());

it("an idle connection survives several Engine.IO ping cycles and is still usable", async () => {
  const c = new Client();
  await c.signupAndLogin();
  const made = await c.post("/api/rooms", { name: "Idle", maxUsers: 2, password: "123456" });
  const code = made.json.room.code;
  const s = await c.connect();
  let pings = 0;
  // engine.io-client emits "ping" each time the server's keepalive arrives
  (s.io.engine as any).on("ping", () => pings++);
  let dropped = false;
  s.on("disconnect", () => (dropped = true));
  await emit(s, "room:enter", { code });
  await new Promise((r) => setTimeout(r, 55_000));
  expect(dropped).toBe(false);
  expect(pings).toBeGreaterThanOrEqual(2);
  const sent = await emit(s, "message:send", { code, text: "still here" });
  expect(sent.ok).toBe(true);
  s.close();
}, 90_000);
