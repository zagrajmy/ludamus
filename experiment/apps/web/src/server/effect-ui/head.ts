import { Predicate } from "effect";

import { panelTitle } from "../../client/effect-ui/pages/panel.js";
import type { ShellFlags } from "../../client/shell/flags.js";
import { defaultDescription, documentTitle } from "../../client/shell/title.js";
import type { PageTitle } from "../../client/shell/title.js";
import { translator } from "../../ui/i18n.js";
import { themeColors, themeInitScript } from "../../ui/theme.js";
import { EffectUiPage } from "./page.js";
import type { RenderedPage } from "./page.js";

export const escapeAttribute = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

export const escapeText = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#13;");

const sphereTitle = (name: string): PageTitle => ({
  name,
  sphereSuffix: true,
});

const contentTitles = {
  "privacy-policy": "Privacy Policy",
  "terms-of-service": "Terms of Service",
} as const;

export const titleOf = (page: RenderedPage, shell: ShellFlags) => {
  const { t } = translator(shell.locale);

  return documentTitle({
    isRootSphere: shell.isRootSphere,
    page: EffectUiPage.match(page, {
      ContentPage: ({ flags }) => sphereTitle(t(contentTitles[flags.slug])),
      EnrollPage: ({ flags }) =>
        sphereTitle(`${t("Enrollment")} • ${flags.form.title}`),
      EventPage: ({ flags }) => sphereTitle(flags.hero.name),
      OfferPage: ({ flags }) =>
        sphereTitle(`${t("Claim your spot")} • ${flags.offer.sessionTitle}`),
      Panel: ({ chrome, page: panelPage }) =>
        panelTitle({
          chrome,
          page: panelPage,
          sphereName: shell.sphere.name,
          t: translator(shell.locale),
        }),
      Landing: (): PageTitle => ({
        name: t("Zagrajmy • conventions and events"),
        sphereSuffix: false,
      }),
      NotFound: () => sphereTitle(`${t("Page Not Found")} • 404`),
      NotPorted: ({ flags }) => sphereTitle(flags.pageName),
      ProposalAccept: ({ flags }) =>
        sphereTitle(`${t("Accept Proposal")} • ${flags.title}`),
      Propose: () => sphereTitle(t("Propose Session")),
    }),
    sphereName: shell.sphere.name,
  });
};

const descriptionOf = (page: RenderedPage, shell: ShellFlags) => {
  const i18n = translator(shell.locale);

  if (Predicate.isTagged(page, "Landing")) {
    return i18n.t(
      "Zagrajmy runs your event programme: proposals, review, the schedule, the event page, enrollment with waiting lists, and print. Write to us: kontakt@zagrajmy.net"
    );
  }

  if (
    Predicate.isTagged(page, "EventPage") &&
    page.flags.linkPreview.description !== ""
  ) {
    return page.flags.linkPreview.description;
  }

  return defaultDescription({
    isRootSphere: shell.isRootSphere,
    sphereName: shell.sphere.name,
    translator: i18n,
  });
};

export const shellHead = (
  options: Readonly<{ page: RenderedPage; shell: ShellFlags; title: string }>
) => {
  const { page, shell, title } = options;
  const isEventPage = Predicate.isTagged(page, "EventPage");

  return headTags({
    description: descriptionOf(page, shell),
    image:
      isEventPage && page.flags.linkPreview.image !== ""
        ? page.flags.linkPreview.image
        : "/static/og-image.jpg",
    noindex: isEventPage && page.flags.hero.isUnlisted,
    previewTitle:
      isEventPage && page.flags.linkPreview.title !== ""
        ? page.flags.linkPreview.title
        : title,
    shell,
  });
};

export const headTags = (
  options: Readonly<{
    description: string;
    image: string;
    noindex: boolean;
    previewTitle: string;
    shell: ShellFlags;
  }>
) => {
  const { shell } = options;
  const description = escapeAttribute(options.description);
  const { origin } = new URL(shell.requestUrl);
  const image = escapeAttribute(`${origin}${options.image}`);
  const escapedTitle = escapeAttribute(options.previewTitle);

  return [
    `<meta name="description" content="${description}">`,
    '<meta property="og:type" content="website">',
    `<meta property="og:url" content="${escapeAttribute(shell.requestUrl)}">`,
    `<meta property="og:site_name" content="${escapeAttribute(shell.sphere.name)}">`,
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
    ...(options.noindex ? ['<meta name="robots" content="noindex">'] : []),
  ].join("\n");
};
