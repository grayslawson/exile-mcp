import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildEngineLuaCpath } from "./engine.js";

describe("buildEngineLuaCpath", () => {
  const runtime = "/opt/PathOfBuilding-PoE2/runtime";

  it("uses only ?.dll with ;; sentinel on win32", () => {
    const cpath = buildEngineLuaCpath(runtime, "win32");
    expect(cpath).toBe(`${join(runtime, "?.dll")};;`);
    expect(cpath).not.toContain("?.so");
  });

  it("uses only ?.so with ;; sentinel on linux and darwin", () => {
    for (const platform of ["linux", "darwin"] as const) {
      const cpath = buildEngineLuaCpath(runtime, platform);
      expect(cpath).toBe(`${join(runtime, "?.so")};;`);
      expect(cpath).not.toContain("?.dll");
    }
  });

  it("preserves existingCpath verbatim and falls back to ;; when blank", () => {
    const inherited = "/opt/homebrew/lib/lua/5.1/?.so";
    expect(buildEngineLuaCpath(runtime, "darwin", inherited)).toBe(`${join(runtime, "?.so")};${inherited}`);
    expect(buildEngineLuaCpath(runtime, "linux", "")).toBe(`${join(runtime, "?.so")};;`);
    expect(buildEngineLuaCpath(runtime, "linux", "   ")).toBe(`${join(runtime, "?.so")};;`);
  });
});
