// Prints the SQL that adds or updates one member (SPEC.md §10). Run from app/:
//   FINGERPRINT_KEY=... npm run --silent add-member -- --name "Pat Member" --email pat@example.org --admin --role main=chair > member.sql
//   npx wrangler d1 execute librecanon --remote --file member.sql
// A --role needs its set to exist already (member_roles points at sets), so on a new instance add the first admin with --admin alone;
// an admin with no role can sign in and read, and gets committee rights when given a role later.
// The key is read from the environment only (an argument would land in shell history). The email is hashed and never printed or stored;
// the output holds the fingerprint, the name and the roles. Use --print-fingerprint to print just the fingerprint.
import { fingerprint } from "../src/core/members";
import { memberSql } from "../src/core/memberSql";

const fail = (message: string): never => {
  console.error(`add-member: ${message}`);
  process.exit(1);
};

const args = process.argv.slice(2);
const one = (flag: string): string | undefined => {
  const i = args.indexOf(flag);
  if (i === -1) return undefined;
  const v = args[i + 1];
  return v === undefined || v.startsWith("--") ? fail(`${flag} needs a value`) : v;
};
const roles: Record<string, string> = {};
args.forEach((a, i) => {
  if (a !== "--role") return;
  const [set, role, ...rest] = (args[i + 1] ?? "").split("=");
  if (!set || !role || rest.length) fail("--role takes set=role, for example --role main=chair");
  roles[set as string] = role as string;
});

const key = process.env["FINGERPRINT_KEY"];
const email = one("--email") ?? process.env["MEMBER_EMAIL"];
const name = one("--name");
if (!key) fail("set FINGERPRINT_KEY in the environment (the same value as the Worker secret)");
if (!email) fail("give --email (or set MEMBER_EMAIL)");
if (args.includes("--print-fingerprint")) {
  process.stdout.write(`${await fingerprint(email as string, key as string)}\n`);
  process.exit(0);
}
if (!name) fail("give --name");

try {
  const out = await memberSql({ email: email as string, name: name as string, key: key as string, admin: args.includes("--admin"), roles });
  process.stdout.write(out.sql);
} catch (e) {
  fail(e instanceof Error ? e.message : "failed");
}
