import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { ensureDatabase } from "./database";
import { checkRestoreKey, ensureKey, type KeyOptions } from "./members";
import { EMAIL, pkg, refused, world, writes } from "./testkit";

const SCRIPT = "librecanon-acme";
const setup = async () => {
  const w = world();
  const { id } = await ensureDatabase(w.c, "acme", pkg());
  w.state.scripts.set(SCRIPT, { versions: [], live: "", secrets: new Map(), crons: [], subdomain: null });
  return { w, id };
};
const opts = (env: NodeJS.ProcessEnv, more: Partial<KeyOptions> = {}): KeyOptions => ({
  adminName: "Ada Admin",
  email: () => EMAIL,
  env,
  ...more,
});
/** As the command runs them: the backup is checked first, and what it answered is what `ensureKey` installs. */
const restoring = async (w: ReturnType<typeof world>, id: string, file: string, o: KeyOptions) =>
  ensureKey(w.c, SCRIPT, id, { ...o, restore: await checkRestoreKey(o, file) });
const roster = (w: ReturnType<typeof world>) => w.db("librecanon-acme").prepare("SELECT name, admin FROM members").all();
const KEY = "ab".repeat(32);
const noSecretsLeft = (w: ReturnType<typeof world>, ...values: string[]) => {
  const sent = JSON.stringify(w.state.requests).toLowerCase();
  for (const v of [EMAIL, ...values]) expect(sent).not.toContain(v.toLowerCase());
};

describe("ensureKey", () => {
  it("secrets_first_run_and_rerun", async () => {
    const { w, id } = await setup();
    const shown: string[] = [];
    const first = await ensureKey(w.c, SCRIPT, id, opts({}, { show: (k) => shown.push(k) }));
    const key = first.shown!;
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(shown).toEqual([key]);
    expect(w.script(SCRIPT)!.secrets.get("FINGERPRINT_KEY")).toBe(key);
    expect(roster(w)).toEqual([{ name: "Ada Admin", admin: 1 }]);
    noSecretsLeft(w, key); // the key reaches Cloudflare only as the secret's text, which the fake's record replaces
    await refused(ensureKey(w.c, SCRIPT, id, opts({})), "FINGERPRINT_KEY");
    expect((await ensureKey(w.c, SCRIPT, id, opts({ FINGERPRINT_KEY: key }))).shown).toBeUndefined();
    const puts = writes(w).filter((r) => r.path.endsWith("/secrets") && (r.body as { name: string }).name === "FINGERPRINT_KEY");
    expect(puts, "the key is set once").toHaveLength(1);
  });

  it("existing_key_is_checked_against_the_roster", async () => {
    const { w, id } = await setup();
    const key = (await ensureKey(w.c, SCRIPT, id, opts({}))).shown!;
    const before = writes(w).length;
    await refused(ensureKey(w.c, SCRIPT, id, opts({ FINGERPRINT_KEY: "nonsense" })), "16 characters");
    await refused(ensureKey(w.c, SCRIPT, id, opts({ FINGERPRINT_KEY: "cd".repeat(32) })), "match no member");
    await refused(ensureKey(w.c, SCRIPT, id, opts({ FINGERPRINT_KEY: key }, { email: () => "typo@example.org" })), "match no member");
    expect(writes(w).length, "nothing is written with a key or address that matches nobody").toBe(before);
    await ensureKey(w.c, SCRIPT, id, opts({ FINGERPRINT_KEY: key }));
    await ensureKey(w.c, SCRIPT, id, opts({ FINGERPRINT_KEY: key }, { adminName: "Bea", email: () => "new@example.org", newAdmin: true }));
    expect(roster(w)).toEqual([
      { name: "Ada Admin", admin: 1 },
      { name: "Bea", admin: 1 },
    ]);
  });

  it("an existing key with no admin name is left as it is", async () => {
    const { w, id } = await setup();
    await ensureKey(w.c, SCRIPT, id, opts({}));
    expect(await ensureKey(w.c, SCRIPT, id, { email: () => EMAIL, env: {} })).toEqual({ inPlace: true });
    await refused(ensureKey((await setup()).w.c, SCRIPT, id, { email: () => EMAIL, env: {} }), "--admin-name");
  });

  it("a_new_instance_takes_a_stored_key_only_with_its_backup", async () => {
    const { w, id } = await setup();
    const dir = mkdtempSync(join(tmpdir(), "setup-test-"));
    const backup = join(dir, "backup.json");
    writeFileSync(
      backup,
      JSON.stringify({
        members: [
          { fingerprint: await fingerprint(EMAIL, KEY), admin: 1 },
          { fingerprint: await fingerprint("bea@example.org", KEY), admin: 0 },
        ],
      }),
    );
    const good = { FINGERPRINT_KEY: KEY };
    await refused(ensureKey(w.c, SCRIPT, id, opts(good)), "--restore-key");
    await refused(restoring(w, id, backup, opts({})), "set FINGERPRINT_KEY");
    await refused(restoring(w, id, backup, opts({ FINGERPRINT_KEY: "short" })), "16 characters");
    for (const wrong of [
      opts({ FINGERPRINT_KEY: "cd".repeat(32) }),
      opts(good, { email: () => "typo@example.org" }),
      opts(good, { email: () => "bea@example.org" }),
    ])
      await refused(restoring(w, id, backup, wrong), "no admin in that backup");
    expect(
      writes(w).filter((r) => !r.path.endsWith("/schedules") && r.path.includes("/scripts/")),
      "a refused run installs nothing",
    ).toEqual([]);
    expect(roster(w)).toEqual([]);
    const shown: string[] = [];
    const done = await restoring(w, id, backup, opts(good, { show: (k) => shown.push(k) }));
    expect(done.shown, "a stored key is not shown again").toBeUndefined();
    expect(shown).toEqual([]);
    expect(w.script(SCRIPT)!.secrets.get("FINGERPRINT_KEY")).toBe(KEY);
    const order = writes(w).map((r) => (r.path.endsWith("/secrets") ? "key" : "admin"));
    expect(order.at(-1), "the key goes in last, so a failed admin insert leaves a new instance that reruns cleanly").toBe("key");
    // Now the Worker holds a key: the backup check and the roster check both still apply.
    await refused(restoring(w, id, backup, opts({ FINGERPRINT_KEY: "cd".repeat(32) })), "no admin in that backup");
    await restoring(w, id, backup, opts(good));
    noSecretsLeft(w, KEY);
  });

  it("restore_key_reads_gzip_and_rejects_a_bad_trailer", async () => {
    const { w, id } = await setup();
    const dir = mkdtempSync(join(tmpdir(), "setup-test-"));
    const file = join(dir, "backup.json.gz");
    const payload = gzipSync(JSON.stringify({ members: [{ fingerprint: await fingerprint(EMAIL, KEY), admin: 1 }] }));
    writeFileSync(file, payload.subarray(0, payload.length - 4));
    await refused(restoring(w, id, file, opts({ FINGERPRINT_KEY: KEY })), "cannot read the backup");
    expect(w.script(SCRIPT)!.secrets.has("FINGERPRINT_KEY")).toBe(false);
    writeFileSync(file, payload);
    expect((await restoring(w, id, file, opts({ FINGERPRINT_KEY: KEY }))).shown).toBeUndefined();
    expect(w.script(SCRIPT)!.secrets.get("FINGERPRINT_KEY")).toBe(KEY);
  });

  it("refuses a key in the environment when the instance has none", async () => {
    const { w, id } = await setup();
    await refused(ensureKey(w.c, SCRIPT, id, opts({ FINGERPRINT_KEY: KEY })), "--restore-key");
  });
});
