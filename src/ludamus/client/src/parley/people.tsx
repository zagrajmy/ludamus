import { type FormEvent, useEffect, useId, useRef, useState } from "react";

import type { Bootstrap, ConversationInfo, Person } from "./protocol";

import { Avatar } from "./avatar";
import { type ConversationsApi, refusal } from "./conversations";
import { PanelHeader } from "./header";
import { Icon } from "./icons";

const SEARCH_FROM = 2;
const SEARCH_DELAY = 250;

type Search =
  | { kind: "failed" }
  | { kind: "found"; people: Person[] }
  | { kind: "idle" }
  | { kind: "searching" };

const ROW =
  "flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-bg-tertiary focus-visible:outline-2 focus-visible:outline-border-focus disabled:opacity-60";

const IDLE: Search = { kind: "idle" };
const SEARCHING: Search = { kind: "searching" };

function usePeopleSearch(api: ConversationsApi, query: string) {
  const wanted = query.trim();
  const searchable = [...wanted].length >= SEARCH_FROM;
  const [answered, setAnswered] = useState({ search: IDLE, wanted: "" });
  useEffect(() => {
    if (!searchable) return;
    let active = true;
    const timer = setTimeout(() => {
      void api.search(wanted).then((answer) => {
        if (!active) return;
        const search: Search = answer.ok
          ? { kind: "found", people: answer.value }
          : { kind: "failed" };
        setAnswered({ search, wanted });
      });
    }, SEARCH_DELAY);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, searchable, wanted]);
  if (!searchable) return IDLE;
  return answered.wanted === wanted ? answered.search : SEARCHING;
}

export function PeoplePicker({
  api,
  busy,
  copy,
  exclude,
  focusOnOpen,
  label,
  onPick,
}: {
  api: ConversationsApi;
  busy: boolean;
  copy: Bootstrap["copy"];
  exclude: Set<string>;
  focusOnOpen: boolean;
  label: string;
  onPick: (person: Person) => void;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const search = usePeopleSearch(api, query);
  useEffect(() => {
    if (focusOnOpen) field.current?.focus();
  }, [focusOnOpen]);
  const people =
    search.kind === "found" ? search.people.filter(({ id: person }) => !exclude.has(person)) : [];
  const status = {
    failed: copy.errorUnknown,
    found: people.length === 0 ? copy.nobodyFound : null,
    idle: copy.searchHint,
    searching: copy.searching,
  }[search.kind];
  return (
    <div>
      <label className="block px-2 pb-1 text-sm font-medium text-foreground-secondary" htmlFor={id}>
        {label}
      </label>
      <div className="relative px-2">
        <Icon
          className="pointer-events-none absolute start-5 top-1/2 size-4 -translate-y-1/2 text-foreground-muted"
          name="Search"
        />
        <input
          autoComplete="off"
          className="block h-10 w-full rounded-full bg-bg-tertiary ps-9 pe-4 text-[0.9375rem] text-foreground placeholder:text-foreground-muted focus:outline-2 focus:outline-border-focus"
          id={id}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
            if (event.key === "Escape" && query !== "") {
              event.preventDefault();
              setQuery("");
            }
          }}
          ref={field}
          type="search"
          value={query}
        />
      </div>
      <p
        className={`px-4 pt-2 text-xs ${search.kind === "failed" ? "text-danger-text" : "text-foreground-muted"}`}
        role="status"
      >
        {status}
      </p>
      {people.length > 0 && (
        <ul className="pt-1">
          {people.map((person) => (
            <li key={person.id}>
              <button className={ROW} disabled={busy} onClick={() => onPick(person)} type="button">
                <Avatar className="size-10 text-xs" name={person.name} src={person.avatarUrl} />
                <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-medium">
                  {person.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function NewMessage({
  api,
  back,
  blocked,
  bootstrap,
  close,
  newGroup,
  showBlocked,
  started,
}: {
  api: ConversationsApi;
  back: () => void;
  blocked: number;
  bootstrap: Bootstrap;
  close: () => void;
  newGroup: () => void;
  showBlocked: () => void;
  started: (conversation: ConversationInfo) => void;
}) {
  const { copy } = bootstrap;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async (person: Person) => {
    setBusy(true);
    setError(null);
    const answer = await api.startDirect(person.id);
    setBusy(false);
    if (answer.ok) started(answer.value);
    else setError(refusal(answer.code, copy));
  };
  return (
    <>
      <PanelHeader
        back={{ label: copy.backLabel, run: back }}
        close={close}
        closeLabel={copy.closeLabel}
        title={copy.newMessage}
      />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-2 pb-4">
        <button className={`${ROW} mb-3`} onClick={newGroup} type="button">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-light text-primary">
            <Icon className="size-5" name="Group" />
          </span>
          <span className="text-[0.9375rem] font-medium">{copy.newGroup}</span>
        </button>
        <PeoplePicker
          api={api}
          busy={busy}
          copy={copy}
          exclude={new Set()}
          focusOnOpen
          label={copy.searchPeople}
          onPick={(person) => void start(person)}
        />
        {error !== null && (
          <p className="px-4 pt-2 text-xs text-danger-text" role="alert">
            {error}
          </p>
        )}
        {blocked > 0 && (
          <button
            className={`${ROW} mt-3 border-t border-border pt-3`}
            onClick={showBlocked}
            type="button"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-bg-tertiary text-foreground-muted">
              <Icon className="size-5" name="Block" />
            </span>
            <span className="flex-1 text-[0.9375rem] font-medium">{copy.blockedPeople}</span>
            <span className="text-sm text-foreground-muted tabular-nums">{blocked}</span>
          </button>
        )}
      </div>
    </>
  );
}

export function BlockedPeople({
  back,
  bootstrap,
  close,
  people,
  unblock,
}: {
  back: { label: string; run: () => void };
  bootstrap: Bootstrap;
  close: () => void;
  people: Person[];
  unblock: (person: Person) => Promise<string | null>;
}) {
  const { copy } = bootstrap;
  const backButton = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    backButton.current?.focus();
  }, []);
  const release = async (person: Person) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    const problem = await unblock(person);
    setBusy(false);
    if (problem !== null) return setError(problem);
    setNotice(copy.unblocked.replace("%(name)s", person.name));
    backButton.current?.focus();
  };
  return (
    <>
      <PanelHeader
        back={back}
        backRef={backButton}
        close={close}
        closeLabel={copy.closeLabel}
        title={copy.blockedPeople}
      />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-1 pb-4">
        <p className="px-2 pb-2 text-sm text-foreground-muted">{copy.blockedHint}</p>
        {people.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-foreground-muted">
            {copy.nobodyBlocked}
          </p>
        ) : (
          <ul>
            {people.map((person) => (
              <li className="flex items-center gap-3 p-2" key={person.id}>
                <Avatar className="size-10 text-xs" name={person.name} src={person.avatarUrl} />
                <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-medium">
                  {person.name}
                </span>
                <button
                  aria-label={copy.unblockPerson.replace("%(name)s", person.name)}
                  className="btn btn-secondary text-sm"
                  disabled={busy}
                  onClick={() => void release(person)}
                  type="button"
                >
                  {copy.unblock}
                </button>
              </li>
            ))}
          </ul>
        )}
        {error !== null && (
          <p className="px-4 pt-2 text-xs text-danger-text" role="alert">
            {error}
          </p>
        )}
        {notice !== null && (
          <p className="px-4 pt-2 text-xs text-success-text" role="status">
            {notice}
          </p>
        )}
      </div>
    </>
  );
}

const TITLE_LIMIT = 80;

export function NewGroup({
  api,
  back,
  bootstrap,
  close,
  created,
}: {
  api: ConversationsApi;
  back: () => void;
  bootstrap: Bootstrap;
  close: () => void;
  created: (conversation: ConversationInfo) => void;
}) {
  const { copy } = bootstrap;
  const titleId = useId();
  const [title, setTitle] = useState("");
  const [chosen, setChosen] = useState<Person[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (chosen.length === 0) {
      setError(copy.groupNeedsPeople);
      return;
    }
    setBusy(true);
    setError(null);
    const answer = await api.createGroup(
      title,
      chosen.map(({ id }) => id),
    );
    setBusy(false);
    if (answer.ok) created(answer.value);
    else setError(refusal(answer.code, copy));
  };
  return (
    <>
      <PanelHeader
        back={{ label: copy.backToNewMessage, run: back }}
        close={close}
        closeLabel={copy.closeLabel}
        title={copy.newGroup}
      />
      <form
        className="flex min-h-0 flex-1 flex-col"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-2 pb-4">
          {chosen.length > 0 && (
            <ul aria-label={copy.groupPeople} className="flex flex-wrap gap-1.5 px-2 pb-3">
              {chosen.map((person) => (
                <li key={person.id}>
                  <button
                    aria-label={copy.removeSelected.replace("%(name)s", person.name)}
                    className="flex items-center gap-1.5 rounded-full bg-primary-light py-1 ps-1 pe-2 text-sm text-foreground hover:bg-bg-tertiary focus-visible:outline-2 focus-visible:outline-border-focus"
                    onClick={() =>
                      setChosen((current) => current.filter(({ id }) => id !== person.id))
                    }
                    type="button"
                  >
                    <Avatar
                      className="size-6 text-[0.625rem]"
                      name={person.name}
                      src={person.avatarUrl}
                    />
                    <span className="max-w-40 truncate">{person.name}</span>
                    <Icon className="size-3.5 text-foreground-muted" name="Close" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <PeoplePicker
            api={api}
            busy={busy}
            copy={copy}
            exclude={new Set(chosen.map(({ id }) => id))}
            focusOnOpen
            label={copy.groupPeople}
            onPick={(person) => {
              setChosen((current) => [...current, person]);
              setError(null);
            }}
          />
        </div>
        <div className="border-t border-border px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <label
            className="block pb-1 text-sm font-medium text-foreground-secondary"
            htmlFor={titleId}
          >
            {copy.groupName}
          </label>
          <div className="pb-3">
            <input
              className="block h-10 w-full rounded-full bg-bg-tertiary px-4 text-[0.9375rem] text-foreground focus:outline-2 focus:outline-border-focus"
              id={titleId}
              maxLength={TITLE_LIMIT}
              onChange={(event) => {
                setTitle(event.target.value);
                setError(null);
              }}
              value={title}
            />
          </div>
          {error !== null && (
            <p className="pb-2 text-xs text-danger-text" role="alert">
              {error}
            </p>
          )}
          <button
            aria-busy={busy}
            className="btn btn-primary w-full text-sm"
            disabled={busy}
            type="submit"
          >
            {copy.createGroup}
          </button>
        </div>
      </form>
    </>
  );
}
