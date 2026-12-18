// Writes resources/js/cover-designer/dialog.{en,pl}.html: the cover designer's dialog as
// Django renders it. The designer (src/ludamus/client/src/cover-designer) is imported as it
// is and reads its controls from this markup, so the markup is Django's own:
// components/cover-designer.html through `render_cover_designer`, with the file input's id
// and the designs URL left as placeholders the page fills in.
//
// Run with Django's environment loaded, e.g.
//   set -a; . ../.env.e2e; set +a; node scripts/cover-designer-markup.mjs
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const repository = path.resolve(root, "..");
const render = `
import json, os, sys
sys.path.insert(0, "src")
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "ludamus.edges.settings")
import django
django.setup()
from django.utils import translation
from ludamus.gates.web.django.templatetags.tessera.cover_designer import render_cover_designer
class Designs:
    url = "__DESIGNS_URL__"
    field = "cover_design"
    images_field = "cover_design_assets"
out = {}
for language in ("en", "pl"):
    with translation.override(language):
        out[language] = str(render_cover_designer("__ID__", designs=Designs(), crop="top-and-bottom"))
print(json.dumps(out))
`;
function withoutLoaders(html) {
  let current = html;
  let previous;
  do {
    previous = current;
    current = current.replaceAll(/<\/?(script|link)\b[^>]*>/gi, "");
  } while (current !== previous);
  return current;
}
const python = path.join(repository, ".venv", "bin", "python");
const rendered = JSON.parse(
  execFileSync(python, ["-c", render], { cwd: repository, encoding: "utf-8" }),
);
for (const [language, html] of Object.entries(rendered)) {
  const start = html.indexOf("<dialog");
  const end = html.indexOf("</dialog>") + "</dialog>".length;
  const markup = withoutLoaders(html.slice(start, end)).replaceAll(/\n\s*\n/g, "\n");
  writeFileSync(
    path.join(root, "resources/js/cover-designer", `dialog.${language}.html`),
    `${markup}\n`,
  );
}
