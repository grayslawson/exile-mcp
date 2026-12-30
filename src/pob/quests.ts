import { loadQuestsPack10 } from "../data/gamedata.js";
import { findXmlElement, getXmlAttr, parsePobXml } from "./parser.js";

/** Past the last quest area (level 63): a character this high has done the campaign. */
const ENDGAME_LEVEL = 65;

/**
 * PoB leaves a quest reward out only when its Config box is unticked (saved as boolean="false"), which imported
 * characters often are. For an endgame character, drop those inputs so PoB's own default (ticked) applies.
 */
export function withCampaignQuestRewards(xml: string): string {
  const buildEl = findXmlElement(parsePobXml(xml), "Build");
  const level = Number(getXmlAttr(buildEl, "level") ?? 0);
  if (level < ENDGAME_LEVEL) return xml;
  return xml.replace(/<Input\b(?=[^>]*\bname=(?:"quest|'quest))(?=[^>]*\bboolean=(?:"false"|'false'))[^>]*\/>/gi, "");
}

/**
 * The same assumption for the numbers PoB saved in the file (Spirit and elemental resists), edited in place.
 * Returns a note to show the user, or undefined when no reward is unticked.
 */
export function applyCampaignQuestRewards(
  stats: Record<string, number>,
  questConfig: Record<string, string | boolean | number>,
  level: number,
): string | undefined {
  const unticked = loadQuestsPack10().quests.filter((q) => q.configKey && q.stat && questConfig[q.configKey] === false);
  let spirit = 0;
  const res = { Fire: 0, Cold: 0, Lightning: 0 };
  for (const q of unticked) {
    spirit += Number(q.stat!.match(/\+(\d+) to Spirit/i)?.[1] ?? 0);
    const r = q.stat!.match(/\+(\d+)% to (Fire|Cold|Lightning) Resistance/i);
    if (r) res[r[2] as keyof typeof res] += Number(r[1]);
  }
  const gained = [
    ...(spirit ? [`+${spirit} Spirit`] : []),
    ...Object.entries(res).filter(([, v]) => v).map(([el, v]) => `+${v}% ${el} Resistance`),
  ].join(", ");
  if (!gained) return undefined;
  if (level < ENDGAME_LEVEL) {
    return `Campaign quest rewards are unticked in this PoB (Config > Quest Rewards): ${gained} is NOT counted because the character is only level ${level}.`;
  }

  for (const key of ["Spirit", "MaximumSpirit", "SpiritUnreserved"]) {
    if (stats[key] !== undefined) stats[key] += spirit;
  }
  for (const [el, add] of Object.entries(res)) {
    const value = stats[`${el}Resist`];
    if (!add || value === undefined) continue;
    const over = stats[`${el}ResistOverCap`] ?? 0;
    const capped = Math.min(over > 0 ? value : Math.max(75, value), value + add);
    stats[`${el}Resist`] = capped;
    stats[`${el}ResistOverCap`] = over + value + add - capped;
  }
  return `Campaign quest rewards are unticked in this PoB (Config > Quest Rewards); assumed completed for a level ${level} character: ${gained}. Optional "choose one" rewards are not assumed, and saved EHP/max-hit numbers are not recalculated. Tick them in PoB to make this exact.`;
}
