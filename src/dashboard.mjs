function duration(minutes) {
  const hours = Math.floor(minutes / 60),
    rest = minutes % 60;
  return hours ? hours + "h" + (rest ? " " + rest + "m" : "") : rest + " min";
}
const metrics = [
  { kind: "Decision", singular: "decision", plural: "decisions" },
  { kind: "Open question", singular: "open question", plural: "open questions" },
  { kind: "Follow-up", singular: "follow-up", plural: "follow-ups" },
];
const dateLabel = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function updateTotals(values) {
  const counters = document.querySelectorAll(".metric-options button strong");
  counters.forEach((field, index) => {
    field.classList.remove("loading-field");
    field.textContent = values[index];
  });
}

function showDay(day, metric, openSession) {
  const list = document.getElementById("activity-outcomes");
  list.replaceChildren();
  const outcomes = day.outcomes.filter(item => item.kind === metric.kind);
  if (!outcomes.length) {
    const message = document.createElement("p");
    message.textContent = "No saved " + metric.plural + " on " + dateLabel.format(day.date) + ".";
    list.append(message);
    return;
  }
  function renderRows(rows, parent) {
    for (const outcome of rows) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "outcome-row";
      const stamp = document.createElement("time");
      stamp.textContent = Math.floor(outcome.seconds / 60) + ":" + String(outcome.seconds % 60).padStart(2, "0");
      const title = document.createElement("span");
      title.textContent = outcome.label;
      button.title = outcome.session.title;
      button.append(stamp, title);
      button.onclick = () => openSession(outcome.session.id, outcome.seconds);
      parent.append(button);
    }
  }
  renderRows(outcomes.slice(0, 2), list);
  if (outcomes.length > 2) {
    const rest = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Show " + (outcomes.length - 2) + " more";
    rest.append(summary);
    renderRows(outcomes.slice(2), rest);
    rest.addEventListener("toggle", () => { summary.textContent = rest.open ? "Show less" : "Show " + (outcomes.length - 2) + " more"; });
    list.append(rest);
  }
}

function renderActivity(sessions, openSession) {
  const chart = document.getElementById("daily-activity");
  const output = document.getElementById("activity-value");
  const controls = [...document.querySelectorAll(".metric-options button")];
  const dated = sessions.filter(session => session.startedAt > 0);
  const latest = dated.reduce((end, session) => Math.max(end, session.startedAt), 0);
  const end = latest ? new Date(latest * 1000) : new Date();
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6 + i);
    return { date, outcomes: [] };
  });
  for (const session of dated) {
    const date = new Date(session.startedAt * 1000);
    const day = days.find(day => day.date.toDateString() === date.toDateString());
    if (day) for (const item of session.outcomes ?? []) day.outcomes.push({ ...item, session });
  }
  updateTotals(metrics.map(({ kind }) =>
    days.reduce((sum, day) => sum + day.outcomes.filter(item => item.kind === kind).length, 0).toLocaleString(),
  ));
  document.getElementById("activity-start").textContent = dateLabel.format(days[0].date);
  document.getElementById("activity-end").textContent = dateLabel.format(end);
  chart.classList.remove("activity-loading");

  function draw(index) {
    const metric = metrics[index];
    controls.forEach((button, i) => {
      button.disabled = false;
      button.setAttribute("aria-pressed", String(i === index));
      button.onclick = () => draw(i);
    });
    const points = document.getElementById("activity-points");
    points.replaceChildren();
    const counts = days.map(day => day.outcomes.filter(item => item.kind === metric.kind).length);
    const max = Math.max(1, ...counts);
    const heights = counts.map(count => 85 - 68 * count / max);
    const path = heights.map((y, i) => (50 + 100 * i) + "," + y).join(" ");
    chart.querySelector("polyline").setAttribute("points", path);
    chart.querySelector("polygon").setAttribute("points", "50,100 " + path + " 650,100");
    let pinned;
    function inspect(button) {
      for (const point of points.children) point.toggleAttribute("data-inspected", point === button);
      output.textContent = button?.getAttribute("aria-label") ?? "";
    }
    function select(button, day) {
      pinned?.setAttribute("aria-pressed", "false");
      pinned = button;
      button.setAttribute("aria-pressed", "true");
      inspect(button);
      showDay(day, metric, openSession);
    }
    for (const [i, day] of days.entries()) {
      const count = counts[i];
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-label", dateLabel.format(day.date) + " · " + count + " " + (count === 1 ? metric.singular : metric.plural));
      button.setAttribute("aria-pressed", "false");
      button.style.setProperty("--y", heights[i] + "%");
      button.onpointerenter = button.onfocus = () => inspect(button);
      button.onpointerleave = button.onblur = () => inspect(pinned);
      button.onclick = () => select(button, day);
      points.append(button);
    }
    const firstDay = counts.findLastIndex(count => count > 0);
    const selectedDay = firstDay < 0 ? days.length - 1 : firstDay;
    select(points.children[selectedDay], days[selectedDay]);
  }
  draw(Math.max(0, controls.findIndex(button => button.getAttribute("aria-pressed") === "true")));
}
export function dashboardUnavailable() {
  updateTotals(["—", "—", "—"]);
  document.getElementById("daily-activity").classList.remove("activity-loading");
  document.getElementById("activity-outcomes").replaceChildren();
  document.getElementById("recent-rows").textContent = "Session history is unavailable.";
  document.getElementById("dashboard-overview").setAttribute("aria-busy", "false");
}
function recentRow(session, openSession) {
  const row = document.getElementById("recent-row").content.firstElementChild.cloneNode(true);
  const date = session?.startedAt ? new Date(session.startedAt * 1000) : null;
  const time = row.querySelector("time");
  time.querySelector("small").textContent = date?.toLocaleString(undefined, { month: "short" }) ?? "–";
  time.querySelector("b").textContent = date?.getDate() ?? "–";
  if (date) time.dateTime = date.toISOString();
  const title = row.querySelector("strong");
  const meta = row.querySelector(".session-caption small");
  if (session) {
    title.textContent = session.title;
    row.title = session.title;
    meta.textContent = [duration(session.minutes), session.transcriptCount.toLocaleString() + " entries"].join(" · ");
    row.onclick = () => openSession(session.id);
  } else {
    row.disabled = true;
    row.setAttribute("aria-hidden", "true");
    for (const slot of [title, meta, ...time.children]) {
      slot.classList.add("loading-field");
      slot.textContent = " ";
    }
  }
  return row;
}
export function showRecentSkeletons() {
  document.getElementById("recent-rows").replaceChildren(...Array.from({ length: 3 }, () => recentRow()));
}
export function renderDashboard(sessions, openSession) {
  const root = document.getElementById("dashboard-overview");
  root.setAttribute("aria-busy", "false");
  renderActivity(sessions, openSession);
  const recent = document.getElementById("recent-rows");
  recent.replaceChildren();
  if (!sessions.length) recent.textContent = "No shared sessions yet.";
  for (const session of sessions.slice(0, 3)) recent.append(recentRow(session, openSession));
}
