import type { ReactNode } from "react";

import { LogoLockup, LogoMark } from "../components/Brand";
import { arrowDownTrayOutline } from "../components/icons";
import { translator, useT } from "../i18n";
import { Shell, type ShellProps, HEADER_TITLE } from "../layouts/Shell";
import { Button } from "../tessera/Button";

const TILE = "relative bg-background pt-12 px-8 pb-8";
const KNOCKOUT = "[--brand-knockout:var(--color-background)]";
const NOTES = "text-sm text-foreground-secondary list-disc pl-5 space-y-1 max-w-prose";

function Tag({ children }: { children: ReactNode }) {
  return <code className="absolute top-3 left-3 text-xs text-foreground-muted">{children}</code>;
}

function Swatch({ fill, label }: { fill: string; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`size-8 rounded-md ${fill} border border-border`} />
      <code className="text-xs text-foreground-muted">{label}</code>
    </div>
  );
}

function Notes({ items }: { items: string[] }) {
  return (
    <ul className={NOTES}>
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

function Logos() {
  const { t } = useT();
  return (
    <>
      <div
        className={`${TILE} sm:col-span-2 min-h-48 flex items-center justify-center ${KNOCKOUT}`}
      >
        <Tag>brand/logo-lockup.html</Tag>
        <div className="absolute top-3 right-3">
          <Button
            href="/static/brand/zagrajmy-logo-pack.zip"
            variant="secondary"
            size="sm"
            icon={arrowDownTrayOutline}
          >
            {t("Download logos")}
          </Button>
        </div>
        <div className="w-full max-w-md text-foreground" data-brand-hover="tuck-in">
          <LogoLockup className="w-full" />
        </div>
      </div>
      <div className={`${TILE} min-h-48 flex items-center justify-center ${KNOCKOUT}`}>
        <Tag>mono</Tag>
        <div className="w-full max-w-sm text-foreground" data-brand-hover="tuck-in">
          <LogoLockup className="w-full" mono />
        </div>
      </div>
      <div className={`${TILE} min-h-48 flex items-center justify-center ${KNOCKOUT}`}>
        <Tag>brand/logo-mark.html</Tag>
        <div className="text-foreground" data-brand-hover="tuck-in">
          <LogoMark className="size-24" />
        </div>
      </div>
    </>
  );
}

function Rules() {
  const { t } = useT();
  return (
    <>
      <div className={`${TILE} sm:col-span-2 flex flex-col gap-4`}>
        <Tag>color</Tag>
        <div className="flex flex-wrap gap-4">
          <Swatch fill="bg-coral-500" label="coral · #f85a3c" />
          <Swatch fill="bg-warm-900" label="ink · #252220" />
          <Swatch fill="bg-warm-50" label="paper · #fdfcfb" />
        </div>
        <Notes
          items={[
            t(
              "Coral marks the tabletop and small accents. It is never a surface: the logo does not appear on or as a full-coral field, so overlap with other orange brands is not a concern.",
            ),
            t(
              "Seats and wordmark inherit the text color; use the mono variant on coral-adjacent or busy grounds.",
            ),
            t("One ink plus coral, at most. No gradients, no outlines, no shadows."),
          ]}
        />
      </div>
      <div className={`${TILE} flex flex-col gap-3`}>
        <Tag>usage</Tag>
        <Notes
          items={[
            t(
              "Use the full lockup where the platform speaks: the navbar, sign-in, e-mails, social cards.",
            ),
            t(
              "Use the bare mark where space is tight or the name is already on screen: favicons, avatars, badges.",
            ),
            t("The logo signs the platform. Events and spheres speak under their own names."),
            t(
              "Keep one chair of clear space around the mark, and never render it below 16 px or the lockup below 120 px wide.",
            ),
          ]}
        />
      </div>
      <div className={`${TILE} flex flex-col gap-3`}>
        <Tag>don'ts</Tag>
        <Notes
          items={[
            t("Do not recolor. Coral, ink, and mono are the whole palette."),
            t("Do not stretch, rotate, or crop the mark."),
            t("Do not add shadows, gradients, or outlines."),
            t("Do not redraw the mark or set the wordmark in another font. Copy the templates."),
            t("Do not place the logo on busy grounds. Switch to mono or calm the background."),
            t("Do not build the logo into another logo, product name, or event brand."),
          ]}
        />
      </div>
    </>
  );
}

function Motion() {
  const { t } = useT();
  return (
    <div className={`${TILE} sm:col-span-2 flex flex-col gap-4 ${KNOCKOUT}`}>
      <Tag>motion</Tag>
      <div className="flex items-end gap-10">
        {["tuck-in", "d6"].map((hover) => (
          <div
            key={hover}
            className="flex flex-col items-center gap-2 text-foreground"
            data-brand-hover={hover}
          >
            <LogoMark className="size-20" />
            <code className="text-xs text-foreground-muted">{hover}</code>
          </div>
        ))}
      </div>
      <Notes
        items={[
          t(
            "tuck-in, where the seats slide flush into the tabletop, is the baseline hover. The navbar logo uses it.",
          ),
          t("d6 morphs the table into a die face. Reserve it for playful, rare moments."),
          t("These two are the entire motion vocabulary; do not invent new logo animations."),
        ]}
      />
      <p className="text-xs text-foreground-muted max-w-prose">
        {t("A case these rules do not cover? Ask before improvising.")}
      </p>
    </div>
  );
}

/** Django's `brand.html`: the logo, its colours, its rules and its two hovers. */
export default function Brand({ shell }: { shell: ShellProps }) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell} header={<h1 className={HEADER_TITLE}>{t("Logo & Brand Guidelines")}</h1>}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-border border border-border">
        <Logos />
        <Rules />
        <Motion />
      </div>
    </Shell>
  );
}
