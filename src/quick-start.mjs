import { revealGuideTarget } from "./guide-target.mjs";
import { buttonVariants } from "./ui/button";

const welcomeKey = "extrabrain.meetings.welcome-seen.v1";

export function quickStart(openSession) {
  const item = (id) => document.getElementById("quick-start-" + id);
  const dialog = document.getElementById("quick-start");
  const history = item("history");
  const dashboard = item("dashboard");
  for (const [button, variant] of [[history, "default"], [dashboard, "ghost"]]) {
    button.dataset.slot = "button";
    button.classList.add(...buttonVariants({ variant, size: "sm" }).split(" "));
  }

  let sessions = [], index = 0, connected = false;
  let seen = false;
  let storage;
  for (const name of ["localStorage", "sessionStorage"]) {
    try {
      seen = window[name].getItem(welcomeKey) === "true";
      storage = window[name];
      break;
    } catch {
      // Some MCP hosts sandbox browser storage.
    }
  }
  const open = () => {
    if (dialog.open) return;
    dialog.showModal();
    seen = true;
    try { storage?.setItem(welcomeKey, "true"); } catch {}
  };
  function render(unavailable = false) {
    const session = sessions[index];
    item("skeleton").hidden = true;
    item("preview").setAttribute("aria-busy", "false");
    item("pages").hidden = sessions.length < 2;
    item("prev").disabled = index === 0;
    item("next").disabled = index + 1 >= sessions.length;
    item("position").textContent = sessions.length ? (index + 1) + " / " + sessions.length : "";
    item("session-title").textContent = session?.title ?? (unavailable ? "Sessions unavailable" : "No shared sessions yet");
    item("meta").textContent = session
      ? [Number.isFinite(session.minutes) && session.minutes + " min", Number.isFinite(session.transcriptCount) && session.transcriptCount.toLocaleString() + " transcript entries"].filter(Boolean).join(" · ")
      : unavailable ? "Open your dashboard to check the connection." : "Your saved meetings appear here when shared with ExtraBrain.";
    const fact = session?.facts?.[0];
    item("evidence").hidden = !fact?.text;
    item("evidence-label").textContent = fact ? ["Saved fact", fact.time].filter(Boolean).join(" · ") : "";
    item("fact").textContent = fact?.text ?? "";
    history.hidden = !session;
    history.disabled = !session || !connected;
  }
  item("close").onclick = () => dialog.close();
  item("prev").onclick = () => { index--; render(); };
  item("next").onclick = () => { index++; render(); };
  history.onclick = () => {
    const id = sessions[index]?.id;
    if (!connected || !id) return;
    dialog.close();
    void openSession(id);
  };
  dashboard.onclick = () => {
    dialog.close();
    const target = document.getElementById("show-dashboard");
    target.click();
    revealGuideTarget(document.getElementById("activity-heading"));
  };
  return {
    open,
    openOnFirstUse() {
      if (!seen && storage) open();
    },
    connected() {
      connected = true;
      history.disabled = !sessions.length;
    },
    setSessions(rows) {
      const selected = sessions[index]?.id;
      sessions = rows;
      index = Math.max(0, rows.findIndex((row) => row.id === selected));
      render();
    },
    unavailable() {
      if (!sessions.length) render(true);
    },
  };
}
