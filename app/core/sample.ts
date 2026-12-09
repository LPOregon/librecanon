// The hosted sample build (`npm run sample`, SPEC §13): a read-only copy of the fixture with no Worker behind it.
import { atom } from "nanostores";

declare const __SAMPLE__: boolean;
export const SAMPLE = typeof __SAMPLE__ !== "undefined" && __SAMPLE__;
/** Counts each tap on a sign-in or write control in the sample, so the banner can answer it. */
export const sampleAsked = atom(0);
