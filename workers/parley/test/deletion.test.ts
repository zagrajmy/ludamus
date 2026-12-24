import { describe, expect, it } from "vitest";

import { LOOKUP_AUDIENCE, MEMBERSHIP_AUDIENCE, ROOM_DELETION_AUDIENCE } from "../src/auth";
import { eventGrant, now, open, pass, post } from "./support";

type Result = { ok: boolean; value?: { id: number } };
type Activity = { ok: boolean; value: Record<string, unknown> };

const deleteRooms = (rooms: unknown, audience = ROOM_DELETION_AUDIENCE) =>
  post("/rooms/delete", { rooms }, audience);

const lookup = (room: string, message: number) =>
  post("/messages", { message, room }, LOOKUP_AUDIENCE);

describe("a room deleted for good", () => {
  it("loses its messages and its place in the sphere's feed, and spares its sibling", async () => {
    const member = await pass("7", "61", now(), {
      events: { "61:9": eventGrant({ "101": true, "102": true }, { chat: true }) },
    });
    const doomed = await open("parley-session-agent/61:101", member);
    const sibling = await open("parley-session-agent/61:102", member);
    const said = await doomed.call<Result>("sendMessage", {
      body: "Soon gone",
      nonce: crypto.randomUUID(),
    });
    const kept = await sibling.call<Result>("sendMessage", {
      body: "Still here",
      nonce: crypto.randomUUID(),
    });

    const response = await deleteRooms(["session:61:101"]);

    expect(response.status).toBe(204);
    await expect(doomed.closed).resolves.toBe(4403);
    expect((await lookup("session:61:101", said.value!.id)).status).toBe(404);
    expect((await lookup("session:61:102", kept.value!.id)).status).toBe(200);
    const feed = await open("parley-sphere-agent/61", member);
    const activity = await feed.call<Activity>("getActivity");
    expect(Object.keys(activity.value)).toEqual(["session:61:102"]);
    expect((await deleteRooms(["session:61:101"])).status).toBe(204);
    sibling.socket.close();
    feed.socket.close();
  }, 20_000);

  it("takes a conversation's member list and its members' unread flags with it", async () => {
    const conversation = "961";
    const members = [
      { state: "active", user: "7", writable: true },
      { state: "active", user: "8", writable: true },
    ];
    await post(
      "/conversations",
      { conversation, iat: now(), kind: "group", members },
      MEMBERSHIP_AUDIENCE,
    );
    const author = await open(
      `parley-conversation-agent/${conversation}`,
      await pass("7", "3", now(), { direct: true }),
    );
    const said = await author.call<Result>("sendMessage", {
      body: "Soon gone",
      nonce: crypto.randomUUID(),
    });

    expect((await deleteRooms([`conversation:${conversation}`])).status).toBe(204);

    await expect(author.closed).resolves.toBe(4404);
    expect((await lookup(`conversation:${conversation}`, said.value!.id)).status).toBe(404);
    const again = await open(
      `parley-conversation-agent/${conversation}`,
      await pass("8", "3", now(), { direct: true }),
    );
    await expect(again.closed).resolves.toBe(4404);
    const inbox = await open("parley-inbox-agent/8", await pass("8", "3", now(), { direct: true }));
    const activity = await inbox.call<Activity>("getActivity");
    expect(Object.keys(activity.value)).toEqual([]);
    inbox.socket.close();
  }, 20_000);

  it("is refused for a token signed for anything else, and for a room it cannot name", async () => {
    expect((await deleteRooms(["session:61:102"], LOOKUP_AUDIENCE)).status).toBe(401);
    expect((await deleteRooms([])).status).toBe(401);
    expect((await deleteRooms(["party:3"])).status).toBe(400);
  });
});
