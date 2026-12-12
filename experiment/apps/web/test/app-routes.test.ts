import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";

import { findRoute, matchPath } from "../src/app/page.js";
import { routes } from "../src/app/routes.js";

const request = (method: string, path: string) =>
  new Request(`http://localhost:8000${path}`, { method });

describe("app routes", () => {
  it("names each :segment and refuses paths of another shape", () => {
    expect(
      Option.map(
        matchPath(
          "/panel/event/:slug/venues/:space/edit/",
          "/panel/event/frostfire-con/venues/12/edit/"
        ),
        (params) => Object.fromEntries(params)
      )
    ).toStrictEqual(Option.some({ slug: "frostfire-con", space: "12" }));
    expect(
      matchPath(
        "/panel/event/:slug/venues/",
        "/panel/event/frostfire-con/venues/12/"
      )
    ).toStrictEqual(Option.none());
    expect(matchPath("/about/", "/about")).toStrictEqual(Option.none());
  });

  it("serves HEAD as GET and leaves other methods and paths to the old router", () => {
    expect(Option.isSome(findRoute(routes, request("HEAD", "/about/")))).toBe(
      true
    );
    expect(Option.isSome(findRoute(routes, request("POST", "/about/")))).toBe(
      false
    );
    expect(
      Option.isSome(
        findRoute(
          routes,
          request("GET", "/panel/event/frostfire-con/venues/12/delete/")
        )
      )
    ).toBe(false);
    expect(
      Option.isSome(
        findRoute(routes, request("GET", "/panel/event/frostfire-con/tracks/"))
      )
    ).toBe(false);
  });
});
