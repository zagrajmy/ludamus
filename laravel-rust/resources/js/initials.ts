/** The first two characters of a name, for the badge that stands in for a missing picture. */
export function initials(name: string): string {
  return [...name].slice(0, 2).join("").toUpperCase();
}
