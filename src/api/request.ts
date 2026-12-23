/// <reference types="vite/client" />

// Keep each deployment on its own backend. Never send guest credentials to an old API host.
export const API_BASE_URL = "/api";
const storageKey = "zero-waste-guest-v1";
let guest = "";

export function guestId(): string {
  if (!guest) {
    guest = localStorage.getItem(storageKey) || crypto.randomUUID();
    localStorage.setItem(storageKey, guest);
  }
  return guest;
}

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers);
  headers.set("X-Guest-Id", guestId());
  if (options?.body) headers.set("Content-Type", "application/json");

  for (let attempt = 0; ; attempt++) {
    const response = await fetch(API_BASE_URL + path, {
      ...options, headers, cache: "no-store",
      signal: options?.signal ?? AbortSignal.timeout(20000),
    });
    if (response.ok) return response.json() as Promise<T>;
    const error = await response.json().catch(() => ({}));
    if (response.status === 409 && error.detail === "snapshot_conflict" && attempt < 3) {
      await new Promise(resolve => setTimeout(resolve, 100 * 2 ** attempt + Math.random() * 200));
      continue;
    }
    const message = typeof error.detail === "string" && error.detail !== "snapshot_conflict"
      ? error.detail : "요청을 처리하지 못했어요. 다시 시도해 주세요.";
    throw Object.assign(new Error(message), { status: response.status });
  }
}
