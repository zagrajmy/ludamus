import { type MouseEvent, useEffect, useRef, useState } from "react";

import { Icon } from "../components/Icon";
import { arrowUpTrayOutline, documentOutline, xMarkOutline } from "../components/icons";

const KIB = 1024;

const formatBytes = (bytes: number): string => {
  if (bytes < KIB) return `${bytes} B`;
  if (bytes < KIB * KIB) return `${(bytes / KIB).toFixed(1)} KB`;
  return `${(bytes / (KIB * KIB)).toFixed(1)} MB`;
};

/** What the form posts for a dropzone: a new file, a removal of the stored one, or neither. */
export type Picked = { file: File | null; clear: boolean };

type Props = {
  id: string;
  name: string;
  label: string;
  accept: string;
  initialUrl: string;
  initialName: string;
  error: string | undefined;
  /** Which way a cover is cut; draws the safe zone over the preview. */
  crop?: "top-and-bottom" | "edges" | "card";
  contain?: boolean;
  onPick: (picked: Picked) => void;
  t: (msgid: string) => string;
};

/** Django's `components/file-dropzone.html` with `dropzone.ts`: pick, preview, remove. */
export function Dropzone({
  id,
  name,
  label,
  accept,
  initialUrl,
  initialName,
  error,
  crop,
  contain = false,
  onPick,
  t,
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"empty" | "image" | "file">(initialUrl ? "image" : "empty");
  const [src, setSrc] = useState(initialUrl);
  const [shownName, setShownName] = useState(initialName);
  const [size, setSize] = useState("");
  const [serverError, setServerError] = useState(error);
  const blob = useRef<string | null>(null);
  useEffect(() => setServerError(error), [error]);
  const revoke = () => {
    if (blob.current) URL.revokeObjectURL(blob.current);
    blob.current = null;
  };
  useEffect(() => revoke, []);

  const onChange = () => {
    setServerError(undefined);
    const file = input.current?.files?.[0];
    revoke();
    if (!file) {
      // The picker was cancelled and the input holds no file: the form must not post the earlier one.
      onPick({ file: null, clear: false });
      setSrc("");
      setState("empty");
      return;
    }
    onPick({ file, clear: false });
    setShownName(file.name);
    setSize(formatBytes(file.size));
    if (accept.split(",").includes(file.type)) {
      blob.current = URL.createObjectURL(file);
      setSrc(blob.current);
      setState("image");
    } else {
      setSrc("");
      setState("file");
    }
  };
  const clear = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (input.current) input.current.value = "";
    revoke();
    setSrc("");
    setState("empty");
    setServerError(undefined);
    onPick({ file: null, clear: true });
  };
  const invalid = serverError !== undefined;
  const cropped =
    crop !== undefined ? " data-[state=image]:min-h-0 data-[state=image]:aspect-video" : "";
  return (
    <>
      <label
        htmlFor={id}
        data-dropzone=""
        data-state={state}
        className={`group relative flex flex-col w-full items-center justify-center cursor-pointer overflow-hidden min-h-44 sm:min-h-48 px-4 py-6 bg-bg-tertiary border rounded-lg transition-colors hover:bg-bg-secondary hover:border-primary/40 ${invalid ? "border-danger" : "border-border"}${cropped}`}
      >
        <input
          ref={input}
          type="file"
          id={id}
          name={name}
          aria-label={label}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}_error` : undefined}
          accept={accept}
          onChange={onChange}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
        <div
          hidden={state !== "empty"}
          className="pointer-events-none flex flex-col items-center text-center"
        >
          <span className="mb-3 inline-flex items-center justify-center w-11 h-11 rounded-full bg-bg-secondary text-foreground-secondary border border-border">
            <Icon icon={arrowUpTrayOutline} className="w-5 h-5" />
          </span>
          <p className="text-sm text-foreground">
            <span className="font-semibold text-primary">{t("Click to upload")}</span>{" "}
            <span className="text-foreground-secondary">{t("or drag and drop")}</span>
          </p>
        </div>
        {state === "image" && (
          <div className="pointer-events-none absolute -inset-px z-10 block rounded-[inherit] overflow-hidden">
            <img
              data-dropzone-preview=""
              src={src}
              alt=""
              width={800}
              height={400}
              className={`absolute inset-0 w-full h-full ${contain ? "object-contain p-6 pb-12" : "object-cover"}`}
            />
            <div className="absolute inset-x-0 bottom-0 flex items-baseline justify-between gap-3 pt-28 pb-2 px-3 scrim-t">
              <p className="min-w-0 truncate text-sm font-medium text-white">{shownName}</p>
              <p className="shrink-0 text-xs text-white">{size}</p>
            </div>
            {crop !== undefined && (
              <div
                data-dropzone-safe-zone=""
                aria-hidden="true"
                className={`pointer-events-none absolute ${crop === "card" ? "inset-y-[21%]" : "inset-y-[36%]"} rounded-sm border border-dashed border-white/70 ${crop === "edges" ? "inset-x-[15%]" : "inset-x-[2%]"}`}
              />
            )}
            <button
              type="button"
              onClick={clear}
              aria-label={t("Remove image")}
              className="pointer-events-auto absolute top-2 right-2 p-1.5 rounded-md text-white hover:bg-white/15 transition-colors"
            >
              <Icon icon={xMarkOutline} className="w-4 h-4 pointer-events-none" />
            </button>
          </div>
        )}
        {state === "file" && (
          <div className="relative z-10 flex items-center gap-3 w-full max-w-md">
            <span className="inline-flex items-center justify-center w-16 h-16 rounded-lg bg-bg-secondary border border-border text-foreground-secondary shrink-0">
              <Icon icon={documentOutline} className="w-6 h-6" />
            </span>
            <div className="relative flex-1 min-w-0">
              <p className="text-sm font-medium text-foreground truncate pr-10">{shownName}</p>
              <p className="text-xs text-foreground-muted">{size}</p>
              <button
                type="button"
                onClick={clear}
                aria-label={t("Remove file")}
                className="absolute top-0 right-0 p-1.5 rounded-md text-foreground-muted hover:text-danger"
              >
                <Icon icon={xMarkOutline} className="w-4 h-4 pointer-events-none" />
              </button>
            </div>
          </div>
        )}
      </label>
      {invalid && (
        <p id={`${id}_error`} className="text-xs mt-1 text-danger">
          {serverError}
        </p>
      )}
    </>
  );
}
