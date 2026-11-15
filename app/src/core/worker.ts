export class WorkerWriteUncertain extends Error {}

export async function postWorkerComment(set: string, number: number, body: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const response = await fetchImpl("/api/comment", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ set, number, body }),
  });
  if (response.status >= 500) throw new WorkerWriteUncertain("Comment result is unknown.");
  if (!response.ok) throw new Error(`Comment refused (${response.status}).`);
  if (response.status !== 201 || response.redirected) throw new WorkerWriteUncertain("Comment result is unknown.");
  try {
    const result: unknown = await response.json();
    if (!result || typeof result !== "object" || !("ok" in result) || result.ok !== true) throw new Error("bad response");
  } catch {
    throw new WorkerWriteUncertain("Comment result is unknown.");
  }
}
