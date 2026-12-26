import { Agent, getCurrentAgent, type Connection } from "agents";
import { base64url } from "jose";

import type { Capability, ConnectionState, SocketPass } from "./protocol";
import type { Env } from "./room-agent";

import { PASS_EXPIRED } from "./protocol";

// Bound pass payloads to 512 MiB per object, independent of chat history.
const MAX_PASS_BYTES = 128 * 1024;
const MAX_PASSES = 4096;

// A browser cookie and a hibernating socket have independent size limits.
// Only overflow needs storage. Keep socket grants local to their own agent
// so resuming a feed never makes a network request per connected viewer.
export abstract class PassAgent extends Agent<Env> {
  private passStoreReady = false;
  private readonly activePasses = new WeakMap<SocketPass, Capability>();

  private ensurePassStore(): void {
    if (this.passStoreReady) return;
    void this.sql`CREATE TABLE IF NOT EXISTS pass_overflow (
      id TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL
    )`;
    void this.sql`CREATE INDEX IF NOT EXISTS pass_expiry ON pass_overflow (expires_at)`;
    this.purgePasses();
    this.passStoreReady = true;
  }

  protected async rememberPass(value: string, exp: number): Promise<string> {
    // The digest of a signed token is unguessable. A repeated exchange or
    // reconnect for the same pass shares one row and one cleanup alarm.
    const bytes = new TextEncoder().encode(value);
    if (bytes.length > MAX_PASS_BYTES) throw new Error("Pass exceeds size limit");
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    const key = base64url.encode(new Uint8Array(hash));
    if (this.recallPass(key) !== null) return key;
    // NOTE: the scheduler compares payloads, not timestamps, for idempotency.
    // Group cleanups by minute. Expiration itself is checked on every read.
    const minute = Math.ceil(exp / 60);
    await this.schedule(new Date(minute * 60000), "purgePasses", minute, { idempotent: true });
    // Never persist a bearer token without a cleanup job. After the await,
    // reconcile missed alarms and enforce capacity without yielding to another writer.
    if (exp * 1000 <= Date.now()) throw new Error("Pass expired");
    this.purgePasses();
    const inserted = this.sql`INSERT OR IGNORE INTO pass_overflow (id, value, expires_at)
      SELECT ${key}, ${value}, ${exp}
      WHERE (SELECT COUNT(*) FROM pass_overflow) < ${MAX_PASSES}
      RETURNING id`;
    if (!inserted.length && this.recallPass(key) === null)
      throw new Error("Pass store at capacity");
    return key;
  }

  purgePasses(): void {
    void this.sql`DELETE FROM pass_overflow WHERE expires_at <= ${Math.floor(Date.now() / 1000)}`;
  }

  protected recallPass(key: string): string | null {
    this.ensurePassStore();
    return (
      this.sql<{ value: string }>`SELECT value FROM pass_overflow
      WHERE id = ${key} AND expires_at > ${Math.floor(Date.now() / 1000)}`[0]?.value ?? null
    );
  }

  protected async socketPass(
    connection: Connection<ConnectionState>,
    pass: Capability,
  ): Promise<SocketPass | null> {
    const json = JSON.stringify(pass);
    // Leave half the 2 KiB attachment for the SDK's connection metadata.
    if (new TextEncoder().encode(json).length <= 1024) return pass;
    const { exp, iat, sub } = pass;
    const ref = await this.rememberPass(json, exp).catch(() => null);
    if (!ref) {
      // Redial with backoff. A fresh pass cannot repair a full store.
      connection.close(1011, "Pass storage unavailable");
      return null;
    }
    const reference = { exp, iat, ref, sub };
    this.activePasses.set(reference, pass);
    return reference;
  }

  protected resolvePass(pass: SocketPass): Capability | null {
    if ("events" in pass) return pass;
    // The attachment object lives with its socket. After hibernation, read
    // once on first use rather than once per room activity broadcast.
    const active = this.activePasses.get(pass);
    if (active) return active;
    const json = this.recallPass(pass.ref);
    if (json === null) return null;
    const restored: Capability = JSON.parse(json);
    this.activePasses.set(pass, restored);
    return restored;
  }

  protected currentCapability(): Capability {
    const connection = getCurrentAgent<PassAgent>().connection as
      | Connection<ConnectionState>
      | undefined;
    const state = connection?.state;
    if (!connection || !state?.admitted) throw new Error("Missing capability");
    const pass =
      state.capability.exp * 1000 > Date.now() ? this.resolvePass(state.capability) : null;
    if (pass === null) {
      connection.close(PASS_EXPIRED, "Pass expired");
      throw new Error("Pass expired");
    }
    return pass;
  }
}
