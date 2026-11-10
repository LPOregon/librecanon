import { useEffect, useState } from "react";
import { Admin } from "./screens/Admin";
import { createRoot } from "react-dom/client";
import { ACCESS_CHANGED_KEY, checkGenerations } from "./core/access";
import { setBrokerRepo } from "./core/api";
import { joinSet, parseHash, type Route } from "./core/route";
import { Bylaws } from "./screens/Bylaws";
import { Combine } from "./screens/Combine";
import { Join } from "./screens/Join";
import { Proposal } from "./screens/Proposal";
import { Proposals } from "./screens/Proposals";
import { loadSnapshot, type Snapshot } from "./core/snapshot";

function readRoute(): Route {
  return parseHash(window.location.hash || "#/");
}

function Shell({ snap, route }: { snap: Snapshot; route: Route }) {
  const [joined, setJoined] = useState(0);
  const hash = window.location.hash || "#/";
  const js = joinSet(hash, snap.sets);
  useEffect(() => {
    setBrokerRepo(snap.repo.owner, snap.repo.name);
    // Generation check on load and regained focus: rotation routes to Join (§10).
    const checkAll = () => {
      void checkGenerations(
        snap.sets.map((s) => s.id),
        (changed) => {
          try {
            sessionStorage.setItem(ACCESS_CHANGED_KEY, "1");
          } catch {
            /* ignore */
          }
          window.location.hash = snap.sets.length === 1 ? "#/join" : `#/${changed}/join`;
        },
      );
    };
    checkAll();
    window.addEventListener("focus", checkAll);
    return () => window.removeEventListener("focus", checkAll);
  }, [snap]);
  if (js) {
    return <Join key={js + joined} set={js} mode={snap.access} onDone={() => {
      setJoined((n) => n + 1);
      window.location.hash = `#/${js}`;
    }} />;
  }
  if (route.kind === "picker") {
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
  const set = snap.sets.find((s) => s.id === route.set);
  if (!set) return <p>Unknown set.</p>;
  if (route.kind === "set") return <Proposals set={set} />;
  if (route.kind === "combine") return <Combine set={set} sel={route.sel} />;
  if (route.kind === "proposal") return <Proposal key={route.id} set={set} id={route.id} />;
  if (route.kind === "text") return <Bylaws set={set} doc={route.doc} />;
  if (route.kind === "admin") return <Admin set={set} />;
  return <Proposals set={set} />;
}

function App() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const [route, setRoute] = useState<Route>(() => readRoute());
  useEffect(() => {
    loadSnapshot().then(setSnap, () => setFailed(true));
    const onHash = () => setRoute(readRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    // `#/` with a single set goes straight to that set.
    const only = snap && snap.sets.length === 1 ? snap.sets[0] : undefined;
    if (only && route.kind === "picker") {
      window.location.hash = `#/${only.id}`;
    }
  }, [snap, route]);
  if (failed) return <p>Couldn't read snapshot.</p>;
  if (!snap) return <p>Loading…</p>;
  return <Shell snap={snap} route={route} />;
}

createRoot(document.getElementById("root")!).render(<App />);
