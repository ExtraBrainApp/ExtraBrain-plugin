const checkedFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function researchPanel(app) {
  const item = (id) => document.getElementById(id);
  const panel = item("meeting-research");
  const state = item("research-state");
  const error = item("research-error");
  const result = item("research-result");
  const links = item("research-sources");
  const checked = item("research-checked");
  const status = document.createElement("button");
  status.type = "button";
  status.className = "research-status";
  status.hidden = true;
  status.onclick = () => item("show-research").click();
  let timer;
  let refreshing = false;
  let lastCard;
  let liveAvailable = false;
  let revision = 0;

  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (document.hidden) schedule(delay);
      else void refresh();
    }, delay);
  }

  function showCard(card) {
    const signature = JSON.stringify(card);
    if (signature === lastCard) return;
    lastCard = signature;
    result.hidden = !card;
    if (!card) return;
    item("research-question").textContent = card.question;
    item("research-answer").textContent = card.answer;
    links.replaceChildren();
    for (const source of card.sources) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = source.url;
      a.textContent = source.label;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      li.append(a);
      links.append(li);
    }
    const date = Date.parse(card.checkedAt);
    checked.hidden = !Number.isFinite(date);
    if (!checked.hidden) {
      checked.dateTime = card.checkedAt;
      checked.textContent = "Sources checked " + checkedFormat.format(date);
    }
  }

  function update(meta) {
    if (!meta || !Object.hasOwn(meta, "researchEnabled")) return;
    liveAvailable = Boolean(meta.liveResearchAvailable);
    revision++;
    if (meta.researchUnavailable) {
      error.hidden = false;
      schedule(30000);
      return;
    }
    error.hidden = true;
    clearTimeout(timer);
    const { researchCard: card, researchPending: pending, researchEnabled: enabled } = meta;
    const phase = card?.location ?? meta.researchPhase ?? (pending ? "pending" : enabled ? "waiting" : "idle");
    const active = pending || phase.startsWith("dot-");
    const label = {
      live: "Available during the live session",
      recap: "Saved to the meeting recap",
      pending: "Research in progress",
      "dot-requesting": "Preparing the research request for Dot",
      "dot-queued": "Sending the research request to Dot",
      "dot-delivered": "Request delivered · Waiting for Dot’s answer",
      waiting: "Waiting for the question in the prepared session",
      idle: meta.researchAvailable
        ? "Enable research in your Dot conversation to begin."
        : "Research is available in the connected demo workspace.",
    }[phase];
    panel.dataset.phase = phase;
    if (state.textContent !== label) state.textContent = label;
    status.hidden = !card && !enabled && !active;
    status.textContent = card ? "View research" : active ? label : "Research enabled";
    showCard(card);
    if ((enabled || active || card?.location === "live") && card?.location !== "recap")
      schedule(active && !panel.hidden ? 3000 : 10000);
    else if (meta.researchAvailable && !card && !panel.hidden)
      schedule(15000);
  }

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    clearTimeout(timer);
    const startedAt = revision;
    try {
      const response = await app.callServerTool({
        name: "get_next_meeting_brief",
        arguments: { researchOnly: true },
      });
      if (response.isError || !response._meta) throw Error("Research update unavailable");
      if (startedAt === revision) update(response._meta);
    } catch {
      if (startedAt === revision) {
        error.hidden = false;
        schedule(30000);
      }
    } finally {
      refreshing = false;
    }
  }

  return { update, status, refresh, isLiveAvailable: () => liveAvailable };
}
