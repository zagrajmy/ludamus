import { writeFileSync } from "node:fs";

export type PageRenderer = Readonly<{
  dispose: () => Promise<void>;
  render: () => Promise<string>;
}>;

const argOf = (name: string): string | undefined => {
  const at = process.argv.indexOf(`--${name}`);

  return at === -1 ? undefined : process.argv[at + 1];
};

export const requiredArg = (name: string): string => {
  const value = argOf(name);

  if (value === undefined) {
    throw new Error(`--${name} is required`);
  }

  return value;
};

const repeat = async (times: number, work: () => Promise<string>) => {
  if (times <= 0) {
    return;
  }

  await work();
  await repeat(times - 1, work);
};

export const benchRenders = async (renderer: PageRenderer) => {
  const html = await renderer.render();
  const out = argOf("out");

  if (out !== undefined) {
    writeFileSync(out, html);
  }

  const warmup = Number(argOf("warmup") ?? "0");
  const rounds = Number(argOf("rounds") ?? "0");

  await repeat(warmup, renderer.render);

  if (rounds > 0) {
    const started = performance.now();

    await repeat(rounds, renderer.render);

    const elapsed = performance.now() - started;

    process.stdout.write(
      `renders ${rounds} ms ${elapsed.toFixed(1)} per-render-ms ${(elapsed / rounds).toFixed(3)} renders-per-s ${((rounds * 1000) / elapsed).toFixed(1)} bytes ${html.length}\n`
    );
  }

  await renderer.dispose();
};
