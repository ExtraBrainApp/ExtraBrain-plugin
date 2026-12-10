import { revealGuideTarget } from "./guide-target.mjs";
import { buttonVariants } from "./ui/button";
import { renderDashboard, dashboardUnavailable, showRecentSkeletons } from "./dashboard.mjs";
import { markPending } from "./pending.mjs";
import { researchPanel } from "./research-ui.mjs";
import { sessionRecapPanel } from "./session-recap-ui.mjs";
import { enableHistory } from "./history-ui.mjs";
import { initCosmoGame } from "./hero.mjs";
import { quickStart } from "./quick-start.mjs";
import { App } from "@modelcontextprotocol/ext-apps";
import { parseSessionLink } from "./session-link.mjs";
import { calendarPreview } from "./calendar-ui.mjs";
import { sharedResearchPanel } from "./shared-research-ui.jsx";
const app = new App(
  { name: "ExtraBrain", version: "0.1.0" },
  { availableDisplayModes: ["inline", "fullscreen"] },
);
const research = researchPanel(app);
const welcome = quickStart((id) => openHistory({ fresh: sharedSessions, sessionId: id, initialTab: "Summary", reveal: detail => revealGuideTarget(detail.querySelector("h2")) }));
const awardDot = initCosmoGame(document.querySelector(".cosmo-game"), launchChallenge);
let sharedSessions = [];
let calendarState;
let pendingSessionLink;
const $ = (id) => document.getElementById(id);
const showCalendar = calendarPreview({ app, el, watchPreparation, markPending });
const sharedResearch = sharedResearchPanel(app);
showRecentSkeletons();
const appHeader = document.querySelector("main > header");
let headerTimer;
function syncHeaderSize() {
  const compact = appHeader.classList.contains("compact");
  if (compact ? window.scrollY >= 4 : window.scrollY <= 32) return;
  appHeader.classList.add("resizing");
  appHeader.classList.toggle("compact", !compact);
  clearTimeout(headerTimer);
  headerTimer = setTimeout(() => appHeader.classList.remove("resizing"), 225);
}
window.addEventListener("scroll", syncHeaderSize, { passive: true });
syncHeaderSize();
for (const button of document.querySelectorAll("main > header button")) {
  button.dataset.slot = "button";
  button.classList.add(...buttonVariants({ variant: "ghost", size: "sm" }).split(" "));
}
let openHistory,
  latestRecap,
  view,
  busy = false,
  connected = false;
function el(parent, tag, text, props = {}) {
  const e = document.createElement(tag);
  e.textContent = text;
  Object.assign(e, props);
  if (tag === "button" && ["primary", "add"].includes(props.className)) {
    e.dataset.slot = "button";
    e.classList.add(...buttonVariants({ variant: "default" }).split(" "));
  }
  parent.append(e);
  return e;
}
function openCalendarLink(event, url, notice) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !app.getHostCapabilities()?.openLinks) return;
  event.preventDefault();
  const failed = () => {
    const message = "ChatGPT couldn’t open this calendar link.";
    if (notice) notice.textContent = message;
    else showNotice(message);
  };
  void app.openLink({ url }).then((result) => { if (result.isError) failed(); }, failed);
}
function renderCalendar(state = calendarState) {
  if (!state) return;
  calendarState = state;
  sharedResearch.setSessions(sharedSessions);
  const rows = $("calendar-occurrences");
  const elements = document.createDocumentFragment();
  const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  for (const occurrence of state.upcoming) {
    const article = el(elements, "article", "", { className: "calendar-occurrence" });
    const starts = new Date(occurrence.startsAt);
    el(article, "time", day.format(starts), { dateTime: starts.toISOString() });
    const link = el(el(article, "h3", ""), "a", occurrence.title, { href: occurrence.url, target: "_blank", rel: "noopener noreferrer" });
    link.onclick = (event) => openCalendarLink(event, occurrence.url);
    if (occurrence.agenda) el(article, "p", occurrence.agenda);
    const sources = el(article, "div", "", { className: "calendar-sessions" });
    for (const id of occurrence.sessionIds) {
      const session = sharedSessions.find((session) => session.id === id);
      if (!session) continue;
      const button = el(sources, "button", session.title, { type: "button", className: "calendar-link" });
      button.onclick = () => openHistory({ fresh: sharedSessions, sessionId: id, reveal: () => window.scrollTo(0, 0) });
    }
    const prepare = el(article, "button", "Preview brief", { type: "button", className: "calendar-brief-button" });
    prepare.onclick = () => showCalendar(occurrence);
  }
  rows.replaceChildren(elements);
  $("calendar-agenda").hidden = state.upcoming.length === 0;
}
document.addEventListener("extrabrain:calendar", (event) => { calendarState = event.detail; });
function ref(parent, id) {
  const source = view.report.evidence.find((e) => e.id === id);
  const link = el(parent, "a", source.label, { href: "#source-" + id });
  link.onclick = () => {
    $("source-" + id).open = true;
  };
}
function head(parent, label, title, badge) {
  const line = el(parent, "div", "", { className: "sectionhead" });
  el(line, "span", label, { className: "side" });
  if (badge) el(line, "span", badge, { className: "prepared", role: "status" });
  el(parent, "h2", title, { className: "meeting" });
}
function scopeLine(parent, decision) {
  const line = el(parent, "div", "", { className: "scope" });
  const approved = el(line, "b", "");
  el(approved, "span", "✓").setAttribute("aria-hidden", "true");
  approved.append("Approved");
  el(line, "span", decision);
}
let timelineResize;
function timeline(parent, report) {
  if (!report.timeline?.length) return;
  const fig = el(parent, "figure", "", { className: "timeline" });
  el(fig, "figcaption", "Decision timeline");
  const plot = el(fig, "div", "", { className: "decision-plot" });
  const scale = el(fig, "div", "", { className: "decision-scale" });
  const endMinute = Math.max(1, latestRecap?.minutes ?? 0, Math.ceil(report.timeline.at(-1).seconds / 60));
  el(scale, "span", "0:00");
  el(scale, "span", endMinute + ":00");
  const list = el(fig, "ol", "", { className: "decision-list" });
  let hovered, focused, highlighted;
  function updateHighlight() {
    const next = hovered ?? focused;
    if (highlighted === next) return;
    highlighted?.forEach(node => node.removeAttribute("data-highlighted"));
    next?.forEach(node => node.setAttribute("data-highlighted", ""));
    highlighted = next;
  }
  const markers = [];
  for (const moment of report.timeline) {
    const isOpen = report.questions.some(question => question.ref === moment.ref);
    const kind = moment.kind ?? (isOpen ? "Open question" : "Decision");
    const stamp = Math.floor(moment.seconds / 60) + ":" +
      String(moment.seconds % 60).padStart(2, "0");
    const openEvidence = () => {
      const details = $("source-" + moment.ref);
      details.open = true;
      revealGuideTarget(details.querySelector("summary"));
    };
    const fraction = moment.seconds / (60 * endMinute);
    const dot = el(plot, "button", "", {
      type: "button",
      className: "decision-dot",
      onclick: openEvidence,
    });
    dot.setAttribute("aria-label", "Timeline marker: " + stamp + " " + moment.label);
    dot.dataset.kind = kind;
    dot.style.setProperty("--position", 100 * fraction + "%");
    markers.push({ dot, fraction });
    const item = el(list, "li", "");
    const button = el(item, "button", "", {
      type: "button",
      className: "decision-row",
      onclick: openEvidence,
    });
    button.dataset.kind = kind;
    button.setAttribute("aria-label", "Open evidence: " + stamp + " " + moment.label);
    el(button, "time", stamp, { dateTime: "PT" + moment.seconds + "S" });
    el(button, "span", moment.label, { className: "decision-label" });
    el(button, "small", kind, { className: "decision-kind" });

    const pair = [dot, button];
    for (const control of pair) {
      control.onpointerenter = (event) => {
        if (event.pointerType === "touch") return;
        hovered = pair;
        updateHighlight();
      };
      control.onpointerleave = () => {
        if (hovered === pair) hovered = null;
        updateHighlight();
      };
      control.onfocus = () => {
        focused = pair;
        updateHighlight();
      };
      control.onblur = () => {
        if (focused === pair) focused = null;
        updateHighlight();
      };
    }
  }
  timelineResize = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    const gap = Math.min(26, width / Math.max(1, markers.length - 1));
    let previous = -gap;
    for (const [index, { dot, fraction }] of markers.entries()) {
      const lastAvailable = width - gap * (markers.length - 1 - index);
      const x = Math.min(lastAvailable, Math.max(width * fraction, previous + gap));
      dot.style.setProperty("--position", x + "px");
      previous = x;
    }
  });
  timelineResize.observe(plot);
}
const historySeenKey = "extrabrain.meetings.history-seen.v1";
let seenSessionIds;
function updateHistoryBadge(sessions, seenInHistory) {
  const button = $("show-history");
  const badge = $("history-new");
  let storage;
  for (const name of ["localStorage", "sessionStorage"]) {
    try {
      storage = window[name];
      const remembered = JSON.parse(storage.getItem(historySeenKey));
      if (Array.isArray(remembered)) seenSessionIds = new Set(remembered);
      break;
    } catch {
      storage = undefined;
    }
  }
  if (seenInHistory) {
    seenSessionIds = new Set(sessions.map(session => session.id));
    try { storage?.setItem(historySeenKey, JSON.stringify([...seenSessionIds])); } catch {}
  }
  const count = seenSessionIds ? sessions.filter(session => !seenSessionIds.has(session.id)).length : 0;
  badge.hidden = count === 0;
  badge.textContent = String(count);
  if (count) {
    const description = count + (count === 1 ? " new session" : " new sessions") + " since you last opened Session history";
    button.setAttribute("aria-description", description);
    badge.title = description;
  } else {
    button.removeAttribute("aria-description");
  }
}
function setSessions(sessions, { seenInHistory = false } = {}) {
  if (!Array.isArray(sessions)) return;
  sharedSessions = sessions;
  updateHistoryBadge(sessions, seenInHistory);
  welcome.setSessions(sessions);
  latestRecap = sessions.find((s) => s.hasFollowUpBrief);
  renderDashboard(sessions, (sessionId, entrySecond) =>
    openHistory({
      fresh: sessions,
      sessionId,
      initialTab: entrySecond == null ? "Summary" : "Entries",
      entrySecond,
    }),
  );
}
async function launchChallenge(goal, signal) {
  if (!connected || busy) return "The dashboard is loading. Try again in a moment.";
  if (goal === "source") {
    if (document.body.dataset.view !== "dashboard") $("show-dashboard").click();
    if (!view?.report) await run("get_session_report");
    if (signal.aborted) return;
    const source = $("recap").querySelector("details:not([open]) summary") ?? $("recap").querySelector("details summary");
    if (!source) return "No recap evidence is available yet.";
    revealGuideTarget(source);
    if (source.parentElement.open) awardDot("source");
    return;
  }
  if (goal === "session") {
    welcome.open();
    revealGuideTarget($("quick-start-history").disabled ? $("quick-start-preview") : $("quick-start-history"));
    return;
  }
  const matches = {
    moment: s => s.activity?.some(n => n > 0),
    fact: s => s.facts?.length,
    material: s => s.materials?.length,
  };
  const session = sharedSessions.find(matches[goal]);
  if (!session) return "No shared meeting has this content yet. Try another dot.";
  const selector = { moment: ".activity", fact: '[data-guide="facts"]', material: ".materials button" }[goal];
  await openHistory({
    fresh: sharedSessions,
    sessionId: session.id,
    initialTab: goal === "material" ? "Materials" : "Summary",
    reveal: detail => { if (!signal.aborted) revealGuideTarget(detail.querySelector(selector)); },
  });
}
function render() {
  if (!view) return;
  $("follow-up").setAttribute("aria-busy", String(busy));
  const { report, event, brief } = view;
  const a = $("recap"),
    b = $("next");
  const openIds = [...a.querySelectorAll("details[open]")].map((d) => d.id);
  timelineResize?.disconnect();
  a.replaceChildren();
  b.replaceChildren();
  const ids = { eventId: event.eventId, occurrenceId: event.occurrenceId };
  head(
    a,
    "Recap",
    report ? latestRecap?.title || report.title : "No recap yet",
  );
  if (report) {
    if (latestRecap) {
      el(a, "p", latestRecap.summary, { className: "lead" });
      const summaryMeta = el(a, "div", "", { className: "recap-meta" });
      el(summaryMeta, "small", latestRecap.minutes + " min");
      el(
        summaryMeta,
        "button",
        latestRecap.transcriptCount + " transcript entries",
        {
          onclick: () =>
            openHistory({ sessionId: latestRecap.id, initialTab: "Entries" }),
        },
      );
    }
    timeline(a, report);
    scopeLine(a, report.decisions[0].text);
    const q = el(a, "div", "", { className: "question" });
    el(q, "span", "Open question", { className: "eyebrow" });
    el(q, "strong", report.questions[0].text);
    const added = brief.questions.length > 0;
    const addButton = el(q, "button", added ? "Added to next brief" : "Add to next brief", {
      className: "add",
      disabled: busy || added,
      onclick: () =>
        run("add_to_next_brief", { ...ids, itemId: report.questions[0].id }),
    });
    addButton.dataset.added = String(added);
    if (report.tasks.length)
      el(a, "p", report.tasks.join(" · "), { className: "tasknote" });
    el(a, "p", "Evidence", { className: "eyebrow evidenceHead" });
    for (const e of report.evidence) {
      const d = el(a, "details", "", {
        id: "source-" + e.id,
        open: openIds.includes("source-" + e.id),
      });
      d.addEventListener("toggle", (event) => {
        if (event.newState === "open" && d.isConnected) awardDot("source");
      });
      const summary = el(d, "summary", "");
      el(summary, "span", e.label, { className: "evidence-label" });
      el(d, "blockquote", e.text);
    }
  }
  const badge =
    view.status === "Staged in ExtraBrain"
      ? "Prepared"
      : view.status === "Fixture staged"
        ? "Preview ready"
        : undefined;
  head(b, "Next meeting", event.title, badge);
  el(
    b,
    "small",
    new Date(event.startsAt).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }),
  );
  b.append(research.status);
  el(b, "div", "", { className: "rule" });
  el(b, "p", brief.purpose, { className: "lead" });
  if (report) {
    scopeLine(b, brief.decisions[0].text);
    if (brief.questions.length) {
      const q = el(b, "div", "", { className: "question" });
      for (const [index, question] of brief.questions.entries()) {
        const row = el(q, "div", "", { className: "brief-question-row" });
        if (index === 0) el(row, "span", "Open questions", { className: "eyebrow brief-question-heading" });
        el(row, "strong", question.text);
        const remove = el(row, "button", "", {
          className: "remove-question",
          type: "button",
          disabled: busy,
          onclick: () => run("remove_from_next_brief", { ...ids, itemId: question.id }),
        });
        remove.setAttribute("aria-label", "Remove question from next brief");
        remove.dataset.tooltip = "Remove question";
        remove.append($("remove-question-icon").content.cloneNode(true));
        remove.onkeydown = (event) => {
          if (event.key === "Escape") remove.dataset.tooltipDismissed = "";
        };
        remove.onpointerleave = remove.onblur = () => delete remove.dataset.tooltipDismissed;
      }
    }
    el(b, "p", "Sources", { className: "eyebrow refhead" });
    const refs = el(b, "div", "", { className: "links" });
    brief.refs.forEach((id) => ref(refs, id));
    if (brief.questions.length) {
      const unavailable = ["Mac unavailable", "Desktop connection busy"].includes(view.status);
      let live;
      if (research.isLiveAvailable()) {
        const liveLabel = el(b, "label", "");
        live = el(liveLabel, "input", "", { type: "checkbox", disabled: unavailable || busy });
        live.checked = Boolean(view.liveResearchEnabled);
        liveLabel.append(" Enable live research for this meeting");
      }
      const label = el(b, "label", "");
      const confirm = el(label, "input", "", { type: "checkbox" });
      confirm.checked = Boolean(badge);
      confirm.disabled = unavailable || busy;
      label.append(" I’m starting this meeting next.");
      const button = el(
        b,
        "button",
        badge ? "Prepare again" : view.mode === "fixture" ? "Simulate preparation" : "Prepare in ExtraBrain",
        {
          className: "primary",
          disabled: !confirm.checked || busy || unavailable,
          onclick: () =>
            run("prepare_next_session", {
              ...ids, startingNow: true, again: Boolean(badge) || view.status === "Slot no longer armed",
              ...(live && { liveResearch: live.checked }),
            }),
        },
      );
      confirm.onchange = () => {
        button.disabled = !confirm.checked || busy || unavailable;
      };
    }
  }
  $("check").disabled =
    busy || !connected || $("library").getAttribute("aria-busy") === "true";
  const preparationNotice = {
    "Desktop connection busy":
      "ExtraBrain is busy. Refresh in a minute to check preparation.",
    "Mac unavailable": "Meeting preparation is temporarily unavailable.",
    "Slot no longer armed":
      "Preparation changed. Review it in ExtraBrain before starting.",
  }[view.status];
  if (preparationNotice)
    el(b, "p", preparationNotice, { className: "tasknote", role: "status" });
  showNotice();
}
function showInitialError() {
  welcome.unavailable();
  $("follow-up").setAttribute("aria-busy", "false");
  if ($("dashboard-overview").getAttribute("aria-busy") === "true") {
    dashboardUnavailable();
  }
  document
    .querySelectorAll("#follow-up .skeleton")
    .forEach((skeleton) => skeleton.remove());
  $("check").disabled = !connected;
}
function showNotice(message) {
  $("status").textContent = message || "";
  $("status-line").hidden = !message;
}
function watchPreparation(button, id, pendingLabel = "Preparing…") {
  const labels = {
    "checking-evidence": "Checking meeting evidence…",
    "checking-desktop": "Checking ExtraBrain…",
    importing: "Importing brief…",
    indexing: "Indexing brief…",
    staging: "Staging in ExtraBrain…",
    verifying: "Verifying preparation…",
    "starting-recording": "Starting the meeting in ExtraBrain…",
  };
  const status = el(button.parentNode, "p", "", { className: "tasknote", role: "status" });
  status.hidden = true;
  const initial = button.textContent;
  const minWidth = button.style.minWidth;
  button.style.minWidth = Math.ceil(button.getBoundingClientRect().width) + "px";
  button.textContent = pendingLabel;
  let timer;
  let cancelled = false;
  const poll = async () => {
    try {
      const result = await app.callServerTool({ name: "get_next_meeting_brief", arguments: { preparationProgressId: id } }, { timeout: 5000 });
      if (cancelled) return;
      const step = labels[result._meta?.preparationPhase];
      if (step && status.textContent !== step) {
        status.hidden = false;
        status.textContent = step;
      }
      research.update(result._meta);
    } catch {
      // The original preparation call still supplies the final outcome.
    }
    if (!cancelled) timer = setTimeout(poll, 900);
  };
  timer = setTimeout(poll, 450);
  return () => {
    cancelled = true;
    clearTimeout(timer);
    status.remove();
    button.textContent = initial;
    button.style.minWidth = minWidth;
  };
}
async function run(name, args = {}) {
  if (busy) return;
  busy = true;
  $("follow-up").setAttribute("aria-busy", "true");
  const activeButton =
    name === "prepare_next_session"
      ? document.querySelector("#next .primary")
      : name === "add_to_next_brief"
        ? document.querySelector("#recap .add")
        : name === "remove_from_next_brief"
          ? document.querySelector("#next .remove-question")
          : name === "get_session_report"
            ? $("check")
            : null;
  if (activeButton) markPending(activeButton, true);
  const progressId = name === "prepare_next_session" && activeButton ? crypto.randomUUID() : null;
  const stopProgress = progressId ? watchPreparation(activeButton, progressId) : null;
  if (progressId) args = { ...args, progressId };
  $("check").disabled = true;
  for (const control of document.querySelectorAll(
    "#follow-up .primary,#follow-up .add,#follow-up .remove-question,#follow-up input",
  ))
    control.disabled = true;
  showNotice();
  let error;
  try {
    const result = await app.callServerTool({ name, arguments: args });
    if (result.isError) throw Error(result.content[0].text);
    research.update(result._meta);
    setSessions(result._meta?.sessions ?? result.structuredContent?.sessions);
    renderCalendar(result._meta?.calendar);
    if (
      result._meta?.historyUnavailable &&
      $("dashboard-overview").getAttribute("aria-busy") === "true"
    ) {
      welcome.unavailable();
      dashboardUnavailable();
    }
    if (args.latest && Array.isArray(result._meta?.sessions)) {
      if (!result.structuredContent?.brief) {
        await openHistory({ fresh: result._meta.sessions, latest: true });
        return;
      }
    }
    view = result.structuredContent;
  } catch (e) {
    error = e.message;
  } finally {
    stopProgress?.();
    busy = false;
    if (activeButton) markPending(activeButton, false);
    $("follow-up").setAttribute("aria-busy", "false");
    render();
    if (!view && error) showInitialError();
    if (error) showNotice(error);
    if (name === "remove_from_next_brief" && !error)
      document.querySelector("#recap .add")?.focus();
    if (!error) navigateSessionLink();
  }
}
app.ontoolresult = (result) => {
  if (result._meta?.openQuickStart) welcome.open();
  if (result.structuredContent?.event && result.structuredContent?.brief) {
    research.update(result._meta);
    setSessions(result._meta?.sessions ?? result.structuredContent?.sessions);
    renderCalendar(result._meta?.calendar);
    view = result.structuredContent;
    render();
  }
};
function applyHostContext(ctx = {}) {
  const style = document.documentElement.style;
  for (const token of ["--border-radius-lg", "--border-radius-xl"]) {
    if (ctx.styles?.variables?.[token]) style.setProperty(token, ctx.styles.variables[token]);
  }
  if (ctx.theme) style.colorScheme = ctx.theme;
  if (Number.isFinite(ctx.safeAreaInsets?.bottom)) {
    style.setProperty(
      "--host-bottom-inset",
      Math.max(0, ctx.safeAreaInsets.bottom) + "px",
    );
  }
  if (Object.hasOwn(ctx, "openai/deepLink")) {
    pendingSessionLink = parseSessionLink(ctx["openai/deepLink"]?.url);
    if (connected && !busy) navigateSessionLink();
  }
}
function navigateSessionLink() {
  if (!pendingSessionLink || !openHistory || !sharedSessions.length) return false;
  const { sessionId, entrySecond } = pendingSessionLink;
  pendingSessionLink = null;
  void openHistory({ fresh: sharedSessions, sessionId, entrySecond, initialTab: entrySecond == null ? "Summary" : "Entries", reveal: () => window.scrollTo(0, 0) });
  return true;
}
app.onhostcontextchanged = applyHostContext;
$("check").onclick = () => {
  if (document.body.dataset.view === "research") { research.refresh(); sharedResearch.refresh(); }
  else if (document.body.dataset.view === "history") openHistory({ latest: true });
  else run("get_session_report", { latest: true });
};
app
  .connect()
  .then(async () => {
    applyHostContext(app.getHostContext());
    connected = true;
    openHistory = enableHistory(app, setSessions, awardDot, () => { research.refresh(); sharedResearch.refresh(); }, () => calendarState, openCalendarLink);
    welcome.connected();
    void sessionRecapPanel(app, $("latest-session-recap")).start();
    await run("get_next_meeting_brief");
    if (view && document.body.dataset.view === "dashboard") welcome.openOnFirstUse();
  })
  .catch(() => {
    showInitialError();
    showNotice("Couldn’t connect to ExtraBrain. Reopen the app to try again.");
  });
