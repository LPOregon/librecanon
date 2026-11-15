import { atom } from "nanostores";
import { ROLES } from "./members";

export type Session = { name: string; admin: boolean; roles: Record<string, string> };
export const session = atom<Session | null>(null);

let requestId = 0;
export async function loadSession(fetchImpl: typeof fetch = fetch): Promise<void> {
  const current = ++requestId;
  session.set(null);
  try {
    const response = await fetchImpl("/api/session", { cache: "no-store" });
    if (!response.ok) return;
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const data = value as Record<string, unknown>;
    if (typeof data["name"] !== "string" || typeof data["admin"] !== "boolean" || !data["roles"] || typeof data["roles"] !== "object" || Array.isArray(data["roles"])) return;
    const roles = data["roles"] as Record<string, unknown>;
    if (!Object.entries(roles).every(([set, role]) => /^[a-z0-9][a-z0-9-]*$/.test(set) && (ROLES as readonly unknown[]).includes(role))) return;
    if (current === requestId) session.set({ name: data["name"], admin: data["admin"], roles: roles as Record<string, string> });
  } catch {
    // A failed lookup never leaves earlier browser rights active.
  }
}
