import type { Html } from "effect/ui/html";

const anchor = /^<a href="(?<href>[^"]*)">(?<label>[^<]*)<\/a>$/u;

export const LinkedText = <M>(h: Html.H<M>, translated: string) =>
  translated.split(/(?<anchor><a href="[^"]*">[^<]*<\/a>)/u).map((piece) => {
    const link = anchor.exec(piece);

    return link === null
      ? piece.replaceAll("&nbsp;", " ")
      : h.a
          .attr("href", link.groups?.href ?? "")
          .children(link.groups?.label ?? "");
  });

export const StrongText = <M>(h: Html.H<M>, translated: string) =>
  translated
    .split(/(?<strong><strong>[^<]*<\/strong>)/u)
    .map((piece) =>
      piece.startsWith("<strong>")
        ? h.strong.children(piece.slice("<strong>".length, -"</strong>".length))
        : piece
    );
