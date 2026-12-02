"use server";

import { getAuthToken } from "@/lib/auth-cookie";

export type AccessTokenSummary = {
  id: string;
  name: string;
  prefix: string;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
};

/** 7, 30, 90 or 365 days, or null for a token that never expires. */
export type AccessTokenExpiry = 7 | 30 | 90 | 365 | null;

function getApiBaseUrl() {
  const value = process.env.AUTH_API_BASE_URL;

  if (!value) {
    throw new Error("Missing AUTH_API_BASE_URL environment variable.");
  }

  return value.replace(/\/$/, "");
}

async function callApi<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown) {
  const sessionToken = await getAuthToken();
  if (!sessionToken) return { ok: false as const, error: "Unauthorized" };

  try {
    const response = await fetch(`${getApiBaseUrl()}${path}`, {
      method,
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const json = (await response.json().catch(() => null)) as (T & { error?: string }) | null;

    if (!response.ok || !json) {
      return { ok: false as const, error: json?.error ?? "Request failed" };
    }

    return { ok: true as const, data: json as T };
  } catch {
    return { ok: false as const, error: "Unable to reach the server" };
  }
}

export async function listAccessTokensAction() {
  const result = await callApi<{ tokens: AccessTokenSummary[] }>("GET", "/api/access-tokens");
  return result.ok ? { ok: true as const, tokens: result.data.tokens } : result;
}

export async function createAccessTokenAction(name: string, expiresInDays: AccessTokenExpiry) {
  const result = await callApi<{ token: string; access_token: AccessTokenSummary }>(
    "POST",
    "/api/access-tokens",
    { name, expires_in_days: expiresInDays },
  );
  return result.ok
    ? { ok: true as const, token: result.data.token, accessToken: result.data.access_token }
    : result;
}

export async function revokeAccessTokenAction(id: string) {
  const result = await callApi<{ message: string }>("DELETE", `/api/access-tokens/${encodeURIComponent(id)}`);
  return result.ok ? { ok: true as const } : result;
}
