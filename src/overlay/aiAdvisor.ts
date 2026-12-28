import { createHash } from "node:crypto";
import { lruGet, lruSet, readResponseTextWithCap } from "../net/httpLimits.js";

export type AiVerdictAction = "KEEP" | "SELL" | "CRAFT" | "RUN" | "REROLL" | "VAAL" | "VENDOR";
export type AiConfidence = "low" | "medium" | "high";
export type AiProviderName = "sampling" | "ollama" | "openai" | "anthropic";
export type AiTriggerPolicy = "auto_high_value" | "manual" | "auto_all";

export interface AiVerdict {
  action: AiVerdictAction;
  confidence: AiConfidence;
  headline: string;
  reasoning: string;
  nextStep?: string;
  estValueNote?: string;
  provider: AiProviderName;
  model: string;
  cached: boolean;
  generatedAt: string;
}

export interface AiContextPacket {
  item: {
    name: string;
    base: string;
    cls: string | null;
    rarity: string;
    ilvl: number;
    quality: number;
    sockets: number;
    corrupted?: boolean;
    fractured?: boolean;
    mods: string[];
  };
  pricing: {
    minEx: number | null;
    maxEx: number | null;
    minDiv: number | null;
    maxDiv: number | null;
    minChaos: number | null;
    maxChaos: number | null;
    band: string | null;
    source: string;
    priceStatus?: string;
  };
  craft?: {
    openP: number;
    openS: number;
    action?: string;
    hitPct?: number;
    evEx?: number;
  };
  build?: {
    name: string;
    slot: string | null;
    dpsPct: number | null;
    ehpPct: number | null;
  };
  map?: {
    tier: number;
    verdict: string;
    revives: number;
    topDangers: string[];
  };
  session?: {
    zone: string | null;
    areaLevel: number | null;
    mapTimerSec: number | null;
    deathsPerMap: number;
    divPerHour: number | null;
    liquidDiv: number | null;
  };
}

export interface AiAdvisorInspectLike {
  item: {
    name: string;
    baseType: string;
    itemClass: string | null;
    rarity: string;
    ilvl: number;
    quality: number;
    sockets: number;
    corrupted?: boolean;
    fractured?: boolean;
    explicits: string[];
    desecrated?: string[];
  };
  slots?: {
    openPrefixes: number;
    openSuffixes: number;
  };
  price: {
    estimatedMinEx: number | null;
    estimatedMaxEx: number | null;
    estimatedMinDiv: number | null;
    estimatedMaxDiv: number | null;
    estimatedMinChaos?: number | null;
    estimatedMaxChaos?: number | null;
    tierBand: string | null;
    pricingMethod: string;
    priceStatus?: string;
  };
  liveComps?: {
    estimatedMinEx: number | null;
    estimatedMaxEx: number | null;
    estimatedMinDiv: number | null;
    estimatedMaxDiv: number | null;
    estimatedMinChaos?: number | null;
    estimatedMaxChaos?: number | null;
    tierBand: string | null;
    pricingMethod: string;
    priceStatus?: string;
  } | null;
  midcraft?: {
    recommended_action: string;
    next_step_hit_prob?: number;
    expected_remaining_exalted?: number;
  } | null;
  pobCompare?: {
    buildName: string;
    slot: string | null;
    dps?: { pct: number | null };
    ehp?: { pct: number | null };
  } | null;
  mapClear?: {
    tier: number;
    verdict: string;
    revives_available: number;
    dangers: Array<{ severity: string; mod: string }>;
  } | null;
}

export interface AiAdvisorSessionLike {
  currentZone?: string | null;
  areaLevel?: number | null;
  mapTimerSec?: number | null;
  deathsPerMap?: number;
  divPerHour?: number | null;
  liquidDiv?: number | null;
}

export interface AiAdvisorConfig {
  enabled: boolean;
  triggerPolicy: AiTriggerPolicy;
  preferredProvider: "auto" | AiProviderName;
  ollamaUrl: string;
  ollamaModel: string;
  openAiUrl?: string;
  openAiModel: string;
  openAiApiKey?: string;
  anthropicUrl: string;
  anthropicModel: string;
  anthropicApiKey?: string;
  timeoutMs: number;
}

export interface PublicAiAdvisorConfig {
  enabled: boolean;
  triggerPolicy: AiTriggerPolicy;
  preferredProvider: "auto" | AiProviderName;
  ollamaUrl: string;
  ollamaModel: string;
  openAiUrl: string | null;
  openAiModel: string;
  hasOpenAiKey: boolean;
  anthropicModel: string;
  hasAnthropicKey: boolean;
  hasSamplingBridge: boolean;
  timeoutMs: number;
}

export type McpSamplingBridgeFn = (prompt: {
  systemPrompt: string;
  userMessage: string;
  maxTokens: number;
}) => Promise<string | null>;

export interface AiAdvisorOptions {
  config?: Partial<AiAdvisorConfig>;
  samplingBridge?: McpSamplingBridgeFn;
  fetchImpl?: typeof fetch;
  nowImpl?: () => number;
  cacheTtlMs?: number;
  maxCacheEntries?: number;
}

const VALID_ACTIONS = new Set<AiVerdictAction>([
  "KEEP",
  "SELL",
  "CRAFT",
  "RUN",
  "REROLL",
  "VAAL",
  "VENDOR",
]);
const VALID_CONFIDENCES = new Set<AiConfidence>(["low", "medium", "high"]);

const DEFAULT_CACHE_TTL_MS = 10 * 60_000; // 10 minutes
const DEFAULT_MAX_CACHE_ENTRIES = 256;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_AI_RESPONSE_BYTES = 256 * 1024;

export const AI_ADVISOR_SYSTEM_PROMPT = [
  "You are a concise Path of Exile 2 item and endgame advisor.",
  "Respond with STRICT JSON only — no prose, no markdown fences.",
  'Schema: {"action":"KEEP|SELL|CRAFT|RUN|REROLL|VAAL|VENDOR","confidence":"low|medium|high","headline":"<=72 chars","reasoning":"<=180 chars","nextStep":"optional <=100 chars","estValueNote":"optional <=60 chars"}.',
  "Base your verdict solely on the supplied compact JSON packet (never invent mods or prices).",
  "Use natural lowercase player currency units only: 'div', 'ex', 'chaos', '1 divine'.",
].join(" ");

interface CacheEntry {
  expiresAtMs: number;
  verdict: AiVerdict;
}

function clampText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function roundNum(val: number | null | undefined): number | null {
  if (typeof val !== "number" || !Number.isFinite(val)) return null;
  return Math.round(val * 100) / 100;
}

/**
 * Builds a compact ~250–350 token JSON context packet.
 * Strictly summarizes item, pricing, craft, build swap, map-clear, and session data — never raw PoB XML.
 */
export function buildAiContextPacket(
  inspection: AiAdvisorInspectLike,
  session?: AiAdvisorSessionLike | null,
): AiContextPacket {
  const activePrice = inspection.liveComps || inspection.price;
  const mods = [
    ...(inspection.item.explicits ?? []),
    ...(inspection.item.desecrated ?? []),
  ]
    .map((m) => m.replace(/\s+/g, " ").trim().slice(0, 96))
    .filter(Boolean)
    .slice(0, 8);

  const packet: AiContextPacket = {
    item: {
      name: (inspection.item.name || inspection.item.baseType || "Unknown").slice(0, 64),
      base: (inspection.item.baseType || "").slice(0, 48),
      cls: inspection.item.itemClass ? inspection.item.itemClass.slice(0, 32) : null,
      rarity: inspection.item.rarity,
      ilvl: inspection.item.ilvl,
      quality: inspection.item.quality,
      sockets: inspection.item.sockets,
      ...(inspection.item.corrupted ? { corrupted: true } : {}),
      ...(inspection.item.fractured ? { fractured: true } : {}),
      mods,
    },
    pricing: {
      minEx: roundNum(activePrice.estimatedMinEx),
      maxEx: roundNum(activePrice.estimatedMaxEx),
      minDiv: roundNum(activePrice.estimatedMinDiv),
      maxDiv: roundNum(activePrice.estimatedMaxDiv),
      minChaos: roundNum(activePrice.estimatedMinChaos),
      maxChaos: roundNum(activePrice.estimatedMaxChaos),
      band: activePrice.tierBand,
      source: activePrice.pricingMethod,
      ...(activePrice.priceStatus ? { priceStatus: activePrice.priceStatus } : {}),
    },
  };

  if (inspection.slots || inspection.midcraft) {
    packet.craft = {
      openP: inspection.slots?.openPrefixes ?? 0,
      openS: inspection.slots?.openSuffixes ?? 0,
      ...(inspection.midcraft?.recommended_action
        ? { action: inspection.midcraft.recommended_action.slice(0, 80) }
        : {}),
      ...(typeof inspection.midcraft?.next_step_hit_prob === "number"
        ? { hitPct: Math.round(inspection.midcraft.next_step_hit_prob * 1000) / 10 }
        : {}),
      ...(typeof inspection.midcraft?.expected_remaining_exalted === "number"
        ? { evEx: Math.round(inspection.midcraft.expected_remaining_exalted) }
        : {}),
    };
  }

  if (inspection.pobCompare) {
    packet.build = {
      name: inspection.pobCompare.buildName.slice(0, 40),
      slot: inspection.pobCompare.slot,
      dpsPct: roundNum(inspection.pobCompare.dps?.pct),
      ehpPct: roundNum(inspection.pobCompare.ehp?.pct),
    };
  }

  if (inspection.mapClear) {
    packet.map = {
      tier: inspection.mapClear.tier,
      verdict: inspection.mapClear.verdict,
      revives: inspection.mapClear.revives_available,
      topDangers: inspection.mapClear.dangers.slice(0, 3).map((d) => `${d.severity}:${d.mod.slice(0, 48)}`),
    };
  }

  if (session) {
    packet.session = {
      zone: session.currentZone ? session.currentZone.slice(0, 36) : null,
      areaLevel: typeof session.areaLevel === "number" ? session.areaLevel : null,
      mapTimerSec: typeof session.mapTimerSec === "number" ? session.mapTimerSec : null,
      deathsPerMap: typeof session.deathsPerMap === "number" ? session.deathsPerMap : 0,
      divPerHour: roundNum(session.divPerHour),
      liquidDiv: roundNum(session.liquidDiv),
    };
  }

  return packet;
}

/** Evaluates whether the configured trigger policy should automatically invoke the AI sidecar. */
export function shouldAutoAdvise(
  policy: AiTriggerPolicy,
  inspection: AiAdvisorInspectLike,
): boolean {
  if (policy === "manual") return false;
  if (policy === "auto_all") return true;
  const activePrice =
    inspection.liveComps !== undefined && inspection.liveComps !== null
      ? inspection.liveComps
      : inspection.price;
  if (activePrice.estimatedMaxDiv != null && activePrice.estimatedMaxDiv >= 1) return true;
  if ((inspection.pobCompare?.dps?.pct ?? 0) > 0) return true;
  if (inspection.mapClear?.verdict === "brick") return true;
  return false;
}

/** Computes a deterministic LRU cache key using SHA-256. */
export function computeAiCacheKey(
  packet: AiContextPacket,
  modelKey: string,
): string {
  const normalizedItem = JSON.stringify({
    name: packet.item.name.toLowerCase(),
    base: packet.item.base.toLowerCase(),
    rarity: packet.item.rarity,
    ilvl: packet.item.ilvl,
    q: packet.item.quality,
    s: packet.item.sockets,
    c: Boolean(packet.item.corrupted),
    f: Boolean(packet.item.fractured),
    mods: [...packet.item.mods].map((m) => m.toLowerCase()).sort(),
  });
  const buildHash = packet.build
    ? `${packet.build.name}|${packet.build.slot ?? ""}|${packet.build.dpsPct ?? ""}|${packet.build.ehpPct ?? ""}`
    : "no-build";
  const priceBand = `${packet.pricing.band ?? "unpriced"}|${packet.pricing.minDiv != null ? Math.round(packet.pricing.minDiv * 10) : "null"}-${packet.pricing.maxDiv != null ? Math.round(packet.pricing.maxDiv * 10) : "null"}`;
  const raw = `${normalizedItem}\n${buildHash}\n${priceBand}\n${modelKey}`;
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) return fenced[1]!.trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

/** Strictly parses and validates an LLM JSON verdict string. */
export function parseAiVerdictJson(
  rawText: string,
  meta: { provider: AiProviderName; model: string; cached: boolean; generatedAt: string },
): AiVerdict | null {
  try {
    const cleaned = stripJsonFences(rawText);
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const actionRaw = typeof parsed.action === "string" ? parsed.action.trim().toUpperCase() : "";
    if (!VALID_ACTIONS.has(actionRaw as AiVerdictAction)) return null;
    const confRaw = typeof parsed.confidence === "string" ? parsed.confidence.trim().toLowerCase() : "medium";
    const confidence: AiConfidence = VALID_CONFIDENCES.has(confRaw as AiConfidence)
      ? (confRaw as AiConfidence)
      : "medium";
    const headline = clampText(parsed.headline, 96);
    const reasoning = clampText(parsed.reasoning, 260);
    if (!headline || !reasoning) return null;
    const nextStep = clampText(parsed.nextStep, 140) || undefined;
    const estValueNote = clampText(parsed.estValueNote, 80) || undefined;

    return {
      action: actionRaw as AiVerdictAction,
      confidence,
      headline,
      reasoning,
      ...(nextStep ? { nextStep } : {}),
      ...(estValueNote ? { estValueNote } : {}),
      provider: meta.provider,
      model: meta.model,
      cached: meta.cached,
      generatedAt: meta.generatedAt,
    };
  } catch {
    return null;
  }
}

function isValidHttpUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function isLoopbackUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export class AiAdvisor {
  private config: AiAdvisorConfig;
  private readonly samplingBridge?: McpSamplingBridgeFn;
  private readonly fetchImpl: typeof fetch;
  private readonly nowImpl: () => number;
  private readonly cacheTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(opts: AiAdvisorOptions = {}) {
    const env = process.env;
    this.config = {
      enabled: opts.config?.enabled ?? env.EXILE_MCP_AI_ENABLED !== "0",
      triggerPolicy:
        opts.config?.triggerPolicy ??
        (env.EXILE_MCP_AI_TRIGGER === "manual" || env.EXILE_MCP_AI_TRIGGER === "auto_all"
          ? env.EXILE_MCP_AI_TRIGGER
          : "auto_high_value"),
      preferredProvider: opts.config?.preferredProvider ?? "auto",
      ollamaUrl: opts.config?.ollamaUrl ?? (env.EXILE_MCP_OLLAMA_URL?.trim() || "http://127.0.0.1:11434/api/chat"),
      ollamaModel: opts.config?.ollamaModel ?? (env.EXILE_MCP_OLLAMA_MODEL?.trim() || "llama3.2:3b"),
      openAiUrl: opts.config?.openAiUrl ?? (env.EXILE_MCP_AI_URL?.trim() || undefined),
      openAiModel: opts.config?.openAiModel ?? (env.EXILE_MCP_AI_MODEL?.trim() || "gpt-4o-mini"),
      openAiApiKey: opts.config?.openAiApiKey ?? (env.EXILE_MCP_AI_KEY?.trim() || undefined),
      anthropicUrl:
        opts.config?.anthropicUrl ??
        (env.EXILE_MCP_ANTHROPIC_URL?.trim() || "https://api.anthropic.com/v1/messages"),
      anthropicModel:
        opts.config?.anthropicModel ??
        (env.EXILE_MCP_ANTHROPIC_MODEL?.trim() || "claude-3-5-haiku-latest"),
      anthropicApiKey:
        opts.config?.anthropicApiKey ?? (env.EXILE_MCP_ANTHROPIC_API_KEY?.trim() || undefined),
      timeoutMs: Math.max(1000, Math.min(30_000, opts.config?.timeoutMs ?? DEFAULT_TIMEOUT_MS)),
    };
    this.samplingBridge = opts.samplingBridge;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
    this.nowImpl = opts.nowImpl ?? Date.now;
    this.cacheTtlMs = Math.max(1000, opts.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS);
    this.maxCacheEntries = Math.max(1, opts.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES);
  }

  getPublicConfig(): PublicAiAdvisorConfig {
    return {
      enabled: this.config.enabled,
      triggerPolicy: this.config.triggerPolicy,
      preferredProvider: this.config.preferredProvider,
      ollamaUrl: this.config.ollamaUrl,
      ollamaModel: this.config.ollamaModel,
      openAiUrl: this.config.openAiUrl ?? null,
      openAiModel: this.config.openAiModel,
      hasOpenAiKey: Boolean(this.config.openAiApiKey),
      anthropicModel: this.config.anthropicModel,
      hasAnthropicKey: Boolean(this.config.anthropicApiKey),
      hasSamplingBridge: Boolean(this.samplingBridge),
      timeoutMs: this.config.timeoutMs,
    };
  }

  updateConfig(patch: Partial<AiAdvisorConfig>): PublicAiAdvisorConfig {
    if (typeof patch.enabled === "boolean") this.config.enabled = patch.enabled;
    if (
      patch.triggerPolicy === "auto_high_value" ||
      patch.triggerPolicy === "manual" ||
      patch.triggerPolicy === "auto_all"
    ) {
      this.config.triggerPolicy = patch.triggerPolicy;
    }
    if (
      patch.preferredProvider === "auto" ||
      patch.preferredProvider === "sampling" ||
      patch.preferredProvider === "ollama" ||
      patch.preferredProvider === "openai" ||
      patch.preferredProvider === "anthropic"
    ) {
      this.config.preferredProvider = patch.preferredProvider;
    }
    if (typeof patch.ollamaUrl === "string" && isValidHttpUrl(patch.ollamaUrl.trim()) && isLoopbackUrl(patch.ollamaUrl.trim())) {
      this.config.ollamaUrl = patch.ollamaUrl.trim();
    }
    if (typeof patch.ollamaModel === "string" && patch.ollamaModel.trim()) {
      this.config.ollamaModel = patch.ollamaModel.trim().slice(0, 80);
    }
    if (typeof patch.openAiUrl === "string") {
      const trimmed = patch.openAiUrl.trim();
      if (!trimmed) this.config.openAiUrl = undefined;
      else if (isValidHttpUrl(trimmed)) this.config.openAiUrl = trimmed;
    }
    if (typeof patch.openAiModel === "string" && patch.openAiModel.trim()) {
      this.config.openAiModel = patch.openAiModel.trim().slice(0, 80);
    }
    if (typeof patch.openAiApiKey === "string") {
      this.config.openAiApiKey = patch.openAiApiKey.trim() || undefined;
    }
    if (typeof patch.anthropicModel === "string" && patch.anthropicModel.trim()) {
      this.config.anthropicModel = patch.anthropicModel.trim().slice(0, 80);
    }
    if (typeof patch.anthropicApiKey === "string") {
      this.config.anthropicApiKey = patch.anthropicApiKey.trim() || undefined;
    }
    if (typeof patch.timeoutMs === "number" && Number.isFinite(patch.timeoutMs)) {
      this.config.timeoutMs = Math.max(1000, Math.min(30_000, Math.round(patch.timeoutMs)));
    }
    return this.getPublicConfig();
  }

  shouldAutoAdvise(inspection: AiAdvisorInspectLike): boolean {
    if (!this.config.enabled) return false;
    return shouldAutoAdvise(this.config.triggerPolicy, inspection);
  }

  clearCache(): void {
    this.cache.clear();
  }

  private getProviderOrder(): AiProviderName[] {
    const base: AiProviderName[] = ["sampling", "ollama", "openai", "anthropic"];
    if (this.config.preferredProvider === "auto") return base;
    return [
      this.config.preferredProvider,
      ...base.filter((p) => p !== this.config.preferredProvider),
    ];
  }

  private getActiveModelHint(): string {
    const pref = this.config.preferredProvider;
    if (pref === "openai") return `openai:${this.config.openAiModel}`;
    if (pref === "anthropic") return `anthropic:${this.config.anthropicModel}`;
    if (pref === "ollama") return `ollama:${this.config.ollamaModel}`;
    if (pref === "sampling") return "sampling";
    return `auto:${this.config.ollamaModel}:${this.config.openAiModel}:${this.config.anthropicModel}`;
  }

  private buildRequestSignal(externalSignal?: AbortSignal): AbortSignal {
    const timeoutSignal = AbortSignal.timeout(this.config.timeoutMs);
    return externalSignal ? AbortSignal.any([externalSignal, timeoutSignal]) : timeoutSignal;
  }

  async advise(
    inspection: AiAdvisorInspectLike,
    session?: AiAdvisorSessionLike | null,
    opts?: { forceRefresh?: boolean; signal?: AbortSignal },
  ): Promise<{ ok: true; verdict: AiVerdict; packet: AiContextPacket } | { ok: false; error: string; packet: AiContextPacket; attempts: string[] }> {
    const packet = buildAiContextPacket(inspection, session);
    if (!this.config.enabled) {
      return { ok: false, error: "AI advisor is disabled", packet, attempts: [] };
    }
    if (opts?.signal?.aborted) {
      return { ok: false, error: "AI advisor request aborted", packet, attempts: ["aborted"] };
    }

    const now = this.nowImpl();
    const cacheKey = computeAiCacheKey(packet, this.getActiveModelHint());
    if (!opts?.forceRefresh) {
      const hit = lruGet(this.cache, cacheKey);
      if (hit && hit.expiresAtMs > now) {
        return {
          ok: true,
          verdict: { ...hit.verdict, cached: true },
          packet,
        };
      }
      if (hit) this.cache.delete(cacheKey);
    }

    const userMessage = JSON.stringify(packet);
    const attempts: string[] = [];

    for (const provider of this.getProviderOrder()) {
      if (opts?.signal?.aborted) {
        attempts.push("aborted");
        break;
      }
      const raw = await this.callProvider(provider, userMessage, attempts, opts?.signal);
      if (opts?.signal?.aborted) {
        attempts.push("aborted");
        break;
      }
      if (!raw) continue;
      const model =
        provider === "ollama"
          ? this.config.ollamaModel
          : provider === "openai"
            ? this.config.openAiModel
            : provider === "anthropic"
              ? this.config.anthropicModel
              : "mcp-sampling";
      const verdict = parseAiVerdictJson(raw, {
        provider,
        model,
        cached: false,
        generatedAt: new Date(now).toISOString(),
      });
      if (verdict) {
        lruSet(this.cache, cacheKey, { expiresAtMs: now + this.cacheTtlMs, verdict }, this.maxCacheEntries);
        return { ok: true, verdict, packet };
      }
      attempts.push(`${provider}: invalid JSON verdict`);
    }

    return {
      ok: false,
      error: attempts.length > 0 ? attempts.join("; ") : "No AI provider configured or reachable",
      packet,
      attempts,
    };
  }

  private async callProvider(
    provider: AiProviderName,
    userMessage: string,
    attempts: string[],
    externalSignal?: AbortSignal,
  ): Promise<string | null> {
    if (provider === "sampling") {
      if (!this.samplingBridge || externalSignal?.aborted) return null;
      try {
        const result = await this.samplingBridge({
          systemPrompt: AI_ADVISOR_SYSTEM_PROMPT,
          userMessage,
          maxTokens: 256,
        });
        return result && result.trim() ? result : null;
      } catch (err) {
        attempts.push(`sampling: ${err instanceof Error ? err.message : "failed"}`);
        return null;
      }
    }

    if (provider === "ollama") {
      if (!isValidHttpUrl(this.config.ollamaUrl) || !isLoopbackUrl(this.config.ollamaUrl)) {
        attempts.push("ollama: url must be loopback http(s)");
        return null;
      }
      try {
        const res = await this.fetchImpl(this.config.ollamaUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: this.config.ollamaModel,
            stream: false,
            format: "json",
            messages: [
              { role: "system", content: AI_ADVISOR_SYSTEM_PROMPT },
              { role: "user", content: userMessage },
            ],
            options: { temperature: 0.2, num_predict: 240 },
          }),
          signal: this.buildRequestSignal(externalSignal),
        });
        if (!res.ok) {
          attempts.push(`ollama: HTTP ${res.status}`);
          return null;
        }
        const text = await readResponseTextWithCap(res, MAX_AI_RESPONSE_BYTES, "Ollama response");
        const body = JSON.parse(text) as { message?: { content?: string }; response?: string };
        return body.message?.content ?? body.response ?? null;
      } catch (err) {
        attempts.push(`ollama: ${err instanceof Error ? err.name : "unavailable"}`);
        return null;
      }
    }

    if (provider === "openai") {
      const url = this.config.openAiUrl;
      if (!isValidHttpUrl(url)) return null;
      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (this.config.openAiApiKey) {
          headers.Authorization = `Bearer ${this.config.openAiApiKey}`;
        }
        const res = await this.fetchImpl(url, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: this.config.openAiModel,
            temperature: 0.2,
            max_tokens: 240,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: AI_ADVISOR_SYSTEM_PROMPT },
              { role: "user", content: userMessage },
            ],
          }),
          signal: this.buildRequestSignal(externalSignal),
        });
        if (!res.ok) {
          attempts.push(`openai: HTTP ${res.status}`);
          return null;
        }
        const text = await readResponseTextWithCap(res, MAX_AI_RESPONSE_BYTES, "OpenAI-compat response");
        const body = JSON.parse(text) as { choices?: Array<{ message?: { content?: string } }> };
        return body.choices?.[0]?.message?.content ?? null;
      } catch (err) {
        attempts.push(`openai: ${err instanceof Error ? err.name : "failed"}`);
        return null;
      }
    }

    if (provider === "anthropic") {
      if (!this.config.anthropicApiKey || !isValidHttpUrl(this.config.anthropicUrl)) return null;
      try {
        const res = await this.fetchImpl(this.config.anthropicUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": this.config.anthropicApiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: this.config.anthropicModel,
            max_tokens: 256,
            temperature: 0.2,
            system: AI_ADVISOR_SYSTEM_PROMPT,
            messages: [{ role: "user", content: userMessage }],
          }),
          signal: this.buildRequestSignal(externalSignal),
        });
        if (!res.ok) {
          attempts.push(`anthropic: HTTP ${res.status}`);
          return null;
        }
        const text = await readResponseTextWithCap(res, MAX_AI_RESPONSE_BYTES, "Anthropic response");
        const body = JSON.parse(text) as { content?: Array<{ type?: string; text?: string }> };
        const block = body.content?.find((c) => c.type === "text" && typeof c.text === "string");
        return block?.text ?? null;
      } catch (err) {
        attempts.push(`anthropic: ${err instanceof Error ? err.name : "failed"}`);
        return null;
      }
    }

    return null;
  }
}
