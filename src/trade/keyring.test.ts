import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  deletePoesessid,
  getPoesessidStatus,
  KEYRING_ACCOUNT,
  KEYRING_SERVICE,
  loadPoesessid,
  storePoesessid,
  type KeyringExecInput,
  type KeyringExecResult,
} from "./keyring.js";

const TEST_COOKIE = "secret_poe2_session_cookie_alpha99";

function createMockExec(handler: (req: KeyringExecInput) => KeyringExecResult) {
  const calls: KeyringExecInput[] = [];
  const exec = (req: KeyringExecInput): KeyringExecResult => {
    calls.push(req);
    return handler(req);
  };
  return { calls, exec };
}

describe("OS keyring storage for POESESSID (keyring.ts)", () => {
  it("prefers EXILE_MCP_POESESSID env var over OS keyring and redacts status strictly", () => {
    const { calls, exec } = createMockExec(() => ({
      status: 0,
      stdout: "should_not_be_read_from_keyring",
      stderr: "",
    }));

    const env = { EXILE_MCP_POESESSID: `POESESSID=${TEST_COOKIE}` };
    expect(loadPoesessid({ platform: "linux", env, exec })).toBe(TEST_COOKIE);
    expect(calls).toHaveLength(0);

    const status = getPoesessidStatus({ platform: "linux", env, exec });
    expect(status).toEqual({
      configured: true,
      source: "env",
      backend: "env",
      redacted: "****",
    });
    expect(JSON.stringify(status)).not.toContain(TEST_COOKIE);
    expect(JSON.stringify(status)).not.toContain(TEST_COOKIE.slice(0, 4));
    expect(JSON.stringify(status)).not.toContain(TEST_COOKIE.slice(-4));
  });

  it("dispatches Windows DPAPI store/load/delete via stdin and never puts cookie in CLI args", () => {
    let storedSecret = "";
    const { calls, exec } = createMockExec((req) => {
      const cmdScript = req.args[req.args.length - 1] ?? "";
      if (cmdScript.includes("ConvertFrom-SecureString")) {
        storedSecret = (req.input ?? "").trim();
        return { status: 0, stdout: "", stderr: "" };
      }
      if (cmdScript.includes("ConvertTo-SecureString")) {
        return storedSecret
          ? { status: 0, stdout: storedSecret, stderr: "" }
          : { status: 3, stdout: "", stderr: "" };
      }
      if (cmdScript.includes("Remove-Item")) {
        const existed = Boolean(storedSecret);
        storedSecret = "";
        return existed ? { status: 0, stdout: "", stderr: "" } : { status: 3, stdout: "", stderr: "" };
      }
      return { status: 1, stdout: "", stderr: "unexpected" };
    });

    const env = { LOCALAPPDATA: "C:\\Users\\Test\\AppData\\Local" };
    const stored = storePoesessid(TEST_COOKIE, { platform: "win32", env, exec });
    expect(stored).toEqual({
      stored: true,
      backend: "windows-dpapi",
      service: KEYRING_SERVICE,
      account: KEYRING_ACCOUNT,
    });
    expect(calls[0]!.command).toBe("powershell.exe");
    expect(calls[0]!.args.join(" ")).not.toContain(TEST_COOKIE);
    expect(calls[0]!.input).toContain(TEST_COOKIE);
    expect(calls[0]!.env?.EXILE_MCP_KEYRING_PATH).toBe(
      join("C:\\Users\\Test\\AppData\\Local", "exile-mcp", "poesessid.dpapi"),
    );

    expect(loadPoesessid({ platform: "win32", env, exec })).toBe(TEST_COOKIE);
    const status = getPoesessidStatus({ platform: "win32", env, exec });
    expect(status).toEqual({
      configured: true,
      source: "keyring",
      backend: "windows-dpapi",
      redacted: "****",
    });
    expect(JSON.stringify(status)).not.toContain(TEST_COOKIE);

    expect(deletePoesessid({ platform: "win32", env, exec })).toEqual({
      deleted: true,
      backend: "windows-dpapi",
    });
    expect(loadPoesessid({ platform: "win32", env, exec })).toBeNull();
    expect(deletePoesessid({ platform: "win32", env, exec })).toEqual({
      deleted: false,
      backend: "windows-dpapi",
    });
  });

  it("dispatches macOS Keychain via security -i stdin without passing secret in args", () => {
    let keychainEntry: string | null = null;
    const { calls, exec } = createMockExec((req) => {
      if (req.args[0] === "-i") {
        const m = (req.input ?? "").match(/-w\s+(\S+)/);
        keychainEntry = m ? m[1]! : null;
        return { status: 0, stdout: "", stderr: "" };
      }
      if (req.args[0] === "find-generic-password") {
        return keychainEntry
          ? { status: 0, stdout: `${keychainEntry}\n`, stderr: "" }
          : { status: 44, stdout: "", stderr: "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain." };
      }
      if (req.args[0] === "delete-generic-password") {
        if (!keychainEntry) {
          return { status: 44, stdout: "", stderr: "The specified item could not be found" };
        }
        keychainEntry = null;
        return { status: 0, stdout: "", stderr: "" };
      }
      return { status: 1, stdout: "", stderr: "unknown" };
    });

    const env = {};
    storePoesessid(TEST_COOKIE, { platform: "darwin", env, exec });
    expect(calls[0]!.command).toBe("security");
    expect(calls[0]!.args).toEqual(["-i"]);
    expect(calls[0]!.args.join(" ")).not.toContain(TEST_COOKIE);
    expect(calls[0]!.input).toContain(TEST_COOKIE);

    expect(loadPoesessid({ platform: "darwin", env, exec })).toBe(TEST_COOKIE);
    expect(getPoesessidStatus({ platform: "darwin", env, exec })).toEqual({
      configured: true,
      source: "keyring",
      backend: "macos-keychain",
      redacted: "****",
    });

    expect(deletePoesessid({ platform: "darwin", env, exec })).toEqual({
      deleted: true,
      backend: "macos-keychain",
    });
    expect(deletePoesessid({ platform: "darwin", env, exec })).toEqual({
      deleted: false,
      backend: "macos-keychain",
    });
    expect(loadPoesessid({ platform: "darwin", env, exec })).toBeNull();
  });

  it("dispatches Linux secret-tool via stdin and gives actionable error when missing", () => {
    let secretEntry: string | null = null;
    const { calls, exec } = createMockExec((req) => {
      if (req.args[0] === "store") {
        secretEntry = (req.input ?? "").trim();
        return { status: 0, stdout: "", stderr: "" };
      }
      if (req.args[0] === "lookup") {
        return secretEntry
          ? { status: 0, stdout: `${secretEntry}\n`, stderr: "" }
          : { status: 1, stdout: "", stderr: "" };
      }
      if (req.args[0] === "clear") {
        secretEntry = null;
        return { status: 0, stdout: "", stderr: "" };
      }
      return { status: 1, stdout: "", stderr: "" };
    });

    const env = {};
    storePoesessid(TEST_COOKIE, { platform: "linux", env, exec });
    expect(calls[0]!.command).toBe("secret-tool");
    expect(calls[0]!.args).toEqual([
      "store",
      "--label=exile-mcp POESESSID",
      "service",
      KEYRING_SERVICE,
      "account",
      KEYRING_ACCOUNT,
    ]);
    expect(calls[0]!.args.join(" ")).not.toContain(TEST_COOKIE);
    expect(calls[0]!.input).toBe(`${TEST_COOKIE}\n`);

    expect(loadPoesessid({ platform: "linux", env, exec })).toBe(TEST_COOKIE);
    expect(getPoesessidStatus({ platform: "linux", env, exec })).toEqual({
      configured: true,
      source: "keyring",
      backend: "linux-secret-tool",
      redacted: "****",
    });
    expect(deletePoesessid({ platform: "linux", env, exec })).toEqual({
      deleted: true,
      backend: "linux-secret-tool",
    });
    expect(loadPoesessid({ platform: "linux", env, exec })).toBeNull();

    const missingTool = createMockExec(() => {
      const err = new Error("spawnSync secret-tool ENOENT") as NodeJS.ErrnoException;
      err.code = "ENOENT";
      return { status: null, stdout: "", stderr: "", error: err };
    });

    expect(() => storePoesessid(TEST_COOKIE, { platform: "linux", env: {}, exec: missingTool.exec })).toThrow(
      /secret-tool.*libsecret/i,
    );
    expect(() => deletePoesessid({ platform: "linux", env: {}, exec: missingTool.exec })).toThrow(
      /secret-tool.*libsecret/i,
    );
    expect(loadPoesessid({ platform: "linux", env: {}, exec: missingTool.exec })).toBeNull();
    expect(getPoesessidStatus({ platform: "linux", env: {}, exec: missingTool.exec })).toEqual({
      configured: false,
      source: "none",
      backend: "linux-secret-tool",
      redacted: null,
    });
  });

  it("never leaks raw cookie values in errors, validation failures, or status outputs", () => {
    const badCookie = "invalid cookie with spaces!@#";
    let caughtInvalid = "";
    try {
      storePoesessid(badCookie, { platform: "linux", env: {}, exec: () => ({ status: 0, stdout: "", stderr: "" }) });
    } catch (err) {
      caughtInvalid = err instanceof Error ? err.message : String(err);
    }
    expect(caughtInvalid).toContain("Invalid POESESSID");
    expect(caughtInvalid).not.toContain(badCookie);

    const leakyExec = createMockExec(() => ({
      status: 1,
      stdout: "",
      stderr: `backend failure echoing POESESSID=${TEST_COOKIE} and raw ${TEST_COOKIE}`,
    }));
    let caughtBackend = "";
    try {
      storePoesessid(TEST_COOKIE, { platform: "win32", env: {}, exec: leakyExec.exec });
    } catch (err) {
      caughtBackend = err instanceof Error ? err.message : String(err);
    }
    expect(caughtBackend).toContain("****");
    expect(caughtBackend).not.toContain(TEST_COOKIE);
  });

  it.skipIf(process.platform !== "win32")(
    "performs real Windows DPAPI encrypted roundtrip in an isolated temp file with zero plaintext on disk",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "exile-mcp-keyring-"));
      const dpapiPath = join(dir, "poesessid.dpapi");
      try {
        const res = storePoesessid(TEST_COOKIE, { platform: "win32", env: {}, dpapiPath });
        expect(res.stored).toBe(true);
        expect(res.backend).toBe("windows-dpapi");

        const onDisk = readFileSync(dpapiPath, "utf8");
        expect(onDisk.length).toBeGreaterThan(20);
        expect(onDisk).not.toContain(TEST_COOKIE);

        expect(loadPoesessid({ platform: "win32", env: {}, dpapiPath })).toBe(TEST_COOKIE);
        expect(getPoesessidStatus({ platform: "win32", env: {}, dpapiPath })).toEqual({
          configured: true,
          source: "keyring",
          backend: "windows-dpapi",
          redacted: "****",
        });

        expect(deletePoesessid({ platform: "win32", env: {}, dpapiPath })).toEqual({
          deleted: true,
          backend: "windows-dpapi",
        });
        expect(loadPoesessid({ platform: "win32", env: {}, dpapiPath })).toBeNull();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
