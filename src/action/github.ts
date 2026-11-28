// The three GitHub REST calls the action makes, on one pull request.
import type { GitHubPulls } from "./run.js";

export class GitHubError extends Error {
  constructor(readonly status: number, what: string) {
    super(`GitHub returned ${status} when ${what}.`);
    this.name = "GitHubError";
  }
}

export function gitHubPulls({ apiUrl, repo, number, token }: { apiUrl: string; repo: string; number: number; token: string }): GitHubPulls {
  const url = `${apiUrl}/repos/${repo}/pulls/${number}`;
  const headers = (accept: string) => ({
    Accept: accept,
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "modelswitch-doctor-action",
  });
  // The response body is never included in errors: it can echo request details.
  const call = async (what: string, init: RequestInit) => {
    const response = await fetch(url, init);
    if (!response.ok) throw new GitHubError(response.status, what);
    return response;
  };

  return {
    async body() {
      const response = await call("reading the pull request", { headers: headers("application/vnd.github+json") });
      const pull = (await response.json()) as { body?: unknown };
      return typeof pull.body === "string" ? pull.body : null;
    },
    async diff() {
      const response = await call("reading the diff", { headers: headers("application/vnd.github.diff") });
      return response.text();
    },
    async setBody(body) {
      await call("updating the pull request body", {
        method: "PATCH",
        headers: { ...headers("application/vnd.github+json"), "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
    },
  };
}
