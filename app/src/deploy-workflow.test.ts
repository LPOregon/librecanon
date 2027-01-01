import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load } from "js-yaml";
import { expect, test } from "vitest";

interface Step {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}

interface Workflow {
  on: Record<string, unknown>;
  concurrency?: Record<string, unknown>;
  jobs: Record<
    string,
    {
      needs?: string[];
      if?: string;
      uses?: string;
      environment?: string;
      permissions?: Record<string, string>;
      secrets?: Record<string, string>;
      steps?: Step[];
    }
  >;
}

function readWorkflow(file: string): Workflow {
  return load(readFileSync(new URL(`../../.github/workflows/${file}.yml`, import.meta.url), "utf8")) as Workflow;
}

const ci = readWorkflow("ci");
const deploy = readWorkflow("deploy");
const release = readWorkflow("release");
const pages = readWorkflow("pages");
const steps = (workflow: Workflow) => Object.values(workflow.jobs).flatMap((job) => job.steps ?? []);
const checks = Object.keys(ci.jobs)
  .filter((job) => job !== "deploy" && job !== "automerge")
  .sort();
const sha = "1".repeat(40);

test("cancels superseded PR runs while each main push keeps a CI run", () => {
  expect(ci.concurrency).toEqual({
    group: "ci-${{ github.event_name == 'pull_request' && github.ref || github.run_id }}",
    "cancel-in-progress": "${{ github.event_name == 'pull_request' }}",
  });
});

test("deploys only a main push that passed every CI job", () => {
  expect(ci.jobs["deploy"]).toMatchObject({
    if: "github.event_name == 'push' && github.ref == 'refs/heads/main' && needs.static.outputs.sandbox_unchanged != 'true'",
    uses: "./.github/workflows/deploy.yml",
  });
  expect(ci.jobs["deploy"]?.needs?.toSorted()).toEqual(checks);
  expect(ci.jobs["deploy"]?.permissions).toEqual({ contents: "read" });
  // passed by name so the `sandbox` environment secret resolves in the called workflow (#135)
  expect(ci.jobs["deploy"]?.secrets).toEqual({ CLOUDFLARE_API_TOKEN: "${{ secrets.CLOUDFLARE_API_TOKEN }}" });
  expect(Object.keys(deploy.on)).toEqual(["workflow_call"]);
});

test("builds the checked revision under the sandbox deployment lock", () => {
  const checkout = deploy.jobs["deploy"]?.steps?.find((step) => step.uses?.startsWith("actions/checkout@"));
  expect(checkout?.with?.["ref"]).toBe("${{ github.sha }}");
  expect(deploy.concurrency).toEqual({ group: "deploy", queue: "max" });
  expect(deploy.jobs["deploy"]?.permissions).toEqual({ contents: "read" });
  expect(deploy.jobs["deploy"]?.environment).toBe("sandbox");
});

test("merges only Dependabot-authored pull requests that passed every CI job", () => {
  expect(ci.jobs["automerge"]?.if).toBe("github.event_name == 'pull_request' && github.event.pull_request.user.login == 'dependabot[bot]'");
  expect(ci.jobs["automerge"]?.needs?.toSorted()).toEqual(checks);
});

test("passes the checked PR head as the atomic merge precondition", () => {
  const step = ci.jobs["automerge"]?.steps?.find(({ run }) => run?.includes("gh pr merge"));
  expect(step?.env?.["PR_HEAD_SHA"]).toBe("${{ github.event.pull_request.head.sha }}");
  const result = spawnSync("/bin/bash", ["-e", "-c", `gh() { printf '%s\\n' "$@"; }\n${step?.run}`], {
    encoding: "utf8",
    env: { PR_HEAD_SHA: sha, PR_URL: "https://github.com/test/repo/pull/1" },
  });
  expect(result.status).toBe(0);
  expect(result.stdout.trim().split("\n")).toEqual([
    "pr",
    "merge",
    "--squash",
    "--match-head-commit",
    sha,
    "https://github.com/test/repo/pull/1",
  ]);
});

test.each([
  { scenario: "main has the same sandbox inputs", diffStatus: "0", status: 0, deploys: true },
  { scenario: "main changed sandbox inputs", diffStatus: "1", status: 0, deploys: false },
  { scenario: "the comparison fails", diffStatus: "128", status: 128, deploys: false },
])("compares sandbox inputs with live main before deploying when $scenario", ({ diffStatus, status, deploys }) => {
  const step = deploy.jobs["deploy"]?.steps?.find(({ run }) => run?.includes("setup.js deploy"));
  const directory = mkdtempSync(join(tmpdir(), "deploy-workflow-"));
  mkdirSync(join(directory, "release"));
  try {
    const result = spawnSync(
      "/bin/bash",
      [
        "-e",
        "-c",
        `
      git() { test -z "\${CLOUDFLARE_API_TOKEN:-}" && test "$*" = "-c credential.helper=!gh auth git-credential fetch --no-tags --depth=1 origin refs/heads/main"; }
      bash() { test -z "\${CLOUDFLARE_API_TOKEN:-}" && test "$*" = "tools/sandbox-unchanged.sh $GITHUB_SHA FETCH_HEAD" || return 2; return "$DIFF_STATUS"; }
      node() { test "\${CLOUDFLARE_API_TOKEN:-}" = the-token || return 3; printf '%s\\n' "$*"; }
      ${step?.run}
    `,
      ],
      {
        cwd: directory,
        encoding: "utf8",
        env: {
          GITHUB_REPOSITORY: "test/repo",
          GITHUB_SHA: sha,
          RUNNER_TEMP: directory,
          DIFF_STATUS: diffStatus,
          CLOUDFLARE_API_TOKEN: "the-token",
        },
      },
    );
    expect(result.status).toBe(status);
    const command = "npm/setup.js deploy --org sandbox --feed feed";
    if (deploys) expect(result.stdout).toContain(command);
    else expect(result.stdout).not.toContain(command);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

// The deploy job holds the sandbox token and the release build makes what every instance installs: the check there needs no download.
test.each([
  ["deploy", deploy],
  ["release", release],
])("%s.yml runs the release check with the runner's own Python", (_name, workflow) => {
  expect(steps(workflow).filter((step) => step.uses?.startsWith("astral-sh/"))).toEqual([]);
  expect(steps(workflow).flatMap((step) => step.run?.match(/\S+ tools\/check_release\.py/g) ?? [])).toEqual([
    "python3 tools/check_release.py",
  ]);
});

test.each([
  ["ci", ci],
  ["deploy", deploy],
  ["release", release],
  ["pages", pages],
])("%s.yml installs packages without their install scripts", (_name, workflow) => {
  const installs = steps(workflow).flatMap((step) => step.run?.match(/^.*\bnpm\b.* ci\b.*$/gm) ?? []);
  expect(installs.length).toBeGreaterThan(0);
  expect(installs.filter((line) => !line.includes("--ignore-scripts"))).toEqual([]);
});

test("publishes the release as a draft, says how long instances wait, and stages the package without lifecycle scripts", () => {
  const publish = release.jobs["publish"]?.steps ?? [];
  expect(publish.find((step) => step.run?.includes("gh release create"))?.run).toContain("--draft");
  expect(publish.find((step) => step.run?.includes("stage publish"))?.run).toMatch(/stage publish .*--ignore-scripts/);
  const wait = publish.find((step) => step.run?.includes("GITHUB_STEP_SUMMARY"));
  const directory = mkdtempSync(join(tmpdir(), "release-wait-"));
  mkdirSync(join(directory, "release/feed"), { recursive: true });
  try {
    for (const security of [true, false]) {
      writeFileSync(join(directory, "release/feed/release.json"), JSON.stringify({ security }));
      const summary = join(directory, `summary-${security}`);
      const result = spawnSync("/bin/bash", ["-e", "-c", wait?.run ?? "exit 9"], {
        cwd: directory,
        encoding: "utf8",
        env: { PATH: process.env["PATH"], GITHUB_STEP_SUMMARY: summary },
      });
      expect(result.status).toBe(0);
      expect(readFileSync(summary, "utf8")).toBe(`Security release (48-hour wait): ${security}\n`);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

const lock = (packages: Record<string, string>) =>
  JSON.stringify({
    packages: { "": { version: "0.0.0" }, ...Object.fromEntries(Object.entries(packages).map(([k, v]) => [k, { version: v }])) },
  });

// Runs the release build's package summary against a last release with `before` as its lock file ("" tag: there is no release yet).
function changedPackages(tag: string, before: string, after: string) {
  const step = release.jobs["build"]?.steps?.find((s) => s.run?.includes("gh release list"));
  const directory = mkdtempSync(join(tmpdir(), "release-changes-"));
  mkdirSync(join(directory, "app"));
  try {
    writeFileSync(join(directory, "old.json"), before);
    writeFileSync(join(directory, "app/package-lock.json"), after);
    const result = spawnSync(
      "/bin/bash",
      [
        "-e",
        "-c",
        `
      gh() {
        case "$1 $2" in
          "release list") test "$*" = 'release list --exclude-drafts --exclude-pre-releases --limit 1 --json tagName --jq .[0].tagName // ""' || return 2; echo "$TAG" ;;
          api*) test "$*" = "api -H Accept: application/vnd.github.raw+json repos/test/repo/contents/app/package-lock.json?ref=$TAG" || return 2; cat old.json ;;
          *) return 2 ;;
        esac
      }
      ${step?.run ?? "exit 9"}
    `,
      ],
      {
        cwd: directory,
        encoding: "utf8",
        env: { PATH: process.env["PATH"], RUNNER_TEMP: directory, GH_REPO: "test/repo", TAG: tag, GITHUB_STEP_SUMMARY: "summary" },
      },
    );
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    return readFileSync(join(directory, "summary"), "utf8");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("lists the npm packages changed since the last release before any package is installed", () => {
  const before = lock({
    "node_modules/same": "1.0.0",
    "node_modules/up": "1.0.0",
    "node_modules/gone": "2.0.0",
    "node_modules/@scope/twice": "1.0.0",
    "node_modules/up/node_modules/@scope/twice": "2.0.0",
  });
  const after = lock({
    "node_modules/same": "1.0.0",
    "node_modules/up": "1.1.0",
    "node_modules/new": "3.0.0",
    "node_modules/@scope/twice": "1.0.0",
    "node_modules/up/node_modules/@scope/twice": "2.1.0",
  });
  expect(changedPackages("v1.0.0", before, after).trim().split("\n")).toEqual([
    "## npm packages changed since v1.0.0",
    "",
    "| Package | Old | New |",
    "| --- | --- | --- |",
    "| @scope/twice | 1.0.0, 2.0.0 | 1.0.0, 2.1.0 |",
    "| gone | 2.0.0 | none |",
    "| new | none | 3.0.0 |",
    "| up | 1.0.0 | 1.1.0 |",
  ]);
  expect(changedPackages("v1.0.0", after, after)).toContain("No package versions changed.");
  expect(changedPackages("", before, after)).toBe("First release: there is no earlier release to compare the npm packages with.\n");
  const build = release.jobs["build"]?.steps ?? [];
  const at = build.findIndex((step) => step.run?.includes("gh release list"));
  expect(at).toBeGreaterThan(-1);
  expect(at).toBeLessThan(build.findIndex((step) => step.run?.startsWith("npm ")));
});

test("builds the public site in a job that cannot sign in as the repository", () => {
  for (const job of Object.values(pages.jobs)) {
    if (job.permissions?.["id-token"] === "write") expect(job.steps?.filter((step) => step.run)).toEqual([]);
    else expect(job.permissions).toEqual({ contents: "read" });
  }
  expect(Object.values(pages.jobs).filter((job) => job.permissions?.["id-token"] === "write")).toHaveLength(1);
});

test("waits five days for npm version updates and leaves the other ecosystem at the platform's default", () => {
  const { updates } = load(readFileSync(new URL("../../.github/dependabot.yml", import.meta.url), "utf8")) as {
    updates: { "package-ecosystem": string; cooldown?: unknown }[];
  };
  expect(Object.fromEntries(updates.map((u) => [u["package-ecosystem"], u.cooldown]))).toEqual({
    "github-actions": undefined,
    npm: { "default-days": 5 },
  });
});

// A spec that launched WebKit itself passed where WebKit was installed and failed in CI's Chromium shards.
test("no browser test takes WebKit or Firefox for itself: a project does, and CI installs that one where the project runs", () => {
  const dir = join(import.meta.dirname, "../e2e");
  const specs = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
  expect(specs.length).toBeGreaterThan(50);
  const takes = /import \{[^}]*\b(?:firefox|webkit)\b[^}]*\} from "@playwright\/test"/;
  expect(specs.filter((f) => takes.test(readFileSync(join(dir, f), "utf8")))).toEqual([]);
});
