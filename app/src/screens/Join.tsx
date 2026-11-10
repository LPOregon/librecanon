import { useEffect, useState } from "react";
import {
  ACCESS_CHANGED_KEY,
  ACCESS_CHANGED_MSG,
  expiryMessage,
  expiryState,
  forgetAccess,
  JOIN_COPY,
  joinWithPassphrase,
  joinWithToken,
  loadAccess,
  loadAccessFile,
  type AccessMode,
} from "../core/access";

export function Join({ set, mode, onDone }: { set: string; mode: AccessMode; onDone: () => void }) {
  const [name, setName] = useState(() => loadAccess(set)?.name ?? "");
  const [secret, setSecret] = useState("");
  const [ack, setAck] = useState(false);
  const [remember, setRemember] = useState(true);
  const [expires, setExpires] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [stored, setStored] = useState(() => loadAccess(set) !== null);

  useEffect(() => {
    let live = true;
    loadAccessFile(set)
      .then((file) => {
        if (live) setExpires(file.expires);
      })
      .catch(() => {});
    // Shell routes here on rotation; name it (§10). The focus listener lives in Shell.
    try {
      if (sessionStorage.getItem(ACCESS_CHANGED_KEY)) {
        setChanged(true);
        setError(ACCESS_CHANGED_MSG);
        sessionStorage.removeItem(ACCESS_CHANGED_KEY);
      }
    } catch {
      /* ignore */
    }
    return () => {
      live = false;
    };
  }, [set]);

  const state = expires ? expiryState(expires) : null;

  const submit = async () => {
    setError(null);
    if (!name.trim()) {
      setError("Enter your name.");
      return;
    }
    if (!ack) {
      setError("Tick the public-and-permanent box to join.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "passphrase") await joinWithPassphrase(set, name.trim(), secret, remember);
      else await joinWithToken(set, name.trim(), secret, remember);
      setStored(true);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Join failed. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const leave = () => {
    forgetAccess(set);
    setStored(false);
    setChanged(false);
    setSecret("");
    setError(null);
  };

  return (
    <main>
      <h1>Join the committee</h1>
      {stored && (
        <p>
          Joined as {loadAccess(set)?.name}. <button onClick={leave}>Leave</button>
        </p>
      )}
      {state === "expired" && expires ? (
        <p>Joining and saving are disabled: {expiryMessage(expires)}. Viewing is unaffected.</p>
      ) : (
        <>
          {state === "warn" && expires && <p>{expiryMessage(expires)}</p>}
          {changed && <p>{ACCESS_CHANGED_MSG}</p>}
          <p>{JOIN_COPY}</p>
          <label>
            Your name
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </label>
          <label>
            {mode === "passphrase" ? "Committee passphrase" : "Personal access token"}
            <input
              type="password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              autoComplete={mode === "passphrase" ? "current-password" : "off"}
            />
          </label>
          <label>
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />I understand: {JOIN_COPY}
          </label>
          <label>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Remember this device
          </label>
          {error && <p role="alert">{error}</p>}
          <button onClick={submit} disabled={busy}>
            Join
          </button>
        </>
      )}
    </main>
  );
}
