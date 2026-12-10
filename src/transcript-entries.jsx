import React, { useEffect, useRef, useState } from "react";
import { revealGuideTarget } from "./guide-target.mjs";

import { NativeSelect, NativeSelectOption } from "./ui/native-select";
import { Button } from "./ui/button";
import { Paperclip } from "lucide-react";

export const intervalLabel = (index) =>
  index * 5 + "–" + (index + 1) * 5 + " min";

function EntryList({ session, range, readWindow, awardDot, entrySecond, attachExcerpt }) {
  const bins =
    range === "all"
      ? session.activity.flatMap((count, index) => (count > 0 ? [index] : []))
      : [Number(range)];
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState([]);
  const [loadedPage, setLoadedPage] = useState(-1);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [attachment, setAttachment] = useState(null);
  const evidence = useRef(null);
  const visitedEvidence = useRef(false);
  const bin = bins[page];
  useEffect(() => {
    if (bin === undefined) return;
    let active = true;
    readWindow(session.id, bin)
      .then((entries) => {
        if (!active) return;
        setRows((previous) => [...previous, ...entries]);
        setLoadedPage(page);
        if (range !== "all" && entries.length) awardDot("moment");
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [bin, page, session.id, readWindow, attempt, range, awardDot]);
  useEffect(() => {
    if (!visitedEvidence.current && evidence.current) {
      visitedEvidence.current = true;
      revealGuideTarget(evidence.current);
    }
  }, [rows]);

  const loading = bin !== undefined && loadedPage < page && !error;
  return (
    <>
      <ol aria-label="Transcript entries in chronological order">
        {rows.map((row, index) => {
          const seconds = Math.floor(row.startTimeMs / 1000);
          return (
            <li key={row.startTimeMs + "-" + index}>
              <time ref={seconds === entrySecond ? evidence : undefined}>
                {Math.floor(seconds / 60)}:
                {String(seconds % 60).padStart(2, "0")}
              </time>
              <div>
                {row.speaker && <strong>{row.speaker}</strong>}
                <p>{row.text}</p>
              </div>
              {attachExcerpt && <button className="attach-excerpt" type="button" aria-label={`Attach excerpt at ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`} disabled={attachment?.busy === row.startTimeMs} onClick={async () => {
                setAttachment({ busy: row.startTimeMs });
                try { await attachExcerpt(session, row); setAttachment({ message: "Excerpt attached to ChatGPT." }); }
                catch (error) { setAttachment({ message: error.message }); }
              }}><Paperclip size={14} aria-hidden="true" /></button>}
            </li>
          );
        })}
      </ol>
      <p className="sr-only" role="status">{attachment?.message}</p>
      {loading && (
        <div className="skeleton" role="status" aria-label="Loading transcript">
          <i />
          <i />
          <i />
        </div>
      )}
      {error && (
        <div role="alert">
          <p>{error}</p>
          <Button
            variant="outline"
            onClick={() => {
              setError("");
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {!rows.length && !loading && !error && (
        <p>
          {range === "all"
            ? "No transcript entries."
            : "No entries in this interval."}
        </p>
      )}
      {range === "all" &&
        bins.length > 0 &&
        (page + 1 < bins.length || (loading && rows.length > 0)) && (
          <Button
            variant="outline"
            className="more-entries"
            disabled={Boolean(loading || error)}
            aria-busy={loading}
            onClick={() => setPage(page + 1)}
          >
            Load more entries
          </Button>
        )}
    </>
  );
}

export function TranscriptEntries({ session, range, setRange, readWindow, awardDot, entrySecond, attachExcerpt }) {
  const count =
    range === "all" ? session.transcriptCount : session.activity[Number(range)];
  return (
    <section className="transcript-window" aria-label="Transcript entries">
      <header>
        <NativeSelect
          aria-label="Transcript range"
          value={range}
          onChange={(e) => setRange(e.target.value)}
        >
          <NativeSelectOption value="all">Full transcript</NativeSelectOption>
          {session.activity.map((_, index) => (
            <NativeSelectOption key={index} value={String(index)}>
              {intervalLabel(index)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <small>
          {count} {count === 1 ? "entry" : "entries"}
        </small>
      </header>
      <EntryList
        key={range}
        session={session}
        range={range}
        readWindow={readWindow}
        awardDot={awardDot}
        entrySecond={range === String(Math.floor(entrySecond / 300)) ? entrySecond : undefined}
        attachExcerpt={attachExcerpt}
      />
    </section>
  );
}
