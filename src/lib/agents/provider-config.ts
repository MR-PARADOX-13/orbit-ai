/* Agent registry — the single place wiring agent name → provider/model/env.
   Server-only. All credential access is via env vars read here. */

export type AgentName =
  | "orchestrator"
  | "discovery"
  | "price"
  | "reviews"
  | "ranking"
  | "evidence"
  | "specification";

export interface AgentProviderConfig {
  agent: AgentName;
  /** OpenAI-compatible provider id */
  provider: "openai-compatible";
  model: string;
  /** Auth via either native OpenAI key or gateway key + base URL */
  baseUrl: string;
  apiKey: string;
}

function clean(v: string | undefined): string {
  return (v ?? "").trim();
}

export interface ProviderStatus {
  ok: boolean;
  /** Discrete, secret-free status code for UI display */
  code: "no-credentials" | "no-model" | "ok";
  message: string;
}

/* Computed once per process when first needed. */
let cached: Status | null = null;
export interface Status {
  providerReady: boolean;
  defaultModel: string;
  perAgent: Record<AgentName, string>;
  hasAnyKey: boolean;
  hasBaseUrl: boolean;
  authStyle: "openai" | "gateway" | "none";
  diagnostics: ProviderStatus;
}

export function getProviderStatus(): Status {
  if (cached) return cached;

  const openaiKey = clean(process.env.OPENAI_API_KEY);
  const gatewayKey = clean(process.env.OPENAI_GATEWAY_API_KEY);
  const baseUrl = clean(process.env.OPENAI_BASE_URL);
  const defaultModel = clean(process.env.ORBIT_DEFAULT_MODEL) || "gpt-4o-mini";

  const hasAnyKey = Boolean(openaiKey || gatewayKey);
  const authStyle: Status["authStyle"] = openaiKey
    ? "openai"
    : gatewayKey
      ? "gateway"
      : "none";

  const perAgent: Record<AgentName, string> = {
    orchestrator: clean(process.env.ORBIT_MODEL_ORCHESTRATOR) || defaultModel,
    discovery: clean(process.env.ORBIT_MODEL_DISCOVERY) || defaultModel,
    price: clean(process.env.ORBIT_MODEL_PRICE) || defaultModel,
    reviews: clean(process.env.ORBIT_MODEL_REVIEWS) || defaultModel,
    ranking: clean(process.env.ORBIT_MODEL_RANKING) || defaultModel,
    evidence: clean(process.env.ORBIT_MODEL_EVIDENCE) || defaultModel,
    specification: clean(process.env.ORBIT_MODEL_SPECIFICATION) || defaultModel,
  };

  const diagnostics: ProviderStatus = hasAnyKey
    ? { ok: true, code: "ok", message: "Provider credentials present." }
    : {
        ok: false,
        code: "no-credentials",
        message:
          "No API credentials configured. Set OPENAI_API_KEY or OPENAI_BASE_URL + OPENAI_GATEWAY_API_KEY in .env.local (see .env.example), then restart the server.",
      };

  cached = {
    providerReady: Boolean(hasAnyKey && defaultModel),
    defaultModel,
    perAgent,
    hasAnyKey,
    hasBaseUrl: Boolean(baseUrl) || authStyle === "openai",
    authStyle,
    diagnostics,
  };
  return cached;
}

/** Resolve full runtime config for one agent, or return a discrete error. */
export function resolveAgentConfig(agent: AgentName): AgentProviderConfig | ProviderStatus {
  const s = getProviderStatus();
  if (!s.hasAnyKey) return s.diagnostics;
  const model = s.perAgent[agent];
  if (!model) {
    return {
      ok: false,
      code: "no-model",
      message: `No model configured for agent "${agent}". Set ORBIT_MODEL_${agent.toUpperCase()} or ORBIT_DEFAULT_MODEL.`,
    };
  }
  return {
    agent,
    provider: "openai-compatible",
    model,
    baseUrl: getProviderStatus().hasBaseUrl
      ? clean(process.env.OPENAI_BASE_URL) || "https://api.openai.com/v1"
      : "https://api.openai.com/v1",
    apiKey: clean(process.env.OPENAI_API_KEY) || clean(process.env.OPENAI_GATEWAY_API_KEY),
  };
}
