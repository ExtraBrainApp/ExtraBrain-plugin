const sections = [
  ["decisions", "Decisions"],
  ["actionItems", "Action items"],
  ["openQuestions", "Open questions"],
];

export function sessionRecapPanel(app, parent) {
  let rendered;
  const element = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  function render(recap) {
    const signature = JSON.stringify(recap);
    if (rendered === signature) return;
    rendered = signature;
    parent.hidden = !recap;
    if (!recap) return;
    const title = element("h2", recap.title);
    title.id = "latest-recap-title";
    parent.replaceChildren(element("p", "Latest meeting recap"), title);
    if (recap.summary) parent.append(element("p", recap.summary));
    const lists = document.createElement("div");
    lists.className = "recap-outcomes";
    for (const [key, label] of sections) {
      const items = recap.outcome?.[key] ?? [];
      if (!items.length) continue;
      const group = document.createElement("div");
      group.append(element("h3", label));
      const list = document.createElement("ul");
      for (const item of items) list.append(element("li", item));
      group.append(list);
      lists.append(group);
    }
    if (lists.childElementCount) parent.append(lists);
    else {
      const items = recap.highlights.filter(({ text }) => text !== recap.summary);
      if (items.length) {
        const list = document.createElement("ul");
        for (const { text } of items) list.append(element("li", text));
        parent.append(list);
      }
    }
  }
  async function refresh() {
    if (!document.hidden && document.body.dataset.view === "dashboard") {
      try {
        const result = await app.callServerTool({ name: "get_latest_session_recap", arguments: {} }, { timeout: 5000 });
        if (!result.isError && result.structuredContent) render(result.structuredContent.recap);
      } catch {
        // Keep a saved recap visible through transient connection errors.
      }
    }
    setTimeout(refresh, 10000);
  }
  return { start: refresh };
}
