import React, { useRef, useState } from "react";
import { ArrowUpRight, X } from "lucide-react";
import { Button } from "./ui/button";

const destinations = ["Linear", "GitHub", "Gmail", "Slack", "Teams"];

export function FollowUpDraft({ session, makeFollowUp, openDraft, canOpenDraft }) {
  const dialog = useRef(null);
  const text = useRef(null);
  const [moment, setMoment] = useState(null);
  const [destination, setDestination] = useState(destinations[0]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const followUps = session.outcomes.filter((item) => item.kind === "Follow-up" || item.kind === "Open question");
  if (!followUps.length) return null;
  async function generate() {
    setBusy(true);
    setNotice("");
    try { setDraft(await makeFollowUp(session, moment.seconds, destination)); }
    catch (error) { setNotice(error.message); }
    finally { setBusy(false); }
  }
  return <section className="session-follow-ups">
    <h3>Follow-up</h3>
    {followUps.map((item) => <button type="button" key={item.seconds} className="calendar-link" onClick={() => {
      setMoment(item);
      setDraft("");
      setNotice("");
      dialog.current.showModal();
    }}>{item.label} <ArrowUpRight size={13} aria-hidden="true" /></button>)}
    <dialog ref={dialog} className="calendar-preview" aria-label="Draft follow-up">
      <header><h2>Draft follow-up</h2><button type="button" aria-label="Close draft" onClick={() => dialog.current.close()}><X size={16} /></button></header>
      <p>{moment?.label}</p>
      <label className="calendar-profile">Destination <select value={destination} disabled={busy} onChange={(event) => { setDestination(event.target.value); setDraft(""); setNotice(""); }}>
        {destinations.map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <Button disabled={busy} aria-busy={busy} onClick={generate}>{busy ? "Creating draft…" : "Create draft"}</Button>
      {draft && <>
        <textarea ref={text} aria-label="Follow-up draft" rows={9} value={draft} onChange={(event) => setDraft(event.target.value)} />
        <div className="draft-actions">
          <Button variant="outline" onClick={async () => {
            try { await navigator.clipboard.writeText(draft); setNotice("Draft copied."); }
            catch { text.current.select(); setNotice("Draft selected. Press Copy."); }
          }}>Copy</Button>
          {canOpenDraft && <Button variant="outline" onClick={() => openDraft(draft, destination).then(() => setNotice("Draft opened in ChatGPT.")).catch((error) => setNotice(error.message))}>Open draft in ChatGPT</Button>}
        </div>
      </>}
      <p role="status">{notice}</p>
    </dialog>
  </section>;
}
