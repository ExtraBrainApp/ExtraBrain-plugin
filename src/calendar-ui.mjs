export function calendarPreview({ app, el, watchPreparation, markPending }) {
  const dialog = document.getElementById("calendar-preview");
  const title = document.getElementById("calendar-preview-title");
  const body = document.getElementById("calendar-preview-content");
  let revision = 0;
  document.getElementById("calendar-preview-close").onclick = () => dialog.close();
  async function call(name, args) {
    const result = await app.callServerTool({ name, arguments: args });
    if (result.isError) throw Error(result.content?.[0]?.text || "ExtraBrain could not complete the request.");
    return result.structuredContent;
  }
  return async function show(occurrence) {
    const request = ++revision;
    const ids = { eventId: occurrence.eventId, occurrenceId: occurrence.occurrenceId };
    title.textContent = occurrence.title;
    body.replaceChildren();
    const notice = el(body, "p", "Loading meeting brief…", { role: "status" });
    if (!dialog.open) dialog.showModal();
    try {
      const preview = await call("preview_calendar_preparation", ids);
      if (request !== revision || !dialog.open) return;
      body.replaceChildren();
      if (occurrence.agenda) el(body, "p", occurrence.agenda);
      const picker = el(body, "label", "ExtraBrain profile", { className: "calendar-profile" });
      const profiles = el(picker, "select", "");
      for (const [index, profile] of preview.profiles.entries()) {
        const option = el(profiles, "option", profile.name, { value: String(index) });
        option.selected = profile.id === "meeting" && profile.kind === "system";
      }
      const choices = [];
      function group(label, entries, kind) {
        if (!entries.length) return;
        const group = el(body, "fieldset", "");
        el(group, "legend", label);
        for (const entry of entries) {
          const row = el(group, "label", "");
          const control = el(row, "input", "", { type: "checkbox", checked: entry.matched === true });
          el(row, "span", entry.title);
          if (entry.excerpt || entry.summary) {
            const details = el(group, "details", "");
            el(details, "summary", `Preview ${entry.url ? "reference excerpt" : "session summary"}`);
            el(details, "p", entry.excerpt || entry.summary);
            if (entry.url) el(details, "a", "Open source document", { href: entry.url, target: "_blank", rel: "noopener noreferrer" });
          }
          choices.push({ control, id: entry.id, kind });
        }
      }
      group("Past sessions", preview.sessions, "session");
      group("Reference documents", preview.references, "reference");
      const controls = el(body, "div", "", { className: "calendar-prepare-controls" });
      let live;
      if (preview.liveResearchAvailable) {
        const label = el(controls, "label", "");
        live = el(label, "input", "", { type: "checkbox" });
        label.append(" Enable live research for this meeting");
        const syncLive = () => {
          const selected = preview.profiles[Number(profiles.value)];
          live.disabled = selected?.id !== "meeting" || selected.kind !== "system";
          if (live.disabled) live.checked = false;
        };
        profiles.addEventListener("change", syncLive);
        syncLive();
      }
      let started = preview.recordingStarted;
      const nearStart = Date.parse(occurrence.startsAt) - Date.now() <= 3600000;
      const available = preview.canStartRecording && preview.profiles.length > 0 && nearStart;
      const button = el(controls, "button", "Start recording", { className: "primary", type: "button", disabled: !available || started });
      const notice = started ? "Recording started in ExtraBrain." :
        !preview.canStartRecording ? "Update ExtraBrain desktop to start from the calendar." :
        !nearStart ? "Recording opens an hour before the meeting." : "";
      const feedback = el(body, "p", notice, { className: "tasknote", role: "status" });
      button.onclick = async () => {
        const { id, kind } = preview.profiles[Number(profiles.value)];
        const picked = (type) => choices.filter(({ control, kind }) => control.checked && kind === type).map(({ id }) => id);
        const progressId = crypto.randomUUID();
        const selection = { ...ids, profile: { id, kind }, startingNow: true, revision: preview.revision, sessionIds: picked("session"), referenceIds: picked("reference"), progressId };
        if (live) selection.liveResearch = live.checked;
        feedback.textContent = "";
        markPending(button, true);
        button.disabled = true;
        const stop = watchPreparation(button, progressId, "Starting…");
        try {
          await call("start_calendar_recording", selection);
          started = true;
          feedback.textContent = "Recording started in ExtraBrain.";
        } catch (error) {
          feedback.textContent = error.message;
        } finally {
          stop();
          markPending(button, false);
          button.disabled = !available || started;
        }
      };
    } catch (error) {
      if (request === revision) notice.textContent = error.message;
    }
  };
}
