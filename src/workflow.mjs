import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import call from "../fixtures/call-a.json" with { type: "json" };
import selected from "../fixtures/event.json" with { type: "json" };
import calendar from "../fixtures/calendar.json" with { type: "json" };

export function resolveOccurrence(events, selection) {
  const matches = events.filter(
    (e) =>
      e.eventId === selection.eventId &&
      e.occurrenceId === selection.occurrenceId,
  );
  if (matches.length !== 1)
    throw new Error("Select one calendar occurrence with a stable identity.");
  return matches[0];
}
const event = resolveOccurrence(calendar, selected);

export { call, event };
export const itemId = "fa912e11";
export const refCall = "aba1ce23";
export const refScope = "f3343a11";
export const fixtureSource = {
  metadata: {
    id: call.sessionId,
    status: "completed",
    endedAt: 1,
    summaryStatus: "completed",
    summaryDescription: call.summary,
  },
  rows: [{id:"t-5",content:call.decision,startTimeMs:5000}, { id: "t-32", content: call.quote, startTimeMs: 32000 }],
};
export class DemoError extends Error {}
export const meetingProfile = { kind: "system", id: "meeting" };
export const sameProfile = (a, b) => Boolean(a && b && a.kind === b.kind && a.id === b.id);

export async function withPreparationLock(dir, update) {
  const lock = new DatabaseSync(join(dir, "recording-slot-prepare.sqlite"));
  try {
    try {
      lock.exec("BEGIN IMMEDIATE");
    } catch {
      throw new DemoError("Preparation is already running. Check the brief again shortly.");
    }
    return await update();
  } finally {
    lock.close();
  }
}

export function validatedReport(source, sessionId) {
  const { metadata, rows } = source;
  if (
    metadata.id !== sessionId ||
    metadata.status !== "completed" ||
    !metadata.endedAt ||
    metadata.summaryStatus !== "completed" ||
    !metadata.summaryDescription?.trim()
  ) {
    throw new DemoError("Waiting for the selected session’s saved summary.");
  }
  const excerpt = rows.find((row) => row.content === call.quote);
  if (
    !excerpt ||
    !rows.some(row => row.content === call.decision && row.startTimeMs === 5000) ||
    excerpt.startTimeMs !== 32000 ||
    metadata.summaryDescription !== call.summary ||
    rows.some((row) => ![call.quote, call.decision].includes(row.content))
  ) {
    throw new DemoError(
      "The saved call does not match the selected synthetic script.",
    );
  }
  const seconds = Math.floor((excerpt.startTimeMs ?? 0) / 1000);
  return {
    title: call.title,
    timeline: rows.filter(row=>Number.isFinite(row.startTimeMs) && row.startTimeMs>=0).map(row=>({
      seconds:Math.floor(row.startTimeMs/1000),
      label:row.content===call.quote ? 'Live research proposed' : 'Walkthrough approved',
      ref:row.content===call.quote ? refCall : refScope
    })).sort((a,b)=>a.seconds-b.seconds),
    decisions: [{ text: call.decision, ref: refScope }],
    tasks: [],
    questions: [{ id: itemId, text: call.question, ref: refCall }],
    evidence: [
      {
        id: refCall,
        label:
          "Call A" +
          (excerpt.startTimeMs == null
            ? ""
            : " · " +
              Math.floor(seconds / 60) +
              ":" +
              String(seconds % 60).padStart(2, "0")),
        text: excerpt.content,
      },
      { id: refScope, label: "Approved project scope", text: call.decision },
    ],
  };
}

export function openWorkflow({
  dir,
  mode = "fixture",
  sessionId = call.sessionId,
  local,
  selectedEvent = event,
  now = Date.now,
  onPrepared,
  isLiveResearchEnabled,
}) {
  if (!["fixture", "local"].includes(mode)) throw new Error("Unknown mode.");
  for (const key of [
    "eventId",
    "occurrenceId",
    "title",
    "purpose",
    "calendar",
  ]) {
    if (typeof selectedEvent[key] !== "string")
      throw new Error("Invalid selected event.");
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const scope = createHash("sha256")
    .update(JSON.stringify([mode, sessionId, selectedEvent, local?.origin]))
    .digest("hex");
  const db = new DatabaseSync(join(dir, scope + ".sqlite"));
  db.exec(
    "PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS draft (id INTEGER PRIMARY KEY, starts INTEGER NOT NULL, report TEXT, added INTEGER DEFAULT 0, docs TEXT, staged INTEGER, request TEXT, staged_profile TEXT)",
  );
  const columns = new Set(db.prepare("PRAGMA table_info(draft)").all().map(({ name }) => name));
  if (!columns.has("staged_profile")) db.exec("ALTER TABLE draft ADD COLUMN staged_profile TEXT");
  const starts = selectedEvent.startsAt
    ? Date.parse(selectedEvent.startsAt)
    : now() + 3600000;
  if (!Number.isFinite(starts)) throw new Error("Invalid event start.");
  db.prepare("INSERT OR IGNORE INTO draft(id,starts) VALUES(1,?)").run(starts);
  const row = () => db.prepare("SELECT * FROM draft WHERE id=1").get();
  const matches = (args) => {
    if (
      args.eventId !== selectedEvent.eventId ||
      args.occurrenceId !== selectedEvent.occurrenceId
    )
      throw new DemoError("This action belongs to another meeting occurrence.");
  };
  function view(status) {
    const d = row(),
      report = d.report && JSON.parse(d.report);
    return {
      mode,
      report,
      event: { ...selectedEvent, startsAt: new Date(d.starts).toISOString() },
      brief: {
        purpose: selectedEvent.purpose,
        decisions: report?.decisions ?? [],
        questions: d.added && report ? report.questions : [],
        refs: report ? (d.added ? [refScope, refCall] : [refScope]) : [],
      },
      status:
        status ??
        (d.staged !== null
          ? mode === "fixture"
            ? "Fixture staged"
            : "Preparation recorded"
          : "Draft"),
      ...(status === "Staged in ExtraBrain" && isLiveResearchEnabled?.(d.staged)
        ? { liveResearchEnabled: true }
        : {}),
      manual: true,
    };
  }
  async function refresh() {
    const source =
      mode === "fixture" ? fixtureSource : await local.source(sessionId);
    const report = validatedReport(source, sessionId);
    const approved = readFileSync(
      join(process.cwd(), "fixtures", "approved-scope.txt"),
      "utf8",
    ).trim();
    if (approved.split("\n").slice(1).join("\n") !== report.decisions[0].text)
      throw new DemoError(
        "Approved scope changed. Review the selected evidence.",
      );
    db.prepare("UPDATE draft SET report=? WHERE id=1").run(
      JSON.stringify(report),
    );
    return inspect();
  }
  async function inspect() {
    if (mode === "fixture") return view();
    try {
      const present = await local.slot();
      const d = row();
      if (d.staged === null) return view("Draft");
      return view(
        present.revision === d.staged && present.preparation
          ? "Staged in ExtraBrain"
          : "Slot no longer armed",
      );
    } catch (error) {
      return view(error.message === "Desktop connection busy" ? error.message : "Mac unavailable");
    }
  }
  function add(args) {
    matches(args);
    if (args.itemId !== itemId || !row().report)
      throw new DemoError("Check the selected meeting first.");
    db.prepare("UPDATE draft SET added=1 WHERE id=1").run();
    return view();
  }
  async function remove(args) {
    matches(args);
    if (args.itemId !== itemId) throw new DemoError("This question is not part of the brief.");
    return withPreparationLock(dir, async () => {
      const draft = row();
      if (local && draft.added && (draft.staged !== null || draft.request))
        await local.withdraw(draft);
      db.prepare("UPDATE draft SET added=0, staged=NULL, staged_profile=NULL, request=NULL WHERE id=1").run();
      return view("Draft");
    });
  }
  async function prepare(args, progress = () => {}) {
    matches(args);
    return withPreparationLock(dir, async () => {
      const draft = row();
      if (!draft.report || !draft.added || args.startingNow !== true)
        throw new DemoError("Add the question and confirm you are starting this meeting.");
      if (now() > draft.starts + 3600000)
        throw new DemoError("This meeting occurrence has passed.");
      if (draft.staged !== null && !args.again) {
        const view = await inspect();
        if (view.status === "Staged in ExtraBrain") {
          onPrepared?.(preparationReceipt(), args.liveResearch);
        }
        return view;
      }
      if (mode === "fixture") {
        db.prepare("UPDATE draft SET staged=COALESCE(staged, 0)+1 WHERE id=1").run();
        return view();
      }
      progress("checking-evidence");
      await refresh();
      const result = await local.stage({
        dir,
        scope,
        row,
        db,
        report: JSON.parse(row().report),
        event: selectedEvent,
        createMeetingProfile: true,
        progress,
      });
      db.prepare("UPDATE draft SET staged=?, staged_profile=json_extract(request,'$.profile') WHERE id=1").run(result);
      onPrepared?.(preparationReceipt(), args.liveResearch);
      return inspect();
    });
  }
  function preparationReceipt() {
    const { staged, docs, staged_profile } = row();
    return staged != null && docs ? {
      revision: staged,
      documentIds: JSON.parse(docs),
      profile: staged_profile ? JSON.parse(staged_profile) : meetingProfile,
    } : null;
  }
  return { scope, refresh, inspect, add, remove, prepare, preparationReceipt, close: () => db.close() };
}
