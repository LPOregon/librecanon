// A suggestion its author asked, on its own page, to make again on the current text: Text opens the box on it and forgets this. Kept in
// memory only, so a reload drops it; `owner` is the person who pressed.
import { atom } from "nanostores";

export const again = atom<{ owner: string; set: string; ideaId: string } | null>(null);
