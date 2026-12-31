import { expect, it } from "vitest";
import { roleNow } from "./roleNow";

it("says what the person is now and what their words can become", () => {
  expect(roleNow("alternate", "suggest")).toBe("You are an alternate now. Your words are kept: send them as suggested wording.");
  expect(roleNow("nonvoting", "suggest")).toMatch(/^You are a non-voting member now\. /);
  expect(roleNow("alternate", "closed", "7")).toContain("#7 takes no suggested wording");
  expect(roleNow("alternate", "copy", "7")).toContain("suggest them on the page of #7");
  expect(roleNow("alternate", "copy")).toBe("You are an alternate now. Your words are kept in this browser: copy what you need.");
  expect(roleNow("alternate", "only")).toContain("carries no title and no reason");
  for (const can of ["suggest", "only", "held", "asked", "closed", "copy"] as const)
    expect(roleNow("alternate", can)).not.toContain("undefined");
  expect(roleNow(undefined, "suggest")).toMatch(/^You have no role on this committee now\. /);
});
