// The statuses and the template a set made from a PDF starts with: those of public/starter-config.yml (starterConfig.test.ts holds the two together).
import type { SetConfig, StatusDef } from "./snapshot";

export const STARTER_STATUSES: StatusDef[] = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true, roles: ["chair"] },
  { id: "not-recommended", label: "Not recommended", applies_to: ["proposal"], decided: true, roles: ["chair"] },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
  { id: "adopted", label: "Adopted", applies_to: ["amendment"], decided: true, enables_fold: true, roles: ["chair"] },
  { id: "rejected", label: "Rejected", applies_to: ["amendment"], decided: true, roles: ["chair"] },
];

export const STARTER_TEMPLATE: SetConfig["template"] = [
  { heading: "Justification", role: "rationale", required: true },
  { heading: "Notes", role: "notes" },
];
