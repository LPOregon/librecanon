import { useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import { Admin } from "./screens/Admin";
import { createRoot } from "react-dom/client";
import { joinSet } from "./core/route";
import { Bylaws } from "./screens/Bylaws";
import { Combine } from "./screens/Combine";
import { Join } from "./screens/Join";
import { Proposal } from "./screens/Proposal";
import { Proposals } from "./screens/Proposals";
import { init, joined, route, snapshot } from "./core/state";

function Shell() {
  const snap = useStore(snapshot);
  const r = useStore(route);
  const j = useStore(joined);
  if (!snap) return <p>Loading…</p>;
  const hash = window.location.hash || "#/";
  const js = joinSet(hash, snap.sets);
  if (js) {
    return <Join key={js + j} set={js} mode={snap.access} onDone={() => {
      joined.set(j + 1);
      window.location.hash = `#/${js}`;
    }} />;
  }
  if (r.kind === "picker") {
    if (snap.sets.length === 1) return <p>Bylaws Broker</p>;
    return (
      <main>
        <h1>Bylaws Broker</h1>
        <ul>
          {snap.sets.map((s) => (
            <li key={s.id}>
              <a href={`#/${s.id}`}>{s.config.name}</a>
            </li>
          ))}
        </ul>
      </main>
    );
  }
  const set = snap.sets.find((s) => s.id === r.set);
  if (!set) return <p>Unknown set.</p>;
  if (r.kind === "set") return <Proposals set={set} />;
  if (r.kind === "combine") return <Combine set={set} sel={r.sel} />;
  if (r.kind === "proposal") return <Proposal key={r.id} set={set} id={r.id} />;
  if (r.kind === "text") return <Bylaws set={set} doc={r.doc} />;
  if (r.kind === "admin") return <Admin set={set} />;
  return <Proposals set={set} />;
}

function App() {
  const snap = useStore(snapshot);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void init().catch(() => setFailed(true));
  }, []);
  if (failed) return <p>Couldn't read snapshot.</p>;
  if (!snap) return <p>Loading…</p>;
  return <Shell />;
}

createRoot(document.getElementById("root")!).render(<App />);
