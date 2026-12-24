import { pushFlash } from "./flash";

export const csrfToken = (el?: HTMLElement) =>
  el?.dataset.csrf ??
  document.querySelector<HTMLInputElement>("[name=csrfmiddlewaretoken]")?.value ??
  "";

export const postJson = async ({
  body,
  csrfFrom,
  failure,
  url,
}: {
  body: unknown;
  csrfFrom: HTMLElement;
  failure: string;
  url: string;
}) => {
  let sent: boolean;
  try {
    const response = await fetch(url, {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", "X-CSRFToken": csrfToken(csrfFrom) },
      method: "POST",
    });
    sent = response.ok;
  } catch {
    sent = false;
  }
  if (!sent) pushFlash("error", failure);
  return sent;
};
