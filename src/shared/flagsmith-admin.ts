// Minimal client for Flagsmith's Management API (experiments are Beta there). Used by the
// Experiment Doctor and orchestration scripts on a developer machine, never by the web app.
// Auth: an Organisation API key (Organisation Settings -> API Keys) in FLAGSMITH_ADMIN_API_KEY.
import { requireEnv } from "./env.js";
import type { FlagsmithEnv } from "./flagsmith.js";

const API_BASE = "https://api.flagsmith.com/api/v1";

// Client-side environment keys. Not secret: they identify an environment in Management API paths.
export const ENVIRONMENT_KEYS: Record<FlagsmithEnv, string> = {
  development: "iMTfzCoDy6XXNapogeVLqV",
  production: "L5xYKohHT22s8PBxGSy335",
  simulation: "msih534U6tENDNQ5HoncFR",
};

export const PR_MODEL_FEATURE_ID = 307119;

export type RolloutDecision = "control" | "variant" | "disable";
export type ExpectedDirection = "increase" | "decrease" | "not_increase" | "not_decrease";

export class FlagsmithAdminError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly detail: string,
  ) {
    super(`Flagsmith Management API ${status} on ${path}: ${detail}`);
    this.name = "FlagsmithAdminError";
  }
}

export class FlagsmithAdmin {
  private readonly envKey: string;
  private readonly apiKey: string;

  constructor(env: FlagsmithEnv, apiKey: string = requireEnv("FLAGSMITH_ADMIN_API_KEY")) {
    this.envKey = ENVIRONMENT_KEYS[env];
    this.apiKey = apiKey;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const url = `${API_BASE}/environments/${this.envKey}${path}`;
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Api-Key ${this.apiKey}`,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) {
      // The response body is Flagsmith's own error message; it never echoes the key.
      throw new FlagsmithAdminError(response.status, path, text.slice(0, 500));
    }
    return (text ? JSON.parse(text) : null) as T;
  }

  listExperiments(): Promise<unknown> {
    return this.request("GET", "/experiments/");
  }
  getExperiment(id: number): Promise<unknown> {
    return this.request("GET", `/experiments/${id}/`);
  }
  getExposures(id: number): Promise<unknown> {
    return this.request("GET", `/experiments/${id}/exposures/`);
  }
  refreshExposures(id: number): Promise<unknown> {
    return this.request("POST", `/experiments/${id}/exposures/refresh/`);
  }
  getResults(id: number): Promise<unknown> {
    return this.request("GET", `/experiments/${id}/results/`);
  }
  refreshResults(id: number): Promise<unknown> {
    return this.request("POST", `/experiments/${id}/results/refresh/`);
  }
  listMetrics(): Promise<unknown> {
    return this.request("GET", "/experiment-metrics/");
  }
  attachMetric(id: number, metric: number, expectedDirection: ExpectedDirection): Promise<unknown> {
    return this.request("POST", `/experiments/${id}/metrics/`, { metric, expected_direction: expectedDirection });
  }
  createExperiment(body: unknown): Promise<unknown> {
    return this.request("POST", "/experiments/", body);
  }
  startExperiment(id: number): Promise<unknown> {
    return this.request("POST", `/experiments/${id}/start/`);
  }
  getEnvironment(): Promise<unknown> {
    return this.request("GET", "/");
  }
  // Read-only. All three environments use v2 feature versioning, so writes to a feature state go
  // through versions (create, edit, publish), not a PUT on this endpoint.
  listFeatureStates(featureId: number): Promise<unknown> {
    return this.request("GET", `/featurestates/?feature=${featureId}`);
  }
  // Ends the experiment and sets what the flag serves afterwards.
  completeExperiment(id: number, decision: RolloutDecision, rolloutVariant?: number): Promise<unknown> {
    return this.request("POST", `/experiments/${id}/complete/`, {
      rollout_decision: decision,
      ...(rolloutVariant === undefined ? {} : { rollout_variant: rolloutVariant }),
    });
  }
}
