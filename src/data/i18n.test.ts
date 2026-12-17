import { describe, expect, it } from "vitest";
import {
  getI18nStats,
  localizeEntityName,
  normalizeLocale,
  resolveEnglishEntityName,
  translateQueryToEnglish,
} from "./i18n.js";

describe("i18n locale normalization and entity aliases", () => {
  it("normalizes locale strings and shorthands", () => {
    expect(normalizeLocale(undefined)).toBe("en");
    expect(normalizeLocale("")).toBe("en");
    expect(normalizeLocale("en_US")).toBe("en");
    expect(normalizeLocale("unknown")).toBe("en");

    expect(normalizeLocale("zh")).toBe("zh-CN");
    expect(normalizeLocale("zh_CN")).toBe("zh-CN");
    expect(normalizeLocale("cn")).toBe("zh-CN");
    expect(normalizeLocale("zh-Hans")).toBe("zh-CN");

    expect(normalizeLocale("tw")).toBe("zh-TW");
    expect(normalizeLocale("zh_TW")).toBe("zh-TW");
    expect(normalizeLocale("zh-Hant")).toBe("zh-TW");

    expect(normalizeLocale("kr")).toBe("ko");
    expect(normalizeLocale("ko_KR")).toBe("ko");

    expect(normalizeLocale("jp")).toBe("ja");
    expect(normalizeLocale("ja-JP")).toBe("ja");

    expect(normalizeLocale("ru")).toBe("ru");
    expect(normalizeLocale("ru_RU")).toBe("ru");
  });

  it("resolves Divine Orb across all 5 non-English locales and English case-insensitively", () => {
    expect(resolveEnglishEntityName("divine orb")).toEqual({
      canonical: "Divine Orb",
      kind: "currency",
      matchedLocale: "en",
      original: "divine orb",
    });

    expect(resolveEnglishEntityName("神圣石")).toEqual({
      canonical: "Divine Orb",
      kind: "currency",
      matchedLocale: "zh-CN",
      original: "神圣石",
    });

    expect(resolveEnglishEntityName("神聖石")).toEqual({
      canonical: "Divine Orb",
      kind: "currency",
      matchedLocale: "zh-TW",
      original: "神聖石",
    });

    expect(resolveEnglishEntityName("신성한 오브")).toEqual({
      canonical: "Divine Orb",
      kind: "currency",
      matchedLocale: "ko",
      original: "신성한 오브",
    });

    expect(resolveEnglishEntityName("神のオーブ")).toEqual({
      canonical: "Divine Orb",
      kind: "currency",
      matchedLocale: "ja",
      original: "神のオーブ",
    });

    expect(resolveEnglishEntityName("божественная сфера")).toEqual({
      canonical: "Divine Orb",
      kind: "currency",
      matchedLocale: "ru",
      original: "божественная сфера",
    });
  });

  it("resolves entities across omens, classes, ascendancies, gems, and mechanics", () => {
    expect(resolveEnglishEntityName("光明之兆")).toMatchObject({
      canonical: "Omen of Light",
      kind: "omen",
      matchedLocale: "zh-CN",
    });
    expect(resolveEnglishEntityName("깎아내기의 징조")).toMatchObject({
      canonical: "Omen of Whittling",
      kind: "omen",
      matchedLocale: "ko",
    });
    expect(resolveEnglishEntityName("Снайпер")).toMatchObject({
      canonical: "Deadeye",
      kind: "ascendancy",
      matchedLocale: "ru",
    });
    expect(resolveEnglishEntityName("스톰위버")).toMatchObject({
      canonical: "Stormweaver",
      kind: "ascendancy",
      matchedLocale: "ko",
    });
    expect(resolveEnglishEntityName("アイスショット")).toMatchObject({
      canonical: "Ice Shot",
      kind: "gem",
      matchedLocale: "ja",
    });
    expect(resolveEnglishEntityName("异灵之体")).toMatchObject({
      canonical: "Chaos Inoculation",
      kind: "mechanic",
      matchedLocale: "zh-CN",
    });
  });

  it("uses localeHint to disambiguate colliding CJK labels", () => {
    // 混沌石 is identical in zh-CN and zh-TW
    expect(resolveEnglishEntityName("混沌石", "zh-CN")).toMatchObject({
      canonical: "Chaos Orb",
      matchedLocale: "zh-CN",
    });
    expect(resolveEnglishEntityName("混沌石", "zh-TW")).toMatchObject({
      canonical: "Chaos Orb",
      matchedLocale: "zh-TW",
    });

    // 感電 is shared by zh-TW and ja
    expect(resolveEnglishEntityName("感電", "zh-TW")).toMatchObject({
      canonical: "Shock",
      kind: "mechanic",
      matchedLocale: "zh-TW",
    });
    expect(resolveEnglishEntityName("感電", "ja")).toMatchObject({
      canonical: "Shock",
      kind: "mechanic",
      matchedLocale: "ja",
    });
  });

  it("localizes canonical English names and falls back to English when missing or unknown", () => {
    expect(localizeEntityName("Divine Orb", "zh-CN")).toBe("神圣石");
    expect(localizeEntityName("divine orb", "zh-TW")).toBe("神聖石");
    expect(localizeEntityName("Divine Orb", "ko")).toBe("신성한 오브");
    expect(localizeEntityName("Divine Orb", "ja")).toBe("神のオーブ");
    expect(localizeEntityName("Divine Orb", "ru")).toBe("Божественная сфера");
    expect(localizeEntityName("Divine Orb", "en")).toBe("Divine Orb");

    // Hinekora's Lock omits unverified zh-CN/zh-TW translations and falls back cleanly to English.
    expect(localizeEntityName("Hinekora's Lock", "zh-CN")).toBe("Hinekora's Lock");
    expect(localizeEntityName("Hinekora's Lock", "ja")).toBe("ヒネコラの髪束");

    // Unknown entity passes through untouched.
    expect(localizeEntityName("Headhunter", "zh-CN")).toBe("Headhunter");
  });

  it("translates mixed-language queries to English while preserving numbers, operators, and longest matches", () => {
    const zh = translateQueryToEnglish("预算 50 神圣石 + 10 高阶崇高石 >= 80% 火焰抗性 能量护盾", "zh-CN");
    expect(zh.translated).toBe(
      "预算 50 Divine Orb + 10 Greater Exalted Orb >= 80% Fire Resistance Energy Shield",
    );
    expect(zh.replacements).toEqual([
      { from: "神圣石", to: "Divine Orb", locale: "zh-CN" },
      { from: "高阶崇高石", to: "Greater Exalted Orb", locale: "zh-CN" },
      { from: "火焰抗性", to: "Fire Resistance", locale: "zh-CN" },
      { from: "能量护盾", to: "Energy Shield", locale: "zh-CN" },
    ]);

    // Unspaced CJK adjacent to numbers inserts clean ASCII spacing without altering operators.
    const unspaced = translateQueryToEnglish("50神圣石+10崇高石");
    expect(unspaced.translated).toBe("50 Divine Orb+10 Exalted Orb");

    // Russian query respects Cyrillic word boundaries and case-insensitivity.
    const ru = translateQueryToEnglish("божественная сфера >= 2, Энергетический щит > 400", "ru");
    expect(ru.translated).toBe("Divine Orb >= 2, Energy Shield > 400");
    expect(ru.replacements).toEqual([
      { from: "божественная сфера", to: "Divine Orb", locale: "ru" },
      { from: "Энергетический щит", to: "Energy Shield", locale: "ru" },
    ]);
  });

  it("returns accurate stats via getI18nStats()", () => {
    const stats = getI18nStats();
    expect(stats.locales).toEqual(["en", "zh-CN", "zh-TW", "ko", "ja", "ru"]);
    // 16 currencies + 9 omens + 10 classes + 24 ascendancies + 10 gems + 15 mechanics = 84
    expect(stats.entryCount).toBe(84);
    expect(stats.aliasCount).toBeGreaterThan(250);
  });
});
