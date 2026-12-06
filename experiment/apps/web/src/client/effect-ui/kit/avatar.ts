import { Option } from "effect";
import type { Html } from "effect/ui/html";

import type { AvatarPerson } from "../../../ui/avatar-person.js";
import { cx } from "../../../ui/cx.js";

const codePoints = (text: string): readonly string[] =>
  text.match(/./gsu) ?? [];

const palette = (name: string) => {
  const { length } = codePoints(name);

  if (length % 4 === 0) {
    return { background: "bg-coral-400", text: "text-neutral-900" };
  }

  if (length % 3 === 0) {
    return { background: "bg-teal-400", text: "text-neutral-900" };
  }

  if (length % 2 === 0) {
    return { background: "bg-teal-500", text: "text-neutral-900" };
  }

  return {
    background: "bg-warm-400 dark:bg-warm-800",
    text: "text-neutral-900 dark:text-neutral-50",
  };
};

export const Avatar = <M>(
  h: Html.H<M>,
  options: Readonly<{
    isImageBroken: boolean;
    onImageError: M | undefined;
    person: AvatarPerson;
    size: string;
  }>
) => {
  const { avatarUrl, name } = options.person;

  if (name === "" && Option.isNone(avatarUrl)) {
    return null;
  }

  const colors = palette(name);

  const image = Option.isSome(avatarUrl)
    ? h.img
        .attrs({
          alt: "",
          "data-avatar-image": "",
          height: "32",
          loading: "lazy",
          src: avatarUrl.value,
          width: "32",
        })
        .attr("hidden", options.isImageBroken ? "" : undefined)
        .class("absolute inset-0 h-full w-full object-cover")
    : undefined;

  return h.div
    .class(cx(options.size, "shrink-0 relative"))
    .attr("role", "img")
    .attr("data-ph-block", "")
    .attr("aria-label", name)
    .children(
      h.div
        .class(
          "absolute inset-0 border border-white/80 dark:border-neutral-900 rounded-full overflow-hidden"
        )
        .children(
          h.div
            .class(
              cx(
                "absolute inset-0",
                colors.background,
                "flex items-center justify-center"
              )
            )
            .attr("aria-hidden", "true")
            .children(
              h.span
                .class(cx("text-xs font-semibold", colors.text))
                .attr("data-ph-mask", "")
                .children(codePoints(name).slice(0, 2).join("").toUpperCase())
            ),
          options.onImageError === undefined
            ? image
            : image?.on("error", options.onImageError)
        )
    );
};
