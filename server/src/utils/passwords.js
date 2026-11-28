import argon2 from "argon2";
import { env } from "../config/env.js";

const USER_HASH_OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 };

// Room passwords are only 6 digits, so the hash is additionally keyed with a server-side
// pepper. A leaked database alone is not enough to brute-force them offline.
const ROOM_HASH_OPTIONS = { ...USER_HASH_OPTIONS, secret: env.roomPasswordPepper };

export const hashUserPassword = (password) => argon2.hash(password, USER_HASH_OPTIONS);
export const verifyUserPassword = (hash, password) => argon2.verify(hash, password).catch(() => false);

export const hashRoomPassword = (password) => argon2.hash(password, ROOM_HASH_OPTIONS);
export const verifyRoomPassword = (hash, password) =>
  argon2.verify(hash, password, { secret: env.roomPasswordPepper }).catch(() => false);

// Used to equalize login timing when the username does not exist.
let dummyHashPromise;
export function getDummyUserHash() {
  dummyHashPromise ??= argon2.hash("genix-timing-equalizer", USER_HASH_OPTIONS);
  return dummyHashPromise;
}
