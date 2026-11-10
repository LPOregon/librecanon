export interface Env {
  /** Fine-grained PAT (Actions read/write on the target repos). Set with `wrangler secret put GH_TOKEN`. */
  GH_TOKEN: string;
  /** Comma-separated `owner/repo:event-type` pairs. Set in wrangler.toml [vars]. */
  TARGETS: string;
}

/**
 * Cron alarm clock (SPEC §15): scheduled Actions are flaky, so the Worker
 * holds the schedules and fires repository_dispatch into GitHub, where
 * Actions does the heavy lifting. No build happens here.
 */
export default {
  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    const targets = env.TARGETS.split(",").map((t) => t.trim()).filter(Boolean);
    await Promise.all(
      targets.map(async (t) => {
        const sep = t.lastIndexOf(":");
        const repo = sep < 0 ? t : t.slice(0, sep);
        const eventType = sep < 0 ? "snapshot" : t.slice(sep + 1);
        const res = await fetch(`https://api.github.com/repos/${repo}/dispatches`, {
          method: "POST",
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${env.GH_TOKEN}`,
            "User-Agent": "bylaws-broker-dispatch",
          },
          body: JSON.stringify({ event_type: eventType }),
        });
        if (!res.ok) throw new Error(`dispatch to ${t} failed with ${res.status}`);
      }),
    );
  },
};
