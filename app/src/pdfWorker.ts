// pdf.js's worker as a chunk of the app's own: pdfText.ts starts it with Vite's ?worker, so the build emits .js (release.mjs
// refuses .mjs). The legacy build, as in pdfText.ts: the other one fails on a browser a year old.
import "pdfjs-dist/legacy/build/pdf.worker.min.mjs";
