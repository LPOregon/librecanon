import livedIn from "./playwright.lived-in.config";

// The lived-in Worker and Access stub again, for the marketing page's pictures: `npm run site:shots` (after `build`, before `site`).
export default { ...livedIn, testMatch: "**/site-shots.ts" };
