import { useState } from "react";

import type { Crop } from "../cover-designer/designer";
import type { Locale } from "../generated/Locale";

type Designer = typeof import("../cover-designer/designer");

let loading: Promise<Designer> | undefined;

/** Starts the download once; a failed one is forgotten, so the next try starts over. */
const load = (): Promise<Designer> => {
  loading ??= import("../cover-designer/designer").catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
};

/**
 * Django's `components/cover-designer-link.html` with `src/cover-designer.ts`: the quiet link at
 * the end of a cover field's hint. The designer (most of a megabyte with its GPU code) downloads
 * when the pointer or focus reaches the link, and opens on the click.
 */
export function CoverDesignerLink({
  inputId,
  locale,
  designsUrl,
  crop = "top-and-bottom",
  t,
}: {
  inputId: string;
  locale: Locale;
  designsUrl?: string;
  crop?: Crop;
  t: (msgid: string) => string;
}) {
  const [failed, setFailed] = useState(false);
  const warm = () => void load().catch(() => null);
  const open = () => {
    setFailed(false);
    load().then(
      (designer) => designer.open({ inputId, locale, designsUrl, crop }),
      (error: unknown) => {
        console.error("cover designer: did not load", error);
        setFailed(true);
      },
    );
  };
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onPointerOver={warm}
        onFocus={warm}
        onClick={open}
        className="inline font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {t("Design a cover")}
      </button>
      {failed && (
        <span role="alert" className="mt-1 block text-sm text-danger">
          {t("The cover designer did not load. Check your connection and try again.")}
        </span>
      )}
    </>
  );
}
