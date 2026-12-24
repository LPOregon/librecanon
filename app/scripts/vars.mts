import { unstable_readConfig } from "wrangler";

// The [vars] of a Worker config as the release's plain_text bindings (SPEC §15). A release can only carry text.
// Top-level [vars] only: a release is built from no [env.*].
export function vars(config: string): { type: "plain_text"; name: string; text: string }[] {
  return Object.entries(unstable_readConfig({ config }).vars).map(([name, value]) => {
    if (typeof value !== "string") throw new Error(`wrangler.toml: variable ${name} must be a string`);
    return { type: "plain_text", name, text: value };
  });
}
