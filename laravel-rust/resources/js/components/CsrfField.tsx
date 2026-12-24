import { usePage } from "@inertiajs/react";

import { HiddenInput } from "../tessera/Input";

/** Django's `{% csrf_token %}`: the session's token under Django's field name. Inertia's
 * requests carry it in a header already; scripts read it here and send `X-CSRFToken`. */
export function CsrfField() {
  const token = (usePage().props.csrfToken ?? "") as string;
  return <HiddenInput name="csrfmiddlewaretoken" value={token} />;
}
