import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  decodeXmlEntities,
  escapeQuotedGtInXmlTags,
  stripXmlCommentsAndNotes,
  xmlAttr,
} from "./parser.js";

const ADVERSARIAL_XML_CHUNK = fc.constantFrom(
  "a",
  "Z",
  "0",
  "9",
  " ",
  "\t",
  "\n",
  "\r\n",
  ">",
  "<",
  "/",
  "=",
  '"',
  "'",
  "&",
  "&lt;",
  "&gt;",
  "&amp;",
  "&quot;",
  "&apos;",
  "&#39;",
  "&#x3c;",
  "&#x3E;",
  "&#x1F600;",
  "<!--",
  "-->",
  "<![CDATA[",
  "]]>",
  "<Notes>",
  "</Notes>",
  "<Notes/>",
  "é",
  "日本語",
  "⚔️",
  "DPS > 100k",
);

const adversarialXmlArb = fc
  .array(ADVERSARIAL_XML_CHUNK, { minLength: 0, maxLength: 30 })
  .map((chunks) => chunks.join(""));

const ATTR_VALUE_CHUNK = fc.constantFrom(
  "hello",
  "DPS",
  "100k",
  " ",
  "\t",
  "\n",
  "\r\n",
  ">",
  "<",
  "/",
  "=",
  '"',
  "'",
  "&",
  "&lt;",
  "&gt;",
  "&amp;",
  "&quot;",
  "&apos;",
  "&#39;",
  "&#x3c;",
  "&#x3E;",
  "&#x1F600;",
  "é",
  "中文",
  "💀",
);

const attrValueArb = fc
  .array(ATTR_VALUE_CHUNK, { minLength: 0, maxLength: 20 })
  .map((chunks) => chunks.join(""));

function escapeXmlAttrDouble(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeXmlAttrKeepingBareGtDouble(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
}

function escapeXmlAttrKeepingBareGtSingle(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/'/g, "&apos;");
}

describe("pob parser XML helper property-based tests (fast-check)", () => {
  it("escapeQuotedGtInXmlTags never crashes and is idempotent on arbitrary strings", async () => {
    await fc.assert(
      fc.property(adversarialXmlArb, (xml) => {
        const once = escapeQuotedGtInXmlTags(xml);
        const twice = escapeQuotedGtInXmlTags(once);
        expect(twice).toBe(once);
      }),
      { numRuns: 200 },
    );
  });

  it("escapeQuotedGtInXmlTags escapes bare '>' in double- and single-quoted attributes and preserves round-trip via xmlAttr", async () => {
    await fc.assert(
      fc.property(attrValueArb, fc.boolean(), (val, useSingleQuotes) => {
        const rawEncoded = useSingleQuotes
          ? escapeXmlAttrKeepingBareGtSingle(val)
          : escapeXmlAttrKeepingBareGtDouble(val);
        const quote = useSingleQuotes ? "'" : '"';
        const tag = `<Skill label=${quote}${rawEncoded}${quote}/>`;

        const escaped = escapeQuotedGtInXmlTags(tag);
        // No bare '>' should remain inside the quoted attribute body
        const expectedEncoded = rawEncoded.replace(/>/g, "&gt;");
        expect(escaped).toBe(`<Skill label=${quote}${expectedEncoded}${quote}/>`);

        // Idempotent
        expect(escapeQuotedGtInXmlTags(escaped)).toBe(escaped);

        // Round-trips cleanly through xmlAttr
        expect(xmlAttr(escaped, "label")).toBe(val);
        expect(xmlAttr(tag, "label")).toBe(val);
      }),
      { numRuns: 200 },
    );
  });

  it("escapeQuotedGtInXmlTags preserves bare '>' inside comments, CDATA, and <Notes>...</Notes>", async () => {
    await fc.assert(
      fc.property(attrValueArb, (content) => {
        const commentBody = content.replace(/-->/g, "-- >");
        const cdataBody = content.replace(/]]>/g, "]] >");
        const notesBody = content.replace(/<\/notes>/gi, "< /notes>");
        const xml = [
          `<Root>`,
          `<!-- ${commentBody} -->`,
          `<![CDATA[${cdataBody}]]>`,
          `<Notes>${notesBody}</Notes>`,
          `<Tag label="${escapeXmlAttrKeepingBareGtDouble(content)}"/>`,
          `</Root>`,
        ].join("\n");

        const out = escapeQuotedGtInXmlTags(xml);
        expect(out).toContain(`<!-- ${commentBody} -->`);
        expect(out).toContain(`<![CDATA[${cdataBody}]]>`);
        expect(out).toContain(`<Notes>${notesBody}</Notes>`);
        expect(out).toContain(`<Tag label="${escapeXmlAttrKeepingBareGtDouble(content).replace(/>/g, "&gt;")}"/>`);
      }),
      { numRuns: 150 },
    );
  });

  it("decodeXmlEntities never crashes, round-trips XML-escaped strings exactly, and preserves unknown hex refs", async () => {
    await fc.assert(
      fc.property(attrValueArb, (s) => {
        // Exact single-pass round-trip
        const encoded = escapeXmlAttrDouble(s);
        expect(decodeXmlEntities(encoded)).toBe(s);

        // Does not crash on raw unescaped strings either
        const decoded = decodeXmlEntities(s);
        expect(typeof decoded).toBe("string");
      }),
      { numRuns: 200 },
    );

    await fc.assert(
      fc.property(
        fc.integer({ min: 0x20, max: 0x10ffff }).map((cp) => cp.toString(16)),
        (hex) => {
          const ref = `&#x${hex};`;
          expect(decodeXmlEntities(ref)).toBe(ref);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("stripXmlCommentsAndNotes never crashes, strips comments & <Notes>, and preserves self-closing <Notes/> and sibling tags", async () => {
    await fc.assert(
      fc.property(attrValueArb, attrValueArb, attrValueArb, (commentRaw, notesRaw, realLabel) => {
        const commentBody = commentRaw.replace(/-->/g, "-- >");
        const notesBody = notesRaw.replace(/<\/notes>/gi, "< /notes>");
        const safeLabel = escapeXmlAttrKeepingBareGtDouble(realLabel).replace(/>/g, "&gt;");
        const xml = [
          `<Build>`,
          `<!-- ${commentBody} -->`,
          `<Notes/>`,
          `<Skill label="${safeLabel}"/>`,
          `<Notes>${notesBody}</Notes>`,
          `<PlayerStat stat="Life" value="1234"/>`,
          `</Build>`,
        ].join("\n");

        const stripped = stripXmlCommentsAndNotes(xml);
        expect(stripXmlCommentsAndNotes(stripped)).toBe(stripped);
        expect(stripped).not.toContain("<!--");
        expect(stripped).not.toMatch(/<Notes>[\s\S]*?<\/Notes>/i);
        expect(stripped).toContain("<Notes/>");
        expect(stripped).toContain(`<Skill label="${safeLabel}"/>`);
        expect(stripped).toContain(`<PlayerStat stat="Life" value="1234"/>`);
        expect(xmlAttr(stripped, "label")).toBe(realLabel);
      }),
      { numRuns: 150 },
    );
  });

  it("stripXmlCommentsAndNotes never crashes on arbitrary adversarial XML fragments", async () => {
    await fc.assert(
      fc.property(adversarialXmlArb, (xml) => {
        const res = stripXmlCommentsAndNotes(xml);
        expect(typeof res).toBe("string");
      }),
      { numRuns: 200 },
    );
  });

  it("xmlAttr respects attribute boundaries, case-insensitivity, and returns null when absent", async () => {
    const safeNameArb = fc.string({
      unit: fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_".split("")),
      minLength: 1,
      maxLength: 12,
    });

    await fc.assert(
      fc.property(safeNameArb, attrValueArb, (name, val) => {
        const encoded = escapeXmlAttrDouble(val);
        const tag = `<Node prefix${name}="WRONG" ${name}="${encoded}"/>`;
        expect(xmlAttr(tag, name)).toBe(val);
        expect(xmlAttr(tag, name.toUpperCase())).toBe(val);
        expect(xmlAttr(tag, `missing_${name}`)).toBeNull();
      }),
      { numRuns: 150 },
    );
  });
});
