import { bind, play, setEnabled as setEngineEnabled, type SoundName, sounds } from "cuelume";

export const STORAGE_KEY = "sound.enabled";
const TAP_SELECTOR = 'a[href], button, [role="button"], summary';
/** Elements that make their own sound, so press shouldn't pile on. */
const OWN_SOUND_SELECTOR =
  "[data-sound-play], [data-sound-toggle], [data-cuelume-hover]," +
  " [data-cuelume-press], [data-cuelume-release], [data-cuelume-toggle]";

const isSoundName = (value: string): value is SoundName =>
  (sounds as readonly string[]).includes(value);

const stored = (): string | null => {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

export const isEnabled = (): boolean => {
  const choice = stored();
  if (choice !== null) return choice === "1";
  return !matchMedia("(prefers-reduced-motion: reduce)").matches;
};

const applyPreference = (): void => {
  setEngineEnabled(isEnabled());
};

export const setEnabled = (on: boolean): void => {
  try {
    localStorage.setItem(STORAGE_KEY, on ? "1" : "0");
  } catch {
    // NOTE: private windows refuse storage; the choice then lasts for this page only.
  }
  setEngineEnabled(on);
};

/** Plays a cue even when sound is off, for the design page chips. */
const preview = (name: SoundName): void => {
  setEngineEnabled(true);
  play(name);
  setEngineEnabled(isEnabled());
};

const announceFlash = (): void => {
  const alert = document.querySelector("[data-flash]");
  if (!alert) return;
  if (alert.classList.contains("alert-danger")) play("droplet");
  else if (alert.classList.contains("alert-success")) play("success");
  else play("bloom");
};

const onPointerDown = ({ target }: PointerEvent): void => {
  if (!(target instanceof Element) || target.closest(OWN_SOUND_SELECTOR)) return;
  if (target.closest(TAP_SELECTOR)) play("press");
};

const onSubmit = ({ target }: SubmitEvent): void => {
  if (target instanceof HTMLFormElement) play("release");
};

/** The sound toggle updates the pref in its own handler first, so turning sound on is audible. */
const onChange = ({ target }: Event): void => {
  if (!(target instanceof HTMLInputElement)) return;
  if (target.type === "radio" || target.type === "checkbox") play("toggle");
};

const onClick = ({ target }: MouseEvent): void => {
  if (!(target instanceof Element)) return;
  const name = target.closest<HTMLElement>("[data-sound-play]")?.dataset.soundPlay;
  if (name !== undefined && isSoundName(name)) preview(name);
};

/** Django's sound.ts; returns the cleanup for the shell's effect. */
export function installSound(): () => void {
  applyPreference();
  bind();
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("submit", onSubmit, true);
  document.addEventListener("change", onChange);
  document.addEventListener("click", onClick);
  announceFlash();
  return () => {
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("submit", onSubmit, true);
    document.removeEventListener("change", onChange);
    document.removeEventListener("click", onClick);
  };
}
