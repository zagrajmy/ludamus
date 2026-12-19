import type { Locale } from "../generated/Locale";

import { Icon } from "../components/Icon";
import {
  arrowLeftOutline,
  exclamationTriangleOutline,
  homeOutline,
  questionMarkCircleOutline,
} from "../components/icons";
import { StatusHero } from "../components/StatusHero";
import { translator } from "../i18n";

interface Props {
  error: {
    status: number;
    message: string;
  };
  /** Shared with every page (handle_inertia_requests.rs): this page has no shell to ask. */
  locale?: Locale;
}

const NOT_FOUND = 404;
const SERVER_ERROR = 500;
/** Django's `SUPPORT_EMAIL`, which `500_dynamic.html` offers. */
const SUPPORT_EMAIL = "support@zagrajmy.net";

/**
 * Django's `404_dynamic.html` and `500_dynamic.html`, self-contained as the latter is: the
 * error is raised before a handler has loaded what the navbar and the footer need. Django
 * draws one of several jokes at random; this page always tells the first.
 */
export default function Error({ error, locale = "pl" }: Props) {
  const { t } = translator(locale);
  const serverError = error.status >= SERVER_ERROR;
  const copy =
    error.status === NOT_FOUND
      ? {
          guidance: t("The page you're looking for doesn't exist or may have moved."),
          heading: t("Critical Failure!"),
          lead: t("You rolled a nat 1 on your Navigation check!"),
          subtitle: t("The path you seek has vanished into the mists."),
        }
      : serverError
        ? {
            guidance: t("Our best people are on it."),
            heading: t("Total Server Kill!"),
            lead: t("Everyone needs to roll new characters"),
            subtitle: t("The server party has been wiped. Respawning soon..."),
          }
        : { guidance: "", heading: error.message, lead: "", subtitle: "" };
  return (
    <div id="app-scroll" className="app-scroll">
      <main className="flex min-h-full items-center-safe justify-center">
        <div className="max-w-screen-sm xl:min-w-[600px] mx-auto px-4">
          <StatusHero
            icon={
              error.status === NOT_FOUND ? questionMarkCircleOutline : exclamationTriangleOutline
            }
            iconColor={error.status === NOT_FOUND ? "text-warning" : "text-danger"}
            errorCode={String(error.status)}
            heading={copy.heading}
            lead={copy.lead}
          />
          {copy.subtitle !== "" && (
            <p className="text-sm mb-4 text-foreground-muted">{copy.subtitle}</p>
          )}
          {copy.guidance !== "" && (
            <p className={`${serverError ? "mb-2" : "mb-6"} text-foreground`}>{copy.guidance}</p>
          )}
          {serverError && (
            <p className="mb-6 text-sm text-foreground-muted">
              {t("Still stuck? Email us at")}{" "}
              <a href={`mailto:${SUPPORT_EMAIL}`} className="text-primary underline">
                {SUPPORT_EMAIL}
              </a>
            </p>
          )}
          <div className={`flex flex-col sm:flex-row gap-3 ${copy.guidance === "" ? "mt-6" : ""}`}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => globalThis.history.back()}
            >
              <Icon icon={arrowLeftOutline} className="w-5 h-5" />
              {t("Go Back")}
            </button>
            <a href="/" className="btn btn-primary">
              <Icon icon={homeOutline} className="w-5 h-5" />
              {t("Go to Home")}
            </a>
          </div>
        </div>
      </main>
    </div>
  );
}
