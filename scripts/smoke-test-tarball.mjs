#!/usr/bin/env node
/**
 * Clean-room cross-platform tarball & overlay smoke test (zero external deps).
 *
 * Steps:
 *   1. Run `npm pack --ignore-scripts --json` into an isolated temp directory
 *      and assert `.mcp.json` is included in the tarball.
 *   2. Install the tarball into a separate clean temp directory outside the repo.
 *   3. Run `exile-mcp --version` and `exile-mcp doctor` via the installed binary.
 *   4. Spawn the installed `exile-mcp` over stdio and send real MCP JSON-RPC
 *      requests (`initialize`, `tools/list` asserting 10 core tools, and
 *      `tools/call` for `poe2_regex` and `poe2_parse_item`).
 *   5. Spawn the installed `exile-mcp overlay --port 0 --json`, fetch
 *      `GET /api/status` asserting HTTP 200 and valid JSON, then stop the server.
 *   6. Always remove the isolated temp directory in `finally`.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const IS_WINDOWS = process.platform === "win32";
const EXPECTED_CORE_TOOL_COUNT = 10;

const SAMPLE_POE2_ITEM = [
  "Item Class: Bows",
  "Rarity: Rare",
  "Gale Fletcher",
  "Warmonger Bow",
  "--------",
  "Physical Damage: 82-154 (augmented)",
  "Elemental Damage: 24-48 (fire)",
  "Critical Hit Chance: 6.50%",
  "Attacks per Second: 1.25",
  "--------",
  "Requirements:",
  "Level: 65",
  "Dex: 148",
  "--------",
  "Sockets: S S",
  "--------",
  "Item Level: 81",
  "--------",
  "112% increased Physical Damage",
  "Adds 24 to 48 Fire Damage",
  "+28% to Lightning Resistance",
  "+420 to Accuracy Rating",
].join("\n");

function findNpmCliJs() {
  if (process.env.npm_execpath && existsSync(process.env.npm_execpath)) {
    return process.env.npm_execpath;
  }
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeDir, "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(nodeDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function runNpm(args, options = {}) {
  const npmCliJs = findNpmCliJs();
  let result;
  if (npmCliJs) {
    result = spawnSync(process.execPath, [npmCliJs, ...args], {
      encoding: "utf8",
      shell: false,
      timeout: 120_000,
      ...options,
    });
  } else if (IS_WINDOWS) {
    result = spawnSync("cmd.exe", ["/d", "/s", "/c", "npm", ...args], {
      encoding: "utf8",
      shell: false,
      timeout: 120_000,
      ...options,
    });
  } else {
    result = spawnSync("npm", args, {
      encoding: "utf8",
      shell: false,
      timeout: 120_000,
      ...options,
    });
  }

  if (result.error) {
    throw new Error(`npm ${args.join(" ")} failed to spawn: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(
      `npm ${args.join(" ")} exited with status ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
  }
  return result;
}

function runBinShim(binPath, args, options = {}) {
  const result = IS_WINDOWS
    ? spawnSync("cmd.exe", ["/d", "/s", "/c", binPath, ...args], {
        encoding: "utf8",
        shell: false,
        timeout: 30_000,
        ...options,
      })
    : spawnSync(binPath, args, {
        encoding: "utf8",
        shell: false,
        timeout: 30_000,
        ...options,
      });

  if (result.error) {
    throw new Error(`${binPath} ${args.join(" ")} failed to spawn: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(
      `${binPath} ${args.join(" ")} exited with status ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
  }
  return result;
}

function isPathInside(childPath, parentPath) {
  const rel = path.relative(parentPath, childPath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

async function waitForExit(child, timeoutMs = 5_000) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore already exited
      }
      resolve();
    }, timeoutMs);
    timer.unref?.();
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function stopChildCleanly(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    // ignore already exited
  }
  await waitForExit(child, 5_000);
}

function extractToolJson(toolResult, toolName) {
  assert.ok(toolResult && typeof toolResult === "object", `${toolName}: missing result object`);
  assert.notEqual(toolResult.isError, true, `${toolName}: returned isError=true: ${JSON.stringify(toolResult)}`);
  if (toolResult.structuredContent && typeof toolResult.structuredContent === "object") {
    return toolResult.structuredContent;
  }
  assert.ok(Array.isArray(toolResult.content) && toolResult.content.length > 0, `${toolName}: missing content array`);
  const textBlock = toolResult.content.find((c) => c && c.type === "text" && typeof c.text === "string");
  assert.ok(textBlock, `${toolName}: missing text content block`);
  return JSON.parse(textBlock.text);
}

async function runMcpStdioSmokeTest(cliEntryPath, installDir, expectedVersion) {
  const child = spawn(process.execPath, [cliEntryPath], {
    cwd: installDir,
    stdio: ["pipe", "pipe", "pipe"],
    env: process.env,
  });

  const stderrChunks = [];
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => stderrChunks.push(chunk));

  const pending = new Map();
  let nextId = 1;

  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (msg && msg.id != null && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id);
      clearTimeout(timer);
      pending.delete(msg.id);
      if (msg.error) {
        reject(new Error(`JSON-RPC error for id=${msg.id}: ${JSON.stringify(msg.error)}`));
      } else {
        resolve(msg);
      }
    }
  });

  const failAllPending = (err) => {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(err);
    }
    pending.clear();
  };

  child.once("error", (err) => failAllPending(err));
  child.once("exit", (code, signal) => {
    if (pending.size > 0) {
      failAllPending(
        new Error(
          `MCP stdio server exited prematurely (code=${code}, signal=${signal})\nstderr:\n${stderrChunks.join("")}`,
        ),
      );
    }
  });

  const sendRequest = (method, params, timeoutMs = 15_000) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timed out waiting for MCP response to ${method} (id=${id})\nstderr:\n${stderrChunks.join("")}`));
      }, timeoutMs);
      timer.unref?.();
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  const sendNotification = (method, params = {}) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  };

  try {
    const initRes = await sendRequest("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "exile-mcp-smoke-test", version: "1.0.0" },
    });
    assert.equal(initRes.jsonrpc, "2.0");
    assert.equal(initRes.result?.serverInfo?.name, "exile-mcp");
    assert.equal(initRes.result?.serverInfo?.version, expectedVersion);

    sendNotification("notifications/initialized");

    const listRes = await sendRequest("tools/list", {});
    assert.equal(listRes.jsonrpc, "2.0");
    const tools = listRes.result?.tools;
    assert.ok(Array.isArray(tools), "tools/list must return an array of tools");
    assert.equal(
      tools.length,
      EXPECTED_CORE_TOOL_COUNT,
      `Expected ${EXPECTED_CORE_TOOL_COUNT} core tools, got ${tools.length}: ${tools.map((t) => t.name).join(", ")}`,
    );

    const regexRes = await sendRequest("tools/call", {
      name: "poe2_regex",
      arguments: { domain: "waystone", avoid_hazards: true, build_preset: "es_ci" },
    });
    assert.equal(regexRes.jsonrpc, "2.0");
    const regexPayload = extractToolJson(regexRes.result, "poe2_regex");
    assert.equal(typeof regexPayload.regex, "string", "poe2_regex must return a string regex");
    assert.ok(regexPayload.regex.length > 0, "poe2_regex returned an empty regex");

    const parseRes = await sendRequest("tools/call", {
      name: "poe2_parse_item",
      arguments: { text: SAMPLE_POE2_ITEM },
    });
    assert.equal(parseRes.jsonrpc, "2.0");
    const parsePayload = extractToolJson(parseRes.result, "poe2_parse_item");
    assert.equal(parsePayload.baseType, "Warmonger Bow", "poe2_parse_item must parse baseType");
    assert.equal(parsePayload.rarity, "rare", "poe2_parse_item must parse rarity");
    assert.equal(parsePayload.ilvl, 81, "poe2_parse_item must parse ilvl");

    return {
      toolNames: tools.map((t) => t.name),
      regex: regexPayload.regex,
      parsedBaseType: parsePayload.baseType,
      parsedIlvl: parsePayload.ilvl,
    };
  } finally {
    rl.close();
    try {
      child.stdin.end();
    } catch {
      // ignore closed pipe
    }
    await waitForExit(child, 3_000);
    await stopChildCleanly(child);
  }
}

async function runOverlaySmokeTest(cliEntryPath, installDir, expectedVersion) {
  const child = spawn(process.execPath, [cliEntryPath, "overlay", "--port", "0", "--json"], {
    cwd: installDir,
    stdio: ["ignore", "pipe", "pipe"],
    env: process.env,
  });

  const stderrChunks = [];
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => stderrChunks.push(chunk));

  try {
    const startInfo = await new Promise((resolve, reject) => {
      let stdoutBuf = "";
      let settled = false;

      const finish = (err, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(value);
      };

      const timer = setTimeout(() => {
        finish(
          new Error(
            `Timed out waiting for overlay server startup JSON.\nstdout:\n${stdoutBuf}\nstderr:\n${stderrChunks.join("")}`,
          ),
        );
      }, 15_000);
      timer.unref?.();

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        stdoutBuf += chunk;
        const trimmed = stdoutBuf.trim();
        if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return;
        try {
          const parsed = JSON.parse(trimmed);
          finish(null, parsed);
        } catch {
          // wait for remaining JSON chunks
        }
      });

      child.once("error", (err) => finish(err));
      child.once("exit", (code, signal) => {
        finish(
          new Error(
            `Overlay server exited before reporting ready (code=${code}, signal=${signal})\nstdout:\n${stdoutBuf}\nstderr:\n${stderrChunks.join("")}`,
          ),
        );
      });
    });

    assert.equal(startInfo.ok, true, `overlay startup JSON ok !== true: ${JSON.stringify(startInfo)}`);
    assert.equal(typeof startInfo.url, "string", "overlay startup JSON missing url");
    assert.ok(Number.isInteger(startInfo.port) && startInfo.port > 0, `invalid overlay port: ${startInfo.port}`);

    const statusUrl = `${startInfo.url}/api/status`;
    const response = await fetch(statusUrl, { signal: AbortSignal.timeout(10_000) });
    assert.equal(response.status, 200, `Expected HTTP 200 from ${statusUrl}, got ${response.status}`);

    const statusPayload = await response.json();
    assert.ok(statusPayload && typeof statusPayload === "object", "GET /api/status did not return a JSON object");
    assert.equal(statusPayload.ok, true, `GET /api/status returned ok !== true: ${JSON.stringify(statusPayload)}`);
    assert.equal(statusPayload.service, "exile-mcp-overlay");
    assert.equal(statusPayload.version, expectedVersion);

    const uiResponse = await fetch(`${startInfo.url}/`, { signal: AbortSignal.timeout(10_000) });
    assert.equal(uiResponse.status, 200, `Expected HTTP 200 from ${startInfo.url}/ (overlay UI), got ${uiResponse.status}`);
    const uiHtml = await uiResponse.text();
    assert.ok(/<!doctype html|<html/i.test(uiHtml), "GET / did not return overlay HTML");

    return {
      url: startInfo.url,
      port: startInfo.port,
      status: response.status,
      service: statusPayload.service,
    };
  } finally {
    await stopChildCleanly(child);
  }
}

async function main() {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), "exile-mcp-smoke-"));
  assert.ok(!isPathInside(tempRoot, REPO_ROOT), `Temp dir must be outside repo root: ${tempRoot}`);

  const packDir = path.join(tempRoot, "pack");
  const installDir = path.join(tempRoot, "install");
  mkdirSync(packDir, { recursive: true });
  mkdirSync(installDir, { recursive: true });

  try {
    // 1. Pack tarball and verify .mcp.json is present
    const packResult = runNpm(
      ["pack", "--ignore-scripts", "--json", "--pack-destination", packDir],
      { cwd: REPO_ROOT },
    );
    const packEntries = JSON.parse(packResult.stdout);
    const pack = Array.isArray(packEntries) ? packEntries[0] : packEntries;
    assert.ok(pack && typeof pack === "object", "npm pack --json did not return pack metadata");
    assert.ok(Array.isArray(pack.files), "npm pack --json missing files list");
    assert.ok(
      pack.files.some((f) => f && f.path === ".mcp.json"),
      "ERROR: .mcp.json is missing from npm tarball",
    );
    const tarballPath = path.join(packDir, pack.filename);
    assert.ok(existsSync(tarballPath), `Tarball not found at ${tarballPath}`);
    console.log(`[1/5] Packed ${pack.filename} (${pack.files.length} files, .mcp.json verified)`);

    // 2. Install tarball into isolated clean temp directory outside repo
    writeFileSync(
      path.join(installDir, "package.json"),
      JSON.stringify({ name: "exile-mcp-smoke-install", private: true }, null, 2),
      "utf8",
    );
    runNpm(
      ["install", "--no-save", "--no-audit", "--no-fund", "--ignore-scripts", tarballPath],
      { cwd: installDir },
    );

    const installedPkgDir = path.join(installDir, "node_modules", "exile-mcp");
    const installedPkg = JSON.parse(readFileSync(path.join(installedPkgDir, "package.json"), "utf8"));
    const binRel = typeof installedPkg.bin === "string" ? installedPkg.bin : installedPkg.bin?.["exile-mcp"];
    assert.ok(typeof binRel === "string" && binRel.length > 0, "Installed package missing bin.exile-mcp");

    const cliEntryPath = path.resolve(installedPkgDir, binRel);
    assert.ok(existsSync(cliEntryPath), `Installed CLI entrypoint missing: ${cliEntryPath}`);

    const binShimPath = path.join(installDir, "node_modules", ".bin", IS_WINDOWS ? "exile-mcp.cmd" : "exile-mcp");
    assert.ok(existsSync(binShimPath), `Installed bin shim missing: ${binShimPath}`);
    console.log(`[2/5] Installed exile-mcp@${installedPkg.version} in clean isolated temp dir`);

    // 3. Verify `exile-mcp --version` and `exile-mcp doctor` from installed binary
    const versionOut = runBinShim(binShimPath, ["--version"], { cwd: installDir }).stdout.trim();
    assert.ok(
      versionOut.includes(installedPkg.version),
      `Expected --version output to include "${installedPkg.version}", got "${versionOut}"`,
    );

    const doctorOut = runBinShim(binShimPath, ["doctor"], { cwd: installDir }).stdout.trim();
    assert.ok(doctorOut.length > 0, "exile-mcp doctor produced empty output");
    console.log(`[3/5] CLI checks passed (--version=${versionOut}, doctor exited 0)`);

    // 4. Spawn installed `exile-mcp` over stdio and run real MCP JSON-RPC calls
    const mcpInfo = await runMcpStdioSmokeTest(cliEntryPath, installDir, installedPkg.version);
    console.log(
      `[4/5] MCP stdio passed (initialize ok, tools/list=${mcpInfo.toolNames.length} core tools, poe2_regex=${mcpInfo.regex}, poe2_parse_item=${mcpInfo.parsedBaseType} ilvl ${mcpInfo.parsedIlvl})`,
    );

    // 5. Spawn installed `exile-mcp overlay --port 0 --json` and probe GET /api/status
    const overlayInfo = await runOverlaySmokeTest(cliEntryPath, installDir, installedPkg.version);
    console.log(
      `[5/5] Overlay HTTP passed (GET ${overlayInfo.url}/api/status -> HTTP ${overlayInfo.status}, service=${overlayInfo.service})`,
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    assert.ok(!existsSync(tempRoot), `Failed to remove temp directory: ${tempRoot}`);
  }

  console.log(`Clean-room smoke test passed on ${process.platform} (${process.arch}, Node ${process.version}); temp dir cleaned up.`);
}

await main();
