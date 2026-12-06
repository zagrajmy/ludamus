import { Effect } from "effect";

const program = Effect.gen(function* answer() {
  const half = yield* Effect.succeed(21);

  return half * 2;
});

process.stdout.write(`${Effect.runSync(program)}\n`);
