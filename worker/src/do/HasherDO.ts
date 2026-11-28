import { DurableObject } from "cloudflare:workers";
import { hashPassword, verifyPassword } from "../password/argon2";
import type { Env } from "../types";

export type PasswordKind = "user" | "room";

/**
 * Runs Argon2id. A Durable Object gets a 30 s CPU budget per call on the Free plan (a plain Worker
 * request gets 10 ms, far too little for Argon2). Several instances are used round-robin so
 * simultaneous logins don't queue behind one another. It holds no state and touches no storage.
 *
 * Room passwords (6 digits) are additionally keyed with ROOM_PASSWORD_PEPPER, which only ever
 * exists here and in the Worker's secrets, never in the database.
 */
export class HasherDO extends DurableObject<Env> {
  hash(kind: PasswordKind, password: string): string {
    return hashPassword(password, kind === "room" ? this.env.ROOM_PASSWORD_PEPPER : undefined);
  }

  verify(kind: PasswordKind, hash: string, password: string): boolean {
    return verifyPassword(hash, password, kind === "room" ? this.env.ROOM_PASSWORD_PEPPER : undefined);
  }
}
