import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const glama = JSON.parse(readFileSync(new URL("../glama.json", import.meta.url), "utf8")) as {
  maintainers?: unknown;
  baseImage?: unknown;
  nodeVersion?: unknown;
  buildSteps?: unknown;
  cmdArguments?: unknown;
  placeholderArguments?: unknown;
  pinnedCommit?: unknown;
};
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  bin?: Record<string, string>;
  engines?: { node?: string };
};

describe("Glama release build spec", () => {
  it("claims ownership and pins a Node build that produces the MCP stdio entrypoint", () => {
    expect(glama.maintainers).toContain("grayslawson");
    expect(glama.baseImage).toBe("debian:trixie-slim");
    expect(glama.nodeVersion).toBe("26");
    expect(glama.buildSteps).toEqual(
      expect.arrayContaining(["npm install --ignore-scripts --no-audit --no-fund", "npm run build"]),
    );

    const cli = pkg.bin?.["exile-mcp"];
    expect(cli).toBe("dist/mcp/cli.js");
    expect(glama.cmdArguments).toEqual(["mcp-proxy", "--", "node", `/app/${cli}`]);
    expect(glama.placeholderArguments).toEqual({});
    expect(glama.pinnedCommit).toBeNull();
  });
});
