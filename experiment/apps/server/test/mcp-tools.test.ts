import { describe, expect, it } from "@effect/vitest";
import { Tool } from "effect/ai";

import { tools } from "../src/surfaces.js";

describe("the MCP projection", () => {
  it("lists every capability with its name, description and input schema", () => {
    const listed = Object.values(tools.toolkit.tools)
      .map((tool) => ({
        description: Tool.getDescription(tool),
        input: Tool.getJsonSchema(tool),
        name: tool.name,
      }))
      .toSorted((left, right) => left.name.localeCompare(right.name));

    expect(listed).toMatchSnapshot();
  });
});
