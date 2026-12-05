import { describe, expect, it } from "@effect/vitest";
import * as Server from "foldkit/experimental/server";

import { renderDocument } from "../src/server/document.js";

const assets: Server.DocumentAssets = {
  entryScript: "/assets/main-abc.js",
  modulePreloads: ["/assets/chunk-1.js", "/assets/chunk-2.js"],
  stylesheets: ["/assets/app-abc.css"],
};

const root =
  '<div data-foldkit-app="app" data-foldkit-build="build"><main><h1>Kraków &amp; okolice</h1><p>Tom &lt;3</p></main></div><script type="application/json" data-foldkit-flags="app">{"a":"\\u003c/script>"}</script>';

const shellHead =
  '<meta name="description" content="Gry &amp; konwenty">\n<script>(function(){})();</script>';

const foldkitDocument = (
  application: Server.RenderedApplication & { readonly shellHead?: string }
) =>
  Server.renderDocument(application, assets, {
    head: application.shellHead ?? "",
    lang: application.lang ?? "pl",
  });

describe("renderDocument", () => {
  it.each([
    { html: root, title: "Zagrajmy • konwenty & <wydarzenia>" },
    { html: root, lang: "en", shellHead, title: "About" },
    { dir: "rtl" as const, html: root, lang: "ar", title: "x" },
    {
      canonical: "http://localhost:8000/event/a/?x=1&y=2",
      html: root,
      ogUrl: "http://localhost:8000/event/a/",
      shellHead,
      title: 'Event "quoted"',
    },
  ])(
    "assembles the same document Foldkit's injector produces for $title",
    (application) => {
      expect(renderDocument(application, assets)).toBe(
        foldkitDocument(application)
      );
    }
  );
});
