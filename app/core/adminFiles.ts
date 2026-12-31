// What the Admin screens read from an admin's own files (SPEC.md §4, §15). Apart from core/admin.ts because it brings js-yaml: only Admin loads it. No Svelte.
import { FAILSAFE_SCHEMA, JSON_SCHEMA, load } from "js-yaml";
import { bodyStart } from "./redline";

const field = (text: string, key: string, schema: typeof JSON_SCHEMA): unknown => {
  try {
    const value = load(text, { schema, maxAliases: 0 });
    return typeof value === "object" && value !== null && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
  } catch {
    return undefined;
  }
};

/** The set a config.yml names, read as the Worker reads it (`import-set`): undefined when the file is not YAML or its id is not text. */
export function configId(config: string): string | undefined {
  const id = field(config, "id", JSON_SCHEMA);
  return typeof id === "string" ? id : undefined;
}

/** When and by whom a stored text was adopted, from its front matter; "" when it does not say. */
export function storedAdopted(text: string): string {
  const lines = text.split("\n");
  const adopted = field(lines.slice(1, Math.max(1, bodyStart(lines) - 1)).join("\n"), "adopted", FAILSAFE_SCHEMA);
  return typeof adopted === "string" ? adopted.trim() : "";
}
