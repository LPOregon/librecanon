// Test-only entry point. Keep the existing tests' unconfigured Access unless the policy test opts in.
import { createWorker } from "../../worker/index";
import { ISSUER } from "./constants.mjs";

const policy = createWorker((url, init) => {
  if (url !== "https://api.cloudflare.com/client/v4/accounts/e2e/access/policies/e2e") {
    return Promise.reject(new Error("Unexpected Access policy URL"));
  }
  return fetch(`${ISSUER}/policy`, init);
});

export default {
  async fetch(...[request, env, ctx]: Parameters<typeof policy.fetch>) {
    const access =
      request.headers.get("x-e2e-policy") === "on" ? { CF_ACCESS_TOKEN: "e2e", CF_ACCOUNT_ID: "e2e", CF_ACCESS_POLICY_ID: "e2e" } : {};
    // Compare Worker entry and response time with the browser's request timings in Playwright traces.
    const started = Date.now();
    const response = await policy.fetch(request, { ...env, ...access }, ctx);
    response.headers.set("Server-Timing", `worker;dur=${Date.now() - started};desc="started ${started}"`);
    return response;
  },
};
