// What a person whose role changed while they typed is told, and what their words can still be sent as (SPEC §9). Pure.
import { roleWords } from "../members";

const NOW: Record<string, string> = { alternate: "an alternate", nonvoting: "a non-voting member" };

/**
 * `suggest`: the words go as suggested wording from here. `only`: they can, but the title and reason typed with them cannot. `held`: this
 * browser holds other suggested wording for the same paragraph. `asked`: an earlier try has had no answer. `closed`: the proposal they are
 * for takes no suggestion. `copy`: they cannot be sent from here.
 */
export type RoleSends = "suggest" | "only" | "held" | "asked" | "closed" | "copy";

export function roleNow(role: string | undefined, can: RoleSends, id?: string): string {
  if (role === undefined) return "You have no role on this committee now. Your words are kept in this browser: copy what you need.";
  const who = `You are ${NOW[role] ?? roleWords(role)?.label.toLowerCase() ?? role} now`;
  const kept = "Your words are kept in this browser";
  if (can === "suggest") return `${who}. Your words are kept: send them as suggested wording.`;
  if (can === "only") return `${who}. Your words can go as suggested wording, which carries no title and no reason. Copy those first.`;
  if (can === "held")
    return `${who}. This browser already holds other suggested wording for this paragraph. Copy these words and discard them here, then open the paragraph again.`;
  if (can === "asked") return `${who}. An earlier try had no answer. Press the button again to learn whether it was filed.`;
  if (can === "closed" && id) return `${who}, and #${id} takes no suggested wording. ${kept}: copy what you need.`;
  return id ? `${who}. ${kept}: copy them, then suggest them on the page of #${id}.` : `${who}. ${kept}: copy what you need.`;
}
