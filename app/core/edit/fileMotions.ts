import { readFiling, refusalText, saveWrite, WriteUncertain } from "../client";
import { sha256Hex } from "../hash";
import { loadSession, session } from "../session";
import { snapshot } from "../state";
import { isMotionReceipt, type Motion } from "./motions";

export async function checkMotion(set: string, row: Motion, owner: string) {
  const receipt = await readFiling(set, row.filingKey, owner);
  if (!receipt) return "unseen" as const;
  const { id, number, bodyHash } = receipt;
  return bodyHash === row.pendingHash ? { filed: { id, number } } : { different: { id, number } };
}

export async function fileMotions(
  rows: Motion[],
  bodyFor: (row: Motion) => Promise<Record<string, unknown>>,
  eligible: () => boolean,
  persist: (rows: Motion[]) => boolean,
): Promise<{ key: string; message: string; refresh?: true } | null> {
  // Who could read the site when the button was pressed. Sent beside the body, not in it: a draft's hash is of what it says.
  const seen = snapshot.get()?.visibility;
  const prepared: { index: number; body: Record<string, unknown>; hash: string }[] = [];
  for (const [index, row] of rows.entries()) {
    if (row.filed) continue;
    try {
      const body = await bodyFor(row);
      const hash = await sha256Hex(JSON.stringify(body));
      if (row.pendingHash && row.pendingHash !== hash)
        return { key: row.filingKey, message: "This draft differs from the submitted copy. Check the record before proceeding." };
      prepared.push({ index, body, hash });
    } catch (e) {
      return { key: row.filingKey, message: e instanceof Error ? e.message : "Couldn't prepare this proposal." };
    }
  }

  for (const { index, body, hash } of prepared) {
    const row = rows[index]!;
    const key = row.filingKey;
    const changed = "The target or your access changed. The remaining drafts are kept.";
    const storage = "This draft couldn't be saved in this browser.";
    if (!eligible()) return { key, message: changed };
    let checkpointed = false;
    try {
      const out = await saveWrite(
        async (post) => {
          if (!eligible()) throw new Error(changed);
          rows[index] = { ...row, pendingHash: hash };
          if (!persist(rows)) {
            rows[index] = row;
            throw new Error(storage);
          }
          const response = await post("/api/propose", { ...body, expectedVisibility: seen });
          if (response.ok && !isMotionReceipt(response.data)) throw new WriteUncertain();
          return response;
        },
        (data) => {
          if (!isMotionReceipt(data)) return;
          rows[index] = { ...row, pendingHash: undefined, filed: { id: data.id, number: data.number } };
          checkpointed = persist(rows);
        },
      );
      if (out.kind === "saved-refresh-failed")
        return { key, message: "Filed. Refresh the record before filing the remaining drafts.", refresh: true };
      if (out.kind === "saved") {
        if (!checkpointed) return { key, message: storage };
        continue;
      }
      if (out.kind === "uncertain") return { key, message: "The result couldn't be confirmed. Check the record before trying again." };
      if (out.kind === "preflight-failed") return { key, message: out.message };
      if (!row.pendingHash && out.refusal.error !== "filing-key-used") {
        rows[index] = row;
        persist(rows);
      }
      if (out.refusal.error === "signed-out") session.set(null);
      // The editor says what the person can do now.
      if (out.refusal.error === "forbidden") await loadSession().catch(() => {});
      return { key, message: refusalText(out.refusal) };
    } catch (e) {
      return { key, message: e instanceof Error ? e.message : "Couldn't file this proposal." };
    }
  }
  return null;
}
