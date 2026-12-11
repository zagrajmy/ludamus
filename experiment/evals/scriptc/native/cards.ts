interface Space {
  readonly id: number;
  readonly name: string;
}

interface Card {
  readonly agendaItem: {
    readonly endTime: string;
    readonly startTime: string;
  } | null;
  readonly location: { readonly sortPath: readonly Space[] };
  readonly seats: {
    readonly enrolledCount: number;
    readonly isFull: boolean;
    readonly participantsLimit: number;
    readonly seatsLeft: number;
  };
  readonly session: {
    readonly description: string;
    readonly facilitatorName: string;
    readonly id: number;
    readonly minAge: number;
    readonly slug: string;
    readonly title: string;
  };
  readonly trackNames: readonly string[];
}

export interface Captured {
  readonly page: { readonly sessions: readonly Card[] };
  readonly slug: string;
}

const isCaptured = (value: unknown): value is Captured =>
  value instanceof Object && "page" in value && "slug" in value;

export const parseCaptured = (json: string): Captured => {
  const parsed: unknown = JSON.parse(json);

  if (!isCaptured(parsed)) {
    throw new Error("the captured page has no page or slug");
  }

  return parsed;
};

const escapes = new Map([
  ['"', "&quot;"],
  ["&", "&amp;"],
  ["'", "&#x27;"],
  ["<", "&lt;"],
  [">", "&gt;"],
]);

const escapeHtml = (text: string) =>
  text.replaceAll(/["&'<>]/gu, (found) => escapes.get(found) ?? found);

const twoDigits = (value: number) => (value < 10 ? `0${value}` : `${value}`);

const clock = (iso: string) => {
  const at = new Date(iso);

  return `${twoDigits(at.getUTCHours())}:${twoDigits(at.getUTCMinutes())}`;
};

const initials = (name: string) => name.slice(0, 2).toUpperCase();

const pill = (label: string) =>
  `<li class="badge badge-neutral text-xs">${escapeHtml(label)}</li>`;

const seatsLabel = (seats: Card["seats"]) =>
  seats.isFull
    ? `<span class="text-danger-700">Brak miejsc (${seats.enrolledCount}/${seats.participantsLimit})</span>`
    : `<span class="text-success-700">Wolne miejsca: ${seats.seatsLeft}</span>`;

const cardHtml = (slug: string, card: Card) => {
  const { session } = card;

  const when =
    card.agendaItem === null
      ? ""
      : `<p class="flex items-center gap-1 text-sm"><svg aria-hidden="true" class="size-4"><use href="#clock"></use></svg>${clock(card.agendaItem.startTime)}–${clock(card.agendaItem.endTime)}</p>`;

  const crumbs = card.location.sortPath
    .map(
      (step) => `<span data-space="${step.id}">${escapeHtml(step.name)}</span>`
    )
    .join(" › ");

  const pills = [
    ...card.trackNames,
    ...(session.minAge > 0 ? [`${session.minAge}+`] : []),
  ]
    .slice(0, 4)
    .map(pill)
    .join("");

  return [
    `<article class="card relative flex flex-col gap-2 rounded-lg border p-4" id="session-${session.id}" data-session="${session.id}">`,
    `<h3 class="text-lg font-semibold"><a href="/event/${escapeHtml(slug)}/session/${session.id}/">${escapeHtml(session.title)}</a></h3>`,
    when,
    `<p class="text-sm text-neutral-600">${crumbs}</p>`,
    `<div class="flex items-center gap-2"><div role="img" aria-label="${escapeHtml(session.facilitatorName)}" class="size-8 rounded-full bg-teal-400"><span>${escapeHtml(initials(session.facilitatorName))}</span></div><span>${escapeHtml(session.facilitatorName)}</span></div>`,
    `<p class="line-clamp-3">${escapeHtml(session.description)}</p>`,
    `<ul class="flex flex-wrap gap-1">${pills}</ul>`,
    `<footer>${seatsLabel(card.seats)}</footer>`,
    "</article>",
  ].join("");
};

export const renderCards = (captured: Captured) =>
  `<section class="grid gap-4">${captured.page.sessions
    .map((card) => cardHtml(captured.slug, card))
    .join("\n")}</section>\n`;
