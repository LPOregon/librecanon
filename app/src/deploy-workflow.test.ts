import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
    if: "github.event_name == 'push' && github.ref == 'refs/heads/main'",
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
  { scenario: "main matches", mainSha: sha, lookupStatus: "0", status: 0, deploys: true },
  { scenario: "main moved", mainSha: "2".repeat(40), lookupStatus: "0", status: 0, deploys: false },
  { scenario: "the lookup fails", mainSha: sha, lookupStatus: "1", status: 1, deploys: false },
  { scenario: "the lookup returns no SHA", mainSha: "", lookupStatus: "0", status: 1, deploys: false },
])("checks the live main ref before deploying when $scenario", ({ mainSha, lookupStatus, status, deploys }) => {
  const step = deploy.jobs["deploy"]?.steps?.find(({ run }) => run?.includes("setup_instance.py deploy"));
  const directory = mkdtempSync(join(tmpdir(), "deploy-workflow-"));
  try {
    const result = spawnSync(
      "/bin/bash",
      [
        "-e",
        "-c",
        `
      gh() {
        test "$*" = "api repos/test/repo/git/ref/heads/main --jq .object.sha // empty" || return 2
        printf '%s\\n' "$MAIN_SHA"
        return "$LOOKUP_STATUS"
      }
      uv() { printf '%s\\n' "$*"; }
      ${step?.run}
    `,
      ],
      {
        cwd: directory,
        encoding: "utf8",
        env: {
          INSTANCE_JSON: "{}",
          GITHUB_REPOSITORY: "test/repo",
          GITHUB_SHA: sha,
          MAIN_SHA: mainSha,
          LOOKUP_STATUS: lookupStatus,
        },
      },
    );
    expect(result.status).toBe(status);
    const command = "run setup_instance.py deploy --org sandbox";
    if (deploys) expect(result.stdout).toContain(command);
    else expect(result.stdout).not.toContain(command);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
