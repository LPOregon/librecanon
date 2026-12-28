import { expect, test } from "@playwright/test";
import { patch, proposal } from "./helpers";

// Step 7 checks: dark theme stays legible, phone width doesn't scroll sideways.
test("dark mode keeps text legible", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("heading", { name: "The Birthday Party", exact: true })).toBeVisible();
  const [fg, bg] = await page.evaluate(() => {
    const s = getComputedStyle(document.body);
    return [s.color, s.backgroundColor];
  });
  expect(fg).not.toBe(bg);
});

test("360px wide has no horizontal scroll", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/#/birthday-party/combine?sel=4.2,4.3");
  await expect(page.getByText("#4.2 and #4.3 change the same words")).toBeVisible();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(1);
});

test("a proposal that is Behind the adopted text has no horizontal scroll at 360px", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "4.2"), { behind: { onto: "adopted", result: "rebased" } });
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.getByText("Its author, the chair or an admin can update it.")).toBeVisible();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(1);
});

// WCAG 2 contrast. Tokens are oklch/light-dark(), so the browser resolves them: a probe element
// takes the computed colour and a 1px canvas turns it into sRGB.
const PAIRS: [string, string][] = [
  ["--ink", "--paper"],
  ["--ink-2", "--paper"],
  ["--ink-2", "--surface"],
  ["--ink-2", "--gold-wash"],
  ["--ins-fg", "--ins-bg"],
  ["--del-fg", "--del-bg"],
  ["--on-gold", "--gold"],
  ["--warn", "--warn-bg"],
  ["--danger", "--paper"],
];

for (const scheme of ["light", "dark"] as const) {
  test(`text contrast is at least 4.5:1 (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/#/birthday-party");
    const ratios = await page.evaluate((pairs) => {
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const probe = document.body.appendChild(document.createElement("div"));
      const rgb = (token: string) => {
        probe.style.color = `var(${token})`;
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = "#000";
        ctx.fillStyle = getComputedStyle(probe).color;
        ctx.fillRect(0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
      };
      const lum = ([r, g, b]: number[]) => {
        const [R, G, B] = [r, g, b].map((v) => {
          const c = v / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * R + 0.7152 * G + 0.0722 * B;
      };
      const out = pairs.map(([fg, bg]) => {
        const [a, b] = [lum(rgb(fg)), lum(rgb(bg))].sort((x, y) => y - x);
        return { pair: `${fg} on ${bg}`, ratio: (a + 0.05) / (b + 0.05) };
      });
      probe.remove();
      return out;
    }, PAIRS);
    for (const { pair, ratio } of ratios) expect(ratio, pair).toBeGreaterThanOrEqual(4.5);
  });
}

// Every route the other specs visit, at phone width.
for (const route of [
  "/#/birthday-party",
  "/#/birthday-party/combine?sel=2,3,4.2,6,7,8,9",
  "/#/birthday-party/text",
  "/#/lp-national/text",
  "/#/birthday-party/p/4.2",
  "/#/birthday-party/p/1",
  "/#/birthday-party/join",
  "/#/nope",
]) {
  test(`no horizontal scroll at 360px: ${route}`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(route);
    await expect(page.locator("h1, h2").first()).toBeVisible();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over).toBeLessThanOrEqual(1);
  });
}

// DESIGN §7: the chosen side of a segmented control is told from the other by its ground, at least 3:1, in dark too.
test("the chosen side of a segmented control stands out in dark", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/#/birthday-party/combine?sel=2");
  const view = page.locator(".seg:visible").first();
  await expect(view).toBeVisible();
  const ratio = await view.evaluate((seg) => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const lum = (color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [R, G, B] = Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)).map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * R! + 0.7152 * G! + 0.0722 * B!;
    };
    const chosen = seg.querySelector("label:has(:checked)")!;
    const [a, b] = [lum(getComputedStyle(chosen).backgroundColor), lum(getComputedStyle(seg).backgroundColor)].sort((x, y) => y - x);
    return (a! + 0.05) / (b! + 0.05);
  });
  expect(ratio).toBeGreaterThanOrEqual(3);
});
