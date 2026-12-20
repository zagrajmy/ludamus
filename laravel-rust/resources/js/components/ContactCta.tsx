import { useState } from "react";

import { useT } from "../i18n";
import { Pressable } from "../tessera/Button";
import { Icon } from "./Icon";
import { clipboardOutline } from "./icons";

/** The "write to us" buttons from Django's `components/contact_cta.html`, with a working copy button. */
export function ContactCta({
  email,
  className = "",
  noteClassName = "",
}: {
  email: string;
  className?: string;
  noteClassName?: string;
}) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(email).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };
  return (
    <>
      <div className={`flex flex-wrap items-stretch gap-3 ${className}`}>
        <a
          className="btn btn-primary max-sm:grow max-sm:min-h-12"
          href={`mailto:${email}?subject=${t("My event in Zagrajmy")}`}
        >
          <span className="max-sm:hidden">{t("Run your event with Zagrajmy")}</span>
          <span className="sm:hidden">{t("Run your event")}</span>
        </a>{" "}
        <Pressable
          onClick={copy}
          className="btn btn-secondary text-sm w-full w-auto! max-sm:grow max-sm:min-h-12 relative"
        >
          <code className="text-[0.9375rem] text-box-trim-both">{email}</code>
          <Icon icon={clipboardOutline} className="size-4 opacity-60" />
          <span className="sr-only">{t("Copy the address")}</span>
          <span
            role="status"
            aria-live="polite"
            data-show={copied ? "" : undefined}
            className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md bg-bg-secondary px-2 py-1 text-xs font-medium tracking-[0.01em] text-foreground shadow-(--shadow-card) ring-1 ring-border origin-bottom opacity-0 scale-90 translate-y-0.5 transition duration-150 ease-out data-[show]:opacity-100 data-[show]:scale-100 data-[show]:translate-y-0 data-[show]:duration-300 data-[show]:ease-spring-a-bit"
          >
            {copied ? t("Copied!") : ""}
          </span>
        </Pressable>
      </div>
      <p className={`mt-4 text-[0.95rem] text-foreground-muted ${noteClassName}`}>
        <svg
          className="inline-block align-[-0.2em] mr-1"
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M8 1.5 13.5 4v4c0 3.2-2.3 5.7-5.5 6.5C4.8 13.7 2.5 11.2 2.5 8V4L8 1.5Z"
            stroke="#2dd4b3"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="m5.8 8 1.6 1.6 2.8-3"
            stroke="#2dd4b3"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>{" "}
        {t("We reply with a concrete plan for your event, and asking commits you to nothing.")}
      </p>
    </>
  );
}
