import { WorkerEntrypoint } from "cloudflare:workers";
import { answerStep, callStep, run, type Deps, type Env } from "./run";

declare const __ENGINE_VERSION__: string; // the release tag, defined by `wrangler deploy --define` (scripts/release.mjs)

// `fetch` is wrapped: a Workers `fetch` called as a method of another object throws "Illegal invocation".
const deps = (): Deps => ({
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  self: __ENGINE_VERSION__,
});

// One heavy job per call (the database steps, an asset bucket, a version upload): its own invocation has its own subrequest budget.
export class Step extends WorkerEntrypoint<Env> {
  fetch(request: Request): Promise<Response> {
    return answerStep(this.env, request, deps());
  }
}

export default {
  // Awaited, not `waitUntil`: the run needs more than the 30 s that `waitUntil` allows after a response, and a cron has no response.
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    await run(env, (job) => callStep(ctx.exports.Step, job), deps());
  },
};
