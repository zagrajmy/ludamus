import { useT } from "../i18n";

/** Django's `components/ticket_card.html`: one admission, its QR carrying only its code. */
export function TicketCard({ code, typeName, qr }: { code: string; typeName: string; qr: string }) {
  const { t } = useT();
  return (
    <li className="card card-body flex items-center gap-4">
      <img
        src={qr}
        alt={t("QR code for ticket %(code)s", { code })}
        className="size-24 shrink-0 rounded-lg bg-white p-1.5"
        width={96}
        height={96}
      />
      <div className="min-w-0">
        <div className="text-sm text-foreground-muted wrap-anywhere">{typeName}</div>
        <div className="font-mono text-lg font-semibold tracking-widest text-foreground">
          {code}
        </div>
      </div>
    </li>
  );
}
