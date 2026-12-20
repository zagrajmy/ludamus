import type { EmailLinkPage } from "../../generated/EmailLinkPage";

import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import {
  clockOutline,
  envelopeOpenOutline,
  shieldExclamationOutline,
} from "../../components/icons";
import { translator } from "../../i18n";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { Pressable } from "../../tessera/Button";

const PROFILE_URL = "/crowd/profile/";
const ADDRESS = "<strong>%(address)s</strong>";

/** A translated sentence with the address set in bold where the catalog puts it. */
function WithAddress({ sentence, address }: { sentence: string; address: string }) {
  const [before, after = ""] = sentence.split(ADDRESS);
  return (
    <>
      {before}
      <strong>{address}</strong>
      {after}
    </>
  );
}

/** Django's `user/email/confirm.html`, `cancel.html` and `link_invalid.html`. */
export default function EmailLink({
  shell,
  page,
  address,
}: {
  shell: ShellProps;
  page: EmailLinkPage;
  address: string;
}) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell} header={null}>
      <div className="max-w-md mx-auto">
        <div className="card">
          <div className="card-body px-6 py-8 sm:px-8 text-center">
            {page === "confirm" && (
              <>
                <Icon icon={envelopeOpenOutline} className="w-10 h-10 mx-auto text-primary" />
                <h1 className="text-2xl font-bold text-foreground mt-4">
                  {t("Confirm email address")}
                </h1>
                <p className="text-sm text-foreground-muted mt-2">
                  <WithAddress
                    sentence={t("Confirm that <strong>%(address)s</strong> is your address.")}
                    address={address}
                  />
                </p>
                <form method="post" className="mt-6">
                  <CsrfField />
                  <Pressable type="submit" className="btn btn-primary w-full">
                    {t("Confirm")}
                  </Pressable>
                </form>
              </>
            )}
            {page === "cancel" && (
              <>
                <Icon icon={shieldExclamationOutline} className="w-10 h-10 mx-auto text-warning" />
                <h1 className="text-2xl font-bold text-foreground mt-4">
                  {t("Cancel email change")}
                </h1>
                <p className="text-sm text-foreground-muted mt-2">
                  <WithAddress
                    sentence={t(
                      "Your account's email address is being changed to <strong>%(address)s</strong>. If that was not you, cancel the change below.",
                    )}
                    address={address}
                  />
                </p>
                <form method="post" className="mt-6">
                  <CsrfField />
                  <Pressable type="submit" className="btn btn-primary w-full">
                    {t("Cancel the change")}
                  </Pressable>
                </form>
              </>
            )}
            {(page === "invalid" || page === "addressTaken") && (
              <>
                <Icon icon={clockOutline} className="w-10 h-10 mx-auto text-foreground-muted" />
                <h1 className="text-2xl font-bold text-foreground mt-4">
                  {t("This link no longer works")}
                </h1>
                <p className="text-sm text-foreground-muted mt-2">
                  {page === "addressTaken"
                    ? t(
                        "That email address has been taken by another account in the meantime. Choose a different address in your profile.",
                      )
                    : t(
                        "The link has expired or was already used. You can request a fresh one from your profile.",
                      )}
                </p>
                <a href={PROFILE_URL} className="btn btn-primary w-full mt-6">
                  {t("Go to your profile")}
                </a>
              </>
            )}
          </div>
        </div>
      </div>
    </Shell>
  );
}
