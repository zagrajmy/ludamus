import { getAgentByName, type Agent } from "agents";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import type { Message } from "../src/protocol";
import type { Env } from "../src/room-agent";

import { ERASURE_AUDIENCE, MEMBERSHIP_AUDIENCE } from "../src/auth";
import { manager, now, open, pass, post, type Socket } from "./support";

// What could go wrong, and so what the tests below check:
// - a message is only soft-deleted, so its words stay in storage;
// - the person's reactions on someone else's message, or someone else's on
//   theirs, are left behind, or open tabs never hear they went;
// - another person's messages go with theirs;
// - a mention they made stays in someone else's inbox;
// - a room they never wrote in, so absent from the sphere's feed, keeps
//   their mute;
// - a forged, misdirected or malformed order erases anything;
// - a second run, or one for someone the chat never saw, fails.

const workerEnv = env as unknown as Env;

type Result<T = unknown> = { code?: string; ok: boolean; value?: T };
type Stub = DurableObjectStub;

const erase = (claims: Record<string, unknown>, audience = ERASURE_AUDIENCE) =>
  post("/erasure", { jti: crypto.randomUUID(), ...claims }, audience);

const postRaw = (body: unknown) =>
  exports.default.fetch("http://localhost:8787/erasure", {
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });

// The pool's types know a stub's object only as a DurableObject.
function count(stub: Stub, query: (agent: Agent<Env>) => { count: number }[]): Promise<number> {
  return runInDurableObject(stub, (instance) => query(instance as unknown as Agent<Env>)[0]!.count);
}

const say = async (socket: Socket, body: string, mentions: string[] = []) =>
  (
    await socket.call<Result<Message>>("sendMessage", {
      body,
      mentions,
      nonce: crypto.randomUUID(),
    })
  ).value!;

describe("an account's erasure", () => {
  it("takes the person's messages, reactions and inbox, and leaves everyone else's", async () => {
    const room = await getAgentByName(workerEnv.ParleySessionAgent, "81:101");
    const ada = await open("parley-session-agent/81:101", await pass("7", "81"));
    const bea = await open("parley-session-agent/81:101", await pass("8", "81"));
    const feed = await open("parley-sphere-agent/81", await pass("7", "81"));
    const hers = await say(ada, "Ada's secret");
    const theirs = await say(bea, "Bea's plan");
    await bea.call("toggleReaction", { emoji: "👍", messageId: hers.id });
    await ada.call("toggleReaction", { emoji: "❤️", messageId: theirs.id });
    await bea.call("toggleReaction", { emoji: "🎲", messageId: theirs.id });
    await feed.call("markRead", { messageId: hers.id, roomId: "session:81:101" });

    await post(
      "/conversations",
      {
        conversation: "951",
        iat: now(),
        kind: "group",
        members: ["7", "8"].map((user) => ({ state: "active", user, writable: true })),
      },
      MEMBERSHIP_AUDIENCE,
    );
    const direct = (sub: string) => pass(sub, "3", now(), { direct: true });
    const adaTalks = await open("parley-conversation-agent/951", await direct("7"));
    const beaTalks = await open("parley-conversation-agent/951", await direct("8"));
    const kept = await say(beaTalks, "Anyone up for a game?");
    await say(adaTalks, "<@8> see you", ["8"]);
    const adaInbox = await getAgentByName(workerEnv.ParleyInboxAgent, "7");
    const beaInbox = await getAgentByName(workerEnv.ParleyInboxAgent, "8");
    const mentionsFor = (stub: Stub) =>
      count(stub, (inbox) => inbox.sql`SELECT COUNT(*) AS count FROM unread_mentions`);
    await expect.poll(() => mentionsFor(beaInbox)).toBe(1);
    await expect
      .poll(() =>
        count(adaInbox, (inbox) => inbox.sql`SELECT COUNT(*) AS count FROM room_activity`),
      )
      .toBe(1);

    const response = await erase({ conversations: ["951"], spheres: ["81"], sub: "7" });

    expect(response.status).toBe(204);
    expect(
      await count(
        room,
        (agent) => agent.sql`SELECT COUNT(*) AS count FROM messages WHERE author_id = '7'`,
      ),
    ).toBe(0);
    const history = (await bea.call<Result<Message[]>>("loadBefore", {})).value!;
    expect(history.map((message) => [message.body, message.reactions])).toEqual([
      ["Bea's plan", { "🎲": ["8"] }],
    ]);
    expect(await count(room, (agent) => agent.sql`SELECT COUNT(*) AS count FROM reactions`)).toBe(
      1,
    );
    expect(bea.events).toContainEqual({ payload: { id: hers.id }, type: "message.deleted" });
    expect(bea.events.filter((event) => event.type === "reaction.changed").at(-1)).toEqual({
      payload: { messageId: theirs.id, reactions: { "🎲": ["8"] }, reactors: { "8": "Person 8" } },
      type: "reaction.changed",
    });
    await expect(ada.closed).resolves.toBe(4403);
    await expect(feed.closed).resolves.toBe(4403);

    const sphere = await getAgentByName(workerEnv.ParleySphereAgent, "81");
    expect(
      await count(
        sphere,
        (agent) => agent.sql`SELECT
          (SELECT COUNT(*) FROM read_positions WHERE user_id = '7') +
          (SELECT COUNT(*) FROM admissions WHERE user_id = '7') AS count`,
      ),
    ).toBe(0);

    const conversation = await getAgentByName(workerEnv.ParleyConversationAgent, "951");
    expect((await beaTalks.call<Result<Message[]>>("loadBefore", {})).value).toEqual([
      expect.objectContaining({ body: "Anyone up for a game?", id: kept.id }),
    ]);
    expect(
      await count(conversation, (agent) => agent.sql`SELECT COUNT(*) AS count FROM members`),
    ).toBe(1);
    await expect(adaTalks.closed).resolves.toBe(4404);
    await expect.poll(() => mentionsFor(beaInbox)).toBe(0);
    expect(
      await count(
        adaInbox,
        (inbox) => inbox.sql`SELECT
          (SELECT COUNT(*) FROM room_activity) + (SELECT COUNT(*) FROM unread_mentions) AS count`,
      ),
    ).toBe(0);
    for (const socket of [bea, beaTalks]) socket.socket.close();
  }, 20_000);

  it("reaches a room the person only opened, where nobody has written", async () => {
    const quiet = await getAgentByName(workerEnv.ParleySessionAgent, "82:101");
    const moderator = await open("parley-session-agent/82:101", await manager("6", "82"));
    const ada = await open("parley-session-agent/82:101", await pass("7", "82"));
    await moderator.call("muteUser", { durationMs: null, userId: "7" });
    const restrictions = () =>
      count(quiet, (agent) => agent.sql`SELECT COUNT(*) AS count FROM restrictions`);
    expect(await restrictions()).toBe(1);

    expect((await erase({ conversations: [], spheres: ["82"], sub: "7" })).status).toBe(204);

    expect(await restrictions()).toBe(0);
    await expect(ada.closed).resolves.toBe(4403);
    moderator.socket.close();
  }, 20_000);

  it("runs again, and for someone the chat never saw, as a no-op", async () => {
    const claims = { conversations: ["952"], spheres: ["83"], sub: "70" };

    expect((await erase(claims)).status).toBe(204);
    expect((await erase(claims)).status).toBe(204);
  });

  it("refuses a token that is not an erasure, and a body without one", async () => {
    const claims = { conversations: [], spheres: ["81"], sub: "8" };

    expect((await postRaw({ token: "not-a-token" })).status).toBe(401);
    expect((await erase(claims, "parley-revocation")).status).toBe(401);
    expect((await erase(claims, "parley")).status).toBe(401);
    for (const bad of [
      { ...claims, sub: "*" },
      { ...claims, spheres: "81" },
      { ...claims, spheres: [81] },
      { ...claims, conversations: ["x"] },
      { spheres: ["81"], sub: "8" },
    ]) {
      expect((await erase(bad)).status).toBe(401);
    }
    expect((await postRaw({})).status).toBe(400);
  });
});
