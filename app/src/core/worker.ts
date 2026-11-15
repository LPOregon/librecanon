import type { ProposalProjection } from "./read";

export class WorkerWriteUncertain extends Error {}

export async function postWorkerComment(
  set: string,
  number: number,
  body: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl("/api/comment", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ set, number, body }),
    });
  } catch {
    throw new WorkerWriteUncertain("The result could not be confirmed. Refresh before trying again.");
  }
  if (response.status >= 500) throw new WorkerWriteUncertain("The result could not be confirmed. Refresh before trying again.");
  if (!response.ok) throw new Error(`Comment refused (${response.status}).`);
  if (response.status !== 201 || response.redirected) {
    throw new WorkerWriteUncertain("The result could not be confirmed. Refresh before trying again.");
  }
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new WorkerWriteUncertain("The result could not be confirmed. Refresh before trying again.");
  }
  if (
    !result ||
    typeof result !== "object" ||
    !("ok" in result) ||
    result.ok !== true ||
    !("url" in result) ||
    typeof result.url !== "string" ||
    result.url.trim() === ""
  ) {
    throw new WorkerWriteUncertain("The result could not be confirmed. Refresh before trying again.");
  }
  return result.url;
}

export async function fetchWorkerProposal(
  number: number,
  fetchImpl: typeof fetch = fetch,
): Promise<ProposalProjection> {
  const response = await fetchImpl(`/api/proposal/${number}`, { cache: "no-store" });
  if (!response.ok || response.redirected) {
    throw new Error(`Proposal read-back failed (${response.status}).`);
  }
  const body: unknown = await response.json();
  if (
    !body ||
    typeof body !== "object" ||
    !("set" in body) ||
    typeof body.set !== "string" ||
    !("documents" in body) ||
    typeof body.documents !== "object" ||
    body.documents === null ||
    !("proposal" in body) ||
    typeof body.proposal !== "object" ||
    body.proposal === null
  ) {
    throw new Error("Proposal read-back invalid.");
  }
  return body as ProposalProjection;
}
