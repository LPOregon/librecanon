// The SQL that adds or updates one member (SPEC.md §10, Members and roles), for the first admin and for anyone added by hand
// before the Admin screen exists. The email is turned into its fingerprint and is never part of the output or of any error message.
import { ROLES, fingerprint, isSafeName } from "./members";

const SET_ID = /^[a-z0-9][a-z0-9-]*$/;
const MIN_KEY = 16;

export type NewMember = {
  email: string;
  /** The display name recorded on everything this person writes. */
  name: string;
  /** The Worker's FINGERPRINT_KEY. */
  key: string;
  admin?: boolean;
  /** set id → role */
  roles?: Record<string, string>;
  /** ISO timestamp for `created_at`; defaults to now. */
  now?: string;
};

const quote = (s: string): string => `'${s.replaceAll("'", "''")}'`;

/** The fingerprint and the statements, or an Error saying what is wrong with the input (never repeating the email or key). */
export async function memberSql(m: NewMember): Promise<{ fingerprint: string; sql: string }> {
  if (m.key.length < MIN_KEY) throw new Error(`the fingerprint key must be at least ${MIN_KEY} characters`);
  if (!/^[^\s@]+@[^\s@]+$/.test(m.email.trim())) throw new Error("the email address is not valid");
  if (!isSafeName(m.name))
    throw new Error(
      "the name must be 1 to 100 characters with no leading or trailing space, no < or >, no control or line-break characters, and not an email address",
    );
  const roles = Object.entries(m.roles ?? {});
  for (const [set, role] of roles) {
    if (!SET_ID.test(set)) throw new Error(`"${set}" is not a valid set id`);
    if (!(ROLES as readonly string[]).includes(role)) throw new Error(`"${role}" is not a role (${ROLES.join(", ")})`);
  }
  if (!m.admin && roles.length === 0) throw new Error("give the person --admin or at least one --role set=role");

  const print = await fingerprint(m.email, m.key);
  const now = m.now ?? new Date().toISOString();
  const lines = [
    `INSERT INTO members (fingerprint, name, admin, created_at) VALUES (${quote(print)}, ${quote(m.name)}, ${m.admin ? 1 : 0}, ${quote(now)}) ON CONFLICT (fingerprint) DO UPDATE SET name = excluded.name, admin = excluded.admin;`,
    ...roles.map(
      ([set, role]) =>
        `INSERT INTO member_roles (fingerprint, set_id, role) VALUES (${quote(print)}, ${quote(set)}, ${quote(role)}) ON CONFLICT (fingerprint, set_id) DO UPDATE SET role = excluded.role;`,
    ),
  ];
  return { fingerprint: print, sql: `${lines.join("\n")}\n` };
}
