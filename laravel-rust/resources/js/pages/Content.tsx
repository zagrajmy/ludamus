import { Icon } from "../components/Icon";
import { arrowLeftOutline } from "../components/icons";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

/** Django's `content/page.html`: the document carries its own heading, in its own language. */
export default function Content({ shell, document }: { shell: ShellProps; document: string }) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell}>
      <div className="max-w-3xl mx-auto w-full">
        <div className="card">
          <div
            className="card-body prose max-w-none text-foreground"
            // NOTE: the server renders the file and sanitizes it, as Django's filter does.
            dangerouslySetInnerHTML={{ __html: document }}
          />
        </div>
        <div className="mt-6 text-center">
          <a href="/" className="btn btn-secondary">
            <Icon icon={arrowLeftOutline} className="w-4 h-4" />
            {t("Back to Home")}
          </a>
        </div>
      </div>
    </Shell>
  );
}
