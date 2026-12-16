import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
      git() { test "$*" = "-c credential.helper=!gh auth git-credential fetch --no-tags --depth=1 origin refs/heads/main"; }
      bash() { test "$*" = "tools/sandbox-unchanged.sh $GITHUB_SHA FETCH_HEAD" || return 2; return "$DIFF_STATUS"; }
      node() { printf '%s\\n' "$*"; }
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
