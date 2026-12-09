// The Cloudflare Access sign-in list (SPEC.md §10, "The sign-in list follows the tables"): one reusable policy whose `include`
// holds one email rule per person. The Worker edits it with a token limited to Access policies (§20). Nothing here logs or
// returns the token, an address, or Cloudflare's answer: a failure is one fixed message.
export type AccessClient = {
  /** The addresses of the policy's email rules. Must be called before `write`. */
  read(): Promise<string[]>;
  /** Replaces the policy's email rules with these addresses; its other rules and settings stay. Refuses to leave it with no rule. */
  write(emails: string[]): Promise<void>;
};

export class AccessError extends Error {}

const API = "https://api.cloudflare.com/client/v4";
/**
 * What a GET returns that a PUT must not carry back. Everything else goes back as it came, so a setting this code has never heard of
 * (one Cloudflare adds later, or `connection_rules`) is kept, not silently dropped: dropping a restriction would loosen the policy.
 */
// shortcut: this list is from the docs' response example, not a live PUT; if Cloudflare refuses a PUT on a field not listed, the failure is a safe 502, and the field belongs here.
const READ_ONLY = ["id", "uid", "created_at", "updated_at", "app_count", "reusable", "version"] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const emailOf = (rule: unknown): string | undefined => {
  const e = isObj(rule) && isObj(rule["email"]) ? rule["email"]["email"] : undefined;
  return typeof e === "string" ? e : undefined;
};

export function cloudflareAccess(env: { token: string; account: string; policy: string }, fetcher: typeof fetch = fetch): AccessClient {
  const url = `${API}/accounts/${encodeURIComponent(env.account)}/access/policies/${encodeURIComponent(env.policy)}`;
  let held: Record<string, unknown> | undefined;

  async function call(method: "GET" | "PUT", body?: unknown): Promise<Record<string, unknown>> {
    let answer: unknown;
    try {
      const res = await fetcher(url, {
        method,
        headers: { authorization: `Bearer ${env.token}`, "content-type": "application/json" },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new AccessError(`access ${method} failed`);
      answer = await res.json();
    } catch {
      throw new AccessError(`access ${method} failed`); // never the cause: it can hold the token or the answer
    }
    if (!isObj(answer) || answer["success"] !== true || !isObj(answer["result"]) || !Array.isArray(answer["result"]["include"]))
      throw new AccessError(`access ${method} failed`);
    return answer["result"];
  }

  return {
    async read() {
      held = await call("GET");
      return (held["include"] as unknown[]).flatMap((r) => emailOf(r) ?? []);
    },
    async write(emails) {
      if (!held) throw new AccessError("access write before read");
      const rules = [
        ...(held["include"] as unknown[]).filter((r) => emailOf(r) === undefined),
        ...emails.map((email) => ({ email: { email } })),
      ];
      if (rules.length === 0) throw new AccessError("access policy would have no rule"); // a policy needs at least one include rule
      const settings = Object.fromEntries(Object.entries(held).filter(([k]) => !(READ_ONLY as readonly string[]).includes(k)));
      held = await call("PUT", { ...settings, include: rules });
    },
  };
}
