/**
 * The snapshot read was refused: the Worker's 401/403, or Access redirecting an expired session to its login (status 0, #73). The
 * session or the person's access ended, which is not a network failure.
 */
export class SnapshotRefused extends Error {
  constructor(readonly status: number) {
    super(`read refused: ${status}`);
  }
}
