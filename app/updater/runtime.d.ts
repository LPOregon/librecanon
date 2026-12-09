// The app has no @cloudflare/workers-types: only what updater/index.ts uses of the Workers runtime is declared here.
declare module "cloudflare:workers" {
  export class WorkerEntrypoint<E = unknown> {
    constructor(ctx: ExecutionContext, env: E);
    protected ctx: ExecutionContext;
    protected env: E;
  }
}

interface ExecutionContext {
  exports: { Step: { fetch: typeof fetch } };
}

interface ScheduledController {
  scheduledTime: number;
  cron: string;
}
