import { RE2JS } from "re2js";
import { describe, expect, it } from "vitest";
import { compileDecimalRangeRegex, generatePoe2NumberRegex } from "./compiler.js";

function testBothEngines(pattern: string, input: string): boolean {
  const jsRe = new RegExp(`^(?:${pattern})$`);
  const re2 = RE2JS.compile(`^(?:${pattern})$`);
  const jsMatch = jsRe.test(input);
  const re2Match = re2.matcher(input).matches();
  expect(re2Match, `RE2JS disagreed with JS RegExp for /${pattern}/ on "${input}"`).toBe(jsMatch);
  return jsMatch;
}

describe("compileDecimalRangeRegex sign-crossing and precision bounds", () => {
  it("matches non-integer values in (0, end) when start < 0 and end is an integer", () => {
    const pat = compileDecimalRangeRegex(-0.1, 1);
    expect(() => RE2JS.compile(pat)).not.toThrow();
    expect(testBothEngines(pat, "-0.1")).toBe(true);
    expect(testBothEngines(pat, "0")).toBe(true);
    expect(testBothEngines(pat, "0.0")).toBe(true);
    expect(testBothEngines(pat, "0.5")).toBe(true);
    expect(testBothEngines(pat, "0.9")).toBe(true);
    expect(testBothEngines(pat, "1")).toBe(true);
    expect(testBothEngines(pat, "1.0")).toBe(true);

    expect(testBothEngines(pat, "-0.2")).toBe(false);
    expect(testBothEngines(pat, "-0.11")).toBe(false);
    expect(testBothEngines(pat, "1.1")).toBe(false);
    expect(testBothEngines(pat, "1.01")).toBe(false);
    expect(testBothEngines(pat, "2")).toBe(false);
  });

  it("matches shrunk counterexample [-1.4, 18] including 8.3 and boundary values", () => {
    const pat = compileDecimalRangeRegex(-1.4, 18);
    expect(() => RE2JS.compile(pat)).not.toThrow();
    for (const hit of ["-1.4", "-1.0", "-1", "-0.1", "0", "0.0", "0.5", "8.3", "17.9", "18", "18.0"]) {
      expect(testBothEngines(pat, hit), `expected "${hit}" to match ${pat}`).toBe(true);
    }
    for (const miss of ["-1.5", "-1.41", "18.1", "18.01", "19", "-"]) {
      expect(testBothEngines(pat, miss), `expected "${miss}" to NOT match ${pat}`).toBe(false);
    }
  });

  it("handles [-0.05, 0], [-0.05, 0.05], [-1, 0.5], and -0 boundaries", () => {
    const negToZero = compileDecimalRangeRegex(-0.05, 0);
    expect(testBothEngines(negToZero, "-0.05")).toBe(true);
    expect(testBothEngines(negToZero, "-0.02")).toBe(true);
    expect(testBothEngines(negToZero, "-0.01")).toBe(true);
    expect(testBothEngines(negToZero, "0")).toBe(true);
    expect(testBothEngines(negToZero, "0.0")).toBe(true);
    expect(testBothEngines(negToZero, "0.00")).toBe(true);
    expect(testBothEngines(negToZero, "-0.06")).toBe(false);
    expect(testBothEngines(negToZero, "0.01")).toBe(false);

    const symmetric = compileDecimalRangeRegex(-0.05, 0.05);
    expect(testBothEngines(symmetric, "-0.05")).toBe(true);
    expect(testBothEngines(symmetric, "-0.02")).toBe(true);
    expect(testBothEngines(symmetric, "0")).toBe(true);
    expect(testBothEngines(symmetric, "0.00")).toBe(true);
    expect(testBothEngines(symmetric, "0.02")).toBe(true);
    expect(testBothEngines(symmetric, "0.05")).toBe(true);
    expect(testBothEngines(symmetric, "-0.06")).toBe(false);
    expect(testBothEngines(symmetric, "0.06")).toBe(false);

    const intToFrac = compileDecimalRangeRegex(-1, 0.5);
    expect(testBothEngines(intToFrac, "-1")).toBe(true);
    expect(testBothEngines(intToFrac, "-1.0")).toBe(true);
    expect(testBothEngines(intToFrac, "-0.5")).toBe(true);
    expect(testBothEngines(intToFrac, "-0.1")).toBe(true);
    expect(testBothEngines(intToFrac, "0")).toBe(true);
    expect(testBothEngines(intToFrac, "0.3")).toBe(true);
    expect(testBothEngines(intToFrac, "0.5")).toBe(true);
    expect(testBothEngines(intToFrac, "-1.1")).toBe(false);
    expect(testBothEngines(intToFrac, "0.6")).toBe(false);

    expect(testBothEngines(compileDecimalRangeRegex(-0, 0), "0")).toBe(true);
    expect(testBothEngines(compileDecimalRangeRegex(0, -0), "0")).toBe(true);
    const negToNegZero = compileDecimalRangeRegex(-0.5, -0);
    expect(testBothEngines(negToNegZero, "-0.2")).toBe(true);
    expect(testBothEngines(negToNegZero, "0")).toBe(true);
    expect(testBothEngines(negToNegZero, "0.0")).toBe(true);
    expect(testBothEngines(negToNegZero, "0.1")).toBe(false);
  });

  it("does not emit a stray '-' branch when a sub-1e-4 negative bound rounds out", () => {
    const pat = compileDecimalRangeRegex(-0.00001, 0.5);
    expect(() => RE2JS.compile(pat)).not.toThrow();
    expect(testBothEngines(pat, "-")).toBe(false);
    expect(testBothEngines(pat, "0")).toBe(true);
    expect(testBothEngines(pat, "0.2500")).toBe(true);
    expect(testBothEngines(pat, "0.5000")).toBe(true);
    expect(testBothEngines(pat, "0.6000")).toBe(false);
  });

  it("matches every 1-decimal value across mixed negative-to-integer ranges", () => {
    const ranges: Array<[number, number]> = [
      [-0.1, 1],
      [-0.5, 2],
      [-2.3, 5],
      [-1.4, 0],
    ];
    for (const [lo, hi] of ranges) {
      const pat = compileDecimalRangeRegex(lo, hi);
      const jsRe = new RegExp(`^(?:${pat})$`);
      const re2 = RE2JS.compile(`^(?:${pat})$`);
      const loT = Math.round(lo * 10);
      const hiT = Math.round(hi * 10);
      for (let t = loT - 5; t <= hiT + 5; t++) {
        const expected = t >= loT && t <= hiT;
        const s = (t / 10).toFixed(1);
        expect(jsRe.test(s), `[${lo}, ${hi}] pat=${pat} val=${s}`).toBe(expected);
        expect(re2.matcher(s).matches(), `RE2JS [${lo}, ${hi}] pat=${pat} val=${s}`).toBe(expected);
      }
    }
  });
});

describe("generatePoe2NumberRegex 4+-digit matching for minVal 1..9 and 0..9999 sweep", () => {
  it("matches 1..9 through 99999+ when boundary-anchored and rejects < minVal", () => {
    for (let minVal = 1; minVal <= 9; minVal++) {
      const pat = generatePoe2NumberRegex(minVal, false, true);
      expect(pat, `minVal=${minVal}`).toMatch(/^\((?:\[\d-?\d\]|\d)\|\\\\?d\{2,\}\)$/);

      const anchoredJs = new RegExp(`^(?:${pat})$`);
      const pctJs = new RegExp(`(?:^|\\D)(?:${pat})%`);
      const anchoredRe2 = RE2JS.compile(`^(?:${pat})$`);
      const pctRe2 = RE2JS.compile(`(?:^|\\D)(?:${pat})%`);

      for (let n = 0; n < minVal; n++) {
        expect(anchoredJs.test(String(n)), `minVal=${minVal} should reject ${n}`).toBe(false);
        expect(pctJs.test(`+${n}%`), `minVal=${minVal} should reject +${n}%`).toBe(false);
        expect(anchoredRe2.matcher(String(n)).matches()).toBe(false);
        expect(pctRe2.matcher(`+${n}%`).find()).toBe(false);
      }

      for (const n of [minVal, 9, 10, 99, 100, 999, 1000, 1234, 99999]) {
        if (n < minVal) continue;
        expect(anchoredJs.test(String(n)), `minVal=${minVal} should match ${n}`).toBe(true);
        expect(pctJs.test(`+${n}%`), `minVal=${minVal} should match +${n}%`).toBe(true);
        expect(anchoredRe2.matcher(String(n)).matches()).toBe(true);
        expect(pctRe2.matcher(`+${n}%`).find()).toBe(true);
      }
    }
  });

  it("preserves legacy 1..3-digit form when includeFourPlusDigits is false", () => {
    expect(generatePoe2NumberRegex(1, false, false)).toBe("([1-9]|\\d..?)");
    const anchored = new RegExp(`^(?:${generatePoe2NumberRegex(1, false, false)})$`);
    expect(anchored.test("1")).toBe(true);
    expect(anchored.test("999")).toBe(true);
    expect(anchored.test("1000")).toBe(false);
  });

  it("matches accurately across representative thresholds in 0..9999 under JS RegExp and RE2JS", () => {
    expect(generatePoe2NumberRegex(0, false, true)).toBe("");
    expect(generatePoe2NumberRegex(0, true, true)).toBe(".");

    const thresholds = [
      1, 2, 5, 9, 10, 11, 19, 20, 25, 50, 89, 90, 91, 99, 100, 101, 150, 199, 200, 899, 900, 905, 990, 999,
      1000, 1001, 1234, 5000, 9999,
    ];
    for (const minVal of thresholds) {
      const pat = generatePoe2NumberRegex(minVal, false, true);
      const jsRe = new RegExp(`^(?:${pat})$`);
      const re2 = RE2JS.compile(`^(?:${pat})$`);

      const samples = new Set([
        Math.max(0, minVal - 1),
        minVal,
        minVal + 1,
        10,
        99,
        100,
        999,
        1000,
        1234,
        9999,
        10000,
        99999,
      ]);
      for (const n of samples) {
        const expected = n >= minVal;
        const s = String(n);
        expect(jsRe.test(s), `minVal=${minVal} pat=${pat} n=${s}`).toBe(expected);
        expect(re2.matcher(s).matches(), `RE2JS minVal=${minVal} pat=${pat} n=${s}`).toBe(expected);
      }
    }
  });
});
