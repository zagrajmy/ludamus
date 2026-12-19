import { router } from "@inertiajs/react";

import type { AvatarChoices } from "../../generated/AvatarChoices";
import type { AvatarSource } from "../../generated/AvatarSource";
import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { arrowUpTrayOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { ProfileLayout } from "../../layouts/Profile";

const ACCEPT = "image/jpeg,image/png,image/webp,image/avif";

const send = (data: Record<string, string | File>) =>
  router.post("/crowd/profile/avatar/", data, { forceFormData: true, preserveScroll: true });

/** One source as a card: the card is its radio's label, so a click anywhere picks it. */
function Choice({
  source,
  avatar,
  title,
  caption,
  children,
}: {
  source: AvatarSource;
  avatar: AvatarChoices;
  title: string;
  caption: string;
  children: React.ReactNode;
}) {
  const available = avatar[source] !== null;
  return (
    <div
      className={`relative flex min-w-0 flex-col items-center gap-2 rounded-xl border border-border bg-bg-secondary px-2 py-4 text-center transition-colors duration-150 has-[input[type=radio]:checked]:border-primary has-[input[type=radio]:checked]:ring-1 has-[input[type=radio]:checked]:ring-primary has-[input[type=radio]:focus-visible]:ring-2 has-[input[type=radio]:focus-visible]:ring-primary/50 sm:px-4 ${available ? "hover:border-primary/40" : ""}`}
    >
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
      {children}
      <label
        htmlFor={`avatar-source-${source}`}
        className={`text-sm font-semibold ${available ? "cursor-pointer after:absolute after:inset-0 after:rounded-xl after:content-['']" : "text-foreground-muted"}`}
      >
        {title}
      </label>
      <p className="text-xs text-pretty text-foreground-muted">{caption}</p>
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
          <legend className="sr-only">{t("Avatar")}</legend>
          <Choice
            source="uploaded"
            avatar={avatar}
            title={t("Your photo")}
            caption={
              avatar.uploaded !== null
                ? t("Click or drop a photo on it to replace it.")
                : t("Click or drop a square photo. Max 8 MB.")
            }
          >
            <div className="relative z-10 flex flex-col items-center gap-1">
              {/* NOTE: the file input fills the circle, so a photo dropped on it lands
                  in the input (Django's `avatar-dropzone.html`). */}
              <label
                htmlFor="id_uploaded_avatar"
                className="relative flex size-20 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-dashed border-border bg-bg-tertiary"
              >
                <input
                  id="id_uploaded_avatar"
                  type="file"
                  name="uploaded_avatar"
                  accept={ACCEPT}
                  aria-label={t("Upload a photo")}
                  className="absolute inset-0 z-10 size-full cursor-pointer opacity-0"
                  aria-invalid={error !== null}
                  aria-describedby={error !== null ? "id_uploaded_avatar_error" : undefined}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file !== undefined) send({ uploaded_avatar: file });
                  }}
                />
                {avatar.uploaded !== null ? (
                  <img
                    src={avatar.uploaded}
                    alt=""
                    width={80}
                    height={80}
                    className="size-full object-cover"
                  />
                ) : (
                  <Icon icon={arrowUpTrayOutline} className="w-6 h-6 text-foreground-muted" />
                )}
              </label>
              {error !== null && (
                <p id="id_uploaded_avatar_error" className="text-xs text-danger">
                  {error}
                </p>
              )}
            </div>
            {avatar.uploaded !== null && (
              <button
                type="button"
                className="relative z-10 order-last inline-flex min-h-8 items-center px-2 text-xs text-foreground-secondary underline hover:text-danger"
                onClick={() => send({ "uploaded_avatar-clear": "on" })}
              >
                {t("Remove photo")}
              </button>
            )}
          </Choice>
          {avatar.provider !== null && (
            <Choice
              source="provider"
              avatar={avatar}
              title={t("Social login")}
              caption={t("From the account you sign in with.")}
            >
              <Picture url={avatar.provider} />
            </Choice>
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
          >
            <Picture url={avatar.gravatar} />
          </Choice>
        </fieldset>
      </form>
    </ProfileLayout>
  );
}
