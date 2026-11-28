import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getConfig } from "../src/config";
import { createDb, isUniqueViolation } from "../src/db/client";
import { users } from "../src/db/schema";

const cfg = getConfig({
  DATABASE_URL: "postgresql://postgres@127.0.0.1:5433/genix",
  JWT_SECRET: "x".repeat(40),
  ROOM_PASSWORD_PEPPER: "y".repeat(40),
  LOCAL_NEON_PROXY: "http://127.0.0.1:4444/sql",
} as never);

describe("drizzle + neon http against local pg", () => {
  it("round trips users, bytea, timestamps, batch, errors", async () => {
    const db = createDb(cfg);
    const name = `smoke_${Date.now()}`;
    const [u] = await db
      .insert(users)
      .values({ username: name, usernameNormalized: name, passwordHash: "h", avatarData: new Uint8Array([1, 2, 255]), avatarMime: "image/png" })
      .returning();
    expect(u.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(u.createdAt).toBeInstanceOf(Date);
    expect(Math.abs(u.createdAt.getTime() - Date.now())).toBeLessThan(5 * 60_000);
    expect([...u.avatarData!]).toEqual([1, 2, 255]);
    await expect(db.insert(users).values({ username: name, usernameNormalized: name, passwordHash: "h" })).rejects.toSatisfy(isUniqueViolation);

    const res = await db.batch([
      db.execute(sql`SELECT 1 AS one`),
      db.update(users).set({ displayName: "Hi" }).where(eq(users.id, u.id)).returning({ d: users.displayName }),
    ]);
    expect(res[1][0].d).toBe("Hi");
    await db.delete(users).where(eq(users.id, u.id));
  });
});
