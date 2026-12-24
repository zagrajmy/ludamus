import { router } from "@inertiajs/react";
import { useState } from "react";

import type { RolloutChoice } from "../generated/RolloutChoice";

import { Shell, type ShellProps } from "../layouts/Shell";
import { Button } from "../tessera/Button";

const BACKENDS = { rust: "Rust", django: "Django" } as const;

const REASONS: Record<RolloutChoice["reason"], string> = {
  force: "one backend is forced for the whole deployment (ROLLOUT_FORCE)",
  cookie: "you chose it for yourself on this host",
  flag: "the rust-backend flag decides for this sphere",
  default: "nothing has decided for this host, so the default applies (ROLLOUT_DEFAULT)",
  route: "this path has a fixed owner",
};

/**
 * A maintainer's own choice of backend on this host. Staff only and in English only: it is a
 * rollout tool, not a page of the product.
 */
export default function Rollout({ shell, choice }: { shell: ShellProps; choice: RolloutChoice }) {
  const [busy, setBusy] = useState(false);
  const choose = (backend: "rust" | "django" | "flag") => {
    router.post(
      "/rollout/",
      { backend },
      { onStart: () => setBusy(true), onFinish: () => setBusy(false) },
    );
  };
  return (
    <Shell shell={shell} header={null}>
      <div className="max-w-2xl mx-auto px-4 py-10">
        <h1 className="text-3xl font-bold mb-3 text-foreground">Rollout</h1>
        <p className="text-foreground mb-2">
          Pages on <strong>{choice.host}</strong> come to you from{" "}
          <strong>{BACKENDS[choice.backend]}</strong>.
        </p>
        <p className="text-foreground-muted mb-6">Why: {REASONS[choice.reason]}.</p>
        {choice.choosable ? (
          <>
            <p className="text-foreground-muted mb-4">
              Your choice lasts a week, on this host and in this browser only. Nobody else is
              affected.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                fullWidthMobile={false}
                disabled={busy || (choice.reason === "cookie" && choice.backend === "rust")}
                onClick={() => choose("rust")}
              >
                Use Rust here
              </Button>
              <Button
                type="button"
                variant="secondary"
                fullWidthMobile={false}
                disabled={busy || (choice.reason === "cookie" && choice.backend === "django")}
                onClick={() => choose("django")}
              >
                Use Django here
              </Button>
              <Button
                type="button"
                variant="secondary"
                fullWidthMobile={false}
                disabled={busy || choice.reason !== "cookie"}
                onClick={() => choose("flag")}
              >
                Follow the rollout
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </Shell>
  );
}
