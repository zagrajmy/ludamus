import { describe, expect, it } from "@effect/vitest";
import { Base64 } from "effect/encoding";

import {
  IMAGE_TOO_LARGE,
  MAX_IMAGE_BYTES,
  ImageCheck,
  UNSAFE_SVG,
  UNSUPPORTED_IMAGE,
  UNSUPPORTED_LOGO,
  checkImageDataUrl,
  checkLogoDataUrl,
} from "../src/panel/uploads.js";

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
]);

const GIF = new TextEncoder().encode("GIF87a\u0001\u0000\u0001\u0000");

const dataUrl = (type: string, bytes: Uint8Array) =>
  `data:${type};base64,${Base64.encode(bytes)}`;

describe("cover upload check", () => {
  it("accepts a PNG by its signature, whatever type the browser claimed", () => {
    expect(checkImageDataUrl(dataUrl("application/octet-stream", PNG))).toEqual(
      ImageCheck.Accepted({ bytes: PNG, kind: "png" })
    );
  });

  it("refuses a GIF named as a PNG: the bytes decide, not the name", () => {
    expect(checkImageDataUrl(dataUrl("image/png", GIF))).toEqual(
      ImageCheck.Refused({ msgid: UNSUPPORTED_IMAGE })
    );
  });

  it("refuses one byte over 8 MB before looking at the format", () => {
    const oversize = new Uint8Array(MAX_IMAGE_BYTES + 1);

    oversize.set(PNG);
    expect(checkImageDataUrl(dataUrl("image/png", oversize))).toEqual(
      ImageCheck.Refused({ msgid: IMAGE_TOO_LARGE })
    );
  });

  it("refuses something that is not a base64 data URL at all", () => {
    expect(checkImageDataUrl("https://example.com/cover.png")._tag).toBe(
      "Refused"
    );
    expect(checkImageDataUrl("data:image/png;base64,!!!")._tag).toBe("Refused");
  });
});

const LOGO =
  '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#123"/></svg>';

const XLINK =
  '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">';

const svgUrl = (bytes: Uint8Array) => dataUrl("image/svg+xml", bytes);

const utf8 = (text: string) => new TextEncoder().encode(text);

const utf16le = (text: string, bom: boolean) =>
  Uint8Array.from([
    ...(bom ? [0xff, 0xfe] : []),
    ...Array.from({ length: text.length }, (_, index) => [
      (text.codePointAt(index) ?? 0) % 256,
      Math.floor((text.codePointAt(index) ?? 0) / 256),
    ]).flat(),
  ]);

const BILLION_LAUGHS =
  '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]><svg xmlns="http://www.w3.org/2000/svg"><text>&b;</text></svg>';

const unsafeLogos: readonly (readonly [string, string])[] = [
  [
    "a script element",
    LOGO.replace("</svg>", "<script>alert(1)</script></svg>"),
  ],
  ["an onload attribute", LOGO.replace("<rect ", '<rect onload="alert(1)" ')],
  [
    "a script URL in an href",
    `${XLINK}<a href="javascript:alert(1)"><rect/></a></svg>`,
  ],
  [
    "a decimal reference for the j",
    `${XLINK}<a href="&#106;avascript:alert(1)"/></svg>`,
  ],
  [
    "a hex reference for the j",
    `${XLINK}<a href="&#x6A;avascript:alert(1)"/></svg>`,
  ],
  [
    "a zero-padded decimal reference",
    `${XLINK}<a href="&#0000106;avascript:alert(1)"/></svg>`,
  ],
  [
    "a zero-padded hex reference",
    `${XLINK}<a xlink:href="&#x00006a;avascript:alert(1)"/></svg>`,
  ],
  [
    "a reference for the colon",
    `${XLINK}<a href="javascript&#58;alert(1)"/></svg>`,
  ],
  [
    "a tab reference inside the scheme",
    `${XLINK}<a href="java&#9;script:alert(1)"/></svg>`,
  ],
  [
    "a newline reference inside the scheme",
    `${XLINK}<a href="java&#x0A;script:alert(1)"/></svg>`,
  ],
  [
    "a literal tab inside the scheme",
    `${XLINK}<a href="java\tscript:alert(1)"/></svg>`,
  ],
  [
    "a no-break space inside the scheme",
    `${XLINK}<a href="java&#160;script:alert(1)"/></svg>`,
  ],
  ["an upper-case scheme", `${XLINK}<a href="JaVaScRiPt:alert(1)"/></svg>`],
  [
    "an on* attribute after a newline",
    LOGO.replace("<rect ", '<rect\nonclick="alert(1)" '),
  ],
  [
    "an on* attribute after a tab",
    LOGO.replace("<rect ", '<rect\tonmouseover="alert(1)" '),
  ],
  [
    "an upper-case on* attribute",
    LOGO.replace("<rect ", '<rect ONLOAD="alert(1)" '),
  ],
  [
    "a namespaced on* attribute",
    `${XLINK}<rect xlink:onclick="alert(1)"/></svg>`,
  ],
  [
    "a namespaced script",
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg"><s:script>alert(1)</s:script></svg>',
  ],
  [
    "a foreignObject",
    LOGO.replace("</svg>", "<foreignObject><div/></foreignObject></svg>"),
  ],
  [
    "a namespaced foreignObject",
    '<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:foreignObject/></svg:svg>',
  ],
  ["an entity declaration", BILLION_LAUGHS],
  [
    "a harmless entity declaration",
    '<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"/>',
  ],
  ["an undeclared entity", LOGO.replace("</svg>", "<text>&nbsp;</text></svg>")],
  ["a root that is not svg", '<not-svg xmlns="http://www.w3.org/2000/svg"/>'],
  ["a root svg nested in html", "<html><svg/></html>"],
  ["an unclosed tag", LOGO.slice(0, -10)],
  ["two roots", `${LOGO}<svg/>`],
  [
    "a mismatched end tag",
    '<svg xmlns="http://www.w3.org/2000/svg"><g></a></svg>',
  ],
  ["text after the root", `${LOGO}junk`],
  [
    "a duplicate attribute",
    '<svg xmlns="http://www.w3.org/2000/svg" width="1" width="2"/>',
  ],
  [
    "an unbound prefix",
    '<svg xmlns="http://www.w3.org/2000/svg"><x:rect/></svg>',
  ],
  ["a bare ampersand", LOGO.replace("</svg>", "<text>a & b</text></svg>")],
  [
    "a reference to a forbidden character",
    LOGO.replace("</svg>", "<text>&#0;</text></svg>"),
  ],
  ["a declaration after whitespace", ` <?xml version="1.0"?>${LOGO}`],
  [
    "a UTF-16 encoding declaration",
    `<?xml version="1.0" encoding="UTF-16"?>${LOGO}`,
  ],
];

const harmlessLogos: readonly (readonly [string, string])[] = [
  ["a plain logo", LOGO],
  ["a logo with a byte order mark", `﻿${LOGO}`],
  [
    "a declaration, comment and doctype",
    `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<!-- brand -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n${LOGO}\n`,
  ],
  [
    "references in text",
    LOGO.replace("</svg>", "<text>A&#160;B &amp; C&#xA0;&lt;3</text></svg>"),
  ],
  [
    "a local xlink:href",
    `${XLINK}<defs><path id="p" d="M0 0"/></defs><use xlink:href="#p"/></svg>`,
  ],
  [
    "a prefixed svg root",
    '<s:svg xmlns:s="http://www.w3.org/2000/svg"><s:rect/></s:svg>',
  ],
  [
    "a style CDATA section",
    LOGO.replace("</svg>", "<style><![CDATA[rect{fill:red}]]></style></svg>"),
  ],
];

describe("logo upload check: an SVG Django refuses is refused", () => {
  it.each(unsafeLogos)("refuses %s", (_name, text) => {
    expect(checkLogoDataUrl(svgUrl(utf8(text)))).toEqual(
      ImageCheck.Refused({ msgid: UNSAFE_SVG })
    );
  });

  it("refuses a UTF-16 file with a byte order mark as an unsupported format", () => {
    expect(checkLogoDataUrl(svgUrl(utf16le(LOGO, true)))).toEqual(
      ImageCheck.Refused({ msgid: UNSUPPORTED_LOGO })
    );
  });

  it("refuses a UTF-16 file without a byte order mark", () => {
    expect(checkLogoDataUrl(svgUrl(utf16le(LOGO, false)))).toEqual(
      ImageCheck.Refused({ msgid: UNSAFE_SVG })
    );
  });

  it("refuses bytes that are not UTF-8", () => {
    const bytes = utf8(LOGO.replace("</svg>", "<text>X</text></svg>"));

    bytes[bytes.indexOf(0x58)] = 0xe9;
    expect(checkLogoDataUrl(svgUrl(bytes))).toEqual(
      ImageCheck.Refused({ msgid: UNSAFE_SVG })
    );
  });
});

describe("logo upload check: a harmless SVG is accepted", () => {
  it.each(harmlessLogos)("accepts %s", (_name, text) => {
    expect(checkLogoDataUrl(svgUrl(utf8(text)))._tag).toBe("Accepted");
  });
});
