import { markPending } from "./pending.mjs";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { SessionDetails } from "./session-details.jsx";
import { defaultSessionEntry, sessionLink } from "./session-link.mjs";
const plateImages = JSON.parse(
  document.getElementById("workshop-images").textContent,
);
const monthLabel = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const dayLabel = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

export function enableHistory(app, onSessions, awardDot, onResearch, calendarData, openExternal) {
  const item = (id) => document.getElementById(id);
  const library = item("library"),
    list = item("session-list"),
    search = item("session-search");
  const detailRoot = createRoot(item("session-document"));
  const narrow = matchMedia("(max-width: 660px)");
  let entryNavigation = 0;
  let selected = null,
    generation = 0,
    sessions = [];
  function add(parent, tag, text, props = {}) {
    const node = document.createElement(tag);
    node.textContent = text;
    Object.assign(node, props);
    parent.append(node);
    return node;
  }
  function drawList() {
    list.replaceChildren();
    const terms = search.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const matches = sessions.filter((session) => {
      const index = [session.title, session.theme].join(" ").toLocaleLowerCase();
      return terms.every((term) => index.includes(term));
    });
    if (matches.length === 0) {
      add(list, "p", sessions.length ? "No matching sessions." : "No shared sessions.", { className: "history-empty", role: "status" });
      return;
    }
    let currentMonth;
    for (const session of matches) {
      const date = session.startedAt ? new Date(session.startedAt * 1000) : null;
      const month = date ? monthLabel.format(date) : "Undated";
      if (month !== currentMonth) {
        add(list, "h2", month, { className: "session-month" });
        currentMonth = month;
      }
      const button = add(list, "button", "", {
        className: "session-row",
        type: "button",
        onclick: () => {
          library.dataset.mobileDetail = "true";
          pick(session.id, undefined, narrow.matches ? (detail) => {
            detail.querySelector("h2").focus({ preventScroll: true });
            window.scrollTo(0, 0);
          } : undefined);
        },
      });
      button.dataset.id = session.id;
      button.setAttribute("aria-pressed", String(session.id === selected?.id));
      add(button, "strong", session.title);
      add(button, "small", [date && dayLabel.format(date), session.minutes + " min", session.theme].filter(Boolean).join(" · "));
    }
  }
  search.addEventListener("input", drawList);
  item("history-back").onclick = () => {
    library.dataset.mobileDetail = "false";
    const row = [...list.querySelectorAll("button")].find(button => button.dataset.id === selected?.id);
    (row ?? search).focus({ preventScroll: true });
    window.scrollTo(0, 0);
  };
  async function loadSessions() {
    const result = await app.callServerTool({
      name: "get_next_meeting_brief",
      arguments: {},
    });
    const payload =
      result.structuredContent ??
      (result.content ?? [])
        .filter((part) => part.type === "text")
        .map((part) => {
          try {
            return JSON.parse(part.text);
          } catch {
            return null;
          }
        })
        .find((value) => Array.isArray(value?.sessions));
    const sessions = payload?.sessions ?? result._meta?.sessions;
    if (result._meta?.calendar) document.dispatchEvent(new CustomEvent("extrabrain:calendar", { detail: result._meta.calendar }));
    if (Array.isArray(sessions)) return sessions;
    throw Error(
      "Session history could not be loaded. Check the ExtraBrain connection and try again.",
    );
  }
  function draw(initialTab, reveal, entrySecond) {
    detailRoot.render(
      createElement(SessionDetails, {
        session: selected,
        awardDot,
        initialTab,
        entrySecond,
        onReady: reveal,
        revision: generation,
        entryNavigation,
        images: plateImages,
        calendarUrl: calendarData()?.past?.[selected.id],
        followUpsAvailable: Boolean(calendarData()),
        attachExcerpt: async (session, row) => {
          const seconds = Math.floor(row.startTimeMs / 1000);
          const stamp = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
          const title = `${session.title} · ${stamp}`;
          const source = sessionLink(defaultSessionEntry, session.id, seconds);
          const result = await app.updateModelContext({ content: [{ type: "text", text: `${title}\n${row.speaker ? row.speaker + ": " : ""}${row.text}\n${source}`, _meta: { "openai/title": title } }] });
          if (result.isError) throw Error("Couldn’t attach the excerpt.");
        },
        makeFollowUp: async (session, seconds, destination) => {
          const result = await app.callServerTool({ name: "get_follow_up_draft", arguments: { sessionId: session.id, seconds, destination } });
          if (result.isError) throw Error(result.content?.[0]?.text ?? "Couldn’t draft the follow-up.");
          return result.structuredContent.content;
        },
        canOpenDraft: Boolean(app.getHostCapabilities()?.experimental?.["openai/message"]),
        openDraft: async (draft, destination) => {
          const result = await app.sendMessage({ role: "user", content: [{ type: "text", text: `Use the connected ${destination} plugin when helpful to identify the destination. Show me the draft for review before any external change.\n\n${draft}` }], _meta: { "openai/message": { target: "active", send: false } } });
          if (result.isError) throw Error("Couldn’t open the draft in ChatGPT.");
        },
        openExternal: (event, url) => openExternal(event, url, item("library-notice")),
        readWindow: async (sessionId, bin) => {
          const result = await app.callServerTool({
            name: "get_transcript_window",
            arguments: { sessionId, bin },
          });
          if (result.isError || !Array.isArray(result._meta?.entries))
            throw Error("Couldn’t load this transcript interval.");
          return result._meta.entries;
        },
        openBrief: () => item("show-dashboard").click(),
      }),
    );
  }
  async function pick(id, initialTab, reveal, entrySecond) {
    finishLoading();
    const request = ++generation;
    for (const button of list.querySelectorAll("button"))
      button.setAttribute("aria-pressed", String(button.dataset.id === id));
    item("library-notice").textContent = "";

    try {
      const session = sessions.find((row) => row.id === id);
      if (!session) throw Error("This session is no longer shared.");
      if (request !== generation) return;
      selected = session;
      if (initialTab) entryNavigation++;
      draw(initialTab ?? "Summary", reveal, entrySecond);
      try {
        await app.updateModelContext({
          content: [
            {
              type: "text",
              text:
                "Selected ExtraBrain session: " +
                session.title +
                " (sessionId " +
                session.id +
                "). " +
                session.summary +
                "\n" +
                session.facts.map((f) => f.time + " " + f.text).join("\n"),
            },
          ],
        });
      } catch {
        if (request === generation)
          item("library-notice").textContent =
            "This host could not share the current selection with chat.";
      }
    } catch (e) {
      if (request === generation) detailRoot.render(e.message);
    }
  }
  function showView(view, title) {
    document.body.dataset.view = view;
    item("view-title").textContent = title;
    library.hidden = view !== "history";
    item("meeting-research").hidden = view !== "research";
    item("follow-up").hidden = view !== "dashboard";
    for (const name of ["dashboard", "history", "research"])
      item("show-" + name).setAttribute("aria-pressed", String(name === view));
    const refreshLabel = view === "research" ? "Refresh research" : "Check latest meeting";
    item("check").setAttribute("aria-label", refreshLabel);
    item("check").title = refreshLabel;
  }
  function openDashboard() {
    ++generation;
    finishLoading();
    showView("dashboard", "Dashboard");
    window.scrollTo(0, 0);
    void app
      .updateModelContext({
        content: [
          {
            type: "text",
            text: "The ExtraBrain dashboard is open.",
          },
        ],
      })
      .catch(() => {});
  }
  item("show-dashboard").onclick = openDashboard;
  item("show-research").onclick = () => {
    ++generation;
    finishLoading();
    showView("research", "Meeting research");
    window.scrollTo(0, 0);
    onResearch();
  };
  item("show-research").disabled = false;
  item("brand-home").onclick = (event) => {
    event.preventDefault();
    openDashboard();
  };
  function finishLoading() {
    if (library.getAttribute("aria-busy") !== "true") return;
    library.setAttribute("aria-busy", "false");
    item("history-skeleton").hidden = true;
    item("history-content").hidden = false;
    markPending(item("show-history"), false);
    markPending(item("check"), false);
    item("check").disabled =
      item("follow-up").getAttribute("aria-busy") === "true";
  }
  async function openHistory({
    fresh,
    latest = false,
    sessionId,
    initialTab,
    reveal,
    entrySecond,
  } = {}) {
    if (library.getAttribute("aria-busy") === "true") return;
    library.setAttribute("aria-busy", "true");
    item("library-notice").textContent = "";
    if (latest) markPending(item("check"), true);
    item("check").disabled = true;
    const request = ++generation;
    const entering = library.hidden;
    showView("history", "Session history");
    if (entering || sessionId) library.dataset.mobileDetail = String(Boolean(sessionId));
    if (sessionId && search.value) {
      search.value = "";
      drawList();
    }
    item("history-skeleton").hidden = sessions.length > 0;
    item("history-content").hidden = !sessions.length;
    try {
      const response = fresh ?? (await loadSessions());
      if (request !== generation) return;
      finishLoading();
      sessions = response;
      onSessions(response, { seenInHistory: true });
      drawList();
      if (!sessions.length) {
        selected = null;
        library.dataset.mobileDetail = "false";
        detailRoot.render(null);
        return;
      }
      if (sessionId && !sessions.some((session) => session.id === sessionId)) {
        selected = null;
        library.dataset.mobileDetail = "true";
        detailRoot.render(createElement("p", { role: "status" }, "This session is no longer shared."));
        return;
      }
      await pick(
        !latest && sessions.some((s) => s.id === (sessionId ?? selected?.id))
          ? (sessionId ?? selected.id)
          : sessions[0].id,
        initialTab,
        reveal,
        entrySecond,
      );
    } catch (e) {
      if (request === generation) {
        finishLoading();
        if (selected && sessions.length) {
          item("library-notice").textContent =
            "Couldn’t refresh session history. Try again.";
          return;
        }
        library.dataset.mobileDetail = "true";
        detailRoot.render(
          createElement(
            "div",
            null,
            createElement("p", null, e.message),
            createElement(
              "button",
              { onClick: () => item("show-history").click() },
              "Try again",
            ),
          ),
        );
      }
    }
  }
  item("show-history").onclick = () => openHistory();
  item("show-history").disabled = false;
  return openHistory;
}
