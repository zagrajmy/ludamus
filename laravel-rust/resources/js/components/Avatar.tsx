import { useEffect, useRef, useState } from "react";

import { useT } from "../i18n";
import { Icon } from "./Icon";
import { exclamationTriangleMini } from "./icons";

const palette = (name: string) => {
  const length = [...name].length;
  if (length % 4 === 0) {
    return ["bg-coral-400", "text-neutral-900"];
  }
  if (length % 3 === 0) {
    return ["bg-teal-400", "text-neutral-900"];
  }
  if (length % 2 === 0) {
    return ["bg-teal-500", "text-neutral-900"];
  }
  return ["bg-warm-400 dark:bg-warm-800", "text-neutral-900 dark:text-neutral-50"];
};

/**
 * Django's avatar partial: initials on a colour picked from the name, the picture over them.
 * `flagged` is Django's `danger_ring`: a red ring and a warning badge, named in the label.
 */
export function Avatar({
  name,
  url,
  size = "size-8",
  flagged = false,
}: {
  name: string;
  url: string | null;
  size?: string;
  flagged?: boolean;
}) {
  const { t } = useT();
  const [background, text] = palette(name);
  const image = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);
  const fail = () => {
    // NOTE: no URL: it names the user at their avatar host.
    console.warn("Avatar image failed to load; falling back to the initials placeholder");
    setFailed(true);
  };
  // NOTE: a server-rendered image can fail before hydration attaches onError.
  useEffect(() => {
    const element = image.current;
    if (element !== null && element.complete && element.naturalWidth === 0) {
      fail();
    }
  }, [url]);
  // NOTE: a flagged avatar still renders: the warning badge must never be what goes missing.
  if (name === "" && url === null && !flagged) {
    return null;
  }
  const label = flagged ? t("%(name_value)s (flagged)").replace("%(name_value)s", name) : name;
  // NOTE: data-ph-block, because session replay records the name in aria-label verbatim.
  return (
    <div className={`${size} shrink-0 relative`} role="img" data-ph-block="" aria-label={label}>
      <div
        className={`absolute inset-0 border border-white/80 dark:border-neutral-900 ${flagged ? "ring-2 ring-danger " : ""}rounded-full overflow-hidden`}
      >
        <div
          className={`absolute inset-0 ${background} flex items-center justify-center`}
          aria-hidden="true"
        >
          <span className={`text-xs font-semibold ${text}`} data-ph-mask="">
            {[...name].slice(0, 2).join("").toUpperCase()}
          </span>
        </div>
        {url !== null && !failed && (
          <img
            ref={image}
            onError={fail}
            src={url}
            alt=""
            width={32}
            height={32}
            className="absolute inset-0 h-full w-full object-cover"
            loading="lazy"
          />
        )}
      </div>
      {flagged && (
        <span
          className="absolute -bottom-[5px] -right-[5px] z-10 rounded-full bg-danger p-0.5 ring-2 ring-white dark:ring-neutral-900"
          aria-hidden="true"
        >
          <Icon icon={exclamationTriangleMini} className="size-2.5 text-white" />
        </span>
      )}
    </div>
  );
}
