export const apiKeyProviders = ["openai", "anthropic", "google", "deepseek", "xai", "openrouter"] as const;
export type ApiKeyProvider = typeof apiKeyProviders[number];
export type ProviderKind = ApiKeyProvider | "chatgpt";
export const providerNames: Record<ApiKeyProvider, string> = {
  openai: "OpenAI",
  anthropic: "Claude (Anthropic)",
  google: "Gemini (Google)",
  deepseek: "DeepSeek",
  xai: "Grok (xAI)",
  openrouter: "OpenRouter",
};
export type ConnectionStatus = "ready" | "reconnect" | "disconnected";

export type ModelChoice = {
  id: string;
  label: string;
  format: "native" | "tool" | "text";
};

export type PublicConnection = {
  id: string;
  kind: ProviderKind;
  name: string;
  model: string;
  models: string[];
  modelChoices: ModelChoice[];
  enabled: boolean;
  status: ConnectionStatus;
  position: number;
  maskedSecret: string;
};

export type ExternalTask = "grade" | "generate" | "review";
export type ExternalRequest<T> = {
  connectionId?: string;
  model?: string;
  task: ExternalTask;
  system: string;
  input: string;
  schema: object;
  validate: (value: unknown) => T;
  signal?: AbortSignal;
};

export type PlanSecret = {
  type: "plan";
  clientId: string;
  subject: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
};
export type Credential = PlanSecret | { type: "key"; key: string };

// Only these fixed messages and codes may cross the HTTP/UI boundary. SDK errors
// can include authorization headers, request bodies and the learner's answer.
export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly reason: "setup" | "auth" | "quota" | "unavailable" | "format" | "denied" | "expired" =
      "setup",
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export function safeProviderError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  const e = error as { statusCode?: number; name?: string };
  if (e?.statusCode === 401) {
    return new ProviderError("The provider rejected the credential. Reconnect in Settings.", "auth");
  }
  if (e?.statusCode === 403) {
    return new ProviderError("The provider did not authorize inference for this model.", "unavailable");
  }
  if (e?.statusCode === 429) return new ProviderError("The provider reached a rate or usage limit.", "quota");
  if (e?.name === "AI_NoObjectGeneratedError" || error instanceof SyntaxError) {
    return new ProviderError("The model returned an unusable response.", "format");
  }
  return new ProviderError(
    "The provider could not complete the request. Check its model and try again.",
    "unavailable",
  );
}
