#!/usr/bin/env node
/**
 * Builds `data/mod-pools-1.0.json.gz` from the two public data files Craft of Exile's PoE2 site loads
 * (beta.craftofexile.com): `data.json` (`coedata={...}`) and its English labels (`coelang=[...]`).
 * Two requests, 4 s apart, generic user agent, no account. Weights are community estimates credited by
 * Craft of Exile to Krakenbul / the Prohibited Library.
 *
 * Usage:
 *   node scripts/build-mod-pools.mjs [--patch 1.0.0.1] [--dir <folder holding data.json + english.json>] [--out <path>]
 */
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (flag, fallback) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const patch = arg("--patch", "1.0.0.1");
const dir = arg("--dir");
const out = resolve(arg("--out", join(ROOT, "data/mod-pools-1.0.json.gz")));
const base = `https://beta.craftofexile.com/json/poe2/${patch}`;

async function load(file, url, prefix, waitMs) {
  let raw;
  if (dir) {
    raw = readFileSync(join(dir, file), "utf8");
  } else {
    await new Promise((r) => setTimeout(r, waitMs));
    const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; data-snapshot/1.0)" } });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    raw = await res.text();
  }
  // A bot check or error page served in place of the data must never be imported.
  if (!raw.startsWith(prefix)) throw new Error(`${file}: not a Craft of Exile ${prefix} file`);
  return JSON.parse(raw.slice(prefix.length).replace(/;\s*$/, ""));
}

const data = await load("data.json", `${base}/data.json`, "coedata=", 0);
const lang = await load("english.json", `${base}/localization/english.json`, "coelang=", 4000);
const fetchedAt = (dir && existsSync(join(dir, "data.json")) ? statSync(join(dir, "data.json")).mtime : new Date())
  .toISOString()
  .slice(0, 10);

const label = (i) => (typeof i === "number" && typeof lang[i] === "string" ? lang[i] : null);
const byId = (list) => new Map(list.map((e) => [e.id, e]));
const stripMarkup = (s) => s.replace(/\[(?:[^|\]]*\|)?([^\]]+)\]/g, "$1").replace(/\s+/g, " ").trim();
const mods = byId(data.mods.entries);
const groups = byId(data.modgroups.entries);
const families = byId(data.families.entries);
const tagsById = byId(data.tags.entries);
const coeClasses = byId(data.classes.entries);

const SIDES = { PREFIX: "prefix", SUFFIX: "suffix" };
// Rollable pools: 6 = base, 1000 = Desecrated (unknown weights), 1002..1007 = Runeforged rune influences.
const INFLUENCES = {
  6: "Base",
  1000: "Desecrated",
  1002: "Chronomancy",
  1003: "Soul",
  1004: "Berserking",
  1005: "Marksman",
  1006: "Decay",
  1007: "Destruction",
};

const classes = {};
for (const [classId, byMod] of Object.entries(data.classmods)) {
  const cls = coeClasses.get(Number(classId));
  const itemClass = label(cls?.label);
  if (!itemClass) throw new Error(`class ${classId} has no name`);
  const buckets = new Map();
  for (const [modId, rawWeight] of Object.entries(byMod)) {
    const mod = mods.get(Number(modId));
    const group = mod && groups.get(mod.group);
    if (!group) throw new Error(`class ${classId} weights mod ${modId}, which the file doesn't describe`);
    const side = SIDES[data.enums.types[String(group.type)]];
    const influence = INFLUENCES[group.influence];
    if (!side || !influence) continue;
    const weight = Number(rawWeight);
    if (!Number.isFinite(weight)) throw new Error(`mod ${modId} on class ${classId} has no weight`);
    const ranges = (mod.stats ?? []).map((st) => {
      const text = label(st.label);
      let [min, max] = st.range ?? [];
      // Craft of Exile stores "#% reduced/faster" rolls as negatives; the text already carries the sign.
      if (Number(min) < 0 && Number(max) < 0 && /\b(?:reduced|faster|less)\b/i.test(text ?? "")) [min, max] = [-max, -min];
      return {
        ...(text ? { text: stripMarkup(text) } : {}),
        ...(min != null ? { min: Number(min) } : {}),
        ...(max != null ? { max: Number(max) } : {}),
      };
    });
    const fams = (group.families ?? []).map((f) => families.get(f)?.key ?? String(f));
    const tags = (group.tags ?? []).map((t) => tagsById.get(t)).filter((t) => t && t.label !== null && t.key).map((t) => t.key);
    const bucket = `${influence}:${mod.group}`;
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket).push({
      id: mod.key,
      group: String(mod.group),
      name: label(mod.label) ?? mod.key,
      text: [mod.key, ...fams, ...ranges.map((r) => r.text ?? "")]
        .join(" ")
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/_/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
      side,
      ilvl: Number(mod.minlvl) || 1,
      weight,
      tier: 0,
      ...(tags.length ? { tags } : {}),
      ...(fams.length ? { families: fams } : {}),
      ...(influence !== "Base"
        ? {
            influence,
            ...(influence === "Desecrated" || weight <= 1 ? { weightKnown: false } : {}),
          }
        : {}),
      ...(ranges.length ? { ranges } : {}),
    });
  }
  const tiers = [...buckets.values()].flatMap((list) =>
    list.sort((a, b) => b.ilvl - a.ilvl || a.id.localeCompare(b.id)).map((t, i) => ({ ...t, tier: i + 1 })),
  );
  if (tiers.length === 0) continue;
  const total = typeof cls.affixes === "number" ? cls.affixes : 6;
  const magicOnly = cls.rarity === "magic";
  classes[itemClass] = {
    itemClass,
    maxPrefixes: magicOnly ? 1 : Math.floor(total / 2),
    maxSuffixes: magicOnly ? 1 : Math.ceil(total / 2),
    tiers,
  };
}

const baseClassByName = Object.fromEntries(
  data.items.entries
    .map((item) => [label(item.label), label(coeClasses.get(item.class)?.label)])
    .filter(([name, cls]) => name && classes[cls])
    .sort((a, b) => a[0].localeCompare(b[0])),
);

const tierCount = Object.values(classes).reduce((n, c) => n + c.tiers.length, 0);
if (Object.keys(classes).length < 90 || tierCount < 10000 || Object.keys(baseClassByName).length < 1500) {
  throw new Error(`refusing to write a thin pack: ${Object.keys(classes).length} classes, ${tierCount} tiers`);
}

const payload = {
  patch: "1.0",
  sourceVersion: patch,
  source: `Craft of Exile (beta.craftofexile.com) json/poe2/${patch}/data.json; weights are community estimates`,
  fetchedAt,
  classes,
  baseClassByName,
};
const gz = gzipSync(JSON.stringify(payload), { level: 9 });
writeFileSync(out, gz);
console.log(
  `Wrote ${out} (${(gz.length / 1024).toFixed(1)} KB; ${Object.keys(classes).length} classes, ${tierCount} tiers, ${Object.keys(baseClassByName).length} bases)`,
);
