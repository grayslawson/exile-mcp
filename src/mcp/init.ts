import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type InitTarget =
  | "claude"
  | "claude-desktop"
  | "hermes"
  | "openclaw"
  | "cursor"
  | "vscode"
  | "windsurf"
  | "codex"
  | "antigravity"
  | "gemini"
  | "cline"
  | "roo"
  | "zed"
  | "opencode"
  | "t3";

export interface InitOptions {
  dir?: string;
  global?: boolean;
  /** Pin generated npx configs to the exact current version instead of `exile-mcp@latest`. */
  pinVersion?: boolean;
  claude?: boolean;
  claudeDesktop?: boolean;
  hermes?: boolean;
  openclaw?: boolean;
  cursor?: boolean;
  vscode?: boolean;
  windsurf?: boolean;
  codex?: boolean;
  antigravity?: boolean;
  gemini?: boolean;
  cline?: boolean;
  roo?: boolean;
  zed?: boolean;
  opencode?: boolean;
  t3?: boolean;
  all?: boolean;
}

export interface ResolveClientPathOptions {
  dir?: string;
  global?: boolean;
  platform?: NodeJS.Platform;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}

export interface InitSkippedFile {
  path: string;
  reason: string;
}

export interface InitResult {
  targetDir: string;
  targets: InitTarget[];
  written: string[];
  unchanged: string[];
  skipped: InitSkippedFile[];
}

export const POE2_RULES_MD = `# Path of Exile 2 (1.0) Rules — exile-mcp

Use \`exile-mcp\` MCP tools or CLI commands as the single source of truth for PoE2 1.0 crafting math, waystone regexes, PoB2 audits, and mechanics.

## Tool-or-Refuse + Provenance Protocol (Non-Negotiable)
- **Session Memory**: Call \`poe2_memory({ action: 'get' })\` at session start to recall the player's league, PoB path, filter path, and preferences.
- **Crafting**: NEVER recommend a crafting step without \`poe2_craft_validate\` passing (or \`poe2_craft_plan\` / \`poe2_craft_next\` guarded output).
- **Build, Tree, Gear & Jewel Upgrades**: NEVER give a DPS, EHP, passive tree, gear, or jewel upgrade recommendation without running \`poe2_whatif\`, \`poe2_pob_tree_next\`, \`poe2_trade_upgrade\`, or \`poe2_jewel_recommend\` on the actual character.
- **Pricing**: NEVER estimate an item price without \`poe2_price_item\` / \`poe2_price_batch\` (live comps) or \`poe2_prices_live\`.
- **1.0 Purity**: NEVER mix PoE 1 mechanics or pre-1.0 PoE 2 memory into PoE 2 1.0 answers.
- **Mandatory Provenance Tags**: Tag every factual claim with its provenance:
  - \`[PoB calc]\` — computed by Path of Building 2 on the actual character
  - \`[Live Trade2]\` — live Trade2 comps, \`poe2scout\`, or \`poe.ninja\` telemetry
  - \`[1.0 game data]\` — verified against \`exile-mcp\` 1.0 game data or crafting engine
  - \`[Community estimate]\` — heuristic, creator/community signal, or provisional estimate
- **Refuse Unverified Claims**: If no tool can verify a claim, explicitly refuse and state \`"unverified — no 1.0 tool data"\` instead of guessing.

## Anti-Hallucination Guardrails (Never Repeat PoE1 Rules)
- **Block cap**: 50% by default (unified for attacks and spells; NOT 75%). Deflection is Evasion's 40% hit mitigation layer.
- **Energy Shield & Chaos**: Chaos hits deal **2x damage to ES** (do not bypass ES). Poison and Bleed DoT bypass ES, but **Chaos Inoculation (CI)** grants immunity to Chaos and Bleeding.
- **Crafting tiers & orbs**: **T1 is the best tier**. PoE2 has NO Orb of Scouring, NO Orb of Alteration, NO Crafting Bench, NO Fossils, and NO Harvest Reforge.
- **Tiered currency floors**: Greater Transmute/Aug = min mod lvl 44; Perfect Transmute/Aug = min lvl 70; Greater Regal/Chaos/Exalt = min lvl 35; Perfect Regal/Chaos/Exalt = min lvl 50.
- **Fracturing & Omens**: Fracturing Orb requires **4+ fracturable mods**; Desecrated mods **cannot** be Fractured and do **not** count toward the 4 (no 1-in-3 Desecrate trick). Omens (\`Whittling\`, \`Sinistral/Dextral Exaltation\`, \`Greater Exaltation\`, \`Sinistral/Dextral Erasure\`, \`Crystallisation\` which also applies to Alloys) replace metacrafts. Removed Ritual Omens (\`Omen of Chaotic Rarity\`, \`Quantity\`, \`Monsters\`, \`Effectiveness\`), \`Omen of Corruption\` (removed from active drop pools & Currency Exchange; legacy Standard-only), \`Omen of Recombination\`, and the **Expedition Recombinator** (disabled/removed in 0.5.0) are not available in 1.0.0.
- **Spell Gem Levels & Slot Skill Caps (1.0.0)**: \`+Level of Spell Skills\` on Staves (\`+4\` all / \`+5\` specific), Wands (\`+3\` all / \`+4\` specific), and Foci (\`+1\` all, \`+2\` Minion) are **now Prefixes** (use \`Omen of Sinistral Exaltation\`, not Dextral), and spell/elemental damage prefixes are \`more\` damage. **Quivers cap at \`+1\` Projectile Skills** (\`+2\` disabled); Helmets cap at \`+2\` Minion, Gloves \`+2\` Melee, Amulets \`+3\` specific (\`+1\` All), Bows/Spears/Sceptres/Traps/1H \`+4\`, Crossbows/2H \`+5\`.
- **Herald of Ice & Granted Skills**: \`Herald of Ice\`'s explosion cannot freeze, so \`Elemental Focus\` (+25% more Elemental Damage) is optimal unless using \`Polcirkeln\` or \`Herald of Thunder\` shock-chaining. Ascendancy/weapon-granted skills (\`Mirage Deadeye\`, \`Bow Shot\`, \`Sand of the Dunes\`) auto-scale support sockets with level and **cannot take Jeweller's Orbs** — still check them for empty support sockets.
- **Unset Rings, Ring Swaps & Weapon Swap Sets**: Never recommend dropping an **Unset Ring** when the build uses more than \`9 + remaining Unset Rings\` non-granted active skill slots. Never recommend a ring swap that breaks **75% Elemental Resistance caps**, drops **Life/ES**, or strips build-critical offensive mods (e.g. flat Lightning Damage to Attacks for \`Herald of Thunder\`). Preserve **Weapon Set 1 / 2 / 3** passive and skill bindings: never restrict **0-Spirit triggered or granted skills** (e.g. \`Sand of the Dunes\`) to Set 1 only if they need to trigger while swapping or running on Set 2/3. Before calling a passive notable "dead", check whether it depends on a weapon-granted skill (e.g. \`Blood Pool\` vs \`Trigger Flesh Chunks on kill\`).
- **Damage conversion, Quality & Breach**: Single-step conversion scales ONLY with the final damage type. Item Quality is a local multiplicative (\`more\`) bonus with a **50%** hard cap (was 40%); \`Essence of the Breach\` adds \`+20% to Maximum Quality\` as a Fractured mod.
- **Ailments, Crit, Jewels & Charms**: Bleed is **30% pre-mitigation Physical hit damage / 8s on Monsters**; Poison is **4s** (+ Necrotic Poison); Ignite is **5s**; Exposure is **-30%**; Withered is **5% increased Damage over Time taken**; Volatility is removed; max **6 Charm slots**. Weapon Crit is local \`% increased Critical Hit Chance\`; Gloves gained Crit Chance and lost Crit Damage Bonus; Jewels lost Crit Chance, Bleed/Poison on hit, Blind, Daze, and Incision.
- **Classes, Shields, Supports & Atlas**: **10 classes / 27 ascendancies** (adding Duelist: Knight, Master at Arms; Shadow: Assassin, Infiltrator; Shields split into Tower Shields, Crest Shields, Targes). Standard tiered support gems can be socketed in multiple different skills on any class (no duplicate support or same-family tiers on the same skill; +5 Str/Dex/Int requirement per socketed Red/Green/Blue support; **Lineage Supports** remain 1 copy per character). Core Atlas is **75 points**; League Pinnacle Bosses grant **3 Atlas points** (Expedition unchanged).

## Player-Natural Glossary
- Use short currency forms with amounts: \`12 div\`, \`340 ex\`, \`5 chaos\`, \`3 annuls\`.
- Rate is \`ex per div\` or \`div price\`. Moves in divs are \`in div terms\`.
- Use full game names (\`Orb of Annulment\`, \`Orb of Alchemy\`, \`Divine Orb\`, \`Exalted Orb\`) when explaining mechanics, never lowercase-noun traps or capitalized currency plurals mid-sentence.
- Always compile stash/waystone/vendor/tablet/relic regexes with \`poe2_regex\` (0 false positives, \`"!term1|term2"\` poe2.re negation inside quotes, default \`<=50\` universal limit or \`<=250\` client cap).
`;

const CURSOR_RULES_MDC = `---
description: Path of Exile 2 (1.0) crafting, build audit, regex, and glossary guardrails via exile-mcp MCP
alwaysApply: true
---

${POE2_RULES_MD}`;

function findPackageRoot(): string {
  let cur = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const pkgPath = join(cur, "package.json");
    if (existsSync(pkgPath)) {
      try {
        const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as { name?: string };
        if (parsed.name === "exile-mcp") return cur;
      } catch {
        // continue walking up
      }
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  throw new Error("Could not locate exile-mcp package root.");
}

function writeIdempotent(
  filePath: string,
  content: string,
  written: string[],
  unchanged: string[],
  opts: { backup?: boolean } = {},
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  if (existsSync(filePath)) {
    const existing = readFileSync(filePath, "utf8");
    if (existing === content) {
      unchanged.push(filePath);
      return;
    }
    if (opts.backup) {
      const bakPath = `${filePath}.exile-mcp.bak`;
      if (!existsSync(bakPath)) {
        copyFileSync(filePath, bakPath);
      }
    }
  }
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(tmpPath, content, "utf8");
    renameSync(tmpPath, filePath);
  } catch (err) {
    if (existsSync(tmpPath)) {
      try {
        rmSync(tmpPath, { force: true });
      } catch {
        // ignore cleanup error
      }
    }
    throw err;
  }
  written.push(filePath);
}

/**
 * Strips `//` line comments, `/* ... *\/` block comments, and trailing commas from JSONC
 * (VS Code / Cursor / Windsurf config files) without corrupting string literals.
 */
function stripJsonCommentsAndTrailingCommas(raw: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i]!;
    const next = raw[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < raw.length && raw[i] !== "\n" && raw[i] !== "\r") i += 1;
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) i += 1;
      i = Math.min(raw.length, i + 2);
      continue;
    }

    out += ch;
    i += 1;
  }

  let cleaned = "";
  inString = false;
  escaped = false;
  for (let j = 0; j < out.length; j += 1) {
    const ch = out[j]!;
    if (inString) {
      cleaned += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ",") {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k]!)) k += 1;
      if (out[k] === "}" || out[k] === "]") {
        continue;
      }
    }
    cleaned += ch;
  }

  return cleaned;
}

function readJsonDoc(
  filePath: string,
): { ok: true; doc: Record<string, unknown> } | { ok: false; reason: string } {
  if (!existsSync(filePath)) return { ok: true, doc: {} };
  const raw = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  if (!raw.trim()) return { ok: true, doc: {} };
  try {
    const parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(raw));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ok: true, doc: parsed as Record<string, unknown> };
    }
    return { ok: false, reason: "Existing file is not a JSON object; left untouched to avoid data loss." };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      reason: `Could not parse existing JSON/JSONC (${msg}); left untouched to preserve your existing servers.`,
    };
  }
}

function mergeJsonKey(
  filePath: string,
  sectionKey: string,
  entryValue: Record<string, unknown>,
  written: string[],
  unchanged: string[],
  skipped: InitSkippedFile[],
): void {
  const res = readJsonDoc(filePath);
  if (!res.ok) {
    skipped.push({ path: filePath, reason: res.reason });
    return;
  }
  const doc = res.doc;
  const existingSection =
    doc[sectionKey] && typeof doc[sectionKey] === "object" && !Array.isArray(doc[sectionKey])
      ? { ...(doc[sectionKey] as Record<string, unknown>) }
      : {};
  existingSection["exile-mcp"] = entryValue;
  const nextDoc = { ...doc, [sectionKey]: existingSection };
  writeIdempotent(filePath, `${JSON.stringify(nextDoc, null, 2)}\n`, written, unchanged, { backup: true });
}

function npxSpec(pkgRoot: string, pinVersion?: boolean): string {
  if (!pinVersion) return "exile-mcp@latest";
  try {
    const pkg = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8")) as { version?: string };
    return pkg.version ? `exile-mcp@${pkg.version}` : "exile-mcp@latest";
  } catch {
    return "exile-mcp@latest";
  }
}

function mergeMcpJson(
  filePath: string,
  spec: string,
  written: string[],
  unchanged: string[],
  skipped: InitSkippedFile[],
): void {
  mergeJsonKey(filePath, "mcpServers", { command: "npx", args: ["-y", spec] }, written, unchanged, skipped);
}

function mergeVsCodeMcpJson(
  filePath: string,
  spec: string,
  written: string[],
  unchanged: string[],
  skipped: InitSkippedFile[],
): void {
  mergeJsonKey(
    filePath,
    "servers",
    { type: "stdio", command: "npx", args: ["-y", spec] },
    written,
    unchanged,
    skipped,
  );
}

function mergeOpenCodeJson(
  filePath: string,
  spec: string,
  written: string[],
  unchanged: string[],
  skipped: InitSkippedFile[],
): void {
  mergeJsonKey(
    filePath,
    "mcp",
    { type: "local", command: ["npx", "-y", spec] },
    written,
    unchanged,
    skipped,
  );
}

function mergeZedSettingsJson(
  filePath: string,
  spec: string,
  written: string[],
  unchanged: string[],
  skipped: InitSkippedFile[],
): void {
  mergeJsonKey(
    filePath,
    "context_servers",
    { source: "custom", command: "npx", args: ["-y", spec] },
    written,
    unchanged,
    skipped,
  );
}

function appDataDir(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv): string {
  if (platform === "win32") {
    return env.APPDATA || join(home, "AppData", "Roaming");
  }
  if (platform === "darwin") {
    return join(home, "Library", "Application Support");
  }
  return env.XDG_CONFIG_HOME || join(home, ".config");
}

function xdgConfigDir(home: string, env: NodeJS.ProcessEnv): string {
  return env.XDG_CONFIG_HOME || join(home, ".config");
}

/**
 * Resolves the cross-platform (Windows / macOS / Linux) MCP configuration file path
 * for a given IDE or agent target in either workspace-local or `--global` mode.
 */
export function resolveClientConfigPath(target: InitTarget, opts: ResolveClientPathOptions = {}): string {
  const dir = resolve(opts.dir ?? process.cwd());
  const home = opts.homeDir ?? homedir();
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const isGlobal = Boolean(opts.global);

  switch (target) {
    case "claude":
      return isGlobal ? join(home, ".claude.json") : join(dir, ".mcp.json");
    case "claude-desktop":
      return isGlobal
        ? join(appDataDir(platform, home, env), "Claude", "claude_desktop_config.json")
        : join(dir, "claude_desktop_config.exile-mcp.json");
    case "hermes":
      return join(isGlobal ? join(home, ".hermes") : join(dir, ".hermes"), "exile-mcp-mcp.yaml");
    case "openclaw":
      return join(
        isGlobal ? home : dir,
        ".openclaw",
        "plugins",
        "exile-mcp",
        "openclaw.plugin.json",
      );
    case "cursor":
      return join(isGlobal ? home : dir, ".cursor", "mcp.json");
    case "vscode":
      return isGlobal
        ? join(appDataDir(platform, home, env), "Code", "User", "mcp.json")
        : join(dir, ".vscode", "mcp.json");
    case "windsurf":
      return isGlobal
        ? join(home, ".codeium", "windsurf", "mcp_config.json")
        : join(dir, ".windsurf", "mcp_config.json");
    case "codex":
      return join(isGlobal ? home : dir, ".codex", "config.toml");
    case "antigravity":
      return isGlobal ? join(home, ".gemini", "antigravity", "mcp_config.json") : join(dir, ".mcp.json");
    case "gemini":
      return join(isGlobal ? home : dir, ".gemini", "settings.json");
    case "cline":
      return isGlobal
        ? join(
            appDataDir(platform, home, env),
            "Code",
            "User",
            "globalStorage",
            "saoudrizwan.claude-dev",
            "settings",
            "cline_mcp_settings.json",
          )
        : join(dir, ".cline", "mcp_settings.json");
    case "roo":
      return isGlobal
        ? join(
            appDataDir(platform, home, env),
            "Code",
            "User",
            "globalStorage",
            "rooveterinaryinc.roo-cline",
            "settings",
            "mcp_settings.json",
          )
        : join(dir, ".roo", "mcp.json");
    case "zed":
      return isGlobal
        ? platform === "win32"
          ? join(appDataDir(platform, home, env), "Zed", "settings.json")
          : join(xdgConfigDir(home, env), "zed", "settings.json")
        : join(dir, ".zed", "settings.json");
    case "opencode":
      return isGlobal
        ? join(xdgConfigDir(home, env), "opencode", "opencode.json")
        : join(dir, "opencode.json");
    case "t3":
      return join(dir, ".mcp.json");
  }
}

function hasCodexExileMcpServer(toml: string): boolean {
  const normalized = toml.replace(/^\uFEFF/, "");
  if (/^\s*\[mcp_servers\.exile-mcp\]\s*$/m.test(normalized)) {
    return true;
  }
  let inMcpServers = false;
  for (const rawLine of normalized.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const tableMatch = line.match(/^\[([^\]]+)\]$/);
    if (tableMatch) {
      inMcpServers = tableMatch[1]!.trim() === "mcp_servers";
      continue;
    }
    if (inMcpServers && /^(?:exile-mcp|"exile-mcp"|'exile-mcp')\s*=/.test(line)) {
      return true;
    }
  }
  return false;
}

function mergeCodexToml(filePath: string, spec: string, written: string[], unchanged: string[]): void {
  const header = "[mcp_servers.exile-mcp]";
  const block = `${header}\ncommand = "npx"\nargs = ["-y", "${spec}"]\n`;
  if (existsSync(filePath)) {
    const existing = readFileSync(filePath, "utf8");
    if (hasCodexExileMcpServer(existing)) {
      unchanged.push(filePath);
      return;
    }
    const sep = existing.endsWith("\n") ? "\n" : "\n\n";
    writeIdempotent(filePath, `${existing}${sep}${block}`, written, unchanged, { backup: true });
    return;
  }
  writeIdempotent(filePath, block, written, unchanged);
}

function copyDirIdempotent(srcDir: string, dstDir: string, written: string[], unchanged: string[]): void {
  if (!existsSync(srcDir)) return;
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir)) {
    const srcPath = join(srcDir, entry);
    const dstPath = join(dstDir, entry);
    const st = statSync(srcPath);
    if (st.isDirectory()) {
      copyDirIdempotent(srcPath, dstPath, written, unchanged);
    } else if (st.isFile()) {
      const srcContent = readFileSync(srcPath, "utf8");
      writeIdempotent(dstPath, srcContent, written, unchanged);
    } else {
      cpSync(srcPath, dstPath, { recursive: true });
      written.push(dstPath);
    }
  }
}

function hermesMcpYaml(spec: string): string {
  return `mcp_servers:
  exile-mcp:
    command: npx
    args: ["-y", "${spec}"]
`;
}

/**
 * Installs `exile-mcp` MCP configuration, cross-agent SKILL.md packs, slash commands,
 * and PoE2 1.0 anti-hallucination rules idempotently into a target workspace directory.
 */
export function runInit(opts: InitOptions = {}): InitResult {
  const targetDir = resolve(opts.dir ?? process.cwd());
  const pkgRoot = findPackageRoot();
  const spec = npxSpec(pkgRoot, opts.pinVersion);
  const explicitAny = Boolean(
    opts.claude ||
      opts.claudeDesktop ||
      opts.hermes ||
      opts.openclaw ||
      opts.cursor ||
      opts.vscode ||
      opts.windsurf ||
      opts.codex ||
      opts.antigravity ||
      opts.gemini ||
      opts.cline ||
      opts.roo ||
      opts.zed ||
      opts.opencode ||
      opts.t3,
  );
  const useAll = Boolean(opts.all) || !explicitAny;

  const targets: InitTarget[] = [];
  if (useAll || opts.claude) targets.push("claude");
  if (useAll || opts.claudeDesktop) targets.push("claude-desktop");
  if (useAll || opts.hermes) targets.push("hermes");
  if (useAll || opts.openclaw) targets.push("openclaw");
  if (useAll || opts.cursor) targets.push("cursor");
  if (useAll || opts.vscode) targets.push("vscode");
  if (useAll || opts.windsurf) targets.push("windsurf");
  if (useAll || opts.codex) targets.push("codex");
  if (useAll || opts.antigravity) targets.push("antigravity");
  if (useAll || opts.gemini) targets.push("gemini");
  if (useAll || opts.cline) targets.push("cline");
  if (useAll || opts.roo) targets.push("roo");
  if (useAll || opts.zed) targets.push("zed");
  if (useAll || opts.opencode) targets.push("opencode");
  if (useAll || opts.t3) targets.push("t3");

  const written: string[] = [];
  const unchanged: string[] = [];
  const skipped: InitSkippedFile[] = [];
  const seen = new Set<string>();
  const trackWrite = (filePath: string, content: string) => {
    if (seen.has(filePath)) return;
    seen.add(filePath);
    writeIdempotent(filePath, content, written, unchanged);
  };
  const trackMcpJson = (filePath: string) => {
    if (seen.has(filePath)) return;
    seen.add(filePath);
    mergeMcpJson(filePath, spec, written, unchanged, skipped);
  };
  const trackCodexToml = (filePath: string) => {
    if (seen.has(filePath)) return;
    seen.add(filePath);
    mergeCodexToml(filePath, spec, written, unchanged);
  };
  const copiedDirs = new Set<string>();
  const trackCopyDir = (srcDir: string, dstDir: string) => {
    const key = resolve(dstDir);
    if (copiedDirs.has(key)) return;
    copiedDirs.add(key);
    copyDirIdempotent(srcDir, dstDir, written, unchanged);
  };

  const skillsSrc = join(pkgRoot, "skills");
  const commandsSrc = join(pkgRoot, "commands");
  const agentsSrc = join(pkgRoot, "agents");

  const pathOpts: ResolveClientPathOptions = { dir: targetDir, global: opts.global };

  if (targets.includes("claude")) {
    const claudeDir = opts.global ? join(homedir(), ".claude") : join(targetDir, ".claude");
    trackMcpJson(resolveClientConfigPath("claude", pathOpts));
    trackCopyDir(skillsSrc, join(claudeDir, "skills"));
    trackCopyDir(commandsSrc, join(claudeDir, "commands"));
    trackCopyDir(agentsSrc, join(claudeDir, "agents"));
    trackWrite(join(claudeDir, "rules", "poe2-exile-mcp.md"), POE2_RULES_MD);
  }

  if (targets.includes("claude-desktop")) {
    trackMcpJson(resolveClientConfigPath("claude-desktop", pathOpts));
  }

  if (targets.includes("hermes")) {
    const hermesDir = opts.global ? join(homedir(), ".hermes") : join(targetDir, ".hermes");
    trackCopyDir(skillsSrc, join(hermesDir, "skills"));
    trackWrite(resolveClientConfigPath("hermes", pathOpts), hermesMcpYaml(spec));
  }

  if (targets.includes("openclaw")) {
    const openclawPluginDir = join(opts.global ? homedir() : targetDir, ".openclaw", "plugins", "exile-mcp");
    const openclawManifest = join(pkgRoot, "openclaw.plugin.json");
    if (existsSync(openclawManifest)) {
      const rawManifest = readFileSync(openclawManifest, "utf8");
      const renderedManifest = rawManifest.replaceAll("exile-mcp@latest", spec);
      trackWrite(join(openclawPluginDir, "openclaw.plugin.json"), renderedManifest);
    }
    trackCopyDir(skillsSrc, join(openclawPluginDir, "skills"));
  }

  if (targets.includes("cursor")) {
    const cursorDir = opts.global ? join(homedir(), ".cursor") : join(targetDir, ".cursor");
    trackMcpJson(resolveClientConfigPath("cursor", pathOpts));
    trackCopyDir(skillsSrc, join(cursorDir, "skills"));
    trackWrite(join(cursorDir, "rules", "poe2-exile-mcp.mdc"), CURSOR_RULES_MDC);
  }

  if (targets.includes("vscode")) {
    const vsPath = resolveClientConfigPath("vscode", pathOpts);
    if (!seen.has(vsPath)) {
      seen.add(vsPath);
      mergeVsCodeMcpJson(vsPath, spec, written, unchanged, skipped);
    }
    trackWrite(join(dirname(vsPath), "rules", "poe2-exile-mcp.md"), POE2_RULES_MD);
  }

  if (targets.includes("windsurf")) {
    const wsPath = resolveClientConfigPath("windsurf", pathOpts);
    trackMcpJson(wsPath);
    trackWrite(join(dirname(wsPath), "rules", "poe2-exile-mcp.md"), POE2_RULES_MD);
  }

  if (targets.includes("codex")) {
    const agentsDir = opts.global ? join(homedir(), ".agents") : join(targetDir, ".agents");
    const codexDir = opts.global ? join(homedir(), ".codex") : join(targetDir, ".codex");
    if (!opts.global) {
      trackMcpJson(join(targetDir, ".mcp.json"));
    }
    trackCodexToml(resolveClientConfigPath("codex", pathOpts));
    trackCopyDir(skillsSrc, join(agentsDir, "skills"));
    trackWrite(join(agentsDir, "poe2-exile-mcp.md"), POE2_RULES_MD);
    trackWrite(join(codexDir, "rules", "poe2-exile-mcp.md"), POE2_RULES_MD);
  }

  if (targets.includes("antigravity")) {
    const agentDir = opts.global ? join(homedir(), ".agent") : join(targetDir, ".agent");
    trackMcpJson(resolveClientConfigPath("antigravity", pathOpts));
    trackCopyDir(skillsSrc, join(agentDir, "skills"));
    trackCopyDir(commandsSrc, join(agentDir, "workflows"));
    trackWrite(join(agentDir, "rules", "poe2-exile-mcp.md"), POE2_RULES_MD);
  }

  if (targets.includes("gemini")) {
    const gemPath = resolveClientConfigPath("gemini", pathOpts);
    trackMcpJson(gemPath);
    trackWrite(join(dirname(gemPath), "poe2-exile-mcp.md"), POE2_RULES_MD);
  }

  if (targets.includes("cline")) {
    trackMcpJson(resolveClientConfigPath("cline", pathOpts));
    const clineRulesRoot = opts.global ? homedir() : targetDir;
    trackWrite(join(clineRulesRoot, ".clinerules", "poe2-exile-mcp.md"), POE2_RULES_MD);
  }

  if (targets.includes("roo")) {
    trackMcpJson(resolveClientConfigPath("roo", pathOpts));
    const rooRulesRoot = opts.global ? homedir() : targetDir;
    trackWrite(join(rooRulesRoot, ".roo", "rules", "poe2-exile-mcp.md"), POE2_RULES_MD);
  }

  if (targets.includes("zed")) {
    const zedPath = resolveClientConfigPath("zed", pathOpts);
    if (!seen.has(zedPath)) {
      seen.add(zedPath);
      mergeZedSettingsJson(zedPath, spec, written, unchanged, skipped);
    }
  }

  if (targets.includes("opencode")) {
    const ocPath = resolveClientConfigPath("opencode", pathOpts);
    if (!seen.has(ocPath)) {
      seen.add(ocPath);
      mergeOpenCodeJson(ocPath, spec, written, unchanged, skipped);
    }
    const ocRulesDir = opts.global
      ? join(dirname(ocPath), "rules")
      : join(targetDir, ".opencode", "rules");
    trackWrite(join(ocRulesDir, "poe2-exile-mcp.md"), POE2_RULES_MD);
  }

  if (targets.includes("t3")) {
    const agentsDir = opts.global ? join(homedir(), ".agents") : join(targetDir, ".agents");
    trackMcpJson(resolveClientConfigPath("t3", pathOpts));
    trackCopyDir(skillsSrc, join(agentsDir, "skills"));
    trackWrite(join(agentsDir, "poe2-exile-mcp.md"), POE2_RULES_MD);
  }

  return { targetDir, targets, written, unchanged, skipped };
}
