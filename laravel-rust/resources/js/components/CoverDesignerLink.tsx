import { router } from "@inertiajs/react";
import { useEffect, useRef, useState } from "react";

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
  // Django reloads the page after a save, so the next opening mounts a fresh designer that
  // lists the design just kept; an Inertia visit keeps the page, so the stale dialog goes.
  // A click while the page's save is still in flight waits for it, as Django's reload would.
  const settled = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    let finished = () => {};
    const stops = [
      router.on("start", () => {
        settled.current = new Promise((done) => {
          finished = done;
        });
      }),
      router.on("success", () => {
        document.getElementById(`cover-designer-${inputId}`)?.remove();
      }),
      router.on("finish", () => finished()),
    ];
    return () => {
      for (const stop of stops) stop();
      finished();
    };
  }, [inputId]);
  const warm = () => void load().catch(() => null);
  const open = () => {
    setFailed(false);
    Promise.all([load(), settled.current]).then(
      ([designer]) => designer.open({ inputId, locale, designsUrl, crop }),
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
