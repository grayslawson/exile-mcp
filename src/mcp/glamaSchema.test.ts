import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { POE2_MODULE_TOOL_DEF } from "./profile.js";
import { EXILE_MCP_TOOLS } from "./server.js";

function assertAllPropertiesDescribed(
  toolName: string,
  schema: Record<string, unknown>,
  path: string,
  counter: { count: number },
): void {
  const props = schema.properties;
  if (props && typeof props === "object" && !Array.isArray(props)) {
    for (const [key, rawProp] of Object.entries(props as Record<string, unknown>)) {
      counter.count += 1;
      const propPath = `${toolName}.${path}.${key}`;
      expect(rawProp, `${propPath} must be an object`).toBeTypeOf("object");
      expect(rawProp, `${propPath} must not be null`).not.toBeNull();
      const prop = rawProp as Record<string, unknown>;
      expect(typeof prop.description, `${propPath} missing string description`).toBe("string");
      expect(
        (prop.description as string).trim().length,
        `${propPath} has empty description`,
      ).toBeGreaterThan(0);
      expect(
        checkPoe2Copy(prop.description as string),
        `${propPath} failed checkPoe2Copy()`,
      ).toEqual({ ok: true, issues: [] });
      assertAllPropertiesDescribed(toolName, prop, `${path}.${key}`, counter);
    }
  }

  if (schema.items && typeof schema.items === "object" && !Array.isArray(schema.items)) {
    assertAllPropertiesDescribed(
      toolName,
      schema.items as Record<string, unknown>,
      `${path}[]`,
      counter,
    );
  }

  for (const unionKey of ["anyOf", "oneOf", "allOf"] as const) {
    const union = schema[unionKey];
    if (Array.isArray(union)) {
      union.forEach((sub, idx) => {
        if (sub && typeof sub === "object" && !Array.isArray(sub)) {
          assertAllPropertiesDescribed(
            toolName,
            sub as Record<string, unknown>,
            `${path}.${unionKey}[${idx}]`,
            counter,
          );
        }
      });
    }
  }
}

describe("Glama A 100% recursive JSON Schema description coverage", () => {
  it("asserts every property (including nested objects and array items) across all 68 EXILE_MCP_TOOLS + poe2_module has a non-empty glossary-clean description", () => {
    expect(EXILE_MCP_TOOLS).toHaveLength(68);
    const allTools = [...EXILE_MCP_TOOLS, POE2_MODULE_TOOL_DEF];
    const counter = { count: 0 };

    for (const tool of allTools) {
      expect(typeof tool.description, `${tool.name} missing description`).toBe("string");
      expect(tool.description.trim().length, `${tool.name} empty description`).toBeGreaterThan(0);
      expect(checkPoe2Copy(tool.description), `${tool.name} description failed checkPoe2Copy()`).toEqual({
        ok: true,
        issues: [],
      });
      assertAllPropertiesDescribed(
        tool.name,
        tool.inputSchema as unknown as Record<string, unknown>,
        "inputSchema",
        counter,
      );
    }

    // Ensure recursive traversal actually checked the nested map_filters & poe2_module.calls.items properties.
    const moduleCallsItems = (
      POE2_MODULE_TOOL_DEF.inputSchema.properties.calls as {
        items: { properties: { tool: { description?: string }; args: { description?: string } } };
      }
    ).items;
    expect(moduleCallsItems.properties.tool.description?.trim().length).toBeGreaterThan(0);
    expect(moduleCallsItems.properties.args.description?.trim().length).toBeGreaterThan(0);
    expect(counter.count).toBeGreaterThan(600);
  });
});
