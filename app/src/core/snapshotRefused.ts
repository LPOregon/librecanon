/** The Worker refused the snapshot read (401/403): the session or the person's access ended, which is not a network failure. */
export class SnapshotRefused extends Error {
  constructor(readonly status: number) {
    super(`snapshot refused: ${status}`);
  }
}
