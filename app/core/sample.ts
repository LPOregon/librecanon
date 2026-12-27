// The hosted sample build (`npm run sample`, SPEC §13): a read-only copy of a lived-in instance with no Worker behind it.
import { atom } from "nanostores";

declare const __SAMPLE__: boolean;
export const SAMPLE = typeof __SAMPLE__ !== "undefined" && __SAMPLE__;
/** Counts each tap on a sign-in or write control in the sample, so the banner can answer it. */
export const sampleAsked = atom(0);
/** The sample's saved answer to a public read, beside its snapshot: `/api/editions/s/draft-1` is `data/editions/s/draft-1.json`. */
export const sampleFile = (api: string): string => `data${api.slice("/api".length).replace(/[?=&]/g, "-")}.json`;
/** Where to read a public `/api/*` answer: the Worker, or in the sample the file worker/sample.gen.ts saved. */
export const publicRead = (api: string): string => (SAMPLE ? `./${sampleFile(api)}` : api);
