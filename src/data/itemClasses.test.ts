import { describe, expect, it } from "vitest";
import {
  ARMOUR_QUALITY_CLASSES,
  CASTER_QUALITY_CLASSES,
  EQUIPMENT_CLASSES,
  EQUIPMENT_CLASS_SET,
  isJewelClassName,
  isSocketableClass,
  JEWEL_CLASSES,
  MARTIAL_WEAPON_CLASSES,
  ONE_SOCKET_CLASSES,
  TWO_SOCKET_CLASSES,
  WEAPON_QUALITY_CLASSES,
  ZERO_SOCKET_CLASSES,
  maxSocketsForClass,
} from "./itemClasses.js";

describe("canonical itemClasses registry", () => {
  it("keeps socket tiers pairwise disjoint and includes Flasks and Charms as 0-socket", () => {
    for (const cls of TWO_SOCKET_CLASSES) {
      expect(ONE_SOCKET_CLASSES.has(cls), cls).toBe(false);
      expect(ZERO_SOCKET_CLASSES.has(cls), cls).toBe(false);
      expect(maxSocketsForClass(cls)).toBe(2);
      expect(isSocketableClass(cls)).toBe(true);
    }
    for (const cls of ONE_SOCKET_CLASSES) {
      expect(ZERO_SOCKET_CLASSES.has(cls), cls).toBe(false);
      expect(maxSocketsForClass(cls)).toBe(1);
      expect(isSocketableClass(cls)).toBe(true);
    }
    for (const cls of ZERO_SOCKET_CLASSES) {
      expect(maxSocketsForClass(cls)).toBe(0);
      expect(isSocketableClass(cls)).toBe(false);
    }
    expect(ZERO_SOCKET_CLASSES.has("Flasks")).toBe(true);
    expect(ZERO_SOCKET_CLASSES.has("Charms")).toBe(true);
    expect(maxSocketsForClass("Flasks")).toBe(0);
    expect(maxSocketsForClass("Charms")).toBe(0);
    expect(isSocketableClass("Flasks")).toBe(false);
    expect(isSocketableClass("Charms")).toBe(false);
    expect(maxSocketsForClass("Unknown Future Class")).toBeNull();
  });

  it("keeps jewel, quality, martial weapon, and equipment sets consistent", () => {
    for (const cls of JEWEL_CLASSES) {
      expect(ZERO_SOCKET_CLASSES.has(cls), cls).toBe(true);
      expect(isJewelClassName(cls)).toBe(true);
      expect(EQUIPMENT_CLASS_SET.has(cls), cls).toBe(false);
    }
    expect(WEAPON_QUALITY_CLASSES.size).toBe(MARTIAL_WEAPON_CLASSES.length);
    for (const cls of MARTIAL_WEAPON_CLASSES) {
      expect(WEAPON_QUALITY_CLASSES.has(cls)).toBe(true);
      expect(EQUIPMENT_CLASS_SET.has(cls)).toBe(true);
    }
    for (const cls of ARMOUR_QUALITY_CLASSES) {
      expect(WEAPON_QUALITY_CLASSES.has(cls)).toBe(false);
      expect(CASTER_QUALITY_CLASSES.has(cls)).toBe(false);
    }
    expect(EQUIPMENT_CLASSES.length).toBe(EQUIPMENT_CLASS_SET.size);
  });
});
