// Shared bits used by two or more screens (M1 read-only). Nothing else lives here.
export function StatusChip({ label }: { label: string }) {
  return <span className="status-chip">{label}</span>;
}

export function IdChip({ id }: { id: string }) {
  return <code>#{id}</code>;
}

export function ProcBadge({ label, detail }: { label: string; detail?: string }) {
  if (!label) return null;
  return (
    <span className="proc-badge" title={detail}>
      {label}
    </span>
  );
}

/** SPEC.md §5 behind badge: rebased / empty ("Already in main") / conflict. */
export function BehindBadge({ onto, result }: { onto: string; result: "rebased" | "conflict" | "empty" }) {
  const where = onto === "main" ? "current main" : `#${onto}`;
  const text =
    result === "rebased"
      ? `Shown rebased onto ${where}. Update to make this permanent.`
      : result === "empty"
        ? "Already in main."
        : `Conflicts with newer ${where}: update needed.`;
  return <small className="behind-badge">{text}</small>;
}
