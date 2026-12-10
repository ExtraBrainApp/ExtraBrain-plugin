import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { NativeSelect, NativeSelectOption } from "./ui/native-select";
import { Textarea } from "./ui/textarea";

const requestStatus = {
  ready: "Ready to connect to Dot",
  queued: "Sending the research request to Dot",
  delivered: "Delivered · Waiting for Dot’s answer",
  expired: "This request expired",
  saved: "Answer saved to this session",
};

async function callResearch(app, name, args) {
  const result = await app.callServerTool({ name, arguments: args });
  if (result.isError) throw Error(result.content?.[0]?.text ?? "Couldn’t load meeting research.");
  return result.structuredContent.research;
}

function ResearchResult({ request, onCopy }) {
  const guide = useRef(null);
  if (!request) return null;
  const instructions = `Subscribe to ExtraBrain’s meeting.source_research_requested event with eventId ${request.sessionId} and occurrenceId ${request.requestId}. Use only the URLs in the event. Reply with citations and save them using save_shared_research. Disable the test subscription after the answer is saved.`;
  return (
    <section id="shared-research-result" aria-label="Research request">
      <h2>{request.question}</h2>
      {request.answer ? (
        <>
          <p>{request.answer}</p>
          <ul>
            {request.citations.map((source, index) => (
              <li key={source.url + index}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.label}</a></li>
            ))}
          </ul>
        </>
      ) : request.status === "ready" && (
        <div className="research-field">
          <Textarea ref={guide} aria-label="Dot setup instructions" readOnly rows={3} value={instructions} />
          <Button type="button" variant="outline" size="sm" onClick={async () => {
            try { await navigator.clipboard.writeText(instructions); onCopy(); }
            catch { guide.current.select(); }
          }}>Copy Dot setup</Button>
        </div>
      )}
    </section>
  );
}

function ResearchForm({ app, sessions, refreshVersion }) {
  const [selected, setSelected] = useState("");
  const [result, setResult] = useState(null);
  const [notice, setNotice] = useState("");
  const [invalidSources, setInvalidSources] = useState(false);
  const [busy, setBusy] = useState(false);
  const operation = useRef(0);
  const submitting = useRef(false);
  const sessionId = sessions.some(({ id }) => id === selected) ? selected : sessions[0]?.id ?? "";
  const request = result?.sessionId === sessionId ? result : null;

  const refresh = useCallback(async () => {
    if (!sessionId || submitting.current || document.body.dataset.view !== "research") return;
    const revision = ++operation.current;
    try {
      const next = await callResearch(app, "get_shared_research", { sessionId });
      if (revision === operation.current) setResult(next);
    } catch (error) {
      if (revision === operation.current) setNotice(error.message);
    }
  }, [app, sessionId]);

  useEffect(() => { void refresh(); }, [refresh, refreshVersion]);
  useEffect(() => {
    if (!request || busy || ["saved", "expired"].includes(request.status)) return;
    const timer = setTimeout(refresh, 3500);
    return () => clearTimeout(timer);
  }, [request, busy, refresh]);
  useEffect(() => { setNotice(""); }, [request?.status, sessionId]);

  async function submit(event) {
    event.preventDefault();
    if (submitting.current) return;
    const values = new FormData(event.currentTarget);
    const sources = values.get("sources").split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
    if (sources.length < 1 || sources.length > 6 || sources.some((source) => !URL.canParse(source) || new URL(source).protocol !== "https:")) {
      setInvalidSources(true);
      setNotice("Enter one to six public HTTPS source links.");
      event.currentTarget.elements.sources.focus();
      return;
    }
    const revision = ++operation.current;
    submitting.current = true;
    setBusy(true);
    setNotice("");
    try {
      const next = await callResearch(app, "request_shared_research", { sessionId, requestId: crypto.randomUUID(), question: values.get("question"), sources, authorized: true });
      if (revision === operation.current) setResult(next);
    } catch (error) {
      if (revision === operation.current) setNotice(error.message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const status = notice || requestStatus[request?.status];
  return (
    <form id="shared-research-form" hidden={!sessions.length} onSubmit={submit}>
      <div className="research-field">
        <label htmlFor="research-session">Session</label>
        <NativeSelect id="research-session" name="session" required disabled={busy} value={sessionId} onChange={(event) => {
          operation.current++;
          setSelected(event.target.value);
          setResult(null);
        }}>
          {sessions.map(({ id, title }) => <NativeSelectOption key={id} value={id}>{title}</NativeSelectOption>)}
        </NativeSelect>
      </div>
      <div className="research-field">
        <label htmlFor="research-user-question">Question</label>
        <Input id="research-user-question" name="question" required minLength={8} maxLength={480} placeholder="What should we verify for this meeting?" />
      </div>
      <div className="research-field">
        <label htmlFor="research-user-sources">Sources</label>
        <Textarea id="research-user-sources" name="sources" required rows={3} maxLength={4000}
          aria-invalid={invalidSources || undefined}
          aria-describedby={invalidSources ? "research-sources-hint shared-research-status" : "research-sources-hint"}
          onChange={() => { if (invalidSources) { setInvalidSources(false); setNotice(""); } }} />
        <p id="research-sources-hint">One public HTTPS link per line</p>
      </div>
      <Button type="submit" className="primary" disabled={busy} aria-busy={busy} data-pending={busy}>
        Create research request
      </Button>
      <ResearchResult request={request} onCopy={() => setNotice("Dot setup copied.")} />
      <p id="shared-research-status" role="status" hidden={!status}>{status}</p>
    </form>
  );
}

export function sharedResearchPanel(app) {
  const root = createRoot(document.getElementById("shared-research"));
  let sessions = [];
  let refreshVersion = 0;
  const render = () => root.render(<ResearchForm app={app} sessions={sessions} refreshVersion={refreshVersion} />);
  return {
    setSessions(rows) { sessions = rows; render(); },
    refresh() { refreshVersion++; render(); },
  };
}
