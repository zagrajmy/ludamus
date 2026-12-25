import type { Connection } from "agents";

import type { ParleyInboxAgent } from "./inbox-agent";
import type { Env } from "./room-agent";

import { capabilityCookie, fromCookie } from "./auth";
import {
  PASS_EXPIRED,
  PASS_REVOKED,
  type Capability,
  type ConnectionState,
  type Revocation,
  type ServerEvent,
  type SocketPass,
} from "./protocol";

type Sockets = Iterable<Connection<ConnectionState>>;

function expired(capability: SocketPass): boolean {
  return capability.exp * 1_000 <= Date.now();
}

export function revokes(
  revocation: Pick<Revocation, "revokedBefore" | "sub">,
  capability: Pick<Capability, "sub" | "iat">,
): boolean {
  return (
    (revocation.sub === "*" || revocation.sub === capability.sub) &&
    capability.iat < revocation.revokedBefore
  );
}

export function sendWhere(
  sockets: Sockets,
  event: ServerEvent,
  include: (capability: SocketPass) => boolean = () => true,
): void {
  const message = JSON.stringify(event);
  for (const connection of sockets) {
    const state = connection.state;
    if (!state?.admitted) continue;
    if (expired(state.capability)) connection.close(PASS_EXPIRED, "Pass expired");
    else if (include(state.capability)) connection.send(message);
  }
}

export function closeRevokedIn(
  sockets: Sockets,
  revocation: Pick<Revocation, "revokedBefore" | "sub">,
): void {
  for (const connection of sockets) {
    const capability = connection.state?.capability;
    if (capability !== undefined && revokes(revocation, capability)) {
      connection.close(PASS_REVOKED, "Access revoked");
    }
  }
}

// SAFETY: thrown from onConnect, a refusal closes the socket as a server
// error, which the browser redials with the same pass. A pass close sends it
// for a new one instead: none, one that no longer verifies, or one older than
// this person's way into the room.
export async function admittedPass({
  connection,
  env,
  local,
  reaches,
  request,
}: {
  connection: Connection<ConnectionState>;
  env: Env;
  local?: ParleyInboxAgent;
  reaches: (capability: Capability) => boolean;
  request: Request;
}): Promise<Capability | null> {
  const refuse = (code: number, reason: string) => {
    console.warn(`parley socket refused: ${reason}`);
    connection.close(code, reason);
    return null;
  };
  const token = capabilityCookie(request);
  if (token === null) return refuse(PASS_EXPIRED, "Pass missing");
  const capability = await fromCookie(token, env, local).catch(() => null);
  if (capability === null) return refuse(PASS_EXPIRED, "Pass invalid");
  if (!reaches(capability)) return refuse(PASS_REVOKED, "Pass does not reach this room");
  return capability;
}
