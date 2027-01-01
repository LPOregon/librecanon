// The only file that touches pdf.js (SPEC §15): a chosen PDF in, its text and where each piece stands out. The file is read here, in the
// browser, by a worker of its own, and nothing of it is sent, stored or logged.
import { AnnotationMode, getDocument, InvalidPDFException, OPS, PasswordException, PDFWorker } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { withHyphens } from "../core/importPdf/glyphs";
import { unreadable, type RawItem, type RawPage } from "../core/importPdf/lines";
import ReaderWorker from "./pdfWorker?worker";

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_PAGES = 400;
const MAX_CHARS = 1_000_000;
/** One for each word in most files, and one for each letter in some. */
const MAX_PIECES = 500_000;
const MAX_MS = 30_000;

/** Why a file was not read, in words to show as they are. */
export class PdfRefused extends Error {}

/** A page's items in the PDF's own order, placed in points on the page as it is shown (turned and cropped), with y up from its bottom. */
function place(page: PDFPageProxy, items: TextItem[], fonts: Map<string, string>): RawPage {
  const view = page.getViewport({ scale: 1 });
  const placed = items.map((item): RawItem => {
    const [, , c, d, e, f] = item.transform;
    const [x, top] = view.convertToViewportPoint(e, f);
    return {
      str: item.str,
      x,
      y: view.height - top,
      w: item.width * page.userUnit,
      // The font's size, not item.height, which is 0 on the spaces pdf.js adds between words.
      h: Math.hypot(c, d) * page.userUnit,
      font: fonts.get(item.fontName) ?? item.fontName,
    };
  });
  return { width: view.width, height: view.height, items: placed };
}

/**
 * pdf.js names a font object ("g_d0_f3"), and one face is often several of those, so the face's own name is used, which also says its
 * weight. It is known once the page's drawing operations have been read.
 */
function nameFonts(page: PDFPageProxy, items: TextItem[], fonts: Map<string, string>): void {
  for (const { fontName: id } of items) {
    if (fonts.has(id) || !page.commonObjs.has(id)) continue;
    const name: string = page.commonObjs.get(id)?.name?.replace(/^[A-Z]{6}\+/, "") ?? "";
    // A made-up name ("CIDFont+F1", "F2") can stand for different faces in one file.
    fonts.set(id, !name || /^(CIDFont\+)?F\d+$/.test(name) ? `${name} ${id}` : name);
  }
}

/** The characters of the glyphs a page draws, in its order. */
function glyphsOf({ fnArray, argsArray }: Awaited<ReturnType<PDFPageProxy["getOperatorList"]>>): string[] {
  const drawn: string[] = [];
  for (const [i, fn] of fnArray.entries()) {
    if (fn !== OPS.showText) continue;
    for (const glyph of argsArray[i][0] as Array<{ unicode?: string } | number | null>)
      if (glyph && typeof glyph === "object" && glyph.unicode) drawn.push(glyph.unicode);
  }
  return drawn;
}

/** A page's pieces of text, read as they come, so that one page made to hold millions stops at the cap too. */
async function itemsOf(page: PDFPageProxy, count: (items: TextItem[]) => void): Promise<TextItem[]> {
  const reader = page.streamTextContent({ disableNormalization: false, includeMarkedContent: false }).getReader();
  const found: TextItem[] = [];
  for (;;) {
    const { value, done } = (await reader.read()) as { value?: { items: Array<TextItem | object> }; done: boolean };
    if (done) return found;
    const items = value!.items.filter((item): item is TextItem => "str" in item && item.str !== "");
    count(items);
    for (const item of items) found.push(item);
  }
}

async function readPages(loading: PDFDocumentLoadingTask): Promise<RawPage[]> {
  const doc: PDFDocumentProxy = await loading.promise;
  if (doc.numPages > MAX_PAGES) throw new PdfRefused("This PDF has more than 400 pages.");
  const pages: RawPage[] = [];
  const fonts = new Map<string, string>();
  let characters = 0;
  let pieces = 0;
  const add = (more: number) => {
    characters += more;
    if (characters > MAX_CHARS) throw new PdfRefused("This PDF has more than 1,000,000 characters.");
  };
  const count = (items: TextItem[]) => {
    for (const item of items) add(item.str.length);
    pieces += items.length;
    if (pieces > MAX_PIECES) throw new PdfRefused("This PDF has its text in too many pieces to be read here.");
  };
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const items = await itemsOf(page, count);
    const drawn = glyphsOf(await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE }));
    add(drawn.filter((glyph) => glyph === "\u00AD").length); // pdf.js's text has none of them
    nameFonts(page, items, fonts);
    const placed = place(page, items, fonts);
    const texts = withHyphens(
      items.map((item) => item.str),
      drawn,
    );
    pages.push(texts ? { ...placed, items: placed.items.map((item, i) => ({ ...item, str: texts[i]! })) } : { ...placed, unsure: true });
    page.cleanup();
  }
  return pages;
}

/** Throws PdfRefused, or the signal's reason once it is aborted. */
export async function readPdf(file: File, signal: AbortSignal): Promise<RawPage[]> {
  signal.throwIfAborted();
  if (file.size > MAX_BYTES) throw new PdfRefused("This PDF is over 20 MB.");

  let stop!: (reason: unknown) => void;
  const stopped = new Promise<never>((_, reject) => (stop = reject));
  stopped.catch(() => {});
  const onAbort = () => stop(signal.reason);
  signal.addEventListener("abort", onAbort);
  const timer = setTimeout(() => stop(new PdfRefused("Reading this PDF took more than 30 seconds, so it was stopped.")), MAX_MS);

  let port: Worker | undefined;
  let worker: PDFWorker | undefined;
  let loading: PDFDocumentLoadingTask | undefined;
  try {
    const data = new Uint8Array(await Promise.race([file.arrayBuffer(), stopped]));
    port = new ReaderWorker();
    // pdf.js does not listen for the errors of a worker it was given: without this a worker that never starts waits out the time.
    port.addEventListener("error", () => stop(new PdfRefused("The PDF reader stopped. Reload the page, then choose the file again.")));
    // Handed its worker, and no workerSrc set, pdf.js cannot fall back to reading on the page's own thread.
    worker = PDFWorker.create({ port });
    loading = getDocument({
      data,
      worker,
      enableXfa: false,
      useWasm: false,
      useWorkerFetch: false,
      disableFontFace: true,
      useSystemFonts: false,
      stopAtErrors: false,
      verbosity: 0,
      fontExtraProperties: true, // the fonts' names (nameFonts)
      maxImageSize: 0, // no picture is decoded: only the text is wanted
    });
    const pages = await Promise.race([readPages(loading), stopped]);
    const why = unreadable(pages);
    if (why) throw new PdfRefused(why);
    return pages;
  } catch (error) {
    if (signal.aborted || error instanceof PdfRefused) throw error;
    if (error instanceof PasswordException) throw new PdfRefused("This PDF needs a password. Save a copy without one.");
    if (error instanceof InvalidPDFException) throw new PdfRefused("This file is not a PDF, or it is damaged.");
    throw new PdfRefused("This PDF could not be read.");
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
    // A worker that is stuck or never started does not answer, so the goodbye is given a second and no more.
    await Promise.race([loading?.destroy().catch(() => {}), new Promise((done) => setTimeout(done, 1000))]);
    worker?.destroy();
    port?.terminate(); // pdf.js never ends a worker it was given
  }
}
