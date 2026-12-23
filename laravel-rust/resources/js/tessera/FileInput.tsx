import {
  type DragEvent,
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import { Icon } from "../components/Icon";
import { arrowUpTrayOutline, documentOutline, xMarkOutline } from "../components/icons";
import { useT } from "../i18n";
import { Pressable } from "./Button";
import { cx } from "./cx";
import { FieldScope, HelpText } from "./Field";
import { errorId, FieldContext, helpId } from "./field-context";
import { INPLACE_DROPZONE_LOOK } from "./Inplace";
import { Label } from "./Label";

const KIB = 1024;

const formatBytes = (bytes: number): string => {
  if (bytes < KIB) return `${bytes} B`;
  if (bytes < KIB * KIB) return `${(bytes / KIB).toFixed(1)} KB`;
  return `${(bytes / (KIB * KIB)).toFixed(1)} MB`;
};

/**
 * What the form posts for a dropzone: a new file, a removal of the stored one, or neither.
 * `files` holds every file of a `multiple` pick, in the order chosen.
 */
export type Picked = { file: File | null; clear: boolean; files?: File[] };

type DropState = "empty" | "image" | "file";

const acceptsImages = (accept: string) => {
  const types = accept.split(",").map((type) => type.trim());
  return types.length > 0 && types.every((type) => type.startsWith("image/"));
};

/**
 * `dropzone.ts` as a hook: the state, preview, file name and size a pick shows, and the server
 * error a new pick leaves behind.
 */
export function usePick({
  accept,
  initialUrl,
  initialName,
  error,
  onPick,
}: {
  accept: string;
  initialUrl: string;
  initialName: string;
  error: string | undefined;
  onPick: ((picked: Picked) => void) | undefined;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<DropState>(
    initialUrl ? (acceptsImages(accept) ? "image" : "file") : "empty",
  );
  const [src, setSrc] = useState(initialUrl);
  const [name, setName] = useState(initialName);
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
    const chosen = [...(input.current?.files ?? [])];
    const [file] = chosen;
    revoke();
    if (!file) {
      // The picker was cancelled and the input holds no file: the form must not post the earlier one.
      onPick?.({ file: null, clear: false, files: [] });
      setSrc("");
      setState("empty");
      return;
    }
    onPick?.({ file, clear: false, files: chosen });
    setName(chosen.length > 1 ? `${file.name} +${chosen.length - 1}` : file.name);
    setSize(formatBytes(chosen.reduce((sum, one) => sum + one.size, 0)));
    const accepted = new Set(accept.split(",").map((type) => type.trim()));
    if (accepted.has(file.type) || accepted.has("image/*")) {
      blob.current = URL.createObjectURL(file);
      setSrc(blob.current);
      setState("image");
    } else {
      setSrc("");
      setState("file");
    }
  };
  const clear = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (input.current) input.current.value = "";
    revoke();
    setSrc("");
    setState("empty");
    setServerError(undefined);
    onPick?.({ file: null, clear: true, files: [] });
  };
  const [dragging, setDragging] = useState(false);
  /** For an area around the input: a file dropped anywhere in it is the input's. */
  const area = {
    "data-dragging": dragging ? "" : undefined,
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      const to = event.relatedTarget;
      if (to instanceof Node && event.currentTarget.contains(to)) return;
      setDragging(false);
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setDragging(false);
      const [file] = event.dataTransfer.files;
      if (!file || !input.current) return;
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.current.files = transfer.files;
      onChange();
    },
  };
  return { input, state, src, name, size, serverError, onChange, clear, area };
}

type Props = {
  /** Django's `id_<name>`; inside a `FieldScope` the field's own. */
  id?: string;
  /** The name the file posts under; inside a `FieldScope` the field's own. */
  name?: string;
  /** The input's accessible name: the field's label. */
  label: string;
  accept: string;
  initialUrl?: string;
  initialName?: string;
  /** The server's error for the file that went up; a new pick takes it away. */
  error?: string | undefined;
  /** Which way a cover is cut; draws the safe zone over the preview. */
  crop?: "top-and-bottom" | "edges" | "card";
  contain?: boolean;
  /** Takes several files at once (Django's `MultiImageField`); previews the first, counts the rest. */
  multiple?: boolean;
  /** The browser refuses the form while the zone holds no file and none is stored. */
  required?: boolean;
  /** Django's `{% tessera_inplace %}` dropzone: the strip a card shows while it has no cover. */
  inplace?: boolean;
  onPick?: (picked: Picked) => void;
};

/**
 * Django's `components/file-dropzone.html` with `dropzone.ts`: pick, preview, remove.
 *
 * NOTE: the native `<input type="file">`, not `@ui-sdk/react/file-input`. Django's input lies over
 * the whole zone, so a drop lands on it, the browser's own `required` bubble points at it, and its
 * label names it; ui-sdk's keeps its input out of the tab order and the accessibility tree and
 * names a trigger button instead.
 */
export function Dropzone({
  id,
  name,
  label,
  accept,
  initialUrl = "",
  initialName = "",
  error,
  crop,
  contain = false,
  multiple = false,
  required,
  inplace = false,
  onPick,
}: Props) {
  const field = useContext(FieldContext);
  const { t } = useT();
  const controlId = id ?? field?.id ?? `id_${name ?? ""}`;
  const pick = usePick({
    accept,
    initialUrl,
    initialName,
    error: error ?? field?.error,
    onPick,
  });
  const invalid = pick.serverError !== undefined;
  const needed = (required ?? field?.required ?? false) && !initialUrl;
  const described = [field?.help !== undefined && helpId(controlId), invalid && errorId(controlId)]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <label
        htmlFor={controlId}
        data-dropzone=""
        data-state={pick.state}
        className={cx(
          "group relative flex flex-col w-full items-center justify-center cursor-pointer overflow-hidden has-[input[aria-invalid=true]]:border-danger",
          inplace
            ? INPLACE_DROPZONE_LOOK
            : "min-h-44 sm:min-h-48 px-4 py-6 bg-bg-tertiary border border-border rounded-lg transition-colors hover:bg-bg-secondary hover:border-primary/40",
          crop !== undefined && "data-[state=image]:min-h-0 data-[state=image]:aspect-video",
        )}
      >
        <input
          ref={pick.input}
          type="file"
          id={controlId}
          name={name ?? field?.name}
          data-dropzone-input=""
          aria-label={label}
          aria-invalid={invalid}
          aria-describedby={described || undefined}
          accept={accept || undefined}
          multiple={multiple || undefined}
          required={needed || undefined}
          onChange={pick.onChange}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
        <div
          data-dropzone-empty=""
          className="pointer-events-none flex flex-col items-center text-center hidden group-data-[state=empty]:flex"
        >
          <span className="mb-3 inline-flex items-center justify-center w-11 h-11 rounded-full bg-bg-secondary text-foreground-secondary border border-border transition-colors hover:duration-0 group-hover:text-primary group-hover:border-primary/30">
            <Icon icon={arrowUpTrayOutline} className="w-5 h-5" />
          </span>
          <p className="text-sm text-foreground">
            <span className="font-semibold text-primary">{t("Click to upload")}</span>{" "}
            <span className="text-foreground-secondary">{t("or drag and drop")}</span>
          </p>
        </div>
        <div
          data-dropzone-selected=""
          className="pointer-events-none hidden group-data-[state=image]:absolute group-data-[state=image]:-inset-px group-data-[state=image]:z-10 group-data-[state=image]:block group-data-[state=image]:rounded-[inherit] group-data-[state=image]:overflow-hidden group-data-[state=file]:relative group-data-[state=file]:z-10 group-data-[state=file]:flex group-data-[state=file]:items-center group-data-[state=file]:gap-3 group-data-[state=file]:w-full group-data-[state=file]:max-w-md"
        >
          <div className="pointer-events-none absolute inset-0 hidden group-data-[state=image]:block">
            <img
              data-dropzone-preview=""
              src={pick.src || undefined}
              alt=""
              width={800}
              height={400}
              className={`absolute inset-0 w-full h-full ${contain ? "object-contain p-6 pb-12" : "object-cover"}`}
            />
            <div className="absolute inset-x-0 bottom-0 flex items-baseline justify-between gap-3 pt-28 pb-2 px-3 scrim-t">
              <p data-dropzone-name="" className="min-w-0 truncate text-sm font-medium text-white">
                {pick.name}
              </p>
              <p data-dropzone-size="" className="shrink-0 text-xs text-white">
                {pick.size}
              </p>
            </div>
            {crop !== undefined && (
              <div
                data-dropzone-safe-zone=""
                aria-hidden="true"
                className={`pointer-events-none absolute ${crop === "card" ? "inset-y-[21%]" : "inset-y-[36%]"} rounded-sm border border-dashed border-white/70 drop-shadow-[0_0_1px_rgba(0,0,0,0.7)] ${crop === "edges" ? "inset-x-[15%]" : "inset-x-[2%]"}`}
              />
            )}
            <Pressable
              data-dropzone-clear=""
              onClick={pick.clear}
              aria-label={t("Remove image")}
              className="pointer-events-auto absolute top-2 right-2 p-1.5 rounded-md text-white hover:bg-white/15 transition-colors shrink-0 [&_svg]:pointer-events-none"
            >
              <Icon icon={xMarkOutline} className="w-4 h-4" />
            </Pressable>
          </div>
          <div className="pointer-events-none hidden group-data-[state=file]:flex group-data-[state=file]:items-center group-data-[state=file]:gap-3 group-data-[state=file]:w-full group-data-[state=file]:max-w-md group-data-[state=file]:relative">
            <span className="inline-flex items-center justify-center w-16 h-16 rounded-lg bg-bg-secondary border border-border text-foreground-secondary shrink-0">
              <Icon icon={documentOutline} className="w-6 h-6" />
            </span>
            <div className="relative flex-1 min-w-0">
              <p
                data-dropzone-name=""
                className="text-sm font-medium text-foreground truncate pr-10"
              >
                {pick.name}
              </p>
              <p data-dropzone-size="" className="text-xs text-foreground-muted">
                {pick.size}
              </p>
              <Pressable
                data-dropzone-clear=""
                onClick={pick.clear}
                aria-label={t("Remove file")}
                className="pointer-events-auto absolute top-0 right-0 p-1.5 rounded-md text-foreground-muted hover:text-danger hover:bg-bg-secondary transition-colors shrink-0 [&_svg]:pointer-events-none"
              >
                <Icon icon={xMarkOutline} className="w-4 h-4" />
              </Pressable>
            </div>
          </div>
        </div>
      </label>
      {/* Outside the label: a dropzone showing its file hides its empty state, and the error must show in both. */}
      {invalid && (
        <p id={errorId(controlId)} data-dropzone-error="" className="text-xs mt-1 text-danger">
          {pick.serverError}
        </p>
      )}
    </>
  );
}

/**
 * Django's `components/avatar-dropzone.html` (`{% tessera_inplace %}` of an avatar-shaped file
 * field): the circle the avatar fills; click it or drop a photo on it. The pick shows at once;
 * its name and size are for screen readers only, and there is no remove button: the page removes
 * a stored photo with a control of its own.
 *
 * NOTE: the native `<input type="file">` over the circle, for the reasons `Dropzone` gives.
 */
export function AvatarDropzone({
  id,
  name,
  label,
  accept = "image/*",
  initialUrl = "",
  initialName = "",
  error,
  onPick,
}: {
  id: string;
  name: string;
  label: string;
  accept?: string;
  initialUrl?: string;
  initialName?: string;
  error?: string | undefined;
  onPick?: (picked: Picked) => void;
}) {
  const pick = usePick({ accept, initialUrl, initialName, error, onPick });
  const invalid = error !== undefined;
  return (
    <>
      <label
        htmlFor={id}
        data-dropzone=""
        data-state={pick.state}
        className="group relative block size-20 shrink-0 cursor-pointer overflow-hidden rounded-full border border-dashed border-border bg-bg-tertiary transition-colors duration-150 hover:duration-0 hover:border-primary/40 hover:bg-bg-secondary data-[state=image]:border-solid has-[input[aria-invalid=true]]:border-danger has-focus-visible:ring-2 has-focus-visible:ring-primary/50 has-focus-visible:ring-offset-2"
      >
        <input
          ref={pick.input}
          type="file"
          id={id}
          name={name}
          data-dropzone-input=""
          aria-label={label}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          accept={accept}
          onChange={pick.onChange}
          className="absolute inset-0 z-10 size-full cursor-pointer opacity-0"
        />
        <span
          data-dropzone-empty=""
          className="pointer-events-none absolute inset-0 hidden items-center justify-center text-foreground-secondary group-hover:text-primary group-data-[state=empty]:flex group-data-[state=file]:flex"
        >
          <Icon icon={arrowUpTrayOutline} className="size-6" />
        </span>
        <img
          data-dropzone-preview=""
          src={pick.src || undefined}
          alt=""
          width={80}
          height={80}
          className="pointer-events-none absolute inset-0 hidden size-full object-cover group-data-[state=image]:block"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 hidden items-center justify-center bg-black/45 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-focus-visible:opacity-100 group-data-[state=image]:flex"
        >
          <Icon icon={arrowUpTrayOutline} className="size-6" />
        </span>
        <span data-dropzone-name="" className="sr-only">
          {pick.name}
        </span>
        <span data-dropzone-size="" className="sr-only">
          {pick.size}
        </span>
      </label>
      {invalid && (
        <p id={`${id}-error`} className="mt-2 text-xs font-medium text-danger">
          {error}
        </p>
      )}
    </>
  );
}

/**
 * Django's `render_file_help`: a file field's hint, ending with `designer` (the cover designer's
 * link) when there is one. An error replaces the hint, never the link.
 */
export function FileHelp({ designer }: { designer?: ReactNode }) {
  const field = useContext(FieldContext);
  if (designer === undefined) {
    return <HelpText />;
  }
  if (field?.help === undefined || field.error !== undefined) {
    return <p className="mt-1 text-xs">{designer}</p>;
  }
  return (
    <p className="mt-1 text-xs text-foreground-muted">
      <span id={helpId(field.id)}>{field.help}</span> {designer}
    </p>
  );
}

/**
 * Django's `{% tessera_field %}` for a file field: the label, the dropzone with its error, and
 * the hint. `designer` ends the hint with the cover designer's link.
 */
export function FileField({
  name,
  id,
  label,
  required = false,
  help,
  error,
  designer,
  className,
  ...dropzone
}: Omit<Props, "id" | "name" | "label" | "required" | "error"> & {
  name: string;
  id?: string;
  label: string;
  required?: boolean;
  help?: string;
  error?: string | undefined;
  designer?: ReactNode;
  /** Django's `extra_class`: page layout around the field. */
  className?: string;
}) {
  return (
    <FieldScope
      name={name}
      id={id}
      required={required}
      help={error === undefined ? help : undefined}
      error={error}
    >
      <div className={cx("flex flex-col gap-y-0.5 not-last:mb-4", className)}>
        <Label>{label}</Label>
        <Dropzone {...dropzone} label={label} />
        <FileHelp designer={designer} />
      </div>
    </FieldScope>
  );
}

/**
 * Django's `_HiddenImagesInput`: a file input a script fills and nobody picks from (the cover
 * designer puts the images of its design here). Hidden and out of the tab order; `id_<name>`.
 *
 * NOTE: native, not `@ui-sdk/react/file-input`: there is nothing to press or name, only files a
 * script sets through `input.files` for the form to post.
 */
export function HiddenFileInput({
  name,
  accept,
  multiple = false,
}: {
  name: string;
  accept?: string;
  multiple?: boolean;
}) {
  return (
    <input
      type="file"
      id={`id_${name}`}
      name={name}
      accept={accept}
      multiple={multiple}
      hidden
      tabIndex={-1}
    />
  );
}
