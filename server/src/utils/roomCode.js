import { randomInt } from "node:crypto";

/** Cryptographically random 6-digit numeric string (100000–999999). */
export function generateRoomCode() {
  return String(randomInt(100_000, 1_000_000));
}
