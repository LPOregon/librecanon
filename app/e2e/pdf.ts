// PDFs for the specs that set a set up from one. The two in fixtures/pdf/ were printed once from the .html beside each, with this, because
// a PDF printed in the test would break its lines by the fonts of the machine: node e2e/pdf.ts prints them again.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Browser, chromium } from "@playwright/test";

/** The page printed on Letter paper. `footer`: words printed at the foot of every page, with its number after them. */
export async function pdfOf(browser: Browser, html: string, { footer }: { footer?: string } = {}): Promise<Buffer> {
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready.then(() => null));
    return await page.pdf({
      format: "Letter",
      margin: { top: "1in", bottom: "1in", left: "1in", right: "1in" },
      displayHeaderFooter: footer !== undefined,
      headerTemplate: "<span></span>",
      footerTemplate: `<div style="width:100%;font-size:9px;text-align:center">${footer} – <span class="pageNumber"></span></div>`,
    });
  } finally {
    await page.close();
  }
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, "..");
  const font = readFileSync(
    resolve(root, "node_modules/@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2"),
  ).toString("base64");
  const style = `<style>
    @font-face { font-family: Source; src: url(data:font/woff2;base64,${font}); font-weight: 200 900; }
    body { font: 11pt/1.35 Source; margin: 0 } h1 { font-size: 17pt } h2 { font-size: 13pt } h3 { font-size: 11pt; margin: 1em 0 0 }
    p { margin: 0 0 0.9em } .page { break-before: page } td { vertical-align: top; width: 2in; padding: 4pt }
  </style>`;
  const browser = await chromium.launch();
  for (const [name, footer] of [["two-documents", "Charter and Bylaws of The Birthday Party"], ["no-headings"]] as const) {
    const at = resolve(root, `../fixtures/pdf/${name}`);
    writeFileSync(`${at}.pdf`, await pdfOf(browser, style + readFileSync(`${at}.html`, "utf8"), footer ? { footer } : {}));
  }
  await browser.close();
}
