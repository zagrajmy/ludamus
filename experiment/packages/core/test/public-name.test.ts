import { describe, expect, it } from "@effect/vitest";

import { fullName, publicDisplayName } from "../src/user.js";

describe("public display name", () => {
  it("keeps a name that is not an address", () => {
    expect(publicDisplayName({ name: "  Ola Nowak " })).toBe("Ola Nowak");
  });

  it("falls back to the local part of the address when the name is one", () => {
    expect(
      publicDisplayName({ email: "ola@example.com", name: "x@example.com" })
    ).toBe("ola");
    expect(publicDisplayName({ name: "redziniak.w@gmail.com" })).toBe(
      "redziniak.w"
    );
  });

  it("is empty when neither name nor address says anything", () => {
    expect(publicDisplayName({ name: "" })).toBe("");
    expect(fullName({ name: "" })).toBe("Andrzej");
  });
});
