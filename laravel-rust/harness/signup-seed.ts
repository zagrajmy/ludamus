import { spawnSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { inflateSync } from "node:zlib";

import { harnessPaths } from "./paths.ts";

// The seed and browser jobs can queue more than an hour apart. Start the four pending
// signups on the restored copy, preserving the original identity, token and redirect.
export const refreshSignupSeed = (secret: string, postgres: string | undefined) => {
  const key = createHash("sha256")
    .update("django.contrib.sessions.SessionStoresigner" + secret)
    .digest();
  const sign = (message: string) => createHmac("sha256", key).update(message).digest("base64url");
  // The server is already running and may briefly hold the restored database's write lock.
  const sqlite = postgres ? undefined : new DatabaseSync(harnessPaths.database, { timeout: 5000 });
  // psql is already used to restore the Postgres fixture. Pass values as quoted variables.
  const query = (input: string, ...args: string[]) => {
    const result = spawnSync("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1", ...args, postgres ?? ""], {
      input,
      encoding: "utf8",
    });
    if (result.status !== 0) throw new Error(result.error?.message ?? result.stderr);
    return result.stdout.trim();
  };

  try {
    for (const scenario of ["teen", "older", "child", "cross-sphere"]) {
      const file = path.join(harnessPaths.e2e, `.auth-state-age-${scenario}.json`);
      const state: { cookies: { name: string; value: string }[] } = JSON.parse(
        readFileSync(file, "utf8"),
      );
      const id = state.cookies.find((cookie) => cookie.name === "sessionid")?.value;
      if (!id) throw new Error(`Missing session cookie for ${scenario}`);

      const select = "SELECT session_data FROM django_session WHERE session_key = ";
      const data = sqlite
        ? sqlite.prepare(select + "?").get(id)?.session_data
        : query(select + ":'id';", "-v", `id=${id}`);
      if (typeof data !== "string") throw new Error(`Missing signup seed for ${scenario}`);

      // Django's TimestampSigner covers the payload and its base62 stamp. Only the
      // started_at inside the JSON determines the age of a pending signup.
      const [encoded, stamp, signature] = data.split(":");
      if (sign(`${encoded}:${stamp}`) !== signature)
        throw new Error(`Invalid signup seed for ${scenario}`);
      const bytes = Buffer.from(encoded.replace(/^\./u, ""), "base64url");
      const payload = JSON.parse((encoded.startsWith(".") ? inflateSync(bytes) : bytes).toString());
      const pending = payload.pending_signup;
      const subject = pending?.authentication?.identity?.provider_user_id;
      if (subject !== `e2e-age-${scenario}` || !pending.started_at) {
        throw new Error(`Expected pending signup for ${scenario}`);
      }
      pending.started_at = new Date().toISOString();
      const message = Buffer.from(JSON.stringify(payload)).toString("base64url") + ":" + stamp;
      const updated = `${message}:${sign(message)}`;

      if (sqlite) {
        sqlite
          .prepare("UPDATE django_session SET session_data = ? WHERE session_key = ?")
          .run(updated, id);
      } else {
        query(
          "UPDATE django_session SET session_data = :'data' WHERE session_key = :'id';",
          "-v",
          `data=${updated}`,
          "-v",
          `id=${id}`,
        );
      }
    }
  } finally {
    sqlite?.close();
  }
};
