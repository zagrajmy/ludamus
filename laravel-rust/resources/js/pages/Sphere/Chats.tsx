import type { ModeratedEvent } from "../../generated/ModeratedEvent";
import type { OpenedRoom } from "../../generated/OpenedRoom";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import {
  arrowLeftOutline,
  chatBubbleLeftRightOutline,
  megaphoneOutline,
  shieldCheckOutline,
} from "../../components/icons";
import { translator } from "../../i18n";
import { PanelLayout, type SphereChrome } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";

/** Django's `sphere/panel/chats.html`: the chats to moderate, and the one opened beside them. */
export default function Chats({
  shell,
  chrome,
  events,
  opened,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
  events: ModeratedEvent[];
  opened: OpenedRoom | null;
}) {
  const { t } = translator(shell.locale);
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="chats"
      title={t("Chat moderation")}
      subtitle={shell.sphereName}
      parleyRoom={opened?.room.id ?? ""}
    >
      <div className="panel-bleed">
        <div
          className={`grid gap-6 items-start ${opened ? "lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]" : "max-w-2xl"}`}
        >
          <div className={`flex flex-col ${opened ? "hidden lg:flex" : ""}`}>
            <nav aria-label={t("Chats to moderate")} className="flex flex-col gap-4">
              {events.length > 0 ? (
                <>
                  <p className="text-sm text-foreground-secondary max-sm:px-3">
                    {t(
                      "Chats of your sphere's events that you are not part of. Open one to read it, delete messages and mute people.",
                    )}
                  </p>
                  {events.map((event, index) => (
                    <section
                      key={event.slug}
                      aria-labelledby={`chats-event-${index + 1}`}
                      className="flex flex-col gap-1"
                    >
                      <h2
                        id={`chats-event-${index + 1}`}
                        className="px-3 text-xs font-semibold text-foreground-muted"
                      >
                        {event.title}
                      </h2>
                      <ul className="flex flex-col gap-1">
                        {event.rooms.map((room) => (
                          <li key={room.id}>
                            <a
                              href={`/multiverse/panel/chats/${room.kind}/${room.pk}/#parley:${room.id}`}
                              aria-current={opened?.room.id === room.id ? "page" : undefined}
                              className="rounded-xl px-3 py-2.5 hover:bg-bg-tertiary aria-[current=page]:bg-primary-light focus-visible:outline-2 focus-visible:outline-border-focus flex items-center gap-3"
                            >
                              <Icon
                                icon={
                                  room.kind === "event"
                                    ? megaphoneOutline
                                    : chatBubbleLeftRightOutline
                                }
                                className="size-4 text-foreground-muted"
                              />
                              <span className="min-w-0 flex-1 truncate font-semibold text-foreground">
                                {room.kind === "event" ? t("Event chat") : room.title}
                              </span>
                              {!room.canWrite && (
                                <span className="shrink-0 text-xs text-foreground-muted">
                                  {t("Read only")}
                                </span>
                              )}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </>
              ) : (
                <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
                  <Icon icon={shieldCheckOutline} className="size-10 text-foreground-muted" />
                  <p className="font-semibold text-foreground">{t("No chats to moderate")}</p>
                  <p className="text-sm text-foreground-secondary">
                    {t(
                      "Chats of your sphere's events that you are not part of show up here while the chat keeps them.",
                    )}
                  </p>
                </div>
              )}
            </nav>
          </div>
          {opened && (
            <article aria-labelledby="chat-heading" className="card p-6 flex flex-col gap-4">
              <a
                href="/multiverse/panel/chats/"
                className="lg:hidden inline-flex items-center gap-1 text-sm text-foreground-secondary"
              >
                <Icon icon={arrowLeftOutline} className="w-4 h-4" />
                {t("All chats to moderate")}
              </a>
              <header className="flex flex-col gap-1">
                <p className="text-sm text-foreground-muted">
                  {opened.room.kind === "event" ? t("Event chat") : t("Programme point")} ·{" "}
                  {opened.eventTitle}
                  {!opened.room.canWrite && <> · {t("Read only")}</>}
                </p>
                <h2 id="chat-heading" className="text-2xl font-bold text-foreground text-pretty">
                  {opened.room.title}
                </h2>
              </header>
              <p className="text-sm text-foreground-secondary">
                {t(
                  "The chat opens on this room and keeps it on top of its list, under “On this page”. Delete a message or mute its author from the message's menu.",
                )}
              </p>
              <p className="text-sm text-foreground-secondary">
                {t(
                  "You read it as a moderator, so nothing goes out by accident. To post, for example about a changed room, press “Write as organizer” first.",
                )}
              </p>
              <div>
                <Button href={opened.publicUrl} variant="secondary">
                  {opened.room.kind === "event"
                    ? t("Open the event page")
                    : t("Open the programme point")}
                </Button>
              </div>
            </article>
          )}
        </div>
      </div>
    </PanelLayout>
  );
}
