import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KeyringOptions } from "./keyring.js";

const mockLoadPoesessid = vi.fn<(opts?: KeyringOptions) => string | null>(() => null);

vi.mock("./keyring.js", () => ({
  loadPoesessid: (opts?: KeyringOptions) => mockLoadPoesessid(opts),
}));

import {
  getTrade2SessionCookie,
  getTrade2SessionStatus,
  invalidateTrade2SessionCache,
  isTrade2SessionMarkedInvalid,
  markTrade2SessionInvalid,
  TRADE2_SESSION_CACHE_TTL_MS,
  TRADE2_SESSION_NEGATIVE_TTL_MS,
} from "./session.js";

const ENV_TOKEN = "Qx7aEnvTokenZk29Lm";
const KEYRING_TOKEN = "Wp3bRingTokenVj84Nc";

describe("trade2 session: env + keyring fallback and per-cookie negative cache", () => {
  let prevEnv: string | undefined;

  beforeEach(() => {
    prevEnv = process.env.EXILE_MCP_POESESSID;
    delete process.env.EXILE_MCP_POESESSID;
    mockLoadPoesessid.mockReset();
    mockLoadPoesessid.mockReturnValue(null);
    invalidateTrade2SessionCache();
  });

  afterEach(() => {
    if (prevEnv !== undefined) process.env.EXILE_MCP_POESESSID = prevEnv;
    else delete process.env.EXILE_MCP_POESESSID;
    invalidateTrade2SessionCache();
  });

  it("prefers EXILE_MCP_POESESSID when valid without querying the keyring", () => {
    const now = 1_700_000_000_000;
    process.env.EXILE_MCP_POESESSID = ENV_TOKEN;
    mockLoadPoesessid.mockReturnValue(KEYRING_TOKEN);

    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe(`POESESSID=${ENV_TOKEN}`);
    expect(mockLoadPoesessid).not.toHaveBeenCalled();

    const status = getTrade2SessionStatus({ nowImpl: () => now });
    expect(status).toEqual({
      source: "env",
      env_configured: true,
      env_marked_invalid: false,
      keyring_configured: true,
      keyring_marked_invalid: false,
      using_keyring_fallback: false,
    });
  });

  it("immediately falls back to a distinct valid keyring cookie after env cookie is marked invalid", () => {
    const now = 1_700_000_000_000;
    process.env.EXILE_MCP_POESESSID = ENV_TOKEN;
    mockLoadPoesessid.mockReturnValue(KEYRING_TOKEN);

    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe(`POESESSID=${ENV_TOKEN}`);

    // First invalidation marks the active env cookie invalid.
    markTrade2SessionInvalid(undefined, now);

    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe(`POESESSID=${KEYRING_TOKEN}`);
    // Crucially, loadPoesessid must be called with EXILE_MCP_POESESSID stripped from env
    // so the real keyring loader doesn't echo back the expired env var.
    expect(mockLoadPoesessid).toHaveBeenCalledTimes(1);
    const passedOpts = mockLoadPoesessid.mock.calls[0]?.[0];
    expect(passedOpts?.env).toBeDefined();
    expect(passedOpts?.env?.EXILE_MCP_POESESSID).toBeUndefined();

    expect(isTrade2SessionMarkedInvalid(ENV_TOKEN, now)).toBe(true);
    expect(isTrade2SessionMarkedInvalid(KEYRING_TOKEN, now)).toBe(false);
    expect(isTrade2SessionMarkedInvalid(undefined, now)).toBe(true);

    const status = getTrade2SessionStatus({ nowImpl: () => now });
    expect(status).toEqual({
      source: "keyring",
      env_configured: true,
      env_marked_invalid: true,
      keyring_configured: true,
      keyring_marked_invalid: false,
      using_keyring_fallback: true,
    });
  });

  it("does not fall back when the keyring holds the exact same expired cookie (with or without POESESSID= prefix)", () => {
    const now = 1_700_000_000_000;
    process.env.EXILE_MCP_POESESSID = ENV_TOKEN;
    mockLoadPoesessid.mockReturnValue(`POESESSID=${ENV_TOKEN}`);

    markTrade2SessionInvalid(undefined, now);

    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBeNull();
    expect(getTrade2SessionStatus({ nowImpl: () => now })).toEqual({
      source: "none",
      env_configured: true,
      env_marked_invalid: true,
      keyring_configured: true,
      keyring_marked_invalid: true,
      using_keyring_fallback: false,
    });
  });

  it("marks both cookies invalid on consecutive markTrade2SessionInvalid() calls and recovers after TTL or invalidate", () => {
    let now = 1_700_000_000_000;
    process.env.EXILE_MCP_POESESSID = ENV_TOKEN;
    mockLoadPoesessid.mockReturnValue(KEYRING_TOKEN);

    // 1st call marks env invalid -> immediately falls back to keyring.
    markTrade2SessionInvalid(undefined, now);
    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe(`POESESSID=${KEYRING_TOKEN}`);

    // 2nd call marks the active keyring cookie invalid -> returns null, without clobbering env entry.
    markTrade2SessionInvalid(undefined, now);
    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBeNull();
    expect(isTrade2SessionMarkedInvalid(ENV_TOKEN, now)).toBe(true);
    expect(isTrade2SessionMarkedInvalid(KEYRING_TOKEN, now)).toBe(true);
    expect(getTrade2SessionStatus({ nowImpl: () => now })).toEqual({
      source: "none",
      env_configured: true,
      env_marked_invalid: true,
      keyring_configured: true,
      keyring_marked_invalid: true,
      using_keyring_fallback: false,
    });

    // Still null just before TTL expires.
    now += TRADE2_SESSION_NEGATIVE_TTL_MS - 1;
    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBeNull();

    // Recovers once TTL expires.
    now += 1;
    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe(`POESESSID=${ENV_TOKEN}`);

    // Also recovers immediately when invalidateTrade2SessionCache() is called.
    markTrade2SessionInvalid(ENV_TOKEN, now);
    markTrade2SessionInvalid(KEYRING_TOKEN, now);
    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBeNull();
    invalidateTrade2SessionCache();
    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe(`POESESSID=${ENV_TOKEN}`);
  });

  it("caches keyring lookups for TRADE2_SESSION_CACHE_TTL_MS (60s)", () => {
    let now = 1_700_000_000_000;
    mockLoadPoesessid.mockReturnValue(KEYRING_TOKEN);

    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe(`POESESSID=${KEYRING_TOKEN}`);
    expect(mockLoadPoesessid).toHaveBeenCalledTimes(1);

    now += TRADE2_SESSION_CACHE_TTL_MS - 1;
    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe(`POESESSID=${KEYRING_TOKEN}`);
    expect(mockLoadPoesessid).toHaveBeenCalledTimes(1);

    now += 1;
    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe(`POESESSID=${KEYRING_TOKEN}`);
    expect(mockLoadPoesessid).toHaveBeenCalledTimes(2);
  });

  it("reports keyring source without using_keyring_fallback when env is unset", () => {
    const now = 1_700_000_000_000;
    const status = getTrade2SessionStatus({
      nowImpl: () => now,
      loadKeyringImpl: () => KEYRING_TOKEN,
    });
    expect(status).toEqual({
      source: "keyring",
      env_configured: false,
      env_marked_invalid: false,
      keyring_configured: true,
      keyring_marked_invalid: false,
      using_keyring_fallback: false,
    });
  });

  it("falls back to keyring when env cookie is malformed and never leaks raw secrets, hashes, or prefixes in status", () => {
    const now = 1_700_000_000_000;
    process.env.EXILE_MCP_POESESSID = "bad";
    mockLoadPoesessid.mockReturnValue(KEYRING_TOKEN);

    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe(`POESESSID=${KEYRING_TOKEN}`);

    process.env.EXILE_MCP_POESESSID = ENV_TOKEN;
    markTrade2SessionInvalid(ENV_TOKEN, now);
    const status = getTrade2SessionStatus({ nowImpl: () => now });
    const serialized = JSON.stringify(status);

    expect(serialized).not.toContain(ENV_TOKEN);
    expect(serialized).not.toContain(KEYRING_TOKEN);
    expect(serialized).not.toContain(ENV_TOKEN.slice(0, 8));
    expect(serialized).not.toContain(KEYRING_TOKEN.slice(0, 8));
    expect(serialized).not.toMatch(/POESESSID/i);
    expect(Object.keys(status).sort()).toEqual([
      "env_configured",
      "env_marked_invalid",
      "keyring_configured",
      "keyring_marked_invalid",
      "source",
      "using_keyring_fallback",
    ]);
  });

  it("tracks independent TTLs in the negative cache map so marking keyring invalid does not reset env TTL", () => {
    let now = 1_700_000_000_000;
    process.env.EXILE_MCP_POESESSID = ENV_TOKEN;
    mockLoadPoesessid.mockReturnValue(KEYRING_TOKEN);

    // Env expires at t + 60s.
    markTrade2SessionInvalid(ENV_TOKEN, now, 60_000);
    // Keyring expires at t + 120s.
    markTrade2SessionInvalid(KEYRING_TOKEN, now, 120_000);

    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBeNull();

    // At t + 60s, env recovers while keyring remains negatively cached.
    now += 60_000;
    expect(isTrade2SessionMarkedInvalid(ENV_TOKEN, now)).toBe(false);
    expect(isTrade2SessionMarkedInvalid(KEYRING_TOKEN, now)).toBe(true);
    expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe(`POESESSID=${ENV_TOKEN}`);
    expect(getTrade2SessionStatus({ nowImpl: () => now })).toEqual({
      source: "env",
      env_configured: true,
      env_marked_invalid: false,
      keyring_configured: true,
      keyring_marked_invalid: true,
      using_keyring_fallback: false,
    });
  });
});
