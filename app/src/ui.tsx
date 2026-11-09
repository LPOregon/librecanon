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
