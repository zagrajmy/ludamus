import { type ComponentProps, useEffect } from "react";

import type { Convention } from "../generated/Convention";
import type { SiteStats } from "../generated/SiteStats";

import { ContactCta } from "../components/ContactCta";
import { EncounterCard, type FeedItem } from "../components/FeedCard";
import { translator, useT } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";
import { Copy } from "../tessera/Copy";

type Props = {
  shell: ShellProps;
  contactEmail: string;
  conventions: Convention[];
  stats: SiteStats;
  encounters: FeedItem[];
  encountersEnabled: boolean;
};

/** Django's `landing/_convention_cards.html`. */
/** The state a CSS-only toggle reads with `:checked`; its labels are the controls people see. */
function StateRadio(props: Omit<ComponentProps<"input">, "type" | "className">) {
  return (
    // tessera-lint: native — the checked radio is the state the landing page's CSS reads with :has(); labels draw the controls
    <input {...props} type="radio" className="sr-only" />
  );
}

function ConventionCards({ conventions }: { conventions: Convention[] }) {
  return (
    <div className="grid grid-cols-3 max-[52rem]:grid-cols-1 gap-4 max-w-[58rem]">
      {conventions.map((convention) => (
        <a
          key={convention.domain}
          className="relative aspect-[2.7/1] overflow-hidden rounded-2xl border border-border bg-bg-secondary flex items-end p-4 no-underline"
          href={`https://${convention.domain}/event/${convention.eventSlug}/`}
          target="_blank"
          rel="noopener"
        >
          <img
            className="absolute inset-0 w-full h-full object-cover"
            src={convention.coverImage ?? "/static/placeholder-images/03.webp"}
            alt=""
            width="800"
            height="400"
            loading="lazy"
          />
          <span
            className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-black/5"
            aria-hidden="true"
          />
          <span className="relative text-white font-bold text-[1.05rem] leading-tight">
            {convention.name}
          </span>
        </a>
      ))}
    </div>
  );
}

function OpenEncounters({ encounters }: { encounters: FeedItem[] }) {
  const { t } = useT();
  return (
    <>
      <div className="flex justify-between items-baseline mb-3">
        <span className="text-[0.7rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted">
          {t("Open Encounters")}
        </span>
      </div>
      <div className="grid gap-3">
        {encounters.map((encounter) =>
          encounter.type === "encounter" ? (
            <EncounterCard key={encounter.shareCode} card={encounter} />
          ) : null,
        )}
      </div>
    </>
  );
}

const PLAYER_HASHES = new Set(["#gracze", "#g-conventions-heading"]);

/** Django's landing.ts: `#gracze` opens the player view, and the view chosen is kept in the hash. */
function useAudienceHash() {
  useEffect(() => {
    const org = document.getElementById("aud-org") as HTMLInputElement | null;
    const player = document.getElementById("aud-gracz") as HTMLInputElement | null;
    if (org === null || player === null) {
      return undefined;
    }
    if (PLAYER_HASHES.has(location.hash)) {
      player.checked = true;
    }
    const sync = () => {
      history.replaceState(
        null,
        "",
        player.checked ? "#gracze" : location.pathname + location.search,
      );
    };
    const follow = () => {
      if (PLAYER_HASHES.has(location.hash)) {
        player.checked = true;
      } else if (location.hash === "" || location.hash === "#") {
        org.checked = true;
      }
    };
    org.addEventListener("change", sync);
    player.addEventListener("change", sync);
    addEventListener("hashchange", follow);
    return () => {
      org.removeEventListener("change", sync);
      player.removeEventListener("change", sync);
      removeEventListener("hashchange", follow);
    };
  }, []);
}

/**
 * Django's landing.ts, the rest of it: the intro latches `.ld-done` once its animation has run,
 * the digits 1 to 6 jump to an act of the walkthrough, and the walkthrough moves on to the next
 * act every 6 s while it is in view, until the reader picks an act.
 */
function useWalkthrough() {
  useEffect(() => {
    const landing = document.querySelector(".landing");
    const latch = setTimeout(() => landing?.classList.add("ld-done"), 1600);
    const abort = new AbortController();
    const { signal } = abort;
    const steps = [...document.querySelectorAll<HTMLInputElement>('input[name="landing-krok"]')];
    const scena = document.querySelector(".sc");
    // Bound to the section, not to `.sc`: the radios are `.sc`'s siblings, so a keypress on one
    // never reaches it. Scoped there so digits stay typeable everywhere else.
    document.getElementById("scena")?.addEventListener(
      "keydown",
      (event) => {
        const step = steps[Number(event.key) - 1];
        if (step === undefined || !/^[1-9]$/.test(event.key)) {
          return;
        }
        event.preventDefault();
        step.checked = true;
        step.dispatchEvent(new Event("change", { bubbles: true }));
      },
      { signal },
    );
    let timer: ReturnType<typeof setInterval> | undefined;
    let observer: IntersectionObserver | undefined;
    if (
      scena !== null &&
      steps.length > 1 &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      const advance = () => {
        if (document.hidden) {
          return;
        }
        const current = steps.findIndex((step) => step.checked);
        steps[(current + 1) % steps.length].checked = true;
      };
      const watching = new IntersectionObserver(
        ([entry]) => {
          clearInterval(timer);
          if (entry?.isIntersecting === true) {
            timer = setInterval(advance, 6000);
          }
        },
        { threshold: 0.3 },
      );
      watching.observe(scena);
      observer = watching;
      const handOver = () => {
        clearInterval(timer);
        watching.disconnect();
      };
      for (const step of steps) {
        step.addEventListener("change", handOver, { signal });
      }
    }
    return () => {
      clearTimeout(latch);
      clearInterval(timer);
      observer?.disconnect();
      abort.abort();
    };
  }, []);
}

export default function Landing({
  shell,
  contactEmail,
  conventions,
  stats,
  encounters,
  encountersEnabled,
}: Props) {
  const { t, tc, nc } = translator(shell.locale);
  useAudienceHash();
  useWalkthrough();
  return (
    <Shell shell={shell} main="grow flex flex-col w-full mb-8">
      <div className="landing group/aud leading-[1.55]">
        <StateRadio name="landing-aud" id="aud-org" defaultChecked />{" "}
        <StateRadio name="landing-aud" id="aud-gracz" />
        <section
          className="pt-10 pb-[4.5rem] max-[30rem]:pt-6 group-has-[#aud-gracz:checked]/aud:hidden"
          aria-labelledby="landing-hero-heading"
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8">
            <div className="ld d1 mb-6 flex justify-end max-[30rem]:justify-center lg:float-right lg:mb-0 lg:ml-8">
              <div
                className="ld d0 inline-flex gap-[0.2rem] bg-bg-tertiary border border-border rounded-full p-[0.22rem]"
                role="group"
                aria-label={t("Choose page view")}
              >
                <label
                  htmlFor="aud-org"
                  className="cursor-pointer select-none text-[0.86rem] font-semibold text-foreground-secondary px-[0.85rem] py-[0.32rem] rounded-full transition-colors hover:text-foreground group-has-[#aud-org:checked]/aud:bg-bg-secondary group-has-[#aud-org:checked]/aud:text-foreground group-has-[#aud-org:checked]/aud:shadow-sm group-has-[#aud-org:focus-visible]/aud:outline-2 group-has-[#aud-org:focus-visible]/aud:outline-primary group-has-[#aud-org:focus-visible]/aud:outline-offset-2"
                >
                  {t("For organizers")}
                </label>{" "}
                <label
                  htmlFor="aud-gracz"
                  className="cursor-pointer select-none text-[0.86rem] font-semibold text-foreground-secondary px-[0.85rem] py-[0.32rem] rounded-full transition-colors hover:text-foreground group-has-[#aud-gracz:checked]/aud:bg-bg-secondary group-has-[#aud-gracz:checked]/aud:text-foreground group-has-[#aud-gracz:checked]/aud:shadow-sm group-has-[#aud-gracz:focus-visible]/aud:outline-2 group-has-[#aud-gracz:focus-visible]/aud:outline-primary group-has-[#aud-gracz:focus-visible]/aud:outline-offset-2"
                >
                  {t("For players")}
                </label>
              </div>
            </div>
            <h1
              id="landing-hero-heading"
              className="ld d2 text-[clamp(2rem,4.6vw,3.25rem)] font-extrabold tracking-[-0.03em] leading-[1.08] max-w-[52rem] text-balance"
            >
              {t("Event organization")}{" "}
              <span className="strike-phrase relative inline-block">
                {t("without spreadsheet chaos")}
                <svg viewBox="0 0 300 24" preserveAspectRatio="none" aria-hidden="true">
                  <path
                    d="M6 14 C 80 18, 150 10, 224 14 S 288 12, 295 13"
                    strokeWidth="5"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              </span>
            </h1>
            <p className="ld d3 mt-[1.4rem] text-[clamp(1.05rem,2vw,1.25rem)] text-foreground-secondary max-w-xl">
              {t(
                "Bring the event. We help set up proposals, programme, enrollment, and the public page in Zagrajmy.",
              )}
            </p>
            <div className="ld d4 mt-[2.2rem] flex flex-wrap items-center gap-4 max-[26rem]:*:w-full">
              <a
                className="btn btn-primary"
                href={`mailto:${contactEmail}?subject=${t("My event in Zagrajmy")}`}
              >
                {" "}
                <span className="hidden min-[30rem]:inline">
                  {t("Run your event with Zagrajmy")}
                </span>{" "}
                <span className="min-[30rem]:hidden">{t("Run your event")}</span>{" "}
              </a>{" "}
              <a
                className="btn btn-secondary"
                href="https://kapitularz.zagrajmy.net/"
                target="_blank"
                rel="noopener"
              >
                {t("See a real event's page")}
              </a>
            </div>
            <div className="ld d5 mt-12 grid grid-cols-[1.08fr_auto_1fr] items-stretch gap-6 max-[56rem]:grid-cols-1 max-[56rem]:gap-5">
              <div>
                <p className="text-xs font-semibold tracking-[0.1em] uppercase text-foreground-muted mb-[0.625rem] flex items-center gap-2 after:content-[''] after:h-px after:flex-1 after:bg-border">
                  <span>
                    {t("Before")}
                    <span aria-hidden="true">{": program_FINAL_2(1).xlsx"}</span>
                  </span>
                </p>
                <div
                  className="relative"
                  role="img"
                  aria-label={t(
                    "A caricature of a spreadsheet full of errors, crossed out in red like an editor's proof",
                  )}
                >
                  <div className="sheet overflow-hidden rounded-md border border-border bg-bg-secondary text-[0.8125rem] tabular-nums">
                    <div className="overflow-x-auto">
                      <table aria-hidden="true">
                        <colgroup>
                          {" "}
                          <col className="rowno" /> <col className="w-[30%]" />{" "}
                          <col className="w-[11%]" /> <col className="w-[23%]" />{" "}
                          <col className="w-[26%]" /> <col className="w-[10%]" />{" "}
                        </colgroup>
                        <thead>
                          <tr>
                            <th className="rowno" />
                            <th>{"A"}</th>
                            <th>{"B"}</th>
                            <th>{"C"}</th>
                            <th>{tc("countdown days", "D")}</th>
                            <th>{"E"}</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td className="rowno">{"1"}</td>
                            <td>{t("Opening talk")}</td>
                            <td>{"10:00"}</td>
                            <td>{t("Room A")}</td>
                            <td className="comm">{t("ok? who confirms")}</td>
                            <td />
                          </tr>
                          <tr>
                            <td className="rowno">{"2"}</td>
                            <td>{t("Self-publishing — Piotrek")}</td>
                            <td>{"10:00"}</td>
                            <td className="yell shout">{t("room?? CHANGED")}</td>
                            <td className="comm">{t("asked in chat")}</td>
                            <td />
                          </tr>
                          <tr className="dup">
                            <td className="rowno">{"3"}</td>
                            <td>{t("self publishing guide")}</td>
                            <td>{"10;00"}</td>
                            <td>{t("Room B")}</td>
                            <td className="comm">{t("duplicate?")}</td>
                            <td className="err">{t("#REF!")}</td>
                          </tr>
                          <tr>
                            <td className="rowno">{"4"}</td>
                            <td>{t("Prototyping workshop")}</td>
                            <td>{"12:00"}</td>
                            <td>{t("Workshop rm.")}</td>
                            <td className="shout">{t("12/12 DO NOT ADD")}</td>
                            <td />
                          </tr>
                          <tr className="dup">
                            <td className="rowno">{"5"}</td>
                            <td>{t("Prototyping workshop")}</td>
                            <td>{"12:00"}</td>
                            <td className="comm">{t("workshop room??")}</td>
                            <td className="yell">{t("Ala+Ola+2? see DM")}</td>
                            <td />
                          </tr>
                          <tr>
                            <td className="rowno">{"6"}</td>
                            <td>{t("Miniature painting")}</td>
                            <td>{"15:00"}</td>
                            <td>{t("Room A")}</td>
                            <td className="selcell">{t("free: 3? 5?")}</td>
                            <td />
                          </tr>
                          <tr>
                            <td className="rowno">{"7"}</td>
                            <td>{t("Publisher Q&A")}</td>
                            <td>{"15:00"}</td>
                            <td className="err">{t("Room B ⚠ clash")}</td>
                            <td className="shout">{t("see email 12.02!!")}</td>
                            <td className="err">{t("#REF!")}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    <div
                      className="flex gap-px border-t border-border bg-border text-[0.6875rem] text-foreground-secondary"
                      aria-hidden="true"
                    >
                      <span className="px-2.5 py-1 whitespace-nowrap bg-bg-tertiary">
                        {"program_v7"}
                      </span>{" "}
                      <span className="px-2.5 py-1 whitespace-nowrap bg-bg-tertiary">
                        {"program_FINAL"}
                      </span>{" "}
                      <span className="px-2.5 py-1 whitespace-nowrap bg-bg-secondary font-semibold">
                        {"ver_FINAL_2(1)"}
                      </span>
                    </div>
                  </div>
                  <svg
                    className="strike-big"
                    viewBox="0 0 420 300"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M 26 278 C 110 236, 208 148, 300 76 S 390 22, 402 14"
                      strokeWidth="9"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                </div>
              </div>
              <div
                className="self-center text-primary flex items-center justify-center pt-6 max-[56rem]:p-0 max-[56rem]:rotate-90 max-[56rem]:justify-self-center"
                aria-hidden="true"
              >
                <svg
                  className="w-10 h-10"
                  viewBox="0 0 40 40"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M6 20 H 32 M 23 11 L 32 20 L 23 29" />
                </svg>
              </div>
              <div>
                <p className="text-xs font-semibold tracking-[0.1em] uppercase text-secondary-hover mb-[0.625rem] flex items-center gap-2 after:content-[''] after:h-px after:flex-1 after:bg-border">
                  {t("After: in Zagrajmy")}
                </p>
                <div className="flex flex-col gap-[0.875rem]">
                  <p className="text-sm font-semibold text-foreground-secondary flex flex-wrap gap-x-2 gap-y-1 items-baseline mb-[0.125rem]">
                    {t("Board Game Days 2026")}{" "}
                    <span className="font-normal text-foreground-muted">
                      {t("Sat–Sun, 14–15 March")}
                    </span>
                  </p>
                  <article className="card px-4 py-[0.875rem]">
                    <div className="flex justify-between gap-3 items-start">
                      <h3 className="text-[0.9375rem] font-semibold tracking-[-0.01em] leading-[1.3]">
                        {t("Opening talk")}
                      </h3>
                      <span className="inline-flex items-center text-xs font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-success-bg text-success-text">
                        {t("Accepted")}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[0.8125rem] text-foreground-muted flex flex-wrap gap-x-2 gap-y-1 items-center tabular-nums">
                      <span>{"10:00"}</span>
                      <span className="text-border">{"·"}</span>
                      <span>{t("Room A")}</span>
                    </p>
                  </article>
                  <article className="card px-4 py-[0.875rem]">
                    <div className="flex justify-between gap-3 items-start">
                      <h3 className="text-[0.9375rem] font-semibold tracking-[-0.01em] leading-[1.3]">
                        {t("Board game prototyping workshop")}
                      </h3>
                      <span className="inline-flex items-center text-xs font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-bg-tertiary text-foreground-secondary">
                        {t("Full · 12/12")}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[0.8125rem] text-foreground-muted flex flex-wrap gap-x-2 gap-y-1 items-center tabular-nums">
                      <span>{"12:00"}</span>
                      <span className="text-border">{"·"}</span>
                      <span>{t("Workshop room")}</span>
                      <span className="text-border">{"·"}</span>
                      <span className="text-foreground-secondary">{"Radowit"}</span>
                    </p>
                    <a
                      className="mt-2 inline-block text-[0.8125rem] font-medium text-primary-hover hover:underline hover:underline-offset-[3px]"
                      href="#zapisy-grupowe"
                    >
                      {t("Join the waiting list")}
                    </a>
                  </article>
                  <article className="card px-4 py-[0.875rem]">
                    <div className="flex justify-between gap-3 items-start">
                      <h3 className="text-[0.9375rem] font-semibold tracking-[-0.01em] leading-[1.3]">
                        {t("Painting miniatures for beginners")}
                      </h3>
                      <span className="inline-flex items-center text-xs font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0 bg-secondary-light text-secondary-hover">
                        {t("3 spots free")}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[0.8125rem] text-foreground-muted flex flex-wrap gap-x-2 gap-y-1 items-center tabular-nums">
                      <span>{"15:00"}</span>
                      <span className="text-border">{"·"}</span>
                      <span>{t("Room A")}</span>
                    </p>
                  </article>
                </div>
              </div>
            </div>
          </div>
        </section>
        <section
          className="pb-[4.5rem] group-has-[#aud-gracz:checked]/aud:hidden"
          aria-labelledby="org-proof-heading"
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8">
            <h2
              id="org-proof-heading"
              className="reveal text-[0.78rem] font-bold tracking-[0.11em] uppercase text-foreground-muted mb-3"
            >
              {t("Events")}
            </h2>
            <p className="reveal text-[1.05rem] text-foreground-secondary max-w-[38rem] mb-5">
              {t("The programme and enrollment of these events run in Zagrajmy.")}
            </p>
            <div className="reveal mb-6">
              <ConventionCards conventions={conventions} />
            </div>
            <div className="reveal flex flex-wrap gap-x-12 gap-y-4">
              <p className="m-0">
                <span className="block text-[2.1rem] font-extrabold tracking-[-0.02em] leading-none tabular-nums">
                  {stats.events}
                </span>{" "}
                <span className="mt-1 block text-[0.9rem] text-foreground-muted">
                  {nc("landing stats", "event", "events", stats.events)}
                </span>
              </p>
              <p className="m-0">
                <span className="block text-[2.1rem] font-extrabold tracking-[-0.02em] leading-none tabular-nums">
                  {stats.sessions}
                </span>{" "}
                <span className="mt-1 block text-[0.9rem] text-foreground-muted">
                  {nc("landing stats", "session", "sessions", stats.sessions)}
                </span>
              </p>
            </div>
          </div>
        </section>
        <section
          className="bg-bg-secondary border-y border-border py-12 group-has-[#aud-gracz:checked]/aud:hidden"
          aria-labelledby="landing-problem-heading"
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8">
            <h2
              id="landing-problem-heading"
              className="reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] max-w-[24ch]"
            >
              {t("Your event programme should not live in five places")}
            </h2>
            <p className="reveal mt-4 text-[1.08rem] text-foreground-secondary max-w-[38rem]">
              {t(
                "Proposals in a form. Decisions in email. Room changes in a spreadsheet. Attendee questions in chat. You can survive one event like that, but it is a bad way to work.",
              )}
            </p>
            <div className="reveal mt-6 flex flex-wrap gap-2" aria-hidden="true">
              <span className="text-sm font-medium text-foreground-secondary bg-bg-tertiary border border-border rounded-full px-[0.875rem] py-[0.3rem]">
                <s className="text-foreground-muted decoration-primary decoration-2">
                  {tc("landing chaos chip", "form")}
                </s>
              </span>{" "}
              <span className="text-sm font-medium text-foreground-secondary bg-bg-tertiary border border-border rounded-full px-[0.875rem] py-[0.3rem]">
                <s className="text-foreground-muted decoration-primary decoration-2">
                  {tc("landing chaos chip", "email")}
                </s>
              </span>{" "}
              <span className="text-sm font-medium text-foreground-secondary bg-bg-tertiary border border-border rounded-full px-[0.875rem] py-[0.3rem]">
                <s className="text-foreground-muted decoration-primary decoration-2">
                  {tc("landing chaos chip", "spreadsheet")}
                </s>
              </span>{" "}
              <span className="text-sm font-medium text-foreground-secondary bg-bg-tertiary border border-border rounded-full px-[0.875rem] py-[0.3rem]">
                <s className="text-foreground-muted decoration-primary decoration-2">
                  {tc("landing chaos chip", "chat")}
                </s>
              </span>
            </div>
          </div>
        </section>
        <section
          className="pt-[clamp(2.5rem,6vh,4.5rem)] pb-[clamp(3.5rem,8vh,6rem)] group-has-[#aud-gracz:checked]/aud:hidden"
          id="scena"
          aria-labelledby="scena-heading"
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8">
            <h2
              id="scena-heading"
              className="reveal font-extrabold text-[clamp(1.8rem,4vw,2.9rem)] tracking-[-0.03em] leading-[1.08] max-w-[24ch]"
            >
              {t("One event, six acts. The same programme cards play in every one.")}
            </h2>
            <p className="reveal mt-3 text-foreground-secondary max-w-[52ch] text-[1.05rem]">
              {t(
                "Zagrajmy accompanies you from CFPs to printing the door cards, and online seat reservations during the event.",
              )}
            </p>
            <fieldset className="group/krok min-w-0">
              <legend className="sr-only">{t("Pick an act.")}</legend>{" "}
              <StateRadio name="landing-krok" id="k1" defaultChecked />{" "}
              <StateRadio name="landing-krok" id="k2" /> <StateRadio name="landing-krok" id="k3" />{" "}
              <StateRadio name="landing-krok" id="k4" /> <StateRadio name="landing-krok" id="k5" />{" "}
              <StateRadio name="landing-krok" id="k6" />
              <div className="sc">
                <div className="ktabs">
                  <label htmlFor="k1">
                    <b>{"01"}</b> <span className="max-[42rem]:sr-only">{t("Proposals")}</span>
                  </label>{" "}
                  <label htmlFor="k2">
                    <b>{"02"}</b>{" "}
                    <span className="max-[42rem]:sr-only">
                      {tc("landing walkthrough step", "Review")}
                    </span>
                  </label>{" "}
                  <label htmlFor="k3">
                    <b>{"03"}</b> <span className="max-[42rem]:sr-only">{t("Schedule")}</span>
                  </label>{" "}
                  <label htmlFor="k4">
                    <b>{"04"}</b>{" "}
                    <span className="max-[42rem]:sr-only">
                      {tc("landing walkthrough step", "Publish")}
                    </span>
                  </label>{" "}
                  <label htmlFor="k5">
                    <b>{"05"}</b> <span className="max-[42rem]:sr-only">{t("Enrollment")}</span>
                  </label>{" "}
                  <label htmlFor="k6">
                    <b>{"06"}</b>{" "}
                    <span className="max-[42rem]:sr-only">
                      {tc("landing walkthrough step", "Print")}
                    </span>
                  </label>
                </div>
                <div
                  className="mt-[1.1rem] overflow-x-auto rounded-[1.25rem]"
                  tabIndex={0}
                  role="group"
                  aria-label={t("The programme grid, scrollable sideways")}
                >
                  <div className="stage">
                    <div className="ctx ctx1">
                      <span className="font-bold text-[0.95em] tracking-[-0.01em] max-[42rem]:hidden">
                        {t("Proposal inbox")}
                      </span>{" "}
                      <span className="inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 border-border bg-bg-secondary text-foreground-secondary">
                        {t("a form with your own questions")}
                      </span>{" "}
                      <span className="inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 border-border bg-bg-secondary text-foreground-secondary">
                        {t("7 proposals")}
                      </span>
                    </div>
                    <div className="ctx ctx2">
                      <span className="font-bold text-[0.95em] tracking-[-0.01em] max-[42rem]:hidden">
                        {t("Proposal review")}
                      </span>{" "}
                      <span className="inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-success-bg border-success-light text-success-text">
                        {t("5 accepted")}
                      </span>{" "}
                      <span className="inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-warning-bg border-warning-light text-warning-text">
                        {t("1 on hold")}
                      </span>{" "}
                      <span className="inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-info-bg border-info-light text-info-text">
                        {t("1 new")}
                      </span>
                    </div>
                    <div className="ctx ctx3">
                      <span className="font-bold text-[0.95em] max-[42rem]:text-[0.76em] tracking-[-0.01em] whitespace-nowrap">
                        {t("Board Game Days 2026")}
                      </span>{" "}
                      <span className="inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 border-border bg-bg-secondary text-foreground-secondary">
                        {t("Saturday, 14 March")}
                      </span>{" "}
                      <span className="inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-danger-bg border-danger-light text-danger-text">
                        {t("1 room conflict")}
                      </span>
                    </div>
                    <div className="ctx ctx4">
                      <span className="text-[0.78em] font-semibold text-foreground-secondary bg-bg-secondary border border-border rounded-full px-[1.15em] py-[0.35em] tracking-[0.01em] whitespace-nowrap">
                        {"zagrajmy.net/"}
                        <b className="text-foreground font-bold">{"planszowkowe-dni-2026"}</b>
                      </span>{" "}
                      <span className="inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-success-bg border-success-light text-success-text">
                        {tc("landing scena status", "Published")}
                      </span>
                    </div>
                    <div className="ctx ctx5">
                      <span className="text-[0.78em] font-semibold text-foreground-secondary bg-bg-secondary border border-border rounded-full px-[1.15em] py-[0.35em] tracking-[0.01em] whitespace-nowrap">
                        {"zagrajmy.net/"}
                        <b className="text-foreground font-bold">{"planszowkowe-dni-2026"}</b>
                      </span>{" "}
                      <span className="inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 bg-secondary-light border-secondary-light text-secondary-hover">
                        {t("Enrollment open")}
                      </span>
                    </div>
                    <div className="ctx ctx6">
                      <span className="font-bold text-[0.95em] max-[42rem]:text-[0.76em] tracking-[-0.01em] whitespace-nowrap">
                        {t("saturday-schedule.pdf")}
                      </span>{" "}
                      <span className="inline-flex items-center gap-[0.5em] text-[0.72em] font-semibold px-[0.9em] py-[0.25em] rounded-full border whitespace-nowrap shrink-0 border-border bg-bg-secondary text-foreground-secondary">
                        {t("A4 · ready to print")}
                      </span>
                    </div>
                    <div className="scaffold" aria-hidden="true">
                      <span className="rh rh1">{t("Room A")}</span>{" "}
                      <span className="rh rh2">{t("Room B")}</span>{" "}
                      <span className="rh rh3">{t("Workshop room")}</span>{" "}
                      <span className="gl gl0" />
                      <span className="gl gl1" />
                      <span className="gl gl2" /> <span className="tl tl1">{"10:00"}</span>{" "}
                      <span className="tl tl2">{"12:00"}</span>{" "}
                      <span className="tl tl3">{"15:00"}</span>
                    </div>
                    <div className="cellwarn" aria-hidden="true">
                      <span className="absolute -top-[1.2em] left-[1.2em] z-10 inline-flex h-[1.9em] items-center whitespace-nowrap bg-danger-bg text-danger-text border border-danger-light text-[0.58em]/none font-bold tracking-[0.05em] uppercase text-box-trim-both px-[0.78em] rounded-full">
                        <span className="max-[42rem]:hidden">{t("Room conflict")}</span>
                        <span className="hidden max-[42rem]:inline">{t("Conflict")}</span>
                      </span>
                    </div>
                    <article className="chip cA">
                      <span className="ct">{t("Opening talk")}</span>{" "}
                      <span className="hidden group-has-[#k2:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.6em] font-bold tracking-[0.04em] uppercase px-[0.83em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-success-bg text-success-text border-success-light">
                        {t("Accepted")}
                      </span>
                    </article>
                    <article className="chip cB">
                      <span className="ct">{t("Self-publishing: a survival guide")}</span>{" "}
                      <span className="ca text-[0.66em] font-medium text-foreground-muted">
                        {"Piotrek"}
                      </span>{" "}
                      <span className="hidden group-has-[#k2:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.6em] font-bold tracking-[0.04em] uppercase px-[0.83em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-success-bg text-success-text border-success-light">
                        {t("Accepted")}
                      </span>
                    </article>
                    <article className="chip cC">
                      <span className="ct">{t("Two decades of convention mishaps")}</span>{" "}
                      <span className="hidden group-has-[#k2:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.6em] font-bold tracking-[0.04em] uppercase px-[0.83em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-warning-bg text-warning-text border-warning-light">
                        {t("On hold")}
                      </span>
                    </article>
                    <article className="chip cD">
                      <span className="ct">{t("Board game prototyping workshop")}</span>{" "}
                      <span className="ca text-[0.66em] font-medium text-foreground-muted">
                        {"Radowit"}
                      </span>{" "}
                      <span className="cw hidden group-has-[#k5:checked]/krok:inline text-[0.6em] font-semibold text-secondary-hover underline underline-offset-2">
                        {t("Join the waiting list")}
                      </span>{" "}
                      <span className="hidden group-has-[#k2:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.6em] font-bold tracking-[0.04em] uppercase px-[0.83em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-success-bg text-success-text border-success-light">
                        {t("Accepted")}
                      </span>{" "}
                      <span className="hidden group-has-[#k5:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.62em] font-bold px-[0.8em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-warning-bg text-warning-text border-warning-light">
                        {t("Full · 12/12")}
                      </span>
                    </article>
                    <article className="chip cE">
                      <span className="ct">{t("Painting miniatures for beginners")}</span>{" "}
                      <span className="hidden group-has-[#k2:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.6em] font-bold tracking-[0.04em] uppercase px-[0.83em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-success-bg text-success-text border-success-light">
                        {t("Accepted")}
                      </span>{" "}
                      <span className="hidden group-has-[#k5:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.62em] font-bold px-[0.8em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-success-bg text-success-text border-success-light">
                        {t("3 spots free")}
                      </span>
                    </article>
                    <article className="chip cF">
                      <span className="ct">{t("Publisher Q&A")}</span>{" "}
                      <span className="ca text-[0.66em] font-medium text-foreground-muted">
                        {"Wytwórnia Wyobraźni"}
                      </span>{" "}
                      <span className="hidden group-has-[#k2:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.6em] font-bold tracking-[0.04em] uppercase px-[0.83em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-success-bg text-success-text border-success-light">
                        {t("Accepted")}
                      </span>{" "}
                      <span
                        className="hidden group-has-[#k3:checked]/krok:block absolute top-[0.6em] right-[0.65em] w-[1.5em] h-[1.5em] rounded-full bg-danger text-white text-[0.68em] font-extrabold leading-[1.5em] text-center"
                        aria-hidden="true"
                      >
                        {"!"}
                      </span>
                    </article>
                    <article className="chip cG">
                      <span className="ct">{t("Community meetup")}</span>{" "}
                      <span className="hidden group-has-[#k2:checked]/krok:inline-flex mt-auto self-end translate-x-[calc(0.58em_-_1px)] translate-y-[calc(0.42em_-_1px)] text-[0.6em] font-bold tracking-[0.04em] uppercase px-[0.83em] h-[2em] items-center text-box-trim-both rounded-full border whitespace-nowrap bg-info-bg text-info-text border-info-light">
                        {tc("landing scena status", "New")}
                      </span>{" "}
                      <span
                        className="hidden group-has-[#k3:checked]/krok:block absolute top-[0.6em] right-[0.65em] w-[1.5em] h-[1.5em] rounded-full bg-danger text-white text-[0.68em] font-extrabold leading-[1.5em] text-center"
                        aria-hidden="true"
                      >
                        {"!"}
                      </span>
                    </article>
                    <aside className="doorcard" aria-hidden="true">
                      <span className="text-[0.68em] font-extrabold tracking-[0.16em] max-[22.5rem]:tracking-[0.06em] uppercase text-warm-700 whitespace-nowrap">
                        {t("Workshop room")}
                      </span>
                      <p className="font-extrabold text-[0.95em] leading-[1.15] tracking-[-0.02em] mt-[0.32em] text-warm-900">
                        {t("Board game prototyping workshop")}
                      </p>
                      <p className="text-[0.7em] font-semibold text-warm-700 mt-[0.5em]">
                        {t("Saturday · 12:00 · run by Radowit")}
                      </p>
                    </aside>
                  </div>
                </div>
                <div className="mt-[1.4rem] min-h-[6.5rem]">
                  <div className="hidden group-has-[#k1:checked]/krok:block max-w-[56ch]">
                    <h3 className="font-bold text-[1.05rem] tracking-[-0.01em]">
                      <b className="text-primary-hover tabular-nums mr-[0.4rem]">{"01"}</b>
                      {t("Proposals")}
                    </h3>
                    <p className="mt-[0.35rem] text-foreground-secondary text-[0.98rem]">
                      {t(
                        "Programme creators send proposals through a form with your questions. Every proposal lands straight in the event inbox.",
                      )}
                    </p>
                  </div>
                  <div className="hidden group-has-[#k2:checked]/krok:block max-w-[56ch]">
                    <h3 className="font-bold text-[1.05rem] tracking-[-0.01em]">
                      <b className="text-primary-hover tabular-nums mr-[0.4rem]">{"02"}</b>
                      {tc("landing walkthrough step", "Review")}
                    </h3>
                    <p className="mt-[0.35rem] text-foreground-secondary text-[0.98rem]">
                      {t(
                        "You review proposals and set statuses: accepted, on hold, new. The whole team works on the same programme state.",
                      )}
                    </p>
                  </div>
                  <div className="hidden group-has-[#k3:checked]/krok:block max-w-[56ch]">
                    <h3 className="font-bold text-[1.05rem] tracking-[-0.01em]">
                      <b className="text-primary-hover tabular-nums mr-[0.4rem]">{"03"}</b>
                      {t("Schedule")}
                    </h3>
                    <p className="mt-[0.35rem] text-foreground-secondary text-[0.98rem]">
                      {t(
                        "You build the grid from tracks, rooms, and time slots. Two programme items in Room B at 15:00? Zagrajmy highlights the conflict before attendees see it.",
                      )}
                    </p>
                  </div>
                  <div className="hidden group-has-[#k4:checked]/krok:block max-w-[56ch]">
                    <h3 className="font-bold text-[1.05rem] tracking-[-0.01em]">
                      <b className="text-primary-hover tabular-nums mr-[0.4rem]">{"04"}</b>
                      {tc("landing walkthrough step", "Publish")}
                    </h3>
                    <p className="mt-[0.35rem] text-foreground-secondary text-[0.98rem]">
                      {t(
                        "You move the community meetup to the free workshop room and publish the event page. Attendees see the current programme at one address.",
                      )}
                    </p>
                  </div>
                  <div className="hidden group-has-[#k5:checked]/krok:block max-w-[56ch]">
                    <h3 className="font-bold text-[1.05rem] tracking-[-0.01em]">
                      <b className="text-primary-hover tabular-nums mr-[0.4rem]">{"05"}</b>
                      {t("Enrollment")}
                    </h3>
                    <p className="mt-[0.35rem] text-foreground-secondary text-[0.98rem]">
                      {t(
                        "You open enrollment with seat limits. A full workshop runs a waiting list, and free spots are visible right away.",
                      )}
                    </p>
                  </div>
                  <div className="hidden group-has-[#k6:checked]/krok:block max-w-[56ch]">
                    <h3 className="font-bold text-[1.05rem] tracking-[-0.01em]">
                      <b className="text-primary-hover tabular-nums mr-[0.4rem]">{"06"}</b>
                      {tc("landing walkthrough step", "Print")}
                    </h3>
                    <p className="mt-[0.35rem] text-foreground-secondary text-[0.98rem]">
                      {t(
                        "You print the schedule and the door cards straight from the current grid. A change in the programme simply means a fresh printout.",
                      )}
                    </p>
                  </div>
                </div>
              </div>
            </fieldset>
          </div>
        </section>
        <section
          className="pb-[clamp(3rem,7vh,5rem)] group-has-[#aud-gracz:checked]/aud:hidden"
          aria-label={t("Who is it for")}
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8">
            <div className="reveal card grid grid-cols-2 max-[52rem]:grid-cols-1 gap-x-10 gap-y-5 px-7 py-[1.6rem]">
              <div>
                <span className="block text-[0.74rem] font-bold tracking-[0.12em] uppercase mb-[0.4rem] text-primary-hover">
                  {t("Conference")}
                </span>
                <p className="text-foreground-secondary text-[0.98rem]">
                  <strong className="text-foreground font-semibold">
                    {t("Plays all six acts:")}
                  </strong>{" "}
                  {t(
                    "from speaker proposals, through review and the room grid, to enrollment and door printouts.",
                  )}
                </p>
              </div>
              <div>
                <span className="block text-[0.74rem] font-bold tracking-[0.12em] uppercase mb-[0.4rem] text-secondary-hover">
                  {t("Meetup")}
                </span>
                <p className="text-foreground-secondary text-[0.98rem]">
                  <strong className="text-foreground font-semibold">
                    {t("Usually starts with Publish and Enrollment.")}
                  </strong>{" "}
                  {t(
                    "When more people show up, you add proposals, the schedule, and print to a setup that already works.",
                  )}
                </p>
              </div>
            </div>
          </div>
        </section>
        <section
          className="pb-[clamp(3rem,7vh,5rem)] group-has-[#aud-gracz:checked]/aud:hidden"
          aria-label={t("Write to us")}
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8 text-center">
            <p className="text-[1.15rem] font-semibold mb-4">
              {t("Is this what your next event should look like?")}
            </p>
            <a
              className="btn btn-primary"
              href={`mailto:${contactEmail}?subject=${t("A plan for my event")}`}
            >
              {t("Run your event with Zagrajmy")}
            </a>
            <p className="mt-3 text-sm text-foreground-muted">
              {t("or write to")} <Copy variant="chip" text={contactEmail} />
            </p>
          </div>
        </section>
        <section
          className="bg-background text-foreground group-has-[#aud-gracz:checked]/aud:hidden"
          id="zapisy-grupowe"
          aria-labelledby="p1-heading"
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8 py-12 grid grid-cols-1 min-[920px]:grid-cols-[5fr_6fr] gap-11 min-[920px]:gap-16 items-center">
            <div className="min-w-0">
              <p className="mb-3 text-[0.8125rem] font-semibold tracking-[0.08em] uppercase text-secondary-hover">
                {t("Enrollment and waiting lists")}
              </p>
              <h2
                className="mb-4 text-[clamp(1.75rem,4.5vw,2.5rem)] leading-[1.12] font-bold tracking-[-0.02em]"
                id="p1-heading"
              >
                {t("A group waits together and enters together")}
              </h2>
              <p
                className="text-[1.0625rem] leading-[1.6] text-foreground-secondary max-w-[34rem] [&_strong]:text-foreground [&_strong]:font-semibold"
                dangerouslySetInnerHTML={{
                  __html: t(
                    "Friends enroll in a programme item as <strong>one group</strong>. When seats run out, the whole group joins the waiting list, and seats are assigned in submission order. The group enters only when it fits in whole, <strong>always in its place in line</strong>.",
                  ),
                }}
              />
            </div>
            <div className="min-w-0 max-w-[470px] w-full mx-auto">
              <div
                className="p1-anim bg-bg-secondary border border-border rounded-2xl shadow-[0_1px_3px_rgba(0,0,0,0.06),0_12px_32px_-18px_rgba(61,55,50,0.25)] overflow-hidden"
                aria-hidden="true"
              >
                <div className="flex items-center justify-between gap-4 px-[1.125rem] py-[0.875rem] border-b border-border">
                  <span className="font-semibold text-[0.9375rem] text-foreground">
                    {t("Call of Cthulhu: a one-shot")}
                  </span>{" "}
                  <span className="text-foreground-muted text-[1.125rem] leading-none">{"×"}</span>
                </div>
                <div className="flex gap-1 px-3 border-b border-border text-[0.8125rem] font-medium">
                  <span className="inline-flex items-center gap-[0.375rem] px-2 py-[0.625rem] text-foreground-muted border-b-2 border-transparent -mb-px">
                    <svg
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      aria-hidden="true"
                      width="20"
                      height="20"
                      className="shrink-0 w-3.5 h-3.5"
                    >
                      <path
                        fillRule="evenodd"
                        d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-7-4a1 1 0 1 1-2 0 1 1 0 0 1 2 0ZM9 9a.75.75 0 0 0 0 1.5h.253a.25.25 0 0 1 .244.304l-.459 2.066A1.75 1.75 0 0 0 10.747 15H11a.75.75 0 0 0 0-1.5h-.253a.25.25 0 0 1-.244-.304l.459-2.066A1.75 1.75 0 0 0 9.253 9H9Z"
                        clipRule="evenodd"
                      />
                    </svg>
                    {t("Info")}
                  </span>{" "}
                  <span className="inline-flex items-center gap-[0.375rem] px-2 py-[0.625rem] text-primary-hover font-semibold border-b-2 border-primary -mb-px">
                    <svg
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      aria-hidden="true"
                      width="20"
                      height="20"
                      className="shrink-0 w-3.5 h-3.5"
                    >
                      <path d="M10 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM1.49 15.326a.78.78 0 0 1-.358-.442 3 3 0 0 1 4.308-3.516 6.484 6.484 0 0 0-1.905 3.959c-.023.222-.014.442.025.654a4.97 4.97 0 0 1-2.07-.655ZM16.44 15.98a4.97 4.97 0 0 0 2.07-.654.78.78 0 0 0 .357-.442 3 3 0 0 0-4.308-3.517 6.484 6.484 0 0 1 1.907 3.96 2.32 2.32 0 0 1-.026.654ZM18 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM5.304 16.19a.844.844 0 0 1-.277-.71 5 5 0 0 1 9.947 0 .843.843 0 0 1-.277.71A6.975 6.975 0 0 1 10 18a6.974 6.974 0 0 1-4.696-1.81Z" />
                    </svg>
                    {t("Participants")}{" "}
                    <span className="p1-swap inline-flex items-center justify-center min-w-5 px-[0.3125rem] py-px rounded-md text-[0.6875rem] font-semibold tabular-nums leading-[1.2] bg-bg-tertiary text-foreground-secondary">
                      <span className="p1-n8">{"4"}</span>
                      <span className="p1-n7">{"3"}</span>
                      <span className="p1-n6">{"2"}</span>
                    </span>{" "}
                    <span className="p1-swap inline-flex items-center justify-center min-w-5 px-[0.3125rem] py-px rounded-md text-[0.6875rem] font-semibold tabular-nums leading-[1.2] bg-warning-bg text-warning-text">
                      <span className="p1-old">{"+3"}</span>
                      <span className="p1-new">{"+1"}</span>
                    </span>{" "}
                  </span>
                </div>
                <div className="px-[1.125rem] pt-4 pb-[1.125rem]">
                  <p className="mb-2 text-[0.8125rem] font-semibold text-foreground-secondary tabular-nums">
                    {tc("landing group demo", "Enrolled")}
                    {" ("}
                    <span className="p1-swap">
                      <span className="p1-n8">{"4"}</span>
                      <span className="p1-n7">{"3"}</span>
                      <span className="p1-n6">{"2"}</span>
                    </span>
                    {"/4)"}
                  </p>
                  <div className="flow-root min-h-[calc(4*(var(--p1-row)+0.375rem))]">
                    <div className="p1-fold p1-out p1-out1">
                      <div className="flex items-center gap-[0.5625rem] bg-bg-tertiary rounded-[0.625rem] px-[0.625rem] py-[0.375rem] text-sm font-medium text-foreground">
                        <span className="w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-info-bg text-info-text">
                          {"MA"}
                        </span>
                        {"Marek"}
                      </div>
                    </div>
                    <div className="p1-fold">
                      <div className="flex items-center gap-[0.5625rem] bg-bg-tertiary rounded-[0.625rem] px-[0.625rem] py-[0.375rem] text-sm font-medium text-foreground">
                        <span className="w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-secondary-light text-secondary-hover">
                          {"ZO"}
                        </span>
                        {"Zosia"}
                      </div>
                    </div>
                    <div className="p1-fold">
                      <div className="flex items-center gap-[0.5625rem] bg-bg-tertiary rounded-[0.625rem] px-[0.625rem] py-[0.375rem] text-sm font-medium text-foreground">
                        <span className="w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-success-bg text-success-text">
                          {"KU"}
                        </span>
                        {"Kuba"}
                      </div>
                    </div>
                    <div className="p1-fold p1-out p1-out2">
                      <div className="flex items-center gap-[0.5625rem] bg-bg-tertiary rounded-[0.625rem] px-[0.625rem] py-[0.375rem] text-sm font-medium text-foreground">
                        <span className="w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-secondary-light text-secondary-hover">
                          {"WO"}
                        </span>
                        {"Wojtek"}
                      </div>
                    </div>
                    <div className="p1-fold p1-in">
                      <div className="flex items-center gap-[0.5625rem] bg-bg-tertiary rounded-[0.625rem] px-[0.625rem] py-[0.375rem] text-sm font-medium text-foreground">
                        <span className="w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-success-bg text-success-text">
                          {"AL"}
                        </span>
                        {"Ala"}
                      </div>
                    </div>
                    <div className="p1-fold p1-in">
                      <div className="flex items-center gap-[0.5625rem] bg-bg-tertiary rounded-[0.625rem] px-[0.625rem] py-[0.375rem] text-sm font-medium text-foreground">
                        <span className="w-6 h-6 flex-none rounded-full border border-bg-secondary grid place-items-center text-[0.625rem] font-semibold tracking-[0.02em] bg-secondary-light text-secondary-hover">
                          {"OL"}
                        </span>
                        {"Ola"}
                      </div>
                    </div>
                  </div>
                  <p className="mt-4 mb-2 text-[0.8125rem] font-semibold text-foreground-secondary tabular-nums">
                    {t("Waiting list")}
                  </p>
                  <div className="flow-root min-h-[calc(var(--p1-group)+var(--p1-row)+0.75rem)]">
                    <div className="p1-groupfold p1-out p1-grpout">
                      <div className="p1-group relative border border-secondary bg-secondary-light/55 rounded-[0.8125rem] p-[0.3125rem] mt-[0.625rem]">
                        <span className="absolute -top-[0.5625rem] right-[0.625rem] inline-flex h-[1.125rem] items-center text-[0.65rem]/none font-semibold tracking-[0.03em] text-box-trim-both text-secondary-hover bg-secondary-light border border-secondary rounded-full px-[0.4375rem]">
                          {t("group")}
                        </span>
                        <div className="p1-fold">
                          <div className="flex items-center gap-[0.5625rem] bg-bg-tertiary rounded-[0.625rem] px-[0.625rem] py-[0.375rem] text-sm font-medium text-foreground">
                            <span className="w-6 h-6 flex-none rounded-[0.4375rem] bg-warning-bg border border-warning-light text-warning-text grid place-items-center text-xs font-bold tabular-nums">
                              {"1"}
                            </span>
                            {"Ala"}
                            <span className="ml-auto text-xs font-normal text-foreground-muted tabular-nums whitespace-nowrap">
                              {t("4 Jul, 14:31")}
                            </span>
                          </div>
                        </div>
                        <div className="p1-fold">
                          <div className="flex items-center gap-[0.5625rem] bg-bg-tertiary rounded-[0.625rem] px-[0.625rem] py-[0.375rem] text-sm font-medium text-foreground">
                            <span className="w-6 h-6 flex-none rounded-[0.4375rem] bg-warning-bg border border-warning-light text-warning-text grid place-items-center text-xs font-bold tabular-nums">
                              {"2"}
                            </span>
                            {"Ola"}
                            <span className="ml-auto text-xs font-normal text-foreground-muted tabular-nums whitespace-nowrap">
                              {t("4 Jul, 14:31")}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="p1-fold">
                      <div className="flex items-center gap-[0.5625rem] bg-bg-tertiary rounded-[0.625rem] px-[0.625rem] py-[0.375rem] text-sm font-medium text-foreground">
                        <span className="p1-swap w-6 h-6 flex-none rounded-[0.4375rem] bg-warning-bg border border-warning-light text-warning-text place-items-center text-xs font-bold tabular-nums">
                          <span className="p1-old">{"3"}</span>
                          <span className="p1-new">{"1"}</span>
                        </span>{" "}
                        {"Basia"}
                        <span className="ml-auto text-xs font-normal text-foreground-muted tabular-nums whitespace-nowrap">
                          {t("4 Jul, 15:02")}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div className="p1-cap p1-anim" aria-hidden="true">
                <p className="p1-cap1 text-pretty">
                  {t("The group needs two seats. Nobody splits it up, and nobody skips past it.")}
                </p>
                <p className="p1-cap2 text-pretty">
                  {t(
                    "Two seats free up: Ala and Ola enter together, and Basia moves to the front of the queue.",
                  )}
                </p>
              </div>
              <p className="sr-only">
                {t(
                  "An animated demonstration of the waiting list: the programme item is full (4/4), and Ala and Ola wait in the queue as one group, with Basia in third place. When one person cancels (3/4), nobody enters: the group needs two seats and nobody splits it up or skips past it. Only when a second person cancels (2/4) do Ala and Ola enter the enrolled list together (4/4), and Basia moves from third to first place in the queue.",
                )}
              </p>
            </div>
          </div>
        </section>
        <section
          className="py-[clamp(3.5rem,8vh,6rem)] bg-bg-tertiary border-y border-border group-has-[#aud-gracz:checked]/aud:hidden"
          aria-labelledby="pr-heading"
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8 grid grid-cols-[minmax(0,26rem)_minmax(0,1fr)] gap-12 items-center max-[56rem]:grid-cols-1">
            <div>
              <p className="text-[0.78rem] font-bold tracking-[0.12em] uppercase text-primary-hover mb-2">
                {tc("landing walkthrough step", "Print")}
              </p>
              <h2
                id="pr-heading"
                className="text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12]"
              >
                {t("Ctrl+P and done")}
              </h2>
              <p className="mt-4 text-foreground-secondary">
                {t(
                  "The full schedule, the day plan, and the door cards for every room are plain pages in the browser. You open, print, hang. A change in the programme means a fresh printout instead of an evening of assembling files.",
                )}
              </p>
              <p className="mt-[1.4rem] inline-flex items-center gap-2">
                <span
                  className="inline-flex items-center gap-[0.4rem] border border-border rounded-lg bg-bg-secondary px-[0.8rem] py-[0.45rem] font-semibold text-[0.9rem]"
                  aria-hidden="true"
                >
                  <span>{"🖨"}</span> {t("Print")}
                </span>
                <span className="text-[0.85rem] text-foreground-muted">
                  {t("or Ctrl+P (⌘P on a Mac)")}
                </span>
              </p>
            </div>
            <div
              className="relative w-full max-w-[36rem] justify-self-end min-h-[22rem] max-[36rem]:min-h-[26rem]"
              role="img"
              aria-label={t(
                "Sample printouts: the Saturday schedule in A4 and a door card for the Workshop room.",
              )}
            >
              <div
                className="absolute bg-white dark:bg-[#f2efeb] text-[#1c1917] rounded-lg shadow-[0_10px_30px_rgba(0,0,0,0.12)] px-[1.4rem] py-[1.3rem] w-[min(24rem,88%)] left-0 top-0 rotate-[-1.4deg]"
                aria-hidden="true"
              >
                <p className="text-[0.65rem] tracking-[0.1em] uppercase text-[#78716c]">
                  {t("Board Game Days 2026")}
                  {" · "}
                  {t("Saturday, 14 March")}
                </p>
                <h3 className="text-[1.15rem] font-extrabold mt-[0.2rem] mb-[0.7rem]">
                  {t("Schedule")}
                </h3>
                <div className="flex gap-[0.8rem] border-t border-[#e7e5e4] py-[0.45rem] text-[0.82rem]">
                  <b className="tabular-nums font-semibold text-[#78716c] min-w-12">{"10:00"}</b>{" "}
                  {t("Opening talk")}
                  {" · "}
                  {t("Room A")}
                </div>
                <div className="flex gap-[0.8rem] border-t border-[#e7e5e4] py-[0.45rem] text-[0.82rem]">
                  <b className="tabular-nums font-semibold text-[#78716c] min-w-12">{"10:00"}</b>{" "}
                  {t("Self-publishing: a survival guide")}
                  {" · "}
                  {t("Room B")}
                </div>
                <div className="flex gap-[0.8rem] border-t border-[#e7e5e4] py-[0.45rem] text-[0.82rem]">
                  <b className="tabular-nums font-semibold text-[#78716c] min-w-12">{"12:00"}</b>{" "}
                  {t("Board game prototyping workshop")}
                  {" · "}
                  {t("Workshop room")}
                </div>
                <div className="flex gap-[0.8rem] border-t border-[#e7e5e4] py-[0.45rem] text-[0.82rem]">
                  <b className="tabular-nums font-semibold text-[#78716c] min-w-12">{"15:00"}</b>{" "}
                  {t("Painting miniatures for beginners")}
                  {" · "}
                  {t("Room A")}
                </div>
                <p className="mt-3 text-[0.72rem] text-[#78716c] tabular-nums">
                  {t("saturday-schedule.pdf")}
                  {" · "}
                  {t("A4 \u00b7 ready to print")}
                </p>
              </div>
              <div
                className="absolute bg-white dark:bg-[#f2efeb] text-[#1c1917] rounded-lg shadow-[0_10px_30px_rgba(0,0,0,0.12)] px-[1.4rem] py-[1.3rem] w-[min(16rem,70%)] right-0 bottom-0 rotate-[2deg] max-[36rem]:-bottom-4"
                aria-hidden="true"
              >
                <p className="text-[0.65rem] tracking-[0.1em] uppercase text-[#78716c]">
                  {t("Door card")}
                </p>
                <h3 className="text-[1.15rem] font-extrabold mt-[0.2rem] mb-[0.7rem]">
                  {t("Workshop room")}
                </h3>
                <div className="flex gap-[0.8rem] border-t border-[#e7e5e4] py-[0.45rem] text-[0.82rem]">
                  <b className="tabular-nums font-semibold text-[#78716c] min-w-12">{"12:00"}</b>{" "}
                  {t("Board game prototyping workshop")}
                </div>
                <div className="flex gap-[0.8rem] border-t border-[#e7e5e4] py-[0.45rem] text-[0.82rem]">
                  <b className="tabular-nums font-semibold text-[#78716c] min-w-12">{"15:00"}</b>{" "}
                  {t("Publisher Q&A")}
                </div>
              </div>
            </div>
          </div>
        </section>
        <section
          className="bg-bg-secondary border-y border-border py-16 group-has-[#aud-gracz:checked]/aud:hidden"
          aria-labelledby="objections-heading"
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8">
            <h2
              id="objections-heading"
              className="reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] text-balance"
            >
              {t("Frequently asked questions")}
            </h2>
            <div className="mt-4 max-w-2xl divide-y divide-border">
              <div className="reveal py-5">
                <h3 className="text-[1.08rem] font-bold tracking-[-0.01em]">
                  {t("What happens after the email?")}
                </h3>
                <ol className="mt-3 list-decimal space-y-2 ps-5 text-[0.95rem] text-foreground-secondary">
                  <li>{t("We reply and set up a short call about how your event works.")}</li>
                  <li>
                    {t("We set up the first version: proposals, rooms, time slots, the page.")}
                  </li>
                  <li>
                    {t("You click through it with us and we publish when you decide it is ready.")}
                  </li>
                </ol>
              </div>
              <div className="reveal py-5">
                <h3 className="text-[1.08rem] font-bold tracking-[-0.01em]">
                  {t("Do I have to retype everything from spreadsheets?")}
                </h3>
                <p className="mt-[0.6rem] text-[0.95rem] text-foreground-secondary">
                  {t(
                    "Zagrajmy can collect session proposals, but it can also import your existing data from Google Sheets. You come in with what you already have instead of starting from an empty table.",
                  )}
                </p>
              </div>
              <div className="reveal py-5">
                <h3 className="text-[1.08rem] font-bold tracking-[-0.01em]">
                  {t("And if I run a small meetup?")}
                </h3>
                <p className="mt-[0.6rem] text-[0.95rem] text-foreground-secondary">
                  {t(
                    "A meetup gets the event page and enrollment with seat limits right away. Setup is one short call, and when you grow into speaker proposals and a room grid, you add them to a setup that already works.",
                  )}
                </p>
              </div>
              <div className="reveal pt-5">
                <h3 className="text-[1.08rem] font-bold tracking-[-0.01em]">
                  {t("How much does it cost?")}
                </h3>
                <p className="mt-[0.6rem] text-[0.95rem] text-foreground-secondary">
                  {t(
                    "Small meetups — free. For conventions and conferences we agree on terms matched to the scale of the event; before you decide anything, you get a concrete written proposal.",
                  )}
                </p>
                <p className="mt-[0.6rem] text-[0.95rem] text-foreground-secondary">
                  {t("Zagrajmy is open source (AGPL), so you can run it yourself.")}
                </p>
              </div>
            </div>
          </div>
        </section>
        <section
          className="py-16 group-has-[#aud-gracz:checked]/aud:hidden"
          aria-labelledby="quotes-heading"
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8">
            <h2
              id="quotes-heading"
              className="reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] max-w-[24ch]"
            >
              {t("What organizers say")}
            </h2>
            <div className="mt-9 grid grid-cols-2 max-[56rem]:grid-cols-1 max-[56rem]:max-w-[40rem] gap-5">
              <figure className="reveal bg-bg-secondary border border-border rounded-[1.1rem] shadow-sm px-6 py-[1.4rem] flex flex-col gap-5">
                <blockquote className="text-foreground-secondary text-[0.98rem] leading-[1.65] flex-1">
                  {
                    "Wreszcie system, który jest dobry zarówno w nawigacji od zewnątrz, jak i wprowadzaniu danych od wewnątrz. Prezentacja danych lepsza niż w innych aplikacjach, jest nawet integracja z Konwencikiem. Nic, tylko czekać na więcej zaskakujących bajerów."
                  }
                </blockquote>
                <figcaption className="flex items-center justify-between gap-3 border-t border-border pt-4 text-[0.82rem] text-foreground-muted">
                  <span>{"Hory-portier · Kapitularz"}</span>{" "}
                  <img
                    src="/static/landing/kapitularz-mark.svg"
                    alt=""
                    width="40"
                    height="32"
                    loading="lazy"
                    className="h-8 w-10 flex-none object-contain opacity-40 brightness-0 dark:invert"
                  />
                </figcaption>
              </figure>
              <figure className="reveal bg-bg-secondary border border-border rounded-[1.1rem] shadow-sm px-6 py-[1.4rem] flex flex-col gap-5">
                <blockquote className="text-foreground-secondary text-[0.98rem] leading-[1.65] flex-1">
                  {
                    "Teraz używam Zagrajmy po raz pierwszy w sposób docelowy, czyli klepanie programu, i choć wcześniej lekko się obawiałam, czy ogarnę i czy będzie działać, to TAK, jest spoczi pod kątem experience!"
                  }
                </blockquote>
                <figcaption className="flex items-center justify-between gap-3 border-t border-border pt-4 text-[0.82rem] text-foreground-muted">
                  <span>{"Gosia · Kapitularz"}</span>{" "}
                  <img
                    src="/static/landing/kapitularz-mark.svg"
                    alt=""
                    width="40"
                    height="32"
                    loading="lazy"
                    className="h-8 w-10 flex-none object-contain opacity-40 brightness-0 dark:invert"
                  />
                </figcaption>
              </figure>
              <figure className="reveal bg-bg-secondary border border-border rounded-[1.1rem] shadow-sm px-6 py-[1.4rem] flex flex-col gap-5">
                <blockquote className="text-foreground-secondary text-[0.98rem] leading-[1.65] flex-1">
                  {
                    "Aplikacja idealnie sprawdziła się przy obsłudze kolosalnej skali wydarzenia: ponad 900 godzin programu, w tym licznych prelekcji, paneli, warsztatów i atrakcji, a także przy koordynacji prelegentów, gości czy sal."
                  }
                </blockquote>
                <figcaption className="flex items-center justify-between gap-3 border-t border-border pt-4 text-[0.82rem] text-foreground-muted">
                  <span>{"Sowa · Kapitularz"}</span>{" "}
                  <img
                    src="/static/landing/kapitularz-mark.svg"
                    alt=""
                    width="40"
                    height="32"
                    loading="lazy"
                    className="h-8 w-10 flex-none object-contain opacity-40 brightness-0 dark:invert"
                  />
                </figcaption>
              </figure>
              <figure className="reveal bg-bg-secondary border border-border rounded-[1.1rem] shadow-sm px-6 py-[1.4rem] flex flex-col gap-5">
                <blockquote className="text-foreground-secondary text-[0.98rem] leading-[1.65] flex-1">
                  {
                    "Widzę jaki potencjał i pomoc jest w takiej aplikacji. Fajna sprawa. Wcześniej wszystko analogowo było. Pewnie trzeba by trzymać większy reżim w pewnych sprawach przy wprowadzaniu danych, jest kilka rzeczy których nie do końca czuję, ale wygoda jest."
                  }
                </blockquote>
                <figcaption className="flex items-center justify-between gap-3 border-t border-border pt-4 text-[0.82rem] text-foreground-muted">
                  <span className="flex items-center gap-1.25 dark:gap-1.5">
                    {" "}
                    <span
                      aria-hidden="true"
                      className="rounded-full dark:outline dark:outline-border"
                    >
                      <div
                        className="size-6 shrink-0 relative"
                        role="img"
                        data-ph-block=""
                        aria-label="Mamert"
                      >
                        <div className="absolute inset-0 border border-white/80 dark:border-neutral-900  rounded-full overflow-hidden">
                          <div
                            className="absolute inset-0 bg-teal-400 flex items-center justify-center"
                            aria-hidden="true"
                          >
                            <span
                              className="text-xs font-semibold text-neutral-900"
                              data-ph-mask=""
                            >
                              {"MA"}
                            </span>
                          </div>
                          <img
                            src="/static/landing/mamert.webp"
                            alt=""
                            width="32"
                            height="32"
                            className="absolute inset-0 h-full w-full object-cover"
                            loading="lazy"
                            data-avatar-image=""
                          />
                        </div>
                      </div>
                    </span>{" "}
                    <span>{"Mamert · Bachanalia Fantastyczne"}</span>{" "}
                  </span>{" "}
                  <img
                    src="/static/landing/bachanalia-mark.svg"
                    alt=""
                    width="40"
                    height="32"
                    loading="lazy"
                    className="h-8 w-10 flex-none object-contain opacity-40 brightness-0 dark:invert"
                  />
                </figcaption>
              </figure>
            </div>
          </div>
        </section>
        <section
          className="pt-16 pb-4 group-has-[#aud-gracz:checked]/aud:hidden"
          aria-labelledby="final-heading"
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8">
            <div className="dark reveal bg-warm-900 text-warm-50 rounded-3xl px-4 py-10 text-left sm:px-8 sm:py-14 sm:text-center [&_:focus-visible]:outline-[#fdfcfb] print:bg-transparent print:border print:border-border print:text-foreground">
              <h2
                id="final-heading"
                className="text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] text-warm-50 print:text-foreground"
              >
                {t("Have an event to run?")}
              </h2>
              <p className="mt-4 sm:mx-auto max-w-[34rem] text-warm-400 text-[1.05rem] print:text-foreground-secondary">
                {t(
                  "Write to us. We will map your process into Zagrajmy and prepare a first version of your event to click through.",
                )}
              </p>
              <ContactCta
                email={contactEmail}
                className="mt-[2.2rem] sm:justify-center sm:gap-4"
                noteClassName="max-w-[34rem] sm:mx-auto"
              />
            </div>
          </div>
        </section>
        <section
          className="hidden group-has-[#aud-gracz:checked]/aud:block pt-10 pb-[4.5rem] max-[30rem]:pt-6"
          aria-labelledby="g-hero-heading"
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8">
            <div className="ld d1 mb-6 flex justify-end max-[30rem]:justify-center lg:float-right lg:mb-0 lg:ml-8">
              <div
                className="ld d0 inline-flex gap-[0.2rem] bg-bg-tertiary border border-border rounded-full p-[0.22rem]"
                role="group"
                aria-label={t("Choose page view")}
              >
                <label
                  htmlFor="aud-org"
                  className="cursor-pointer select-none text-[0.86rem] font-semibold text-foreground-secondary px-[0.85rem] py-[0.32rem] rounded-full transition-colors hover:text-foreground group-has-[#aud-org:checked]/aud:bg-bg-secondary group-has-[#aud-org:checked]/aud:text-foreground group-has-[#aud-org:checked]/aud:shadow-sm group-has-[#aud-org:focus-visible]/aud:outline-2 group-has-[#aud-org:focus-visible]/aud:outline-primary group-has-[#aud-org:focus-visible]/aud:outline-offset-2"
                >
                  {t("For organizers")}
                </label>{" "}
                <label
                  htmlFor="aud-gracz"
                  className="cursor-pointer select-none text-[0.86rem] font-semibold text-foreground-secondary px-[0.85rem] py-[0.32rem] rounded-full transition-colors hover:text-foreground group-has-[#aud-gracz:checked]/aud:bg-bg-secondary group-has-[#aud-gracz:checked]/aud:text-foreground group-has-[#aud-gracz:checked]/aud:shadow-sm group-has-[#aud-gracz:focus-visible]/aud:outline-2 group-has-[#aud-gracz:focus-visible]/aud:outline-primary group-has-[#aud-gracz:focus-visible]/aud:outline-offset-2"
                >
                  {t("For players")}
                </label>
              </div>
            </div>
            <h1
              id="g-hero-heading"
              className="ld d2 text-[clamp(2rem,4.6vw,3.25rem)] font-extrabold tracking-[-0.03em] leading-[1.08] max-w-[52rem] text-balance"
            >
              {t("Your table, your game,")}{" "}
              <span className="text-primary-hover dark:text-primary">{t("one link")}</span>
              {"."}
            </h1>
            <p className="ld d3 mt-[1.4rem] text-[clamp(1.05rem,2vw,1.25rem)] text-foreground-secondary max-w-xl">
              {t(
                'You run an Encounter, send friends the link, and they click "I\'m in". You see right away who is coming and how many seats are left.',
              )}
            </p>
            <div className="ld d4 mt-[2.2rem] flex flex-wrap items-center gap-4 max-[26rem]:*:w-full">
              {encountersEnabled && (
                <a className="btn btn-primary" href="/encounters/create/">
                  {t("Run an Encounter")}
                </a>
              )}
            </div>
            <p className="ld d5 mt-[1.6rem] text-[0.95rem]">
              <a
                className="text-foreground-muted font-medium underline underline-offset-[3px] decoration-border hover:text-foreground"
                href="#g-conventions-heading"
              >
                {t("Browse events")}
              </a>
            </p>
          </div>
        </section>
        <section
          className="hidden group-has-[#aud-gracz:checked]/aud:block pt-[clamp(2.5rem,6vh,4.5rem)] pb-[clamp(3.5rem,8vh,6rem)]"
          aria-labelledby="g-feed-heading"
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8 grid grid-cols-[minmax(0,6fr)_minmax(0,5fr)] gap-12 items-center max-[900px]:grid-cols-1 max-[900px]:gap-8">
            <div>
              <p className="reveal text-[0.78rem] font-bold tracking-[0.11em] uppercase text-foreground-muted mb-3">
                {t("Open Encounters")}
              </p>
              <h2
                id="g-feed-heading"
                className="reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] max-w-[24ch]"
              >
                {t("Somewhere here a board is already being laid out")}
              </h2>
              <p className="reveal mt-4 text-[1.05rem] text-foreground-secondary max-w-[34rem]">
                {t(
                  'Some Encounters are open to everyone. You browse the list, pick a table, and click "I\'m in". The rest is just playing.',
                )}
              </p>
              <p className="reveal mt-[1.6rem] text-[0.95rem]">
                <a
                  className="text-foreground-muted font-medium underline underline-offset-[3px] decoration-border hover:text-foreground"
                  href="/"
                >
                  {t("See open Encounters on the events page")}
                </a>
              </p>
            </div>
            <div className="max-w-[420px] justify-self-end w-full max-[900px]:justify-self-start">
              {encounters.length > 0 ? (
                <OpenEncounters encounters={encounters} />
              ) : (
                <>
                  <span className="sr-only">
                    {t(
                      'Animation: someone runs a new open Encounter, "Avalon on Friday night", which appears at the top of the list, and the number of people enrolled grows from one to three.',
                    )}
                  </span>
                  <div className="flex justify-between items-baseline mb-3" aria-hidden="true">
                    <span className="text-[0.7rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted">
                      {t("Open Encounters")}
                    </span>{" "}
                    <span className="text-[0.72rem] text-foreground-muted">
                      {"zagrajmy.net/encounters"}
                    </span>
                  </div>
                  <div className="g-slot" aria-hidden="true">
                    <div>
                      <article className="g-new card px-[1.1rem] py-4 mb-3">
                        <h3 className="text-[1.05rem] font-bold tracking-[-0.01em] mb-2">
                          {t("Avalon on Friday night")}
                        </h3>
                        <p className="flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1">
                          <svg
                            className="w-3.5 h-3.5 flex-none text-foreground-muted"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                          >
                            <rect x="4" y="4" width="16" height="16" rx="3" />
                            <circle cx="9" cy="9" r="1.3" fill="currentColor" stroke="none" />
                            <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
                            <circle cx="15" cy="15" r="1.3" fill="currentColor" stroke="none" />
                          </svg>
                          {t("The Resistance: Avalon")}
                        </p>
                        <p className="flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1">
                          <svg
                            className="w-3.5 h-3.5 flex-none text-foreground-muted"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                          >
                            <circle cx="12" cy="12" r="9" />
                            <path d="M12 7v5l3 2" />
                          </svg>
                          {t("Friday, 20:30")}
                        </p>
                        <p className="flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1">
                          <svg
                            className="w-3.5 h-3.5 flex-none text-foreground-muted"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                          >
                            <path d="M12 21s-6-5-6-10a6 6 0 1 1 12 0c0 5-6 10-6 10z" />
                            <circle cx="12" cy="11" r="2" />
                          </svg>
                          {t("at Marek's, Mokotów")}
                        </p>
                        <div className="flex justify-between items-center mt-[0.7rem]">
                          <span className="flex -space-x-[7px]">
                            {" "}
                            <span className="w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#f2e3d0] text-[#7a4d1d]">
                              {"MK"}
                            </span>{" "}
                            <span className="g-a2 w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#e6d7f2] text-[#5b3a7e]">
                              {"AN"}
                            </span>{" "}
                            <span className="g-a3 w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#f0d9e2] text-[#803a58]">
                              {"JB"}
                            </span>{" "}
                          </span>{" "}
                          <span className="inline-flex items-center gap-[0.35rem] text-secondary font-semibold text-[0.86rem] tabular-nums">
                            <svg
                              className="w-[15px] h-[15px]"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                            >
                              <circle cx="9" cy="8" r="3" />
                              <path d="M4 20c0-3 2.2-5 5-5s5 2 5 5" />
                              <circle cx="17" cy="9" r="2.5" />
                              <path d="M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4" />
                            </svg>{" "}
                            <span className="h-[1.25em] overflow-hidden leading-[1.25]">
                              <span className="g-tickstrip">
                                <span>{"1/4"}</span>
                                <span>{"2/4"}</span>
                                <span>{"3/4"}</span>
                              </span>
                            </span>
                          </span>
                        </div>
                      </article>
                    </div>
                  </div>
                  <article className="card px-[1.1rem] py-4 mb-3">
                    <h3 className="text-[1.05rem] font-bold tracking-[-0.01em] mb-2">
                      {t("Root for four")}
                    </h3>
                    <p className="flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1">
                      <svg
                        className="w-3.5 h-3.5 flex-none text-foreground-muted"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <rect x="4" y="4" width="16" height="16" rx="3" />
                        <circle cx="9" cy="9" r="1.3" fill="currentColor" stroke="none" />
                        <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
                        <circle cx="15" cy="15" r="1.3" fill="currentColor" stroke="none" />
                      </svg>
                      {"Root"}
                    </p>
                    <p className="flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1">
                      <svg
                        className="w-3.5 h-3.5 flex-none text-foreground-muted"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 7v5l3 2" />
                      </svg>
                      {t("Wednesday, 18:00")}
                    </p>
                    <p className="flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1">
                      <svg
                        className="w-3.5 h-3.5 flex-none text-foreground-muted"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <path d="M12 21s-6-5-6-10a6 6 0 1 1 12 0c0 5-6 10-6 10z" />
                        <circle cx="12" cy="11" r="2" />
                      </svg>
                      {t("Planszówkarnia, the big table")}
                    </p>
                    <div className="flex justify-between items-center mt-[0.7rem]">
                      <span className="flex -space-x-[7px]" aria-hidden="true">
                        {" "}
                        <span className="w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#d5e8f2] text-[#2b5a75]">
                          {"PK"}
                        </span>{" "}
                        <span className="w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#d9f0dd] text-[#2d6a3f]">
                          {"RA"}
                        </span>{" "}
                        <span className="w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#e6d7f2] text-[#5b3a7e]">
                          {"OW"}
                        </span>{" "}
                      </span>{" "}
                      <span className="inline-flex items-center gap-[0.35rem] text-secondary font-semibold text-[0.86rem] tabular-nums">
                        <svg
                          className="w-[15px] h-[15px]"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <circle cx="9" cy="8" r="3" />
                          <path d="M4 20c0-3 2.2-5 5-5s5 2 5 5" />
                          <circle cx="17" cy="9" r="2.5" />
                          <path d="M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4" />
                        </svg>
                        {"3/4"}
                      </span>
                    </div>
                  </article>
                  <article className="card px-[1.1rem] py-4 mb-3">
                    <h3 className="text-[1.05rem] font-bold tracking-[-0.01em] mb-2">
                      {t("The Witcher after dark")}
                    </h3>
                    <p className="flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1">
                      <svg
                        className="w-3.5 h-3.5 flex-none text-foreground-muted"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <rect x="4" y="4" width="16" height="16" rx="3" />
                        <circle cx="9" cy="9" r="1.3" fill="currentColor" stroke="none" />
                        <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
                        <circle cx="15" cy="15" r="1.3" fill="currentColor" stroke="none" />
                      </svg>
                      {t("The Witcher TRPG, an RPG session")}
                    </p>
                    <p className="flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1">
                      <svg
                        className="w-3.5 h-3.5 flex-none text-foreground-muted"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 7v5l3 2" />
                      </svg>
                      {t("Saturday, 17:00")}
                    </p>
                    <p className="flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1">
                      <svg
                        className="w-3.5 h-3.5 flex-none text-foreground-muted"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <path d="M12 21s-6-5-6-10a6 6 0 1 1 12 0c0 5-6 10-6 10z" />
                        <circle cx="12" cy="11" r="2" />
                      </svg>
                      {t("Fantasy club, room B")}
                    </p>
                    <div className="flex justify-between items-center mt-[0.7rem]">
                      <span className="flex -space-x-[7px]" aria-hidden="true">
                        {" "}
                        <span className="w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#f0d9e2] text-[#803a58]">
                          {"BK"}
                        </span>{" "}
                        <span className="w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#f2e3d0] text-[#7a4d1d]">
                          {"TS"}
                        </span>{" "}
                      </span>{" "}
                      <span className="inline-flex items-center gap-[0.35rem] text-secondary font-semibold text-[0.86rem] tabular-nums">
                        <svg
                          className="w-[15px] h-[15px]"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <circle cx="9" cy="8" r="3" />
                          <path d="M4 20c0-3 2.2-5 5-5s5 2 5 5" />
                          <circle cx="17" cy="9" r="2.5" />
                          <path d="M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4" />
                        </svg>
                        {"4/5"}
                      </span>
                    </div>
                  </article>
                  <article className="card px-[1.1rem] py-4">
                    <h3 className="text-[1.05rem] font-bold tracking-[-0.01em] mb-2">
                      {t("Morning Terraforming")}
                    </h3>
                    <p className="flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1">
                      <svg
                        className="w-3.5 h-3.5 flex-none text-foreground-muted"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <rect x="4" y="4" width="16" height="16" rx="3" />
                        <circle cx="9" cy="9" r="1.3" fill="currentColor" stroke="none" />
                        <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
                        <circle cx="15" cy="15" r="1.3" fill="currentColor" stroke="none" />
                      </svg>
                      {t("Terraforming Mars")}
                    </p>
                    <p className="flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1">
                      <svg
                        className="w-3.5 h-3.5 flex-none text-foreground-muted"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 7v5l3 2" />
                      </svg>
                      {t("Sunday, 10:00")}
                    </p>
                    <p className="flex gap-2 items-center text-foreground-secondary text-[0.84rem] mt-1">
                      <svg
                        className="w-3.5 h-3.5 flex-none text-foreground-muted"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <path d="M12 21s-6-5-6-10a6 6 0 1 1 12 0c0 5-6 10-6 10z" />
                        <circle cx="12" cy="11" r="2" />
                      </svg>
                      {t("Pionek café")}
                    </p>
                    <div className="flex justify-between items-center mt-[0.7rem]">
                      <span className="flex -space-x-[7px]" aria-hidden="true">
                        {" "}
                        <span className="w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#d9f0dd] text-[#2d6a3f]">
                          {"KL"}
                        </span>{" "}
                        <span className="w-6 h-6 rounded-full border-2 border-bg-secondary grid place-items-center text-[0.56rem] font-bold bg-[#d5e8f2] text-[#2b5a75]">
                          {"MW"}
                        </span>{" "}
                      </span>{" "}
                      <span className="inline-flex items-center gap-[0.35rem] text-secondary font-semibold text-[0.86rem] tabular-nums">
                        <svg
                          className="w-[15px] h-[15px]"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <circle cx="9" cy="8" r="3" />
                          <path d="M4 20c0-3 2.2-5 5-5s5 2 5 5" />
                          <circle cx="17" cy="9" r="2.5" />
                          <path d="M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4" />
                        </svg>
                        {"2/5"}
                      </span>
                    </div>
                  </article>
                </>
              )}
            </div>
          </div>
        </section>
        <section
          className="hidden group-has-[#aud-gracz:checked]/aud:block bg-background text-foreground px-5 py-[4.5rem] max-[620px]:px-4 max-[620px]:py-12"
          aria-labelledby="e1-heading"
        >
          <div className="max-w-[1080px] mx-auto grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-12 items-center max-[900px]:grid-cols-1 max-[900px]:gap-8">
            <div>
              <p className="text-[0.8rem] font-semibold tracking-[0.12em] uppercase text-primary">
                {t("The Encounter page")}
              </p>
              <h2
                className="text-[clamp(1.7rem,3.5vw,2.4rem)] font-extrabold leading-[1.12] tracking-[-0.02em] mt-3 mb-4"
                id="e1-heading"
              >
                {t("One page instead of twenty messages")}
              </h2>
              <p className="text-[1.05rem] leading-[1.6] text-foreground-secondary">
                {t(
                  "Every Encounter gets its own page: game, time, place, the participant list, and free seats in one view. The same link works as a QR code, and the countdown shows how much time is left until the game.",
                )}
              </p>
            </div>
            <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4 items-start max-[620px]:grid-cols-1">
              <span className="sr-only">
                {t(
                  "A preview of an encounter page: Brass: Birmingham on Thursday, with tiles with the game, time, place, and free seats, a participant list, a countdown of 2 days, 7 hours and 58 minutes left until the encounter, and a link to share.",
                )}
              </span>
              <div className="card p-5" aria-hidden="true">
                <p className="italic text-[0.85rem] text-foreground-secondary">
                  {t("Piotrek invites you to an encounter")}
                </p>
                <h3 className="text-[1.3rem] font-bold tracking-[-0.01em] mt-[0.35rem] mb-4">
                  {t("Brass: Birmingham on Thursday")}
                </h3>
                <div className="grid grid-cols-2 gap-[0.6rem] max-[410px]:grid-cols-1">
                  <div className="bg-bg-tertiary rounded-xl px-[0.8rem] py-[0.7rem] flex gap-[0.6rem] items-start">
                    <svg
                      className="w-4 h-4 flex-none text-primary mt-[0.15rem]"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <rect x="4" y="4" width="16" height="16" rx="3" />
                      <circle cx="9" cy="9" r="1.3" fill="currentColor" stroke="none" />
                      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
                      <circle cx="15" cy="15" r="1.3" fill="currentColor" stroke="none" />
                    </svg>
                    <div>
                      <div className="text-[0.62rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted">
                        {t("Game")}
                      </div>
                      <div className="text-[0.88rem] font-semibold mt-[0.1rem]">
                        {"Brass: Birmingham"}
                      </div>
                    </div>
                  </div>
                  <div className="bg-bg-tertiary rounded-xl px-[0.8rem] py-[0.7rem] flex gap-[0.6rem] items-start">
                    <svg
                      className="w-4 h-4 flex-none text-primary mt-[0.15rem]"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <rect x="3" y="5" width="18" height="16" rx="2" />
                      <path d="M8 3v4M16 3v4M3 10h18" />
                    </svg>
                    <div>
                      <div className="text-[0.62rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted">
                        {t("When")}
                      </div>
                      <div className="text-[0.88rem] font-semibold mt-[0.1rem]">
                        {t("Thu, 9 July, 18:30")}
                      </div>
                    </div>
                  </div>
                  <div className="bg-bg-tertiary rounded-xl px-[0.8rem] py-[0.7rem] flex gap-[0.6rem] items-start">
                    <svg
                      className="w-4 h-4 flex-none text-primary mt-[0.15rem]"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <path d="M12 21s-6-5-6-10a6 6 0 1 1 12 0c0 5-6 10-6 10z" />
                      <circle cx="12" cy="11" r="2" />
                    </svg>
                    <div>
                      <div className="text-[0.62rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted">
                        {t("Where")}
                      </div>
                      <div className="text-[0.88rem] font-semibold mt-[0.1rem]">
                        {t("Kostka café, table 4")}
                      </div>
                    </div>
                  </div>
                  <div className="bg-bg-tertiary rounded-xl px-[0.8rem] py-[0.7rem] flex gap-[0.6rem] items-start">
                    <svg
                      className="w-4 h-4 flex-none text-primary mt-[0.15rem]"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <circle cx="9" cy="8" r="3" />
                      <path d="M4 20c0-3 2.2-5 5-5s5 2 5 5" />
                      <circle cx="17" cy="9" r="2.5" />
                      <path d="M16 15.2c.3-.1.7-.2 1-.2 2.2 0 4 1.7 4 4" />
                    </svg>
                    <div>
                      <div className="text-[0.62rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted">
                        {t("Seats")}
                      </div>
                      <div className="text-[0.88rem] font-semibold mt-[0.1rem]">
                        {t("2 seats left")}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="mt-4 pt-4 border-t border-border flex gap-[0.9rem] items-center flex-wrap">
                  <span className="inline-flex items-center gap-[0.45rem] bg-bg-tertiary border border-border rounded-full px-[0.9rem] py-[0.45rem] text-[0.85rem] font-semibold text-foreground-secondary">
                    <svg
                      className="w-3.5 h-3.5 text-secondary"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1.5 1.5" />
                      <path d="M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1.5-1.5" />
                    </svg>
                    {"zagrajmy.net/e/BRASS1"}
                  </span>
                  <svg
                    className="block w-[74px] h-[74px] flex-none bg-white border border-border rounded-lg p-[7px] box-border [&_path]:fill-warm-800"
                    viewBox="0 0 60 60"
                    aria-hidden="true"
                  >
                    <path fillRule="evenodd" d="M0 0h15v15H0Zm4 4v7h7V4Z" />
                    <path
                      fillRule="evenodd"
                      transform="translate(45 0)"
                      d="M0 0h15v15H0Zm4 4v7h7V4Z"
                    />
                    <path
                      fillRule="evenodd"
                      transform="translate(0 45)"
                      d="M0 0h15v15H0Zm4 4v7h7V4Z"
                    />
                    <path d="M5 5h5v5H5ZM50 5h5v5h-5ZM5 50h5v5H5ZM25 0h5v5h-5ZM35 0h5v5h-5ZM20 5h5v5h-5ZM35 10h5v5h-5ZM25 15h5v5h-5ZM0 20h5v5H0ZM10 20h5v5h-5ZM30 20h5v5h-5ZM45 20h5v5h-5ZM55 20h5v5h-5ZM5 25h5v5H5ZM20 25h5v5h-5ZM40 25h5v5h-5ZM0 30h5v5H0ZM15 30h5v5h-5ZM30 30h5v5h-5ZM50 30h5v5h-5ZM10 35h5v5h-5ZM25 35h5v5h-5ZM45 35h5v5h-5ZM55 35h5v5h-5ZM25 45h5v5h-5ZM35 45h5v5h-5ZM50 45h5v5h-5ZM30 50h5v5h-5ZM45 55h5v5h-5ZM55 50h5v5h-5Z" />
                  </svg>
                  <span className="text-[0.72rem] text-foreground-muted basis-full">
                    {t("The same link works as a QR code: just show your screen.")}
                  </span>
                </div>
              </div>
              <div className="grid gap-3" aria-hidden="true">
                <span className="btn btn-primary w-full">{t("I'm in!")}</span>
                <div className="card p-5">
                  <p className="text-[0.66rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted mb-[0.6rem]">
                    {t("Participants")}
                    {" (3)"}
                  </p>
                  <div className="grid gap-[0.4rem]">
                    <div className="flex items-center gap-[0.6rem] bg-bg-tertiary rounded-[0.6rem] px-[0.6rem] py-[0.4rem] text-[0.88rem] font-medium">
                      <span className="w-[26px] h-[26px] flex-none rounded-full border border-white grid place-items-center text-[0.62rem] font-bold tracking-[0.02em] bg-[#e6d7f2] text-[#5b3a7e]">
                        {"AN"}
                      </span>
                      {"Ala Nowak"}
                    </div>
                    <div className="flex items-center gap-[0.6rem] bg-bg-tertiary rounded-[0.6rem] px-[0.6rem] py-[0.4rem] text-[0.88rem] font-medium">
                      <span className="w-[26px] h-[26px] flex-none rounded-full border border-white grid place-items-center text-[0.62rem] font-bold tracking-[0.02em] bg-[#d5e8f2] text-[#2b5a75]">
                        {"OW"}
                      </span>
                      {"Ola Wiśniewska"}
                    </div>
                    <div className="flex items-center gap-[0.6rem] bg-bg-tertiary rounded-[0.6rem] px-[0.6rem] py-[0.4rem] text-[0.88rem] font-medium">
                      <span className="w-[26px] h-[26px] flex-none rounded-full border border-white grid place-items-center text-[0.62rem] font-bold tracking-[0.02em] bg-[#d9f0dd] text-[#2d6a3f]">
                        {"RA"}
                      </span>
                      {"Radowit"}
                    </div>
                  </div>
                </div>
                <div className="card p-5 text-center">
                  <p className="text-[0.66rem] font-semibold tracking-[0.1em] uppercase text-foreground-muted mb-[0.2rem]">
                    {t("Time left until the encounter")}
                  </p>
                  <div className="flex justify-center gap-4 mt-[0.35rem]">
                    <div className="min-w-[2.2rem]">
                      <div className="text-[1.45rem] font-bold tabular-nums leading-none h-[1em] overflow-hidden">
                        {"02"}
                      </div>
                      <div className="text-[0.62rem] font-semibold text-foreground-muted mt-[0.3rem]">
                        {tc("countdown days", "D")}
                      </div>
                    </div>
                    <div className="min-w-[2.2rem]">
                      <div className="text-[1.45rem] font-bold tabular-nums leading-none h-[1em] overflow-hidden">
                        {"07"}
                      </div>
                      <div className="text-[0.62rem] font-semibold text-foreground-muted mt-[0.3rem]">
                        {tc("countdown hours", "H")}
                      </div>
                    </div>
                    <div className="min-w-[2.2rem]">
                      <div className="text-[1.45rem] font-bold tabular-nums leading-none h-[1em] overflow-hidden">
                        {"58"}
                      </div>
                      <div className="text-[0.62rem] font-semibold text-foreground-muted mt-[0.3rem]">
                        {tc("countdown minutes", "M")}
                      </div>
                    </div>
                    <div className="min-w-[2.2rem]">
                      <div className="text-[1.45rem] font-bold tabular-nums leading-none h-[1em] overflow-hidden">
                        <span className="e1-tickstrip">
                          <span>{"42"}</span>
                          <span>{"41"}</span>
                          <span>{"40"}</span>
                          <span>{"39"}</span>
                          <span>{"38"}</span>
                          <span>{"37"}</span>
                          <span>{"36"}</span>
                          <span>{"35"}</span>
                          <span>{"34"}</span>
                          <span>{"33"}</span>
                          <span>{"42"}</span>
                        </span>
                      </div>
                      <div className="text-[0.62rem] font-semibold text-foreground-muted mt-[0.3rem]">
                        {tc("countdown seconds", "S")}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
        <section
          className="hidden group-has-[#aud-gracz:checked]/aud:block pt-16 pb-4"
          aria-labelledby="g-final-heading"
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8">
            <div className="reveal bg-warm-900 text-warm-50 rounded-3xl px-8 py-14 text-center [&_:focus-visible]:outline-[#fdfcfb] print:bg-transparent print:border print:border-border print:text-foreground">
              <h2
                id="g-final-heading"
                className="text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] text-warm-50 print:text-foreground"
              >
                {t("Who is laying out a board today?")}
              </h2>
              <p className="mt-4 mx-auto max-w-[34rem] text-warm-400 text-[1.05rem] print:text-foreground-secondary">
                {t(
                  "Run an Encounter and send friends the link. It will take you less time than setting up the board.",
                )}
              </p>
              <div className="mt-[2.2rem] flex flex-wrap items-center justify-center gap-4 max-[26rem]:*:w-full">
                {encountersEnabled ? (
                  <a
                    className="btn btn-primary [--shade:rgba(0,0,0,0.5)]"
                    href="/encounters/create/"
                  >
                    {t("Run an Encounter")}
                  </a>
                ) : (
                  <a
                    className="btn btn-primary [--shade:rgba(0,0,0,0.5)]"
                    href="#g-conventions-heading"
                  >
                    {t("Browse events")}
                  </a>
                )}
              </div>
              <p className="mt-4 mx-auto max-w-[34rem] text-warm-400 text-[1.05rem] print:hidden">
                {t("Organizing a conference or a meetup?")}{" "}
                <a
                  href="#"
                  className="font-semibold underline underline-offset-[3px] cursor-pointer hover:text-warm-50"
                >
                  {t("See the organizer page")}
                </a>
                {"."}
              </p>
            </div>
          </div>
        </section>
        <section
          className="hidden group-has-[#aud-gracz:checked]/aud:block pt-12 pb-16"
          aria-labelledby="g-conventions-heading"
        >
          <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8">
            <p className="reveal text-[0.78rem] font-bold tracking-[0.11em] uppercase text-foreground-muted mb-3">
              {t("Conventions")}
            </p>
            <h2
              id="g-conventions-heading"
              className="reveal text-[clamp(1.6rem,3.4vw,2.3rem)] font-extrabold tracking-[-0.02em] leading-[1.12] max-w-[24ch]"
            >
              {t("Enrollment and the programme in one place")}
            </h2>
            <p className="reveal mt-4 text-[1.05rem] text-foreground-secondary max-w-[38rem]">
              {t(
                "Zagrajmy runs the programme of real conventions: you browse the schedule, enroll in programme items, and see free seats live.",
              )}
            </p>
            <div className="reveal mt-6">
              <ConventionCards conventions={conventions} />
            </div>
          </div>
        </section>
      </div>
    </Shell>
  );
}
