import { Option, Predicate, Schema } from "effect";
import type * as Server from "foldkit/experimental/server";

import type { Flags } from "../client/model.js";
import { aboutDescription } from "../features/about/view.js";
import { landingDescription } from "../features/landing/view.js";
import { defaultDescription } from "../features/shell/title.js";
import { translator } from "../ui/i18n.js";
import type { Translator } from "../ui/i18n.js";
import { themeInitScript } from "../ui/theme-switcher.js";
import { themeColors } from "../ui/theme.js";

const ShellHead = Schema.Struct({ shellHead: Schema.String });

export const escapeAttribute = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

const descriptionOf = (flags: Flags, i18n: Translator) => {
  if (Predicate.isTagged(flags.page, "About")) {
    return aboutDescription(i18n);
  }

  if (Predicate.isTagged(flags.page, "Landing")) {
    return landingDescription(i18n);
  }

  if (
    Predicate.isTagged(flags.page, "EventPage") &&
    flags.page.flags.linkPreview.description !== ""
  ) {
    return flags.page.flags.linkPreview.description;
  }

  return defaultDescription({
    isRootSphere: flags.shell.isRootSphere,
    sphereName: flags.shell.sphere.name,
    translator: i18n,
  });
};

export const shellHead = (options: {
  readonly flags: Flags;
  readonly title: string;
}) => {
  const { flags, title } = options;
  const i18n = translator(flags.shell.locale);
  const description = escapeAttribute(descriptionOf(flags, i18n));
  const { origin } = new URL(flags.shell.requestUrl);
  const image = escapeAttribute(`${origin}/static/og-image.jpg`);

  const previewTitle =
    Predicate.isTagged(flags.page, "EventPage") &&
    flags.page.flags.linkPreview.title !== ""
      ? flags.page.flags.linkPreview.title
      : title;

  const escapedTitle = escapeAttribute(previewTitle);

  const robots =
    Predicate.isTagged(flags.page, "EventPage") &&
    flags.page.flags.hero.isUnlisted
      ? ['<meta name="robots" content="noindex">']
      : [];

  return [
    `<meta name="description" content="${description}">`,
    '<meta property="og:type" content="website">',
    `<meta property="og:url" content="${escapeAttribute(flags.shell.requestUrl)}">`,
    `<meta property="og:site_name" content="${escapeAttribute(flags.shell.sphere.name)}">`,
    `<meta property="og:title" content="${escapedTitle}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:image" content="${image}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${escapedTitle}">`,
    `<meta name="twitter:description" content="${description}">`,
    `<meta name="twitter:image" content="${image}">`,
    '<link rel="icon" type="image/svg+xml" href="/static/favicon-dev.svg">',
    '<link rel="alternate icon" type="image/x-icon" href="/static/favicon.ico">',
    `<meta name="theme-color" content="${themeColors.light}">`,
    `<script>${themeInitScript}</script>`,
    ...robots,
  ].join("\n");
};

export const withShellHead = (
  application: Server.RenderedApplication,
  flags: Flags
) => ({
  ...application,
  shellHead: shellHead({ flags, title: application.title }),
});

export const escapeText = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#13;");

const voidElement = (tag: string, attributes: string) =>
  `<${tag} ${attributes} />`;

export const renderDocument: Server.DocumentRenderer = (
  application,
  assets
) => {
  const lang = escapeAttribute(application.lang ?? "pl");

  const dir =
    application.dir === undefined
      ? ""
      : ` dir="${escapeAttribute(application.dir)}"`;

  const head = Option.match(
    Schema.decodeUnknownOption(ShellHead)(application),
    { onNone: () => "", onSome: (decoded) => decoded.shellHead }
  );

  return [
    "<!doctype html>",
    `<html lang="${lang}"${dir}>`,
    `<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeText(application.title)}</title>`,
    application.canonical === undefined
      ? ""
      : voidElement(
          "link",
          `rel="canonical" href="${escapeAttribute(application.canonical)}"`
        ),
    application.ogUrl === undefined
      ? ""
      : voidElement(
          "meta",
          `property="og:url" content="${escapeAttribute(application.ogUrl)}"`
        ),
    head,
    ...assets.modulePreloads.map(
      (href) =>
        `<link rel="modulepreload" crossorigin href="${escapeAttribute(href)}">`
    ),
    ...assets.stylesheets.map(
      (href) =>
        `<link rel="stylesheet" crossorigin href="${escapeAttribute(href)}">`
    ),
    `</head><body>${application.html}`,
    `<script type="module" crossorigin src="${escapeAttribute(assets.entryScript)}"></script>`,
    "</body></html>",
  ].join("\n");
};
