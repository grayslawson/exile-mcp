import { describe, expect, it } from "vitest";
import { healAndRestyleFilter } from "./restyler.js";

describe("healAndRestyleFilter regressions", () => {
  it("inserts restyled color directives BEFORE Continue and produces 0 statement_after_continue errors", () => {
    const filter = [
      "Show",
      '    Class == "Stackable Currency"',
      '    BaseType == "Divine Orb"',
      "    SetFontSize 45",
      "    Continue",
      "",
    ].join("\n");

    const res = healAndRestyleFilter(filter, { theme: "obsidian_gold" });
    const textColorIdx = res.filterText.indexOf("SetTextColor");
    const continueIdx = res.filterText.indexOf("Continue");

    expect(textColorIdx).toBeGreaterThan(-1);
    expect(continueIdx).toBeGreaterThan(-1);
    expect(textColorIdx).toBeLessThan(continueIdx);

    const afterContinueErrors = res.auditAfter.grammar_diagnostics.filter(
      (d) => d.code === "statement_after_continue",
    );
    expect(afterContinueErrors).toHaveLength(0);
  });

  it("handles CustomAlertSound Positional volume clamping without quoting Positional", () => {
    const filter = [
      "Show",
      '    CustomAlertSound Positional "boom.mp3" 450',
      "",
      "Show",
      '    CustomAlertSound Positional "999" 200',
      "",
    ].join("\n");

    const res = healAndRestyleFilter(filter);

    expect(res.filterText).toContain('CustomAlertSound Positional "boom.mp3" 300');
    expect(res.filterText).not.toContain('"Positional"');
    expect(res.filterText).toContain('CustomAlertSound Positional "999" 200');
  });

  it("preserves Windows path backslashes in CustomAlertSound while clamping volume", () => {
    const filter = 'Show\n    CustomAlertSound "C:\\Sounds\\drop.mp3" 400\n';

    const res = healAndRestyleFilter(filter);

    expect(res.filterText).toContain('CustomAlertSound "C:\\Sounds\\drop.mp3" 300');
  });
});
