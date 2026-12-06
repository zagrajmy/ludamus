import type { Translator } from "../../../ui/i18n.js";
import { eventPath } from "../chrome.js";
import type {
  AccreditationValue,
  FacilitatorColumn,
  FacilitatorRow,
} from "./flags.js";

export const accreditationLabel = (
  value: AccreditationValue,
  translator: Translator
) => {
  const labels: Readonly<Record<AccreditationValue, string>> = {
    creator: translator.t("Program creator"),
    guest: translator.t("Guest"),
    honorary: translator.t("Honorary"),
    none: translator.t("None"),
    standard: translator.t("Standard"),
  };

  return labels[value];
};

export const accreditationChoices = (translator: Translator) =>
  (["none", "standard", "guest", "honorary", "creator"] as const).map(
    (value) => ({
      label: accreditationLabel(value, translator),
      value,
    })
  );

export const columnLabel = (
  column: FacilitatorColumn,
  translator: Translator
) => {
  const labels: Readonly<Record<FacilitatorColumn, string>> = {
    accreditation: translator.t("Accreditation"),
    guild: translator.t("Guild"),
    linked: translator.t("Linked User"),
    name: translator.t("Display Name"),
    organizer: translator.t("Organizer"),
    sessions: translator.t("Sessions"),
  };

  return labels[column];
};

export const truncate = (value: string, size: number) =>
  value.length > size ? `${value.slice(0, size - 1)}…` : value;

export const cellValue = (
  row: FacilitatorRow,
  column: FacilitatorColumn,
  translator: Translator
) => {
  const cells: Readonly<Record<FacilitatorColumn, () => string>> = {
    accreditation: () => accreditationLabel(row.accreditationType, translator),
    guild: () => "—",
    linked: () =>
      row.isLinked ? translator.t("Linked") : translator.t("None"),
    name: () => row.displayName,
    organizer: () => (row.organizerName === "" ? "—" : row.organizerName),
    sessions: () => String(row.sessionCount),
  };

  return cells[column]();
};

export const facilitatorTabs = (slug: string, translator: Translator) => [
  {
    href: eventPath(slug, "facilitators/"),
    key: "list",
    label: translator.t("List"),
  },
  {
    href: eventPath(slug, "facilitators/merge/"),
    key: "merge",
    label: translator.t("Merge"),
  },
  {
    href: eventPath(slug, "facilitators/columns/"),
    key: "columns",
    label: translator.t("Columns"),
  },
  {
    href: eventPath(slug, "facilitators/export/?"),
    key: "export",
    label: translator.t("Export"),
  },
  {
    href: eventPath(slug, "facilitators/bin/"),
    key: "bin",
    label: translator.t("Bin"),
  },
];
