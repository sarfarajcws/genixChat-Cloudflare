import type { HasherDO, PasswordKind } from "../do/HasherDO";

/**
 * A fixed, valid Argon2id hash (same parameters as real ones) of a random value nobody knows.
 * Verifying against it for unknown usernames costs the same time as a real check, so response
 * timing doesn't reveal which accounts exist.
 */
const DUMMY_USER_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$ZGVhZGJlZWZkZWFkYmVlZg$9QwCZqUEeqQlq6u3eYGqWUjWxkJ3Y4pYk4n5xZ0oXn4";

const SHARDS = 4;

export class Passwords {
  constructor(private ns: DurableObjectNamespace<HasherDO>) {}

  private stub() {
    const shard = Math.floor(Math.random() * SHARDS);
    return this.ns.get(this.ns.idFromName(`hasher-${shard}`));
  }

  hash(kind: PasswordKind, password: string): Promise<string> {
    return this.stub().hash(kind, password);
  }

  verify(kind: PasswordKind, hash: string, password: string): Promise<boolean> {
    return this.stub().verify(kind, hash, password).catch(() => false);
  }

  /** Spends the time of a real user-password check and always returns false. */
  async verifyDummy(password: string): Promise<false> {
    await this.verify("user", DUMMY_USER_HASH, password);
    return false;
  }
}
