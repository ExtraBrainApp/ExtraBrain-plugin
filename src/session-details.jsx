import React, { useId, useRef, useState, useLayoutEffect } from "react";
import { ArrowUpRight, CalendarDays, Clock3 } from "lucide-react";
import { TranscriptEntries, intervalLabel } from "./transcript-entries.jsx";
import { MeetingChart } from "./meeting-chart.jsx";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./ui/tabs";
import { Button } from "./ui/button";
import { FollowUpDraft } from "./follow-up-draft.jsx";

function TranscriptActivity({ activity, duration, range, openInterval }) {
  const title = useId();
  const [hovered, setHovered] = useState(null);
  const [focused, setFocused] = useState(null);
  const selected = range === "all" ? null : Number(range);
  const active = hovered ?? focused ?? selected;
  const max = Math.max(1, ...activity);

  function move(event) {
    const cells = Array.from(event.currentTarget.querySelectorAll("button"));
    const index = cells.indexOf(event.target);
    const next = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: cells.length - 1,
    }[event.key];
    if (index === -1 || next === undefined) return;
    event.preventDefault();
    cells[Math.max(0, Math.min(next, cells.length - 1))].focus();
  }

  return (
    <figure className="activity transcript-activity" aria-labelledby={title}>
      <figcaption>
        <span id={title} className="guide-text">Transcript activity</span>
        <small>{active == null ? "Entries per 5 minutes" : `${intervalLabel(active)} · ${activity[active]} entries`}</small>
      </figcaption>
      <div className="activity-intervals" role="group" aria-label="Transcript intervals"
        onKeyDown={move} onPointerLeave={() => setHovered(null)}
      >
        {activity.map((count, i) => (
          <button
            type="button"
            key={i}
            tabIndex={i === (focused ?? selected ?? 0) ? 0 : -1}
            aria-label={`${intervalLabel(i)} · ${count} ${count === 1 ? "entry" : "entries"}`}
            aria-pressed={i === selected}
            data-inspected={i === active || undefined}
            style={{ "--density": count / max }}
            onPointerEnter={() => setHovered(i)}
            onFocus={() => setFocused(i)}
            onClick={() => openInterval(i)}
          />
        ))}
      </div>
      <div className="activity-scale"><span>0 min</span><span>{duration} min</span></div>
    </figure>
  );
}

function SessionTabs({ session, images, readWindow, initialTab, revision, awardDot, entrySecond, attachExcerpt, draft }) {
  const [tab, setTab] = useState(initialTab);
  const [range, setRange] = useState(entrySecond == null ? "all" : String(Math.floor(entrySecond / 300)));
  const entriesTab = useRef(null);
  function openInterval(index) {
    setRange(String(index));
    setTab("Entries");
    entriesTab.current?.focus();
  }
  const dialog = useRef(null);
  const [material, setMaterial] = useState(null);
  const materials = session.materials;
  useLayoutEffect(() => {
    if (tab === "Summary") awardDot("session");
    if (tab === "Facts" && session.facts.length) awardDot("fact");
  }, [session, tab, awardDot]);
  useLayoutEffect(() => {
    if (material && !dialog.current.open) {
      dialog.current.showModal();
      awardDot("material");
    }
  }, [material, awardDot]);
  return (
    <Tabs data-slot="tabs" value={tab} onValueChange={setTab}>
      <TabsList
        variant="line"
        data-slot="tabs-list"
        className="session-tabs"
        aria-label="Session details"
      >
        {["Summary", "Entries", "Facts", "Materials"].map((name) => (
          <TabsTrigger
            data-guide={name.toLowerCase()}
            data-slot="tabs-trigger"
            ref={name === "Entries" ? entriesTab : undefined}
            value={name}
            key={name}
          >
            {name}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent
        data-slot="tabs-content"
        className="session-content"
        value="Summary"
      >
        {session.summary && <p className="lead">{session.summary}</p>}
        <dl className="session-stats">
          {[
            [session.transcriptCount, "transcript entries"],
            [session.facts.length, "facts"],
            [materials.length, "materials"],
          ].map(([value, label]) => (
            <div key={label}><dt>{label}</dt><dd>{value.toLocaleString()}</dd></div>
          ))}
        </dl>
        {session.activity?.length > 0 && (
          <TranscriptActivity activity={session.activity} duration={session.minutes} range={range} openInterval={openInterval} />
        )}
        {draft.available && <FollowUpDraft session={session} {...draft} />}
      </TabsContent>
      <TabsContent className="session-content" value="Entries">
        <TranscriptEntries
          awardDot={awardDot}
          entrySecond={entrySecond}
          key={revision}
          session={session}
          range={Number(range) >= session.activity.length ? "all" : range}
          setRange={setRange}
          readWindow={readWindow}
          attachExcerpt={attachExcerpt}
        />
      </TabsContent>
      <TabsContent className="session-content" value="Facts">
        {session.facts.length ? (
          <ul className="history-facts">
            {session.facts.map((fact) => (
              <li key={fact.time + fact.text}>
                <time>{fact.time}</time>
                <span>{fact.text}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p>No saved facts.</p>
        )}
      </TabsContent>
      <TabsContent className="session-content" value="Materials">
        {materials.length ? (
          <div className="materials">
            {materials.map((material) => (
              <figure key={material.plate}>
                {images[material.plate] && (
                  <button
                    aria-label={"Enlarge " + material.title}
                    onClick={() => setMaterial(material)}
                  >
                    <img
                      loading="lazy"
                      width="680"
                      height="383"
                      alt={material.title + " workshop sheet"}
                      src={images[material.plate]}
                    />
                  </button>
                )}
                <figcaption>
                  <time>{material.time}</time> <span className="guide-text">{material.title}</span>
                </figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <p>No shared materials.</p>
        )}
        <dialog
          ref={dialog}
          className="material-dialog"
          onClose={() => setMaterial(null)}
          aria-labelledby="material-caption"
        >
          <header>
            <strong id="material-caption">
              {material && material.time + " · " + material.title}
            </strong>
            <button onClick={() => dialog.current.close()}>Close</button>
          </header>
          {material?.chart ? (
            <MeetingChart
              title={material.title}
              caption={material.chart.caption}
              data={material.chart.data}
            />
          ) : (
            material && (
              <img
                src={images[material.plate]}
                alt={material.title + " workshop sheet"}
              />
            )
          )}
        </dialog>
      </TabsContent>
    </Tabs>
  );
}
export function SessionDetails({
  session,
  images,
  openBrief,
  readWindow,
  initialTab,
  revision,
  entryNavigation,
  entrySecond,
  awardDot,
  onReady,
  calendarUrl,
  openExternal,
  attachExcerpt,
  followUpsAvailable,
  makeFollowUp,
  openDraft,
  canOpenDraft,
}) {
  const title = useRef(null);
  useLayoutEffect(() => { onReady?.(title.current.closest("#session-detail")); }, [onReady, revision]);
  const date = session.startedAt ? new Date(session.startedAt * 1000) : null;
  return (
    <>
      <header className="session-document-heading">
        <h2 ref={title} tabIndex={-1}><span className="guide-text">{session.title}</span></h2>
        <div className="session-properties">
          {date && <time dateTime={date.toISOString()}><CalendarDays aria-hidden="true" size={14} />{date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}</time>}
          <span><Clock3 aria-hidden="true" size={14} />{session.minutes} min</span>
          {session.theme && <span className="session-topic">{session.theme}</span>}
          {calendarUrl && <a className="calendar-link" href={calendarUrl} target="_blank" rel="noopener noreferrer" onClick={(event) => openExternal(event, calendarUrl)}>Calendar event <ArrowUpRight aria-hidden="true" size={13} /></a>}
        </div>
      </header>
      <SessionTabs
        key={session.id + "-" + entryNavigation}
        session={session}
        awardDot={awardDot}
        initialTab={initialTab}
        entrySecond={entrySecond}
        attachExcerpt={attachExcerpt}
        draft={{ available: followUpsAvailable, makeFollowUp, openDraft, canOpenDraft }}
        revision={revision}
        images={images}
        readWindow={readWindow}
      />
      {session.hasFollowUpBrief && (
        <Button variant="ghost" className="session-brief-link" onClick={openBrief}>
          Open dashboard <ArrowUpRight aria-hidden="true" size={14} />
        </Button>
      )}
    </>
  );
}
