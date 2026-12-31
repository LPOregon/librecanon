// GET /api/document-changes?set=&doc=: the text the latest import of a document replaced, for whoever may read the snapshot, which holds
// the current one (SPEC §19). Both were adopted text, and nothing else is in the answer: what the committee had on a changed passage comes
// from the snapshot and from GET /api/passage-ideas, each under its own rule (SPEC §20).
import type { DocumentChanges } from "../core/documentChanges";
import { gate, refuse, type ReadDeps } from "./read";
import { SET_ID } from "./writeKit";

export async function readDocumentChanges(request: Request, deps: ReadDeps): Promise<Response> {
  const allowed = await gate(request, deps, ["public", "redacted"]);
  if (allowed instanceof Response) return allowed;
  const params = new URL(request.url).searchParams;
  const [set, doc] = [params.get("set") ?? "", params.get("doc") ?? ""];
  if (!SET_ID.test(set) || !SET_ID.test(doc)) return refuse(400, "bad-request");
  try {
    // The setting is read with the text: a site closed since the gate looked serves nobody it let in as open.
    const [settings, found] = (await deps.db.batch([
      deps.db.prepare("SELECT visibility FROM instance_settings WHERE id = 1"),
      deps.db
        .prepare(
          "SELECT d.sha, b.sha AS previousSha, b.text AS previous FROM documents d JOIN base_texts b ON b.set_id = d.set_id AND b.doc_id = d.id AND b.sha = d.previous_sha AND b.sha <> d.sha WHERE d.set_id = ? AND d.id = ?",
        )
        .bind(set, doc),
    ])) as [{ results: { visibility: string }[] }, { results: DocumentChanges[] }];
    const visibility = settings.results[0]?.visibility;
    if (allowed.open && visibility !== "public" && visibility !== "redacted") return refuse(503, "unavailable");
    const row = found.results[0];
    if (!row) return refuse(404, "not-found");
    return new Response(JSON.stringify(row), { headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
  } catch {
    console.error("read: document-changes unavailable");
    return refuse(503, "unavailable");
  }
}
