import type { FieldErrors } from "../../core/fieldProblems";
import type { refusalText, WriteRequest } from "../../core/client";

/**
 * What the Admin screen shares with its section components (SPEC §15): the write path, the one result line each section reports
 * under, and the busy flag every control reads. The screen builds it over its own state, so reading `busy` or `error` through it
 * subscribes to the screen's atoms; the sections own only their forms.
 */
export type AdminContext = {
  readonly isAdmin: boolean;
  readonly setId: string;
  /** A result that could not be known keeps every write off until the record has been read again. */
  readonly blocked: boolean;
  busy: boolean;
  error: string | null;
  notice: string | null;
  problems: string[];
  /** The section whose heading (`admin-<area>`) the last result belongs under. */
  area: string;
  /** The field a refusal is about (DESIGN §7): its id -> the reason. */
  fieldErr: FieldErrors;
  /** Every action goes through `saveWrite`; returns the Worker's answer when it accepted the request. */
  run(
    where: string,
    label: string,
    request: WriteRequest,
    fields?: (problems: string[]) => FieldErrors,
    readPrivate?: () => Promise<unknown>,
  ): Promise<Record<string, unknown> | null>;
  fa(id: string): { id: string; "aria-invalid": boolean | undefined; "aria-describedby": string | undefined };
  /** Typing in a marked field takes its mark off. */
  unmark(e: Event): void;
  refusedWords(r: Parameters<typeof refusalText>[0]): string;
  toast(label: string): void;
  /** After `clear-set` answered: reads the roster again and returns the sign-in list's part of the answer (a failed step, a large removal held back) for the notice. */
  clearedPeople(data: Record<string, unknown>): Promise<string>;
  /** A founding chair's import or seed changes what they may do: read the rights again, keep the focus. */
  followGrant(): Promise<void>;
};
