import { clearGuideTarget } from "./guide-target.mjs";
const goals = [
  { id: "session", title: "Find a meeting", hint: "Choose a saved meeting and open its summary.", action: "Choose meeting" },
  { id: "moment", title: "Jump through time", hint: "Pick a five-minute interval to read its transcript.", action: "Find an interval" },
  { id: "fact", title: "Find a fact", hint: "Open Facts to see what was recorded and when.", action: "Explore meeting" },
  { id: "material", title: "Inspect a screen share", hint: "Open a thumbnail in Materials to see it up close.", action: "Browse materials" },
  { id: "source", title: "Trace a decision", hint: "Open a source in the recap to see the original evidence.", action: "Find evidence" },
];
const saveKey = "extrabrain.cosmo.goals.v1";

export function initCosmoGame(arena, launch) {
  const track = arena.querySelector(".cosmo-track");
  const count = arena.querySelector("output");
  const replay = arena.querySelector(".cosmo-replay");
  const instruction = arena.querySelector(".cosmo-instruction");
  const mission = arena.querySelector(".cosmo-mission");
  const heading = mission.querySelector("strong");
  const hint = mission.querySelector("p");
  const start = mission.querySelector(".cosmo-start");
  const close = mission.querySelector(".cosmo-close");
  const collected = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(saveKey));
    for (const { id } of goals) if (Array.isArray(saved) && saved.includes(id)) collected.add(id);
  } catch { /* A host can disable storage in an embedded app. */ }

  let selected, playing, navigation, pending = false;
  const dots = goals.map((goal, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cosmo-target";
    const orb = document.createElement("span");
    orb.className = "cosmo-dot";
    const tip = document.createElement("span");
    tip.className = "cosmo-tip";
    tip.id = "cosmo-tip-" + goal.id;
    tip.setAttribute("role", "tooltip");
    tip.style.setProperty("--anchor", (i * 20 + 10) + "%");
    const name = document.createElement("strong");
    name.textContent = goal.title;
    tip.append(name, document.createTextNode(goal.hint));
    button.setAttribute("aria-describedby", tip.id);
    button.setAttribute("aria-controls", mission.id);
    button.append(orb, tip);
    button.onclick = () => {
      if (selected === goal) { dismiss(); return; }
      navigation?.abort();
      clearGuideTarget();
      selected = goal;
      playing = null;
      pending = false;
      render();
      start.focus({ preventScroll: true });
    };
    button.onpointerenter = button.onfocus = () => { delete button.dataset.dismissed; };
    button.onkeydown = e => {
      if (e.key === "Escape") button.dataset.dismissed = "true";
    };
    track.append(button);
    return button;
  });

  function render() {
    const total = collected.size;
    for (const [i, goal] of goals.entries()) {
      const done = collected.has(goal.id);
      dots[i].dataset.collected = String(done);
      dots[i].setAttribute("aria-label", goal.title + (done ? ", collected" : ""));
      dots[i].setAttribute("aria-expanded", String(selected === goal));
      dots[i].firstElementChild.textContent = done ? "✓" : "";
    }
    count.textContent = total + " / " + goals.length;
    count.setAttribute("aria-label", total + " of 5 dots collected");
    replay.hidden = total !== goals.length;
    arena.dataset.complete = String(!replay.hidden);
    arena.dataset.guiding = String(Boolean(selected));
    instruction.textContent = total === 5 ? "All dots collected" : "Choose a dot to explore";
    mission.hidden = !selected;
    if (!selected) return;
    const done = collected.has(selected.id);
    heading.textContent = (done ? "Dot collected · " : "") + selected.title;
    hint.textContent = selected.hint;
    start.disabled = pending;
    start.textContent = selected.action;
  }
  function save() {
    try { localStorage.setItem(saveKey, JSON.stringify([...collected])); } catch {}
  }
  function dismiss() {
    navigation?.abort();
    clearGuideTarget();
    const dot = dots[goals.indexOf(selected)];
    selected = playing = null;
    pending = false;
    render();
    if (document.body.dataset.view === "dashboard") dot.focus({ preventScroll: true });
    else document.getElementById("show-history").focus({ preventScroll: true });
  }
  close.onclick = dismiss;
  start.onclick = async () => {
    if (!selected || pending) return;
    const goal = selected;
    const request = new AbortController();
    navigation = request;
    playing = collected.has(goal.id) ? null : goal;
    pending = true;
    render();
    let error;
    try { error = await launch(goal.id, request.signal); }
    catch { error = "Couldn’t open this activity. Try again."; }
    if (request.signal.aborted || selected !== goal) return;
    pending = false;
    render();
    if (error) { playing = null; hint.textContent = error; }
  };
  replay.onclick = () => {
    navigation?.abort();
    clearGuideTarget();
    collected.clear();
    save();
    selected = playing = null;
    pending = false;
    render();
    dots[0].focus();
  };
  render();
  return function award(id) {
    if (playing?.id !== id || collected.has(id)) return;
    collected.add(id);
    playing = null;
    save();
    render();
  };
}
