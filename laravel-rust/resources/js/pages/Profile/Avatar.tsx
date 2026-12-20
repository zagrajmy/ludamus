import { router } from "@inertiajs/react";

import type { AvatarChoices } from "../../generated/AvatarChoices";
import type { AvatarSource } from "../../generated/AvatarSource";
import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { ShellProps } from "../../layouts/Shell";

import { translator } from "../../i18n";
import { ProfileLayout } from "../../layouts/Profile";
import { Button, Pressable } from "../../tessera/Button";
import { AvatarDropzone } from "../../tessera/FileInput";
import { Legend } from "../../tessera/Label";

const ACCEPT = "image/jpeg,image/png,image/webp,image/avif";

const send = (data: Record<string, string | File>) =>
  router.post("/crowd/profile/avatar/", data, { forceFormData: true, preserveScroll: true });

/**
 * Django's `user/user/_avatar_choice.html`: one source as a card. The card is its radio's
 * label, stretched over the card, so a click anywhere picks it.
 */
function Choice({
  source,
  avatar,
  title,
  caption,
  picture,
  children,
}: {
  source: AvatarSource;
  avatar: AvatarChoices;
  title: string;
  caption: string;
  picture: React.ReactNode;
  children?: React.ReactNode;
}) {
  const available = avatar[source] !== null;
  return (
    <div
      className={`relative flex min-w-0 flex-col items-center gap-2 rounded-xl border border-border bg-bg-secondary px-2 py-4 text-center transition-colors duration-150 has-[input[type=radio]:checked]:border-primary has-[input[type=radio]:checked]:ring-1 has-[input[type=radio]:checked]:ring-primary has-[input[type=radio]:focus-visible]:ring-2 has-[input[type=radio]:focus-visible]:ring-primary/50 sm:px-4 ${available ? "hover:border-primary/40" : ""}`}
    >
      {/* tessera-lint: native — the checked radio is what the card's has-[:checked] border reads; the label is the control */}
      <input
        type="radio"
        name="avatar_source"
        id={`avatar-source-${source}`}
        value={source}
        className="sr-only"
        defaultChecked={avatar.shown === source}
        disabled={!available}
        onChange={() => send({ avatar_source: source })}
      />
      {picture}
      <label
        htmlFor={`avatar-source-${source}`}
        className={`text-sm font-semibold ${available ? "cursor-pointer after:absolute after:inset-0 after:rounded-xl after:content-['']" : "text-foreground-muted"}`}
      >
        {title}
      </label>
      <p className="text-xs text-pretty text-foreground-muted">{caption}</p>
      {children}
    </div>
  );
}

function Picture({ url }: { url: string | null }) {
  return (
    <span className="block size-20 shrink-0 overflow-hidden rounded-full border border-border bg-bg-tertiary">
      {url !== null && (
        <img src={url} alt="" width={80} height={80} className="size-full object-cover" />
      )}
    </span>
  );
}

/** Django's `user/user/avatar.html`: the photo, social login and Gravatar cards. */
export default function Avatar({
  shell,
  sidebar,
  avatar,
  error,
}: {
  shell: ShellProps;
  sidebar: ProfileSidebar;
  avatar: AvatarChoices;
  error: string | null;
}) {
  const { t } = translator(shell.locale);
  return (
    <ProfileLayout shell={shell} sidebar={sidebar} title={t("Avatar")} closeUrl="/crowd/profile/">
      <p className="mb-4 text-sm text-foreground-muted">
        {t("Pick the picture others see next to your name.")}
      </p>
      <form
        key={`${avatar.shown ?? ""}${avatar.uploaded ?? ""}`}
        action="/crowd/profile/avatar/"
        method="post"
        encType="multipart/form-data"
        onSubmit={(event) => event.preventDefault()}
      >
        <fieldset className="grid auto-cols-fr grid-flow-col gap-2 sm:gap-4">
          <Legend visuallyHidden>{t("Avatar")}</Legend>
          <Choice
            source="uploaded"
            avatar={avatar}
            title={t("Your photo")}
            caption={
              avatar.uploaded !== null
                ? t("Click or drop a photo on it to replace it.")
                : t("Click or drop a square photo. Max 8 MB.")
            }
            picture={
              <div className="relative z-10">
                <AvatarDropzone
                  id="id_uploaded_avatar"
                  name="uploaded_avatar"
                  label={t("Upload a photo")}
                  accept={ACCEPT}
                  initialUrl={avatar.uploaded ?? ""}
                  error={error ?? undefined}
                  onPick={({ file }) => {
                    if (file !== null) send({ uploaded_avatar: file });
                  }}
                />
              </div>
            }
          >
            {avatar.uploaded !== null && (
              <Pressable
                className="relative z-10 inline-flex min-h-8 items-center px-2 text-xs text-foreground-secondary underline hover:text-danger"
                onClick={() => send({ "uploaded_avatar-clear": "on" })}
              >
                {t("Remove photo")}
              </Pressable>
            )}
          </Choice>
          {avatar.provider !== null && (
            <Choice
              source="provider"
              avatar={avatar}
              title={t("Social login")}
              caption={t("From the account you sign in with.")}
              picture={<Picture url={avatar.provider} />}
            />
          )}
          <Choice
            source="gravatar"
            avatar={avatar}
            title={t("Gravatar")}
            caption={
              avatar.gravatar !== null
                ? t("Based on your email address.")
                : t("Add an email address to your profile to use Gravatar.")
            }
            picture={<Picture url={avatar.gravatar} />}
          >
            {avatar.gravatar !== null && (
              <a
                href="https://gravatar.com"
                target="_blank"
                rel="noopener"
                className="relative z-10 text-xs text-primary hover:underline"
              >
                {t("Change it on gravatar.com")}
              </a>
            )}
          </Choice>
        </fieldset>
        <noscript>
          <div className="mt-4">
            <Button fullWidthMobile={false}>{t("Save")}</Button>
          </div>
        </noscript>
      </form>
    </ProfileLayout>
  );
}
