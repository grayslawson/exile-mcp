import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import {
  makeTempPath,
  renameSyncWithRetry,
  safeUnlinkSync,
} from "../fs/atomicWrite.js";
import {
  DEFAULT_MAX_JSON_RESPONSE_BYTES,
  readResponseBytesWithCap,
  readResponseJsonWithCap,
} from "../net/httpLimits.js";
import { resolveUserAgent } from "../net/userAgent.js";
import { DEFAULT_POE2_LEAGUE, normalizeLeagueKey } from "../trade/url.js";
import { formatDataAge, makeSourceStamp, parseFetchedAtMs, type SourceStamp } from "./sourcing.js";

const FETCH_TIMEOUT_MS = 15_000;
const MAX_RELEASE_DOWNLOAD_BYTES = 128 * 1024 * 1024; // 128 MiB safety cap
export const MAX_RELEASE_UNCOMPRESSED_BYTES = 256 * 1024 * 1024; // 256 MiB gunzip cap
const DEFAULT_BUILD_INDEX_URL = "https://poe.ninja/poe2/api/data/build-index-state";
const DEFAULT_GITHUB_REPO = "grayslawson/exile-mcp";
const DEFAULT_RELEASE_TAG = "build-index";

function buildHeaders(
  userAgent?: string,
  accept = "application/json",
): Record<string, string> {
  return {
    accept,
    "user-agent": resolveUserAgent(userAgent),
  };
}

// ---------------------------------------------------------------------------
// Zero-dependency Protobuf wire-format decoder
// ---------------------------------------------------------------------------

export const enum ProtobufWireType {
  Varint = 0,
  Fixed64 = 1,
  LengthDelimited = 2,
  StartGroup = 3,
  EndGroup = 4,
  Fixed32 = 5,
}

export interface ProtobufField {
  fieldNumber: number;
  wireType: ProtobufWireType;
  varint?: bigint;
  fixed64?: Uint8Array;
  bytes?: Uint8Array;
  fixed32?: Uint8Array;
}

/**
 * Decodes an unsigned base-128 protobuf varint starting at `offset`.
 * Supports up to 64-bit (10-byte) varints with bounds and overflow checks.
 */
export function readVarint(
  buf: Uint8Array,
  offset = 0,
): { value: bigint; nextOffset: number } {
  if (offset < 0 || offset >= buf.length) {
    throw new Error(`Protobuf varint out of bounds at offset ${offset} (length ${buf.length})`);
  }

  let result = 0n;
  let shift = 0n;
  let pos = offset;

  for (let i = 0; i < 10; i++) {
    if (pos >= buf.length) {
      throw new Error(`Truncated protobuf varint starting at offset ${offset}`);
    }
    const byte = buf[pos++]!;
    if (i === 9 && byte > 0x01) {
      throw new Error(`Malformed 64-bit protobuf varint overflow at offset ${offset}`);
    }
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, nextOffset: pos };
    }
    shift += 7n;
  }

  throw new Error(`Protobuf varint exceeded 10 bytes at offset ${offset}`);
}

/** Decodes a signed ZigZag-encoded varint (`sint32` / `sint64`). */
export function decodeZigZag(value: bigint): bigint {
  return (value >> 1n) ^ -(value & 1n);
}

/** Decodes a protobuf length-delimited `Uint8Array` as UTF-8 text. */
export function bytesToUtf8(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8");
}

/** Reads an IEEE-754 little-endian 32-bit float from a wire-type 5 field. */
export function fixed32ToFloat(bytes: Uint8Array): number {
  if (bytes.byteLength !== 4) {
    throw new Error(`Expected 4 bytes for fixed32, got ${bytes.byteLength}`);
  }
  return new DataView(bytes.buffer, bytes.byteOffset, 4).getFloat32(0, true);
}

/** Reads a little-endian unsigned 32-bit integer from a wire-type 5 field. */
export function fixed32ToUint32(bytes: Uint8Array): number {
  if (bytes.byteLength !== 4) {
    throw new Error(`Expected 4 bytes for fixed32, got ${bytes.byteLength}`);
  }
  return new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
}

/** Reads an IEEE-754 little-endian 64-bit float (`double`) from a wire-type 1 field. */
export function fixed64ToDouble(bytes: Uint8Array): number {
  if (bytes.byteLength !== 8) {
    throw new Error(`Expected 8 bytes for fixed64, got ${bytes.byteLength}`);
  }
  return new DataView(bytes.buffer, bytes.byteOffset, 8).getFloat64(0, true);
}

/** Reads a little-endian unsigned 64-bit integer from a wire-type 1 field. */
export function fixed64ToUint64(bytes: Uint8Array): bigint {
  if (bytes.byteLength !== 8) {
    throw new Error(`Expected 8 bytes for fixed64, got ${bytes.byteLength}`);
  }
  return new DataView(bytes.buffer, bytes.byteOffset, 8).getBigUint64(0, true);
}

/**
 * Decodes all top-level wire fields in a protobuf message buffer.
 * Supports wire types 0 (varint), 1 (64-bit), 2 (length-delimited), 3/4 (groups), and 5 (32-bit).
 */
export function decodeProtobufFields(buf: Uint8Array): ProtobufField[] {
  const fields: ProtobufField[] = [];
  let offset = 0;

  while (offset < buf.length) {
    const tag = readVarint(buf, offset);
    offset = tag.nextOffset;

    const wireType = Number(tag.value & 0x07n) as ProtobufWireType;
    const fieldNumber = Number(tag.value >> 3n);
    if (!Number.isSafeInteger(fieldNumber) || fieldNumber <= 0) {
      throw new Error(`Invalid protobuf field number ${fieldNumber} before offset ${offset}`);
    }

    switch (wireType) {
      case ProtobufWireType.Varint: {
        const val = readVarint(buf, offset);
        offset = val.nextOffset;
        fields.push({ fieldNumber, wireType, varint: val.value });
        break;
      }
      case ProtobufWireType.Fixed64: {
        if (offset + 8 > buf.length) {
          throw new Error(`Truncated protobuf fixed64 for field ${fieldNumber} at offset ${offset}`);
        }
        fields.push({
          fieldNumber,
          wireType,
          fixed64: buf.subarray(offset, offset + 8),
        });
        offset += 8;
        break;
      }
      case ProtobufWireType.LengthDelimited: {
        const len = readVarint(buf, offset);
        offset = len.nextOffset;
        const byteLen = Number(len.value);
        if (!Number.isSafeInteger(byteLen) || byteLen < 0 || offset + byteLen > buf.length) {
          throw new Error(
            `Invalid protobuf length-delimited field ${fieldNumber} (len=${len.value}) at offset ${offset}`,
          );
        }
        fields.push({
          fieldNumber,
          wireType,
          bytes: buf.subarray(offset, offset + byteLen),
        });
        offset += byteLen;
        break;
      }
      case ProtobufWireType.StartGroup:
      case ProtobufWireType.EndGroup: {
        fields.push({ fieldNumber, wireType });
        break;
      }
      case ProtobufWireType.Fixed32: {
        if (offset + 4 > buf.length) {
          throw new Error(`Truncated protobuf fixed32 for field ${fieldNumber} at offset ${offset}`);
        }
        fields.push({
          fieldNumber,
          wireType,
          fixed32: buf.subarray(offset, offset + 4),
        });
        offset += 4;
        break;
      }
      default:
        throw new Error(`Unsupported protobuf wire type ${wireType} on field ${fieldNumber}`);
    }
  }

  return fields;
}

function asVarintNumber(field: ProtobufField | undefined): number | undefined {
  if (!field) return undefined;
  if (field.varint !== undefined) return Number(field.varint);
  if (field.fixed32) return fixed32ToFloat(field.fixed32);
  if (field.fixed64) return fixed64ToDouble(field.fixed64);
  return undefined;
}

// ---------------------------------------------------------------------------
// NDIC dictionary detection & poe.ninja protobuf snapshot/SearchResult parser
// ---------------------------------------------------------------------------

const NDIC_MAGIC = [0x4e, 0x44, 0x49, 0x43] as const; // "NDIC"

export interface NdicInspection {
  hasNdic: boolean;
  payloadOffset: number;
  dictionaryEntries: string[];
  warning?: string;
}

/**
 * Detects an `NDIC` dictionary header prefix on binary poe.ninja payloads.
 * When a self-contained length-prefixed UTF-8 dictionary table is present,
 * extracts the dictionary strings and payload offset; otherwise returns a
 * structured fallback warning without throwing.
 */
export function inspectNdicPayload(buf: Uint8Array): NdicInspection {
  const hasNdic =
    buf.length >= 4 &&
    buf[0] === NDIC_MAGIC[0] &&
    buf[1] === NDIC_MAGIC[1] &&
    buf[2] === NDIC_MAGIC[2] &&
    buf[3] === NDIC_MAGIC[3];

  if (!hasNdic) {
    return { hasNdic: false, payloadOffset: 0, dictionaryEntries: [] };
  }

  if (buf.length < 8) {
    return {
      hasNdic: true,
      payloadOffset: buf.length,
      dictionaryEntries: [],
      warning: "Detected truncated NDIC dictionary header; cannot decode payload without dictionary body.",
    };
  }

  // Try clean-room self-contained NDIC container:
  // "NDIC" (4 bytes) + uint32le dictionaryByteLen (4 bytes) + [varint/uint32 count or newline/length-prefixed strings] + protobuf payload
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const dictByteLenLE = view.getUint32(4, true);
  if (dictByteLenLE > 0 && 8 + dictByteLenLE <= buf.length) {
    const dictSlice = buf.subarray(8, 8 + dictByteLenLE);
    const entries = decodeNdicStringTable(dictSlice);
    if (entries.length > 0) {
      return {
        hasNdic: true,
        payloadOffset: 8 + dictByteLenLE,
        dictionaryEntries: entries,
      };
    }
  }

  // Try protobuf-wrapped NDIC payload immediately following an 8-byte header ("NDIC" + 4-byte version/id)
  if (buf.length > 8) {
    try {
      const candidateFields = decodeProtobufFields(buf.subarray(8));
      if (candidateFields.length > 0) {
        return {
          hasNdic: true,
          payloadOffset: 8,
          dictionaryEntries: [],
          warning:
            "Detected NDIC dictionary header prefix; decoded remaining protobuf wire fields without external dictionary lookup.",
        };
      }
    } catch {
      // fall through to structured warning
    }
  }

  return {
    hasNdic: true,
    payloadOffset: buf.length,
    dictionaryEntries: [],
    warning:
      "Detected NDIC dictionary-encoded poe.ninja payload requiring an external/opaque dictionary table; surfaced empty fallback safely.",
  };
}

function decodeNdicStringTable(slice: Uint8Array): string[] {
  // Attempt varint-count + varint-length-prefixed UTF-8 strings first
  try {
    const countVar = readVarint(slice, 0);
    const count = Number(countVar.value);
    if (Number.isSafeInteger(count) && count > 0 && count <= 100_000) {
      let pos = countVar.nextOffset;
      const entries: string[] = [];
      let valid = true;
      for (let i = 0; i < count; i++) {
        const lenVar = readVarint(slice, pos);
        pos = lenVar.nextOffset;
        const len = Number(lenVar.value);
        if (!Number.isSafeInteger(len) || len < 0 || pos + len > slice.length) {
          valid = false;
          break;
        }
        entries.push(bytesToUtf8(slice.subarray(pos, pos + len)));
        pos += len;
      }
      if (valid && pos === slice.length) {
        return entries;
      }
    }
  } catch {
    // fallback to NUL-delimited UTF-8 table
  }

  const rawText = bytesToUtf8(slice);
  if (rawText.includes("\0") && !rawText.includes("\ufffd")) {
    return rawText.split("\0").filter((s) => s.length > 0);
  }
  return [];
}

// ---------------------------------------------------------------------------
// build-index-state types, parser & fetcher
// ---------------------------------------------------------------------------

export interface NinjaLeagueStatistic {
  class?: string;
  ascendancy?: string;
  count?: number;
  percentage?: number;
  trend?: number;
}

export interface NinjaLeagueOverview {
  total?: number;
  hardcore?: boolean;
  frozen?: boolean;
  status?: number;
  category?: number;
  statistics?: NinjaLeagueStatistic[];
}

export interface NinjaLeagueBuildSummary {
  leagueName: string;
  leagueUrl: string;
  snapshotName: string;
  timeMachineLabels?: string[];
  version?: string;
  overview?: NinjaLeagueOverview;
}

export interface NinjaBuildIndexState {
  leagueBuilds: NinjaLeagueBuildSummary[];
  fetchedAt: string;
  source: string;
  warning?: string;
}

export interface NinjaBuildRecord {
  account: string;
  character: string;
  league: string;
  level: number;
  className: string;
  ascendancy: string;
  mainSkill: string;
  dps: number;
  ehp: number;
  life: number;
  es: number;
  moveSpeed: number;
  uniques: string[];
  keystones: string[];
  snapshotName: string;
  fetchedAt: string;
}

export interface NinjaSearchResultDecode {
  builds: NinjaBuildRecord[];
  totalCount?: number;
  hasNdic: boolean;
  dictionaryEntries: string[];
  warning?: string;
}

function normalizeOverview(raw: Record<string, unknown>): NinjaLeagueOverview | undefined {
  const nested =
    raw.overview && typeof raw.overview === "object" && !Array.isArray(raw.overview)
      ? (raw.overview as Record<string, unknown>)
      : undefined;
  const src = nested ?? raw;

  const total = typeof src.total === "number" && Number.isFinite(src.total) ? src.total : undefined;
  const hardcore = typeof src.hardcore === "boolean" ? src.hardcore : undefined;
  const frozen = typeof src.frozen === "boolean" ? src.frozen : undefined;
  const status = typeof src.status === "number" && Number.isFinite(src.status) ? src.status : undefined;
  const category = typeof src.category === "number" && Number.isFinite(src.category) ? src.category : undefined;
  const statistics = Array.isArray(src.statistics)
    ? src.statistics
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
        .map((s) => ({
          ...(typeof s.class === "string" ? { class: s.class } : {}),
          ...(typeof s.ascendancy === "string" ? { ascendancy: s.ascendancy } : {}),
          ...(typeof s.count === "number" && Number.isFinite(s.count) ? { count: s.count } : {}),
          ...(typeof s.percentage === "number" && Number.isFinite(s.percentage) ? { percentage: s.percentage } : {}),
          ...(typeof s.trend === "number" && Number.isFinite(s.trend) ? { trend: s.trend } : {}),
        }))
    : undefined;

  if (
    total === undefined &&
    hardcore === undefined &&
    frozen === undefined &&
    status === undefined &&
    category === undefined &&
    !statistics?.length
  ) {
    return undefined;
  }

  return {
    ...(total !== undefined ? { total } : {}),
    ...(hardcore !== undefined ? { hardcore } : {}),
    ...(frozen !== undefined ? { frozen } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(category !== undefined ? { category } : {}),
    ...(statistics?.length ? { statistics } : {}),
  };
}

/**
 * Parses a JSON `build-index-state` object into a normalized `NinjaBuildIndexState`.
 * Note: live `poe.ninja` `build-index-state` responses only expose ladder summary fields
 * (`leagueName`, `leagueUrl`, `total`, `status`, `category`, `hardcore`, `frozen`, `statistics`)
 * without `version`, `snapshotName`, or `timeMachineLabels`.
 */
export function parseNinjaBuildIndexStateJson(
  payload: unknown,
  opts: { fetchedAt?: string; source?: string } = {},
): NinjaBuildIndexState {
  const fetchedAt = opts.fetchedAt ?? new Date().toISOString();
  const source = opts.source ?? "poe.ninja/poe2/api/data/build-index-state";
  const root =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {};
  const rawList = Array.isArray(root.leagueBuilds) ? root.leagueBuilds : [];

  const leagueBuilds: NinjaLeagueBuildSummary[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const leagueName = typeof row.leagueName === "string" ? row.leagueName.trim() : "";
    if (!leagueName) continue;

    const leagueUrl =
      typeof row.leagueUrl === "string" && row.leagueUrl.trim()
        ? row.leagueUrl.trim()
        : normalizeLeagueKey(leagueName);
    const snapshotName =
      typeof row.snapshotName === "string" && row.snapshotName.trim()
        ? row.snapshotName.trim()
        : leagueUrl;
    const timeMachineLabels = Array.isArray(row.timeMachineLabels)
      ? row.timeMachineLabels.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : undefined;
    const version =
      typeof row.version === "string" && row.version.trim() ? row.version.trim() : undefined;
    const overview = normalizeOverview(row);

    leagueBuilds.push({
      leagueName,
      leagueUrl,
      snapshotName,
      ...(timeMachineLabels?.length ? { timeMachineLabels } : {}),
      ...(version ? { version } : {}),
      ...(overview ? { overview } : {}),
    });
  }

  return {
    leagueBuilds,
    fetchedAt,
    source,
  };
}

/**
 * Decodes a protobuf-encoded `build-index-state` payload into `NinjaBuildIndexState`.
 * Expected wire layout per LeagueBuild message (field 1 repeated):
 *   1: leagueName (string), 2: leagueUrl (string), 3: snapshotName (string),
 *   4: timeMachineLabels (repeated string), 5: version (string), 6: total (varint).
 */
export function parseNinjaBuildIndexStateProtobuf(
  buf: Uint8Array,
  opts: { fetchedAt?: string; source?: string } = {},
): NinjaBuildIndexState {
  const fetchedAt = opts.fetchedAt ?? new Date().toISOString();
  const source = opts.source ?? "poe.ninja/protobuf";
  const ndic = inspectNdicPayload(buf);
  const slice = buf.subarray(ndic.payloadOffset);
  if (slice.length === 0) {
    return {
      leagueBuilds: [],
      fetchedAt,
      source,
      ...(ndic.warning ? { warning: ndic.warning } : {}),
    };
  }

  const topFields = decodeProtobufFields(slice);
  const leagueBuilds: NinjaLeagueBuildSummary[] = [];

  for (const field of topFields) {
    if (field.fieldNumber !== 1 || field.wireType !== ProtobufWireType.LengthDelimited || !field.bytes) {
      continue;
    }
    const subFields = decodeProtobufFields(field.bytes);
    let leagueName = "";
    let leagueUrl = "";
    let snapshotName = "";
    const timeMachineLabels: string[] = [];
    let version: string | undefined;
    let total: number | undefined;

    for (const sf of subFields) {
      if (sf.fieldNumber === 1 && sf.bytes) leagueName = bytesToUtf8(sf.bytes).trim();
      else if (sf.fieldNumber === 2 && sf.bytes) leagueUrl = bytesToUtf8(sf.bytes).trim();
      else if (sf.fieldNumber === 3 && sf.bytes) snapshotName = bytesToUtf8(sf.bytes).trim();
      else if (sf.fieldNumber === 4 && sf.bytes) {
        const lbl = bytesToUtf8(sf.bytes).trim();
        if (lbl) timeMachineLabels.push(lbl);
      } else if (sf.fieldNumber === 5 && sf.bytes) {
        const v = bytesToUtf8(sf.bytes).trim();
        if (v) version = v;
      } else if (sf.fieldNumber === 6 && sf.varint !== undefined) {
        total = Number(sf.varint);
      }
    }

    if (!leagueName) continue;
    const resolvedUrl = leagueUrl || normalizeLeagueKey(leagueName);
    leagueBuilds.push({
      leagueName,
      leagueUrl: resolvedUrl,
      snapshotName: snapshotName || resolvedUrl,
      ...(timeMachineLabels.length ? { timeMachineLabels } : {}),
      ...(version ? { version } : {}),
      ...(total !== undefined ? { overview: { total } } : {}),
    });
  }

  return {
    leagueBuilds,
    fetchedAt,
    source,
    ...(ndic.warning ? { warning: ndic.warning } : {}),
  };
}

/**
 * Parses either a JSON object/string or a binary protobuf `Uint8Array` into `NinjaBuildIndexState`.
 */
export function parseNinjaBuildIndexStatePayload(
  raw: unknown | Uint8Array,
  opts: { fetchedAt?: string; source?: string } = {},
): NinjaBuildIndexState {
  if (raw instanceof Uint8Array) {
    const trimmed = bytesToUtf8(raw).trimStart();
    if (trimmed.startsWith("{")) {
      return parseNinjaBuildIndexStateJson(JSON.parse(trimmed), opts);
    }
    return parseNinjaBuildIndexStateProtobuf(raw, opts);
  }
  if (typeof raw === "string") {
    return parseNinjaBuildIndexStateJson(JSON.parse(raw), opts);
  }
  return parseNinjaBuildIndexStateJson(raw, opts);
}

const STRICT_UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

function isLikelyPrintableUtf8(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.byteLength; i++) {
    const b = bytes[i]!;
    if (b < 0x20 || b === 0x7f) return false;
  }
  try {
    STRICT_UTF8_DECODER.decode(bytes);
    return true;
  } catch {
    return false;
  }
}

function resolveProtoStringOrDict(
  field: ProtobufField,
  dict: readonly string[],
): string | undefined {
  if (field.wireType === ProtobufWireType.LengthDelimited && field.bytes) {
    return bytesToUtf8(field.bytes).trim();
  }
  if (field.wireType === ProtobufWireType.Varint && field.varint !== undefined) {
    const idx = Number(field.varint);
    if (Number.isSafeInteger(idx) && idx >= 0 && idx < dict.length) {
      return dict[idx];
    }
  }
  return undefined;
}

function resolveProtoStringOrDictList(
  field: ProtobufField,
  dict: readonly string[],
): string[] {
  if (field.wireType === ProtobufWireType.Varint) {
    const resolved = resolveProtoStringOrDict(field, dict);
    return resolved ? [resolved] : [];
  }
  if (field.wireType === ProtobufWireType.LengthDelimited && field.bytes) {
    const bytes = field.bytes;
    if (bytes.byteLength === 0) return [];

    // Decode packed repeated varints (wireType = 2) when referencing the dictionary table
    // and the raw bytes are not a printable UTF-8 string.
    if (dict.length > 0 && !isLikelyPrintableUtf8(bytes)) {
      const resolved: string[] = [];
      let pos = 0;
      let valid = true;
      try {
        while (pos < bytes.byteLength) {
          const v = readVarint(bytes, pos);
          pos = v.nextOffset;
          const idx = Number(v.value);
          if (!Number.isSafeInteger(idx) || idx < 0 || idx >= dict.length) {
            valid = false;
            break;
          }
          const entry = dict[idx]?.trim();
          if (entry) resolved.push(entry);
        }
      } catch {
        valid = false;
      }
      if (valid && pos === bytes.byteLength) {
        return resolved;
      }
    }

    const text = bytesToUtf8(bytes).trim();
    return text ? [text] : [];
  }
  return [];
}

/**
 * Decodes a protobuf `SearchResult` payload (with optional `NDIC` dictionary header).
 *
 * Canonical `SearchResult` wire layout:
 * - Top-level field 1 (varint): totalCount
 * - Top-level field 2 (repeated length-delimited): embedded `BuildRow` messages
 * - Top-level field 3 (repeated string): optional string dictionary table
 *
 * `BuildRow` fields:
 *   1: account, 2: character, 3: league, 4: level (varint),
 *   5: className, 6: ascendancy, 7: mainSkill,
 *   8: dps (varint/fixed32/fixed64), 9: ehp, 10: life, 11: es, 12: moveSpeed,
 *   13: uniques (repeated string or dict index), 14: keystones (repeated string or dict index),
 *   15: snapshotName.
 */
export function parseNinjaSearchResultProtobuf(
  buf: Uint8Array,
  opts: { league?: string; snapshotName?: string; fetchedAt?: string } = {},
): NinjaSearchResultDecode {
  const fetchedAt = opts.fetchedAt ?? new Date().toISOString();
  const ndic = inspectNdicPayload(buf);
  const payload = buf.subarray(ndic.payloadOffset);

  if (payload.length === 0) {
    return {
      builds: [],
      hasNdic: ndic.hasNdic,
      dictionaryEntries: ndic.dictionaryEntries,
      ...(ndic.warning ? { warning: ndic.warning } : {}),
    };
  }

  let topFields: ProtobufField[];
  try {
    topFields = decodeProtobufFields(payload);
  } catch (err) {
    return {
      builds: [],
      hasNdic: ndic.hasNdic,
      dictionaryEntries: ndic.dictionaryEntries,
      warning:
        ndic.warning ??
        `Unable to decode SearchResult protobuf payload (${err instanceof Error ? err.message : String(err)})`,
    };
  }

  // Merge NDIC dictionary entries with any top-level field-3 string dictionary
  const dict = [...ndic.dictionaryEntries];
  for (const f of topFields) {
    if (f.fieldNumber === 3 && f.wireType === ProtobufWireType.LengthDelimited && f.bytes) {
      dict.push(bytesToUtf8(f.bytes));
    }
  }

  let totalCount: number | undefined;
  const builds: NinjaBuildRecord[] = [];

  for (const f of topFields) {
    if (f.fieldNumber === 1 && f.varint !== undefined) {
      totalCount = Number(f.varint);
      continue;
    }
    if (f.fieldNumber !== 2 || f.wireType !== ProtobufWireType.LengthDelimited || !f.bytes) {
      continue;
    }

    let rowFields: ProtobufField[];
    try {
      rowFields = decodeProtobufFields(f.bytes);
    } catch {
      continue;
    }

    let account = "";
    let character = "";
    let league = opts.league ?? DEFAULT_POE2_LEAGUE;
    let level = 1;
    let className = "";
    let ascendancy = "";
    let mainSkill = "";
    let dps = 0;
    let ehp = 0;
    let life = 0;
    let es = 0;
    let moveSpeed = 0;
    const uniques: string[] = [];
    const keystones: string[] = [];
    let snapshotName = opts.snapshotName ?? "";

    for (const rf of rowFields) {
      switch (rf.fieldNumber) {
        case 1:
          account = resolveProtoStringOrDict(rf, dict) ?? account;
          break;
        case 2:
          character = resolveProtoStringOrDict(rf, dict) ?? character;
          break;
        case 3:
          league = resolveProtoStringOrDict(rf, dict) || league;
          break;
        case 4:
          level = asVarintNumber(rf) ?? level;
          break;
        case 5:
          className = resolveProtoStringOrDict(rf, dict) ?? className;
          break;
        case 6:
          ascendancy = resolveProtoStringOrDict(rf, dict) ?? ascendancy;
          break;
        case 7:
          mainSkill = resolveProtoStringOrDict(rf, dict) ?? mainSkill;
          break;
        case 8:
          dps = asVarintNumber(rf) ?? dps;
          break;
        case 9:
          ehp = asVarintNumber(rf) ?? ehp;
          break;
        case 10:
          life = asVarintNumber(rf) ?? life;
          break;
        case 11:
          es = asVarintNumber(rf) ?? es;
          break;
        case 12:
          moveSpeed = asVarintNumber(rf) ?? moveSpeed;
          break;
        case 13: {
          const values = resolveProtoStringOrDictList(rf, dict);
          for (const u of values) uniques.push(u);
          break;
        }
        case 14: {
          const values = resolveProtoStringOrDictList(rf, dict);
          for (const k of values) keystones.push(k);
          break;
        }
        case 15:
          snapshotName = resolveProtoStringOrDict(rf, dict) || snapshotName;
          break;
        default:
          break;
      }
    }

    if (!character && !account) continue;
    builds.push({
      account: account || character,
      character: character || account,
      league,
      level,
      className,
      ascendancy,
      mainSkill,
      dps,
      ehp,
      life,
      es,
      moveSpeed,
      uniques,
      keystones,
      snapshotName,
      fetchedAt,
    });
  }

  let warning = ndic.warning;
  if (ndic.hasNdic && builds.length === 0 && !warning) {
    warning = "Detected NDIC dictionary header on SearchResult payload, but no build rows could be decoded.";
  }

  return {
    builds,
    ...(totalCount !== undefined ? { totalCount } : {}),
    hasNdic: ndic.hasNdic,
    dictionaryEntries: dict,
    ...(warning ? { warning } : {}),
  };
}

/**
 * Fetches `poe.ninja`'s public `build-index-state` endpoint cleanly (no Cloudflare bypass).
 * Handles HTTP 403/404/network errors gracefully by returning an empty `leagueBuilds` list
 * with a structured `warning`.
 */
export async function fetchNinjaBuildIndexState(
  opts: { fetchImpl?: typeof fetch; userAgent?: string; url?: string } = {},
): Promise<NinjaBuildIndexState> {
  const doFetch = opts.fetchImpl ?? fetch;
  const url = opts.url ?? DEFAULT_BUILD_INDEX_URL;
  const fetchedAt = new Date().toISOString();

  let res: Response;
  try {
    res = await doFetch(url, {
      headers: buildHeaders(opts.userAgent, "application/json, application/x-protobuf"),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    return {
      leagueBuilds: [],
      fetchedAt,
      source: url,
      warning: `poe.ninja build-index-state request failed (${err instanceof Error ? err.message : String(err)})`,
    };
  }

  if (res.status === 403) {
    return {
      leagueBuilds: [],
      fetchedAt,
      source: url,
      warning: "poe.ninja build-index-state returned HTTP 403 (Cloudflare / access denied; no bypass attempted).",
    };
  }

  if (!res.ok) {
    return {
      leagueBuilds: [],
      fetchedAt,
      source: url,
      warning: `poe.ninja build-index-state returned HTTP ${res.status}.`,
    };
  }

  const contentType = (res.headers?.get?.("content-type") ?? "").toLowerCase();
  if (contentType.includes("protobuf") || contentType.includes("octet-stream")) {
    let buf: Uint8Array;
    try {
      buf = new Uint8Array(
        await readResponseBytesWithCap(
          res,
          DEFAULT_MAX_JSON_RESPONSE_BYTES,
          "poe.ninja build-index-state protobuf",
        ),
      );
    } catch (err) {
      return {
        leagueBuilds: [],
        fetchedAt,
        source: url,
        warning: `poe.ninja build-index-state protobuf read failed (${err instanceof Error ? err.message : String(err)})`,
      };
    }
    return parseNinjaBuildIndexStatePayload(buf, { fetchedAt, source: url });
  }

  try {
    const raw = await readResponseJsonWithCap<unknown>(
      res,
      DEFAULT_MAX_JSON_RESPONSE_BYTES,
      "poe.ninja build-index-state",
    );
    return parseNinjaBuildIndexStateJson(raw, { fetchedAt, source: url });
  } catch (err) {
    return {
      leagueBuilds: [],
      fetchedAt,
      source: url,
      warning: `poe.ninja build-index-state parse failed (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}

// ---------------------------------------------------------------------------
// NinjaBuildStore (Node 24 built-in node:sqlite, lazy open)
// ---------------------------------------------------------------------------

export type NinjaSearchPreset = "sleeper" | "dps" | "tanky" | "fast";

export interface NinjaBuildSearchFilter {
  league?: string;
  ascendancy?: string;
  mainSkill?: string;
  includeUniques?: string[];
  excludeTerms?: string[];
  minDps?: number;
  minEhp?: number;
  minLevel?: number;
  preset?: NinjaSearchPreset;
  limit?: number;
}

export interface NinjaFacetSummary {
  name: string;
  count: number;
  lv90Count: number;
  lv90ToAllRatio: number;
  share: number;
}

export interface NinjaBuildFacetBreakdown {
  total: number;
  lv90Count: number;
  lv90ToAllRatio: number;
  ascendancies: NinjaFacetSummary[];
  skills: NinjaFacetSummary[];
}

export interface NinjaBuildStoreStats {
  count: number;
  leagues: string[];
  leagueCounts: Record<string, number>;
  lv90Count: number;
  lv90ToAllRatio: number;
  ascendancyFacets: NinjaFacetSummary[];
  skillFacets: NinjaFacetSummary[];
  updatedAt: string | null;
  dbPath: string;
}

/** Resolves the builds SQLite database path (`explicit` -> `EXILE_MCP_BUILDS_DB` -> `~/.cache/exile-mcp/builds.sqlite`). */
export function resolveBuildsDbPath(dbPath?: string): string {
  const explicit = dbPath?.trim();
  if (explicit) return resolve(explicit);

  const envPath = process.env.EXILE_MCP_BUILDS_DB?.trim();
  if (envPath) return resolve(envPath);

  return join(homedir(), ".cache", "exile-mcp", "builds.sqlite");
}

function parseInlineNegations(
  raw: string | undefined,
  excludes: string[],
): string | undefined {
  if (!raw) return undefined;
  const keep: string[] = [];
  for (const token of raw.trim().split(/\s+/)) {
    if (!token) continue;
    if (token.startsWith("!") && token.length > 1) {
      excludes.push(token.slice(1).toLowerCase());
    } else {
      keep.push(token);
    }
  }
  const joined = keep.join(" ").trim();
  return joined || undefined;
}

function safeJsonArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

interface RawBuildRow {
  account: string;
  character: string;
  league: string;
  level: number;
  class_name: string;
  ascendancy: string;
  main_skill: string;
  dps: number;
  ehp: number;
  life: number;
  es: number;
  move_speed: number;
  uniques_json: string;
  keystones_json: string;
  snapshot_name: string;
  fetched_at: string;
}

function rowToRecord(row: RawBuildRow): NinjaBuildRecord {
  return {
    account: String(row.account),
    character: String(row.character),
    league: String(row.league),
    level: Number(row.level),
    className: String(row.class_name),
    ascendancy: String(row.ascendancy),
    mainSkill: String(row.main_skill),
    dps: Number(row.dps),
    ehp: Number(row.ehp),
    life: Number(row.life),
    es: Number(row.es),
    moveSpeed: Number(row.move_speed),
    uniques: safeJsonArray(String(row.uniques_json)),
    keystones: safeJsonArray(String(row.keystones_json)),
    snapshotName: String(row.snapshot_name),
    fetchedAt: String(row.fetched_at),
  };
}

/**
 * Local SQLite store (`node:sqlite` `DatabaseSync`, lazily opened) for indexed `poe.ninja` builds.
 */
export class NinjaBuildStore {
  readonly dbPath: string;
  private db: DatabaseSync | null = null;

  constructor(dbPathOrOpts?: string | { dbPath?: string }) {
    const raw = typeof dbPathOrOpts === "string" ? dbPathOrOpts : dbPathOrOpts?.dbPath;
    this.dbPath = resolveBuildsDbPath(raw);
  }

  private ensureDb(): DatabaseSync {
    if (this.db) return this.db;
    mkdirSync(dirname(this.dbPath), { recursive: true });
    const db = new DatabaseSync(this.dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS builds (
        account TEXT NOT NULL,
        character TEXT NOT NULL,
        league TEXT NOT NULL,
        level INTEGER NOT NULL,
        class_name TEXT NOT NULL,
        ascendancy TEXT NOT NULL,
        main_skill TEXT NOT NULL,
        dps REAL NOT NULL,
        ehp REAL NOT NULL,
        life REAL NOT NULL,
        es REAL NOT NULL,
        move_speed REAL NOT NULL,
        uniques_json TEXT NOT NULL,
        keystones_json TEXT NOT NULL,
        snapshot_name TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        PRIMARY KEY (league, account, character)
      );
      DROP INDEX IF EXISTS idx_builds_league;
      CREATE INDEX IF NOT EXISTS idx_builds_ascendancy ON builds(ascendancy);
      CREATE INDEX IF NOT EXISTS idx_builds_skill ON builds(main_skill);
      CREATE INDEX IF NOT EXISTS idx_builds_dps ON builds(dps DESC);
      CREATE INDEX IF NOT EXISTS idx_builds_ehp ON builds(ehp DESC);
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    this.db = db;
    return db;
  }

  /**
   * Checkpoints the WAL file and switches journal mode to DELETE so exported/gzipped
   * SQLite snapshots never depend on `-wal` or `-shm` sidecar files.
   */
  prepareForExport(): void {
    if (!this.db && !existsSync(this.dbPath)) return;
    const db = this.ensureDb();
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // safe no-op if WAL checkpoint is unavailable
    }
    try {
      db.exec("PRAGMA journal_mode = DELETE;");
    } catch {
      // safe no-op if journal mode switch is unavailable
    }
  }

  close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore close errors
      }
      this.db = null;
    }
  }

  setMeta(key: string, value: string): void {
    const db = this.ensureDb();
    db.prepare(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(key, value);
  }

  getMeta(key: string): string | null {
    if (!this.db && !existsSync(this.dbPath)) return null;
    const db = this.ensureDb();
    const row = db.prepare("SELECT value FROM meta WHERE key = ? LIMIT 1").get(key) as
      | { value?: string }
      | undefined;
    return row?.value != null ? String(row.value) : null;
  }

  upsertBuilds(records: readonly NinjaBuildRecord[]): { upserted: number } {
    const db = this.ensureDb();
    const nowIso = new Date().toISOString();
    if (records.length === 0) {
      this.setMeta("updatedAt", nowIso);
      return { upserted: 0 };
    }

    const stmt = db.prepare(`
      INSERT INTO builds (
        account, character, league, level, class_name, ascendancy, main_skill,
        dps, ehp, life, es, move_speed, uniques_json, keystones_json, snapshot_name, fetched_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(league, account, character) DO UPDATE SET
        level = excluded.level,
        class_name = excluded.class_name,
        ascendancy = excluded.ascendancy,
        main_skill = excluded.main_skill,
        dps = excluded.dps,
        ehp = excluded.ehp,
        life = excluded.life,
        es = excluded.es,
        move_speed = excluded.move_speed,
        uniques_json = excluded.uniques_json,
        keystones_json = excluded.keystones_json,
        snapshot_name = excluded.snapshot_name,
        fetched_at = excluded.fetched_at
    `);

    let upserted = 0;
    db.exec("BEGIN IMMEDIATE;");
    try {
      for (const r of records) {
        const charName = r.character.trim();
        const acctName = r.account.trim() || charName;
        const league = r.league.trim() || DEFAULT_POE2_LEAGUE;
        if (!charName) continue;

        stmt.run(
          acctName,
          charName,
          league,
          Math.max(1, Math.trunc(r.level || 1)),
          r.className ?? "",
          r.ascendancy ?? "",
          r.mainSkill ?? "",
          Number.isFinite(r.dps) ? r.dps : 0,
          Number.isFinite(r.ehp) ? r.ehp : 0,
          Number.isFinite(r.life) ? r.life : 0,
          Number.isFinite(r.es) ? r.es : 0,
          Number.isFinite(r.moveSpeed) ? r.moveSpeed : 0,
          JSON.stringify(Array.isArray(r.uniques) ? r.uniques : []),
          JSON.stringify(Array.isArray(r.keystones) ? r.keystones : []),
          r.snapshotName ?? "",
          r.fetchedAt || nowIso,
        );
        upserted++;
      }
      db.prepare(
        "INSERT INTO meta (key, value) VALUES ('updatedAt', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      ).run(nowIso);
      db.exec("COMMIT;");
    } catch (err) {
      try {
        db.exec("ROLLBACK;");
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    return { upserted };
  }

  searchBuilds(filter: NinjaBuildSearchFilter = {}): NinjaBuildRecord[] {
    if (!this.db && !existsSync(this.dbPath)) {
      return [];
    }
    const db = this.ensureDb();

    const excludes: string[] = [];
    for (const term of filter.excludeTerms ?? []) {
      const clean = term.trim().replace(/^!/, "").toLowerCase();
      if (clean) excludes.push(clean);
    }

    const requiredUniques: string[] = [];
    for (const u of filter.includeUniques ?? []) {
      const trimmed = u.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("!") && trimmed.length > 1) {
        excludes.push(trimmed.slice(1).toLowerCase());
      } else {
        requiredUniques.push(trimmed.toLowerCase());
      }
    }

    const ascQuery = parseInlineNegations(filter.ascendancy, excludes)?.toLowerCase();
    const skillQuery = parseInlineNegations(filter.mainSkill, excludes)?.toLowerCase();
    const leagueQuery = filter.league?.trim().toLowerCase();
    const limit = Math.max(1, Math.min(500, Math.trunc(filter.limit ?? 50)));

    const scopeWhere: string[] = [];
    const scopeParams: Array<string | number> = [];

    if (leagueQuery) {
      const targetSlug = normalizeLeagueKey(leagueQuery);
      const leagueRows = db.prepare("SELECT DISTINCT league FROM builds").all() as Array<{
        league: string;
      }>;
      const matchedLeagues = leagueRows
        .map((r) => String(r.league))
        .filter(
          (name) =>
            name.toLowerCase() === leagueQuery ||
            (targetSlug.length > 0 && normalizeLeagueKey(name) === targetSlug),
        );
      if (matchedLeagues.length === 0) {
        return [];
      }
      if (matchedLeagues.length === 1) {
        scopeWhere.push("league = ?");
        scopeParams.push(matchedLeagues[0]!);
      } else {
        scopeWhere.push(`league IN (${matchedLeagues.map(() => "?").join(", ")})`);
        scopeParams.push(...matchedLeagues);
      }
    }
    if (filter.minDps != null && Number.isFinite(filter.minDps)) {
      scopeWhere.push("dps >= ?");
      scopeParams.push(filter.minDps);
    }
    if (filter.minEhp != null && Number.isFinite(filter.minEhp)) {
      scopeWhere.push("ehp >= ?");
      scopeParams.push(filter.minEhp);
    }
    if (filter.minLevel != null && Number.isFinite(filter.minLevel)) {
      scopeWhere.push("level >= ?");
      scopeParams.push(filter.minLevel);
    }

    const scopeWhereClause = scopeWhere.length > 0 ? `WHERE ${scopeWhere.join(" AND ")}` : "";
    const where = [...scopeWhere];
    const params = [...scopeParams];

    if (ascQuery) {
      where.push("INSTR(LOWER(ascendancy || ' ' || class_name), ?) > 0");
      params.push(ascQuery);
    }
    if (skillQuery) {
      where.push("INSTR(LOWER(main_skill), ?) > 0");
      params.push(skillQuery);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const preset = filter.preset ?? "dps";
    const matchesPostFilters = (rec: NinjaBuildRecord): boolean => {
      if (requiredUniques.length > 0) {
        const uniqueHay = rec.uniques.map((u) => u.toLowerCase());
        for (const req of requiredUniques) {
          if (!uniqueHay.some((u) => u.includes(req))) return false;
        }
      }
      if (excludes.length > 0) {
        const fullHay = [
          rec.account,
          rec.character,
          rec.className,
          rec.ascendancy,
          rec.mainSkill,
          ...rec.uniques,
          ...rec.keystones,
        ]
          .join(" \n ")
          .toLowerCase();
        for (const ex of excludes) {
          if (fullHay.includes(ex)) return false;
        }
      }
      return true;
    };

    if (preset === "sleeper") {
      // Compute (ascendancy, mainSkill) popularity across the league/scope before filtering
      // so the "sleeper" preset accurately penalizes saturated meta archetypes.
      const comboCounts = new Map<string, number>();
      const comboRows = db
        .prepare(
          `SELECT LOWER(ascendancy) AS asc_key, LOWER(main_skill) AS skill_key, COUNT(*) AS cnt
           FROM builds ${scopeWhereClause}
           GROUP BY asc_key, skill_key`,
        )
        .all(...scopeParams) as Array<{ asc_key: string; skill_key: string; cnt: number }>;
      for (const r of comboRows) {
        comboCounts.set(`${String(r.asc_key)}::${String(r.skill_key)}`, Number(r.cnt));
      }

      const rows = db
        .prepare(
          `SELECT account, character, league, level, class_name, ascendancy, main_skill,
                  dps, ehp, life, es, move_speed, uniques_json, keystones_json, snapshot_name, fetched_at
           FROM builds ${whereClause}`,
        )
        .all(...params) as unknown as RawBuildRow[];

      const matched: NinjaBuildRecord[] = [];
      let maxDps = 1;
      let maxEhp = 1;
      let maxMs = 1;
      for (const row of rows) {
        const rec = rowToRecord(row);
        if (!matchesPostFilters(rec)) continue;
        matched.push(rec);
        if (rec.dps > maxDps) maxDps = rec.dps;
        if (rec.ehp > maxEhp) maxEhp = rec.ehp;
        if (rec.moveSpeed > maxMs) maxMs = rec.moveSpeed;
      }

      const sleeperScore = (r: NinjaBuildRecord): number => {
        const key = `${r.ascendancy.toLowerCase()}::${r.mainSkill.toLowerCase()}`;
        const popularity = comboCounts.get(key) ?? 1;
        const normDps = r.dps / maxDps;
        const normEhp = r.ehp / maxEhp;
        const normMs = r.moveSpeed / maxMs;
        // Balanced power + survivability + speed score, boosted for low-popularity combos
        const power = 0.5 * normDps + 0.3 * normEhp + 0.2 * normMs;
        return power / Math.sqrt(popularity);
      };

      matched.sort((a, b) => sleeperScore(b) - sleeperScore(a) || b.dps - a.dps);
      return matched.slice(0, limit);
    }

    let orderBySql: string;
    if (preset === "tanky") {
      orderBySql = "ORDER BY ehp DESC, (life + es) DESC, dps DESC, level DESC";
    } else if (preset === "fast") {
      orderBySql = "ORDER BY move_speed DESC, dps DESC, ehp DESC, level DESC";
    } else {
      orderBySql = "ORDER BY dps DESC, ehp DESC, level DESC";
    }

    const hasPostFilters = requiredUniques.length > 0 || excludes.length > 0;
    const limitSql = hasPostFilters ? "" : " LIMIT ?";
    const queryParams = hasPostFilters ? params : [...params, limit];
    const stmt = db.prepare(
      `SELECT account, character, league, level, class_name, ascendancy, main_skill,
              dps, ehp, life, es, move_speed, uniques_json, keystones_json, snapshot_name, fetched_at
       FROM builds ${whereClause} ${orderBySql}${limitSql}`,
    );

    if (!hasPostFilters) {
      const rows = stmt.all(...queryParams) as unknown as RawBuildRow[];
      return rows.map(rowToRecord);
    }

    const matched: NinjaBuildRecord[] = [];
    for (const row of stmt.iterate(...queryParams) as Iterable<RawBuildRow>) {
      const rec = rowToRecord(row);
      if (!matchesPostFilters(rec)) continue;
      matched.push(rec);
      if (matched.length >= limit) break;
    }
    return matched;
  }

  private queryFacetBreakdown(
    db: DatabaseSync,
    whereClause: string,
    params: readonly (string | number)[],
    limit: number,
  ): NinjaBuildFacetBreakdown {
    const round4 = (n: number) => Math.round(n * 10000) / 10000;
    const totalRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt,
                SUM(CASE WHEN level >= 90 THEN 1 ELSE 0 END) AS lv90_cnt
         FROM builds ${whereClause}`,
      )
      .get(...params) as { cnt?: number; lv90_cnt?: number | null } | undefined;

    const total = Number(totalRow?.cnt ?? 0);
    const lv90Count = Number(totalRow?.lv90_cnt ?? 0);
    const lv90ToAllRatio = total > 0 ? round4(lv90Count / total) : 0;

    const runFacet = (column: "ascendancy" | "main_skill"): NinjaFacetSummary[] => {
      const facetWhere = whereClause
        ? `${whereClause} AND TRIM(${column}) != ''`
        : `WHERE TRIM(${column}) != ''`;
      const rows = db
        .prepare(
          `SELECT ${column} AS name,
                  COUNT(*) AS cnt,
                  SUM(CASE WHEN level >= 90 THEN 1 ELSE 0 END) AS lv90_cnt
           FROM builds ${facetWhere}
           GROUP BY ${column}
           ORDER BY cnt DESC, name ASC
           LIMIT ?`,
        )
        .all(...params, limit) as Array<{ name: string; cnt: number; lv90_cnt: number | null }>;

      return rows.map((r) => {
        const cnt = Number(r.cnt);
        const lv90 = Number(r.lv90_cnt ?? 0);
        return {
          name: String(r.name),
          count: cnt,
          lv90Count: lv90,
          lv90ToAllRatio: cnt > 0 ? round4(lv90 / cnt) : 0,
          share: total > 0 ? round4(cnt / total) : 0,
        };
      });
    };

    return {
      total,
      lv90Count,
      lv90ToAllRatio,
      ascendancies: total > 0 ? runFacet("ascendancy") : [],
      skills: total > 0 ? runFacet("main_skill") : [],
    };
  }

  getFacetSummary(opts: { league?: string; limit?: number } = {}): NinjaBuildFacetBreakdown {
    if (!this.db && !existsSync(this.dbPath)) {
      return { total: 0, lv90Count: 0, lv90ToAllRatio: 0, ascendancies: [], skills: [] };
    }
    const db = this.ensureDb();
    const limit = Math.max(1, Math.min(200, Math.trunc(opts.limit ?? 50)));
    const leagueQuery = opts.league?.trim().toLowerCase();
    if (!leagueQuery) {
      return this.queryFacetBreakdown(db, "", [], limit);
    }

    const targetSlug = normalizeLeagueKey(leagueQuery);
    const leagueRows = db.prepare("SELECT DISTINCT league FROM builds").all() as Array<{
      league: string;
    }>;
    const matchedLeagues = leagueRows
      .map((r) => String(r.league))
      .filter(
        (name) =>
          name.toLowerCase() === leagueQuery ||
          (targetSlug.length > 0 && normalizeLeagueKey(name) === targetSlug),
      );
    if (matchedLeagues.length === 0) {
      return { total: 0, lv90Count: 0, lv90ToAllRatio: 0, ascendancies: [], skills: [] };
    }
    if (matchedLeagues.length === 1) {
      return this.queryFacetBreakdown(db, "WHERE league = ?", [matchedLeagues[0]!], limit);
    }
    return this.queryFacetBreakdown(
      db,
      `WHERE league IN (${matchedLeagues.map(() => "?").join(", ")})`,
      matchedLeagues,
      limit,
    );
  }

  getStats(): NinjaBuildStoreStats {
    if (!this.db && !existsSync(this.dbPath)) {
      return {
        count: 0,
        leagues: [],
        leagueCounts: {},
        lv90Count: 0,
        lv90ToAllRatio: 0,
        ascendancyFacets: [],
        skillFacets: [],
        updatedAt: null,
        dbPath: this.dbPath,
      };
    }

    const db = this.ensureDb();
    const facets = this.queryFacetBreakdown(db, "", [], 50);
    const leagueRows = db
      .prepare("SELECT league, COUNT(*) AS cnt FROM builds GROUP BY league ORDER BY league ASC")
      .all() as Array<{ league: string; cnt: number }>;

    const leagues: string[] = [];
    const leagueCounts: Record<string, number> = {};
    for (const r of leagueRows) {
      const name = String(r.league);
      leagues.push(name);
      leagueCounts[name] = Number(r.cnt);
    }

    return {
      count: facets.total,
      leagues,
      leagueCounts,
      lv90Count: facets.lv90Count,
      lv90ToAllRatio: facets.lv90ToAllRatio,
      ascendancyFacets: facets.ascendancies,
      skillFacets: facets.skills,
      updatedAt: this.getMeta("updatedAt"),
      dbPath: this.dbPath,
    };
  }
}

// ---------------------------------------------------------------------------
// Rolling GitHub Release Sync (ETag conditional caching + atomic .tmp -> rename)
// ---------------------------------------------------------------------------

export interface SyncNinjaBuildsResult {
  status: "updated" | "not_modified" | "unavailable";
  updated: boolean;
  outPath: string;
  etagPath: string;
  etag?: string;
  sourceUrl?: string;
  bytes?: number;
  error?: string;
}

/** Source label reported for the local build-index SQLite snapshot. */
export const NINJA_BUILDS_SOURCE = "local_build_index";
/** Age after which the local build-index snapshot is flagged stale. */
export const NINJA_BUILDS_STALE_AFTER_HOURS = 24;

/**
 * Provenance stamp for `poe2_ninja_builds`: the local SQLite snapshot is built from
 * poe.ninja's undocumented build-index-state via the rolling GitHub release, so report
 * its source, age and staleness (plus any failed sync attempt) instead of implying live data.
 */
export function describeNinjaBuildsSource(
  stats: Pick<NinjaBuildStoreStats, "count" | "updatedAt">,
  syncResult?: Pick<SyncNinjaBuildsResult, "status" | "error">,
  nowMs = Date.now(),
): SourceStamp {
  const fetchedMs = parseFetchedAtMs(stats.updatedAt);
  const ageMs = fetchedMs === null ? null : Math.max(0, nowMs - fetchedMs);
  const staleByAge = ageMs === null || ageMs > NINJA_BUILDS_STALE_AFTER_HOURS * 3_600_000;
  const noRows = stats.count <= 0;
  const syncFailed = syncResult?.status === "unavailable";
  const stale = staleByAge || noRows;
  const notes: string[] = [];
  if (syncFailed) {
    notes.push(
      `build-index release sync failed (${syncResult?.error ?? "unavailable"}); serving the local builds.sqlite snapshot.`,
    );
  }
  if (noRows) {
    notes.push(
      "Local builds.sqlite has no indexed builds yet; run poe2_ninja_builds with sync=true to download the build-index release.",
    );
  } else if (staleByAge) {
    notes.push(
      fetchedMs === null
        ? "Local builds.sqlite has no recorded sync time; build rows may be out of date."
        : `Local builds.sqlite snapshot is ${formatDataAge(ageMs ?? 0)} old (threshold ${NINJA_BUILDS_STALE_AFTER_HOURS}h); run sync=true to refresh from the build-index release.`,
    );
  }
  return makeSourceStamp({
    source: NINJA_BUILDS_SOURCE,
    fetchedAt: fetchedMs,
    nowMs,
    stale,
    degraded: stale || syncFailed,
    degradedNote: notes.join(" ") || undefined,
  });
}

function readCachedEtag(etagPath: string): string | undefined {
  if (!existsSync(etagPath)) return undefined;
  try {
    const raw = readFileSync(etagPath, "utf8").trim();
    if (!raw) return undefined;
    if (raw.startsWith("{")) {
      const parsed = JSON.parse(raw) as { etag?: unknown };
      return typeof parsed.etag === "string" && parsed.etag.trim() ? parsed.etag.trim() : undefined;
    }
    return raw;
  } catch {
    return undefined;
  }
}

function removeSqliteSidecars(dbPath: string): void {
  for (const suffix of ["-wal", "-shm"]) {
    try {
      unlinkSync(`${dbPath}${suffix}`);
    } catch {
      // ignore missing sidecar or unlink error
    }
  }
}

function writeAtomicFile(
  targetPath: string,
  data: Uint8Array | string,
  beforeRename?: () => void,
): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmpPath = makeTempPath(targetPath);
  try {
    writeFileSync(tmpPath, data);
    beforeRename?.();
    renameSyncWithRetry(tmpPath, targetPath);
  } catch (err) {
    safeUnlinkSync(tmpPath);
    throw err;
  }
}

export function gunzipReleaseBytes(
  rawBytes: Uint8Array,
  maxOutputLength = MAX_RELEASE_UNCOMPRESSED_BYTES,
): Uint8Array {
  return new Uint8Array(gunzipSync(rawBytes, { maxOutputLength }));
}

function isGzipPayload(bytes: Uint8Array, url: string): boolean {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return true;
  return url.toLowerCase().endsWith(".gz");
}

/**
 * Downloads the rolling `build-index` GitHub Release asset (`builds.sqlite.gz` or `builds.sqlite`)
 * using `If-None-Match` ETag caching and atomic `.tmp` -> rename replacement.
 */
export async function syncNinjaBuildsFromRelease(
  opts: {
    repo?: string;
    releaseTag?: string;
    outPath?: string;
    etagPath?: string;
    fetchImpl?: typeof fetch;
    userAgent?: string;
  } = {},
): Promise<SyncNinjaBuildsResult> {
  const repo = opts.repo?.trim() || DEFAULT_GITHUB_REPO;
  const releaseTag = opts.releaseTag?.trim() || DEFAULT_RELEASE_TAG;
  const outPath = resolveBuildsDbPath(opts.outPath);
  const etagPath = opts.etagPath?.trim() ? resolve(opts.etagPath) : `${outPath}.etag`;
  const doFetch = opts.fetchImpl ?? fetch;

  const cachedEtag = readCachedEtag(etagPath);
  const candidateUrls = [
    `https://github.com/${repo}/releases/download/${releaseTag}/builds.sqlite.gz`,
    `https://github.com/${repo}/releases/download/${releaseTag}/builds.sqlite`,
  ];

  let lastError = "No release asset available";

  for (const url of candidateUrls) {
    const headers: Record<string, string> = {
      ...buildHeaders(opts.userAgent, "application/octet-stream"),
      ...(cachedEtag ? { "if-none-match": cachedEtag } : {}),
    };

    let res: Response;
    try {
      res = await doFetch(url, {
        headers,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      continue;
    }

    if (res.status === 304) {
      return {
        status: "not_modified",
        updated: false,
        outPath,
        etagPath,
        ...(cachedEtag ? { etag: cachedEtag } : {}),
        sourceUrl: url,
      };
    }

    if (res.status === 404) {
      lastError = `HTTP 404 for ${url}`;
      continue;
    }

    if (!res.ok) {
      lastError = `HTTP ${res.status} for ${url}`;
      continue;
    }

    let rawBytes: Uint8Array;
    try {
      rawBytes = new Uint8Array(
        await readResponseBytesWithCap(
          res,
          MAX_RELEASE_DOWNLOAD_BYTES,
          "Release asset",
        ),
      );
    } catch (err) {
      return {
        status: "unavailable",
        updated: false,
        outPath,
        etagPath,
        sourceUrl: url,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    let sqliteBytes: Uint8Array;
    try {
      sqliteBytes = isGzipPayload(rawBytes, url)
        ? gunzipReleaseBytes(rawBytes, MAX_RELEASE_UNCOMPRESSED_BYTES)
        : rawBytes;
    } catch (err) {
      return {
        status: "unavailable",
        updated: false,
        outPath,
        etagPath,
        sourceUrl: url,
        error: `Failed to decompress release asset (${err instanceof Error ? err.message : String(err)})`,
      };
    }

    writeAtomicFile(outPath, sqliteBytes, () => removeSqliteSidecars(outPath));

    const responseEtag = res.headers?.get?.("etag")?.trim();
    if (responseEtag) {
      writeAtomicFile(etagPath, `${responseEtag}\n`);
    }

    return {
      status: "updated",
      updated: true,
      outPath,
      etagPath,
      ...(responseEtag ? { etag: responseEtag } : {}),
      sourceUrl: url,
      bytes: sqliteBytes.byteLength,
    };
  }

  return {
    status: "unavailable",
    updated: false,
    outPath,
    etagPath,
    error: lastError,
  };
}
