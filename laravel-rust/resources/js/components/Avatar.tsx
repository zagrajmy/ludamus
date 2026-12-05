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

/** Django's avatar partial: initials on a colour picked from the name, the picture over them. */
export function Avatar({
  name,
  url,
  size = "size-8",
}: {
  name: string;
  url: string | null;
  size?: string;
}) {
  if (name === "" && url === null) {
    return null;
  }
  const [background, text] = palette(name);
  return (
    <div className={`${size} shrink-0 relative`} role="img" aria-label={name}>
      <div className="absolute inset-0 border border-white/80 dark:border-neutral-900 rounded-full overflow-hidden">
        <div
          className={`absolute inset-0 ${background} flex items-center justify-center`}
          aria-hidden="true"
        >
          <span className={`text-xs font-semibold ${text}`}>
            {[...name].slice(0, 2).join("").toUpperCase()}
          </span>
        </div>
        {url !== null && (
          <img
            src={url}
            alt=""
            width={32}
            height={32}
            className="absolute inset-0 h-full w-full object-cover"
            loading="lazy"
          />
        )}
      </div>
    </div>
  );
}
