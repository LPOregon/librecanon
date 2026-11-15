import { expect, it } from "vitest";
import { postWorkerComment, WorkerWriteUncertain } from "./worker";

it("posts a comment through the Worker without a personal credential", async () => {
  let request: RequestInit | undefined;
  await postWorkerComment("lpo", 7, "A comment", (async (url, init) => {
    expect(url).toBe("/api/comment");
    request = init;
    return new Response(JSON.stringify({ ok: true }), { status: 201 });
  }) as typeof fetch);
  expect(request?.method).toBe("POST");
  expect(new Headers(request?.headers).has("authorization")).toBe(false);
  expect(JSON.parse(String(request?.body))).toEqual({ set: "lpo", number: 7, body: "A comment" });
});

it("reports a refusal without exposing response details", async () => {
  await expect(postWorkerComment("lpo", 7, "A comment", (async () => new Response("private", { status: 403 })) as typeof fetch)).rejects.toThrow("Comment refused (403).");
});

it("treats server failures as an unknown write outcome", async () => {
  await expect(postWorkerComment("lpo", 7, "A comment", (async () => new Response("private", { status: 502 })) as typeof fetch)).rejects.toBeInstanceOf(WorkerWriteUncertain);
});

it("does not treat a login page or malformed success as a confirmed write", async () => {
  for (const response of [new Response("<html>Sign in</html>"), new Response("{}", { status: 201 }), new Response("not JSON", { status: 201 })]) {
    await expect(postWorkerComment("lpo", 7, "A comment", (async () => response) as typeof fetch)).rejects.toBeInstanceOf(WorkerWriteUncertain);
  }
});
