// Font Awesome is loaded only with this module, which only the Konwencik export page imports.
import "../../../../src/ludamus/client/node_modules/@fortawesome/fontawesome-free/css/all.css";

declare const __KONWENCIK_ICON_STYLES__: Record<string, string>;

/** Django's `konwencik-preview.ts` `iconClass`: Konwencik's `fa.gamepad` notation as the
 * Font Awesome classes that draw it, or "" when Font Awesome has no such icon. */
export function iconClass(icon: string): string {
  const name = icon.startsWith("fa.")
    ? icon.slice(3).replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
    : "";
  const style = Object.hasOwn(__KONWENCIK_ICON_STYLES__, name)
    ? __KONWENCIK_ICON_STYLES__[name]
    : undefined;
  return style ? `fa-${style} fa-${name}` : "";
}
