import { SetupError, type Cf } from "./cf";

// The two standing tokens setup mints (SPEC.md §15, §20). A value goes from Cloudflare's answer straight to `put` (a Worker secret): it is never
// printed, logged, stored or put into an error.

// Permission-group names as the live listing gives them (the live probe, Task 0). Not "Individual Workers Admin".
export const PERMISSIONS = {
  worker: ["Access: Policies Write"],
  updater: ["Workers Admin"],
};
const TOKEN_EDIT = "Account API Tokens Write";

const MESSAGE = "the setup token needs Account API Tokens Write (SETUP.md, Before you start)";

/** Proves the token holds Account API Tokens Write by reading its own policies; reading `permission_groups` would pass for a read-only token. */
export async function checkSetupToken(c: Cf): Promise<void> {
  let ok = false;
  try {
    const self = await c("GET", "/tokens/verify");
    const token = await c("GET", `/tokens/${self.id}`);
    ok =
      self.status === "active" &&
      token.status === "active" &&
      (token.policies ?? []).some(
        (p: { effect?: string; permission_groups?: { name?: string }[] }) =>
          p.effect === "allow" && (p.permission_groups ?? []).some((g) => g.name === TOKEN_EDIT),
      );
  } catch {
    ok = false; // a token that cannot read itself cannot mint either
  }
  if (!ok) throw new SetupError(MESSAGE);
}

/** `kept` when the token and its secret both exist; otherwise a token of that name is (re)minted and its value handed to `put`. */
export async function ensureToken(
  c: Cf,
  name: string,
  groups: string[],
  hasSecret: boolean,
  put: (value: string) => Promise<void>,
): Promise<"kept" | "made"> {
  const found = (await c.list("/tokens")).filter((t) => t.name === name);
  if (hasSecret && found.some((t) => t.status === "active")) return "kept"; // an expired or disabled token is as good as lost
  const known: { id: string; name: string }[] = await c.list("/tokens/permission_groups");
  const ids = groups.map((g) => {
    const hits = known.filter((k) => k.name === g);
    if (hits.length !== 1)
      throw new SetupError(`Cloudflare lists ${hits.length} permission groups named "${g}": it must be exactly one, so no token was made`); // some names exist twice with different ids; never pick one
    return { id: hits[0]!.id };
  });
  for (const t of found) await c("DELETE", `/tokens/${t.id}`); // an orphan: its value was lost between the mint and the secret
  const made = await c("POST", "/tokens", {
    name,
    policies: [{ effect: "allow", resources: { [`com.cloudflare.api.account.${c.accountId}`]: "*" }, permission_groups: ids }],
  });
  if (typeof made?.value !== "string" || !made.value) throw new SetupError("Cloudflare's answer has no token value: run setup again");
  await put(made.value);
  return "made";
}
