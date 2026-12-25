import { getAgentByName } from "agents";
import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";

import type { ParleyInboxAgent } from "../src/inbox-agent";
import type { Env } from "../src/room-agent";
import type { ParleySessionAgent } from "../src/session-agent";
import type { ParleySphereAgent } from "../src/sphere-agent";

import { REVOCATION_AUDIENCE } from "../src/auth";
import { eventGrant, now, openWithCookie, pass, post } from "./support";

const worker = env as unknown as Env;
const exchangeResponse = (token: string) =>
  exports.default.fetch("http://localhost:8787/auth/exchange", {
    body: JSON.stringify({ token }),
    headers: { Origin: "http://localhost:8000" },
    method: "POST",
  });

const exchange = async (token: string) => {
  const response = await exchangeResponse(token);
  expect(response.status).toBe(204);
  const cookie = response.headers.get("Set-Cookie")!;
  expect(cookie).toContain("; HttpOnly;");
  return cookie.split(";")[0]!;
};

function largePass(sub: string, sphere: string, issued: number) {
  const events = Object.fromEntries(
    Array.from({ length: 60 }, (_, i) => [
      `${sphere}:${i}`,
      eventGrant({ [String(i + 100)]: false }, { chat: true }),
    ]),
  );
  return pass(sub, sphere, issued, { events });
}

function fillRemainingSlots(agent: ParleyInboxAgent | ParleySphereAgent, exp: number) {
  void agent.sql`INSERT INTO pass_overflow (id, value, expires_at)
    WITH RECURSIVE slots(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM slots WHERE i < 4095)
    SELECT CAST(i AS TEXT), 'occupied', ${exp} FROM slots`;
}

describe("the chat pass cookie", () => {
  it("keeps a small token as-is", async () => {
    const token = await pass("82", "65");
    expect(await exchange(token)).toBe(`parley_capability=${token}`);
  });

  it("keeps every grant after the inbox and sphere hibernate, including read-only and revoked rooms", async () => {
    const token = await largePass("83", "66", now() - 10);
    expect(token.length).toBeGreaterThan(4096);
    const cookie = await exchange(token);
    expect(cookie.length).toBeLessThan(150);
    expect(await exchange(token)).toBe(cookie);
    const inbox = await getAgentByName<Env, ParleyInboxAgent>(worker.ParleyInboxAgent, "83");
    await evictDurableObject(inbox);
    const feed = await openWithCookie("parley-sphere-agent/66", cookie);
    const personal = await openWithCookie("parley-inbox-agent/83", cookie);
    expect(await personal.call("getActivity")).toMatchObject({ ok: true });
    const sphere = await getAgentByName<Env, ParleySphereAgent>(worker.ParleySphereAgent, "66");
    await evictDurableObject(sphere);
    const room = await openWithCookie("parley-event-agent/66:59", cookie);
    expect(
      await room.call("sendMessage", { body: "Hi", nonce: crypto.randomUUID() }),
    ).toMatchObject({ ok: true });
    await expect.poll(() => feed.events.some((event) => event.type === "room.activity")).toBe(true);
    expect(await feed.call("getActivity")).toMatchObject({
      value: { "event:66:59": { unread: true } },
    });
    const session = await openWithCookie("parley-session-agent/66:100", cookie);
    expect(
      await session.call("sendMessage", { body: "Hi", nonce: crypto.randomUUID() }),
    ).toMatchObject({ ok: false });
    await expect((await openWithCookie("parley-event-agent/66:60", cookie)).closed).resolves.toBe(
      4403,
    );
    await post("/revoke", { revokedBefore: now(), sphere: "66", sub: "83" }, REVOCATION_AUDIENCE);
    for (const socket of [room, session, feed]) await expect(socket.closed).resolves.toBe(4403);
    await expect((await openWithCookie("parley-event-agent/66:59", cookie)).closed).resolves.toBe(
      4403,
    );
    personal.socket.close();
  }, 20_000);

  it("preserves room deadlines and message cleanup when a long identity also needs overflow", async () => {
    const token = await pass("89", "69", now(), {
      name: "🦊".repeat(250),
      avatar: "x".repeat(450),
    });
    const room = await openWithCookie("parley-session-agent/69:101", await exchange(token));
    const stub = await getAgentByName<Env, ParleySessionAgent>(worker.ParleySessionAgent, "69:101");
    await evictDurableObject(stub);
    expect(
      await room.call("sendMessage", { body: "Hi", nonce: crypto.randomUUID() }),
    ).toMatchObject({ ok: true });
    await runInDurableObject(stub, async (instance) => {
      const agent = instance as unknown as ParleySessionAgent;
      agent.purgePasses();
      const names = (await agent.listSchedules()).map((job) => job.callback);
      expect(names).toEqual(
        expect.arrayContaining([
          "sweepExpiredMessages",
          "purgePasses",
          "archiveRoom",
          "deleteRoom",
        ]),
      );
    });
    room.socket.close();
  }, 20_000);

  it("refuses expired handles even before cleanup and schedules both expirations", async () => {
    const issued = now();
    const cookie = await exchange(await largePass("86", "68", issued - 600));
    const later = await exchange(await largePass("86", "68", issued));
    const inbox = await getAgentByName<Env, ParleyInboxAgent>(worker.ParleyInboxAgent, "86");
    await runInDurableObject(inbox, async (instance) => {
      const agent = instance as unknown as ParleyInboxAgent;
      const cleanups = (await agent.listSchedules()).filter(
        (job) => job.callback === "purgePasses",
      );
      expect(cleanups).toHaveLength(2);
      void agent.sql`UPDATE pass_overflow SET expires_at = 0 WHERE expires_at = ${issued + 3000}`;
    });
    const path = "parley-inbox-agent/86";
    await expect((await openWithCookie(path, cookie)).closed).resolves.toBe(4401);
    await runInDurableObject(inbox, (instance) => {
      const agent = instance as unknown as ParleyInboxAgent;
      agent.purgePasses();
      expect(agent.sql`SELECT expires_at FROM pass_overflow`).toEqual([
        { expires_at: issued + 3600 },
      ]);
    });
    const fresh = await openWithCookie(path, later);
    expect(await fresh.call("getActivity")).toMatchObject({ ok: true });
    fresh.socket.close();
  }, 20_000);

  it("never retains a bearer token when scheduling cleanup fails", async () => {
    const inbox = await getAgentByName<Env, ParleyInboxAgent>(worker.ParleyInboxAgent, "91");
    await runInDurableObject(inbox, async (instance) => {
      const agent = instance as unknown as ParleyInboxAgent;
      const alarm = vi.spyOn(agent, "schedule").mockRejectedValueOnce(new Error("no alarm"));
      await expect(agent.storeToken("unacknowledged", now() + 600)).rejects.toThrow("no alarm");
      alarm.mockRestore();
      expect(agent.sql`SELECT id FROM pass_overflow`).toEqual([]);
    });
  });

  it("reuses live handles at capacity and recovers space after missed cleanup", async () => {
    const inbox = await getAgentByName<Env, ParleyInboxAgent>(worker.ParleyInboxAgent, "92");
    await runInDurableObject(inbox, async (instance) => {
      const agent = instance as unknown as ParleyInboxAgent;
      const exp = now() + 3600;
      const handle = await agent.storeToken("existing", exp);
      fillRemainingSlots(agent, exp);
      expect(await agent.storeToken("existing", exp)).toBe(handle);
      await expect(agent.storeToken("new", exp)).rejects.toThrow(/capacity/);
      expect(agent.tokenFor(handle)).toBe("existing");
      void agent.sql`UPDATE pass_overflow SET expires_at = 0 WHERE id = '1'`;
      expect(agent.tokenFor(await agent.storeToken("new", exp))).toBe("new");
      await expect(agent.storeToken("🦊".repeat(33000), exp)).rejects.toThrow(/size/);
    });
  });

  it("returns an unavailable response without setting a cookie for an oversized entry", async () => {
    const token = await pass("93", "70", now(), { name: "x".repeat(132000) });
    const response = await exchangeResponse(token);
    expect(response.status).toBe(503);
    expect(response.headers.has("Set-Cookie")).toBe(false);
  });

  it("denies revoked sockets before storing room or feed grants", async () => {
    const issued = now() - 10;
    const feedCookie = await exchange(await largePass("94", "71", issued));
    const roomCookie = await exchange(await pass("94", "71", issued, { name: "x".repeat(2400) }));
    await post("/revoke", { revokedBefore: now(), sphere: "71", sub: "94" }, REVOCATION_AUDIENCE);
    const feed = await openWithCookie("parley-sphere-agent/71", feedCookie);
    const room = await openWithCookie("parley-session-agent/71:101", roomCookie);
    await expect(feed.closed).resolves.toBe(4403);
    await expect(room.closed).resolves.toBe(4403);
    const sphere = await getAgentByName<Env, ParleySphereAgent>(worker.ParleySphereAgent, "71");
    const session = await getAgentByName<Env, ParleySessionAgent>(
      worker.ParleySessionAgent,
      "71:101",
    );
    for (const agent of [sphere, session]) {
      expect(await agent.listSchedules()).not.toContainEqual(
        expect.objectContaining({ callback: "purgePasses" }),
      );
    }
  });

  it("signals a server error instead of requesting a fresh pass when the feed is full", async () => {
    const issued = now();
    const first = await exchange(await largePass("95", "72", issued));
    const feed = await openWithCookie("parley-sphere-agent/72", first);
    expect(await feed.call("getActivity")).toMatchObject({ ok: true });
    const sphere = await getAgentByName<Env, ParleySphereAgent>(worker.ParleySphereAgent, "72");
    await runInDurableObject(sphere, (instance) => {
      const agent = instance as unknown as ParleySphereAgent;
      fillRemainingSlots(agent, issued + 3600);
    });
    const second = await exchange(await largePass("96", "72", issued));
    const refused = await openWithCookie("parley-sphere-agent/72", second);
    await expect(refused.closed).resolves.toBe(1011);
    feed.socket.close();
  });

  it("refuses a tampered handle and a handle for another inbox", async () => {
    const cookie = await exchange(await largePass("84", "67", now()));
    const different = cookie.endsWith("a") ? "b" : "a";
    const own = worker.ParleyInboxAgent.idFromName("84").toString();
    const other = worker.ParleyInboxAgent.idFromName("85").toString();
    for (const invalid of [
      cookie.slice(0, -1) + different,
      cookie.replace(own, other),
      cookie.replace(own, "0".repeat(64)),
    ]) {
      await expect((await openWithCookie("parley-sphere-agent/67", invalid)).closed).resolves.toBe(
        4401,
      );
    }
  }, 20_000);
});
