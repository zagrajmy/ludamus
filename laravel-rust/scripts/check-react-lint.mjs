import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const cwd = mkdtempSync("scripts/lint-fixtures-");
const dir = "resources/js";
try {
  writeFileSync(join(cwd, "policy.ts"), 'export { default } from "../../oxlint.policy.ts";');
  mkdirSync(join(cwd, dir, "tessera"), { recursive: true });
  writeFileSync(join(cwd, dir, "tessera/Button.tsx"), "<button />");
  const cases = [
    ['<div className="md:hover:transition-all" />', "better-tailwindcss(no-restricted-classes)"],
    ['<div className="transition-colors" />'],
    ["<button />", "tessera-controls"],
    ["<input />", "tessera-controls"],
    ["<textarea />", "tessera-controls"],
    ["<select />", "tessera-controls"],
    ["<dialog />", "tessera-controls"],
    ['<Pressable className={active ? "icon-btn" : ""} />', "tessera-controls"],
    ["// tessera-lint: native — short\nexport const box = <input />;", "tessera-controls"],
    ["// tessera-lint: native — one-off CSS state\nexport const radio = <input />;"],
    ["// tessera-lint: native — unused marker\nexport const label = <span />;", "tessera-controls"],
    [
      'import {Button as Press} from "@ui-sdk/react/button"; const css = "btn-primary"; export const b = <Press className={cx(active && css)} />;',
      "tessera-controls",
    ],
    ['<Pressable className="flex" />'],
    ["<div>{person.email && <span data-ph-mask>{person.email}</span>}</div>"],
    ["<span>{person.email}</span>", "replay-mask"],
    ["<div data-ph-mask><span>{person.email}</span></div>"],
    ["<div data-ph-mask><Card title={<span>{person.email}</span>} /></div>", "replay-mask"],
    ["<Card email={person.email} />"],
    ["<div data-ph-block><>{managerName}</></div>"],
    ["<div data-ph-no-capture>{contactEmail}</div>"],
    ["<>{person.internalComment}</>", "replay-mask"],
    ["<div>{ok && <span data-ph-public>{host.fullName}</span>}</div>"],
    ['<span>{t("welcome", { userName })}</span>', "replay-mask"],
  ];
  writeFileSync(join(cwd, dir, "tessera/Label.tsx"), "<label>{userName}</label>");
  const expected = ["resources/js/tessera/Label.tsx:ludamus(replay-mask)"];
  for (const [index, [content, rule]] of cases.entries()) {
    const file = join(dir, `case${index}.tsx`);
    writeFileSync(join(cwd, file), content);
    if (rule) expected.push(`${file}:${rule.includes("(") ? rule : `ludamus(${rule})`}`);
  }
  const result = spawnSync("oxlint", ["-c", "policy.ts", "-f", "json", dir], {
    cwd,
    encoding: "utf8",
  });
  assert.equal(result.status, 1, result.stderr || result.stdout);
  const { diagnostics } = JSON.parse(result.stdout);
  assert.deepEqual(
    diagnostics.map(({ filename, code }) => `${filename}:${code}`).sort(),
    expected.sort(),
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
