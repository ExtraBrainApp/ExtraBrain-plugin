import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { z } from "zod";
import { DemoError, meetingProfile, sameProfile, withPreparationLock } from "./workflow.mjs";

const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const hour = 3600000;
export const calendarPreparationEvent = "meeting.calendar_preparation_requested";
export const calendarPreparationFilters = { scope: "shared-calendar" };

export function calendarPreparation({ dir, calendar, local, sessions, evidence, onPrepared, now = Date.now }) {
  const requests = new DatabaseSync(join(dir, "calendar-preparation-requests.sqlite"));
  requests.exec(`CREATE TABLE IF NOT EXISTS requests (
    request_id TEXT PRIMARY KEY, event_id TEXT NOT NULL, occurrence_id TEXT NOT NULL,
    snapshot TEXT NOT NULL UNIQUE, prepared TEXT
  ); CREATE TABLE IF NOT EXISTS calendar_materials (
    snapshot TEXT PRIMARY KEY, materials TEXT NOT NULL
  ); CREATE TABLE IF NOT EXISTS calendar_recordings (
    snapshot TEXT PRIMARY KEY, request TEXT NOT NULL, session_id TEXT
  )`);
  const hasLegacy = Boolean(requests.prepare("SELECT 1 FROM sqlite_master WHERE name='automatic_preparations'").get());
  if (hasLegacy) requests.exec(`INSERT OR IGNORE INTO calendar_materials
    SELECT requests.snapshot, automatic_preparations.materials FROM automatic_preparations JOIN requests USING(request_id)`);
  const findRequest = requests.prepare("SELECT * FROM requests WHERE request_id=?");
  const findSnapshot = requests.prepare("SELECT * FROM requests WHERE snapshot=?");
  const getMaterials = requests.prepare("SELECT materials FROM calendar_materials WHERE snapshot=?");
  const getRecording = requests.prepare("SELECT request,session_id FROM calendar_recordings WHERE snapshot=?");
  function resolve({ eventId, occurrenceId }, available) {
    const event = calendar.get(eventId, occurrenceId);
    if (Date.parse(event.endsAt) <= now()) throw new DemoError("This meeting has already ended.");
    const matches = available.filter((session) => (session.startedAt + session.minutes * 60) * 1000 <= Date.parse(event.startsAt));
    return { event, matches, revision: digest([event, matches.map(({ id, title, summary, outcomes }) => [id, title, summary, outcomes])]) };
  }
  async function preview(input) {
    const { event, matches, revision } = resolve(input, await sessions());
    const [profiles, canStartRecording] = await Promise.all([local.profiles(), local.supportsCalendarStart()]);
    return {
      revision,
      title: event.title,
      profiles,
      canStartRecording,
      recordingStarted: Boolean(getRecording.get(digest(event))?.session_id),
      sessions: matches.map(({ id, title, summary }) => ({ id, title, summary, matched: event.sessionIds.includes(id) })),
      references: event.references.map((reference) => ({ ...reference, matched: true })),
    };
  }
  async function selections(args) {
    const { event, matches, revision } = resolve(args, await sessions());
    if (revision !== args.revision) throw new DemoError("The calendar event changed. Open the preview again.");
    if (Date.parse(event.startsAt) > now() + hour)
      throw new DemoError("This meeting is available an hour before it starts.");
    const selected = args.sessionIds.map((id) => matches.find((session) => session.id === id));
    const references = args.referenceIds.map((id) => event.references.find((reference) => reference.id === id));
    if (selected.some((session) => !session) || references.some((reference) => !reference))
      throw new DemoError("A selected source is no longer available. Open the preview again.");
    const profile = (await local.profiles()).find(({ kind, id }) => kind === args.profile.kind && id === args.profile.id);
    if (!profile) throw new DemoError("The selected desktop profile is no longer available.");
    const profileRef = { kind: profile.kind, id: profile.id };
    const isDefault = sameProfile(profileRef, meetingProfile);
    if (args.liveResearch && !isDefault) throw new DemoError("Live research requires the Meeting profile.");
    return { event, selected, references, profile: isDefault ? undefined : profileRef };
  }
  async function prepareSelections({ event, selected, references, profile }, progress) {
    return withMaterials(event, selected, references, async (plan) => {
      const saved = getMaterials.get(digest(event));
      const ready = saved && JSON.parse(saved.materials);
      if (ready?.scope === plan.scope && (!profile || sameProfile(ready.profile, profile))) return ready;
      return local.provision({ ...plan, profile, progress });
    });
  }
  async function stage(args, progress) {
    return withPreparationLock(dir, async () => {
      progress("checking-evidence");
      const selection = await selections(args);
      const { documentIds } = await prepareSelections(selection, progress);
      return { status: "Prepared in ExtraBrain", documents: documentIds.length };
    });
  }
  async function start(args, progress) {
    return withPreparationLock(dir, async () => {
      progress("checking-evidence");
      const selection = await selections(args);
      const { event } = selection;
      const snapshot = digest(event);
      const recorded = getRecording.get(snapshot);
      if (recorded?.session_id) return { status: "Recording started", sessionId: recorded.session_id };
      if (!await local.supportsCalendarStart())
        throw new DemoError("Update ExtraBrain desktop to start a recording from a calendar meeting.");
      const { profile, documentIds } = await prepareSelections(selection, progress);
      const details = { eventId: event.eventId, occurrenceId: event.occurrenceId, profile, documentIds: [...new Set(documentIds)] };
      const request = recorded ? JSON.parse(recorded.request) : {
        requestId: randomUUID(),
        expectedPreparationRevision: (await local.slot()).revision,
        calendar: details,
      };
      if (digest(request.calendar) !== digest(details))
        throw new DemoError("A start request for this meeting is pending with different materials.");
      requests.prepare("INSERT OR IGNORE INTO calendar_recordings(snapshot,request) VALUES(?,?)")
        .run(snapshot, JSON.stringify(request));

      let sessionId;
      try {
        progress("starting-recording");
        sessionId = await local.startCalendar(request);
      } catch (error) {
        if (error.startDeclined) requests.prepare("DELETE FROM calendar_recordings WHERE snapshot=? AND session_id IS NULL").run(snapshot);
        throw error;
      }
      requests.prepare("UPDATE calendar_recordings SET session_id=? WHERE snapshot=?").run(sessionId, snapshot);
      onPrepared?.({
        revision: request.expectedPreparationRevision, profile, documentIds: details.documentIds,
        calendarOccurrence: { eventId: event.eventId, occurrenceId: event.occurrenceId },
      }, args.liveResearch);
      return { status: "Recording started", sessionId };
    });
  }
  async function withMaterials(event, selectedSessions, selectedReferences, use) {
    const sessions = selectedSessions.toSorted((a, b) => a.id.localeCompare(b.id));
    const references = selectedReferences.toSorted((a, b) => a.id.localeCompare(b.id));
    const documents = [
      [event.title, event.agenda, `Scheduled time: ${event.startsAt}`, event.url].filter(Boolean).join("\n") + "\n",
      ...sessions.map((session) => [session.title, session.summary, ...evidence(session.id).map(({ label, quote, owner, due }) => `${label}${owner ? ` · ${owner}` : ""}${due ? ` · ${due}` : ""}\n“${quote}”`)].join("\n\n") + "\n"),
      ...references.map(({ title, url, excerpt }) => `${title}\n${url}\n\n${excerpt}\n`),
    ];
    const labels = ["Agenda", ...sessions.map((_, index) => `Session notes ${index + 1}`), ...references.map((_, index) => `Reference ${index + 1}`)];
    const scope = "calendar-materials-" + digest([event.eventId, event.occurrenceId, documents]);
    const db = new DatabaseSync(join(dir, `${scope}.sqlite`));
    try {
      db.exec("CREATE TABLE IF NOT EXISTS draft(id INTEGER PRIMARY KEY,docs TEXT); INSERT OR IGNORE INTO draft(id) VALUES(1)");
      const row = () => db.prepare("SELECT docs FROM draft WHERE id=1").get();
      return await use({ dir, scope, row, db, event, documents, labels });
    } finally {
      db.close();
    }
  }
  const due = (event, time) => {
    const lead = Date.parse(event.startsAt) - time;
    return lead > 0 && lead <= hour;
  };
  async function next() {
    const time = now();
    const upcoming = calendar.active(time).filter((event) => due(event, time));
    if (!upcoming.length || await local.currentSessionId()) return [];
    const insert = requests.prepare("INSERT OR IGNORE INTO requests(request_id,event_id,occurrence_id,snapshot) VALUES(?,?,?,?)");
    return upcoming.flatMap((event) => {
      const snapshot = digest(event);
      insert.run(randomUUID(), event.eventId, event.occurrenceId, snapshot);
      const record = findSnapshot.get(snapshot);
      return getMaterials.get(snapshot) ? [] : [{ requestId: record.request_id, title: event.title, startsAt: event.startsAt }];
    });
  }
  async function provision(requestId) {
    return withPreparationLock(dir, async () => {
      const record = findRequest.get(requestId);
      if (!record) throw new DemoError("This calendar preparation request is unavailable.");
      const { event, matches } = resolve({ eventId: record.event_id, occurrenceId: record.occurrence_id }, await sessions());
      if (digest(event) !== record.snapshot) throw new DemoError("The calendar event changed. Wait for its updated preparation request.");
      if (record.prepared && getMaterials.get(record.snapshot)) return JSON.parse(record.prepared);
      if (!due(event, now())) throw new DemoError("This meeting is outside its preparation window.");
      const selected = event.sessionIds.map((id) => matches.find((session) => session.id === id));
      if (selected.some((session) => !session)) throw new DemoError("A linked session is no longer shared.");
      return withMaterials(event, selected, event.references, async (plan) => {
        const { profile, documentIds } = await local.provision(plan);
        const result = { status: "Prepared in ExtraBrain", title: event.title, documents: documentIds.length };
        requests.exec("BEGIN IMMEDIATE");
        try {
          requests.prepare("INSERT INTO calendar_materials VALUES(?,?)").run(record.snapshot, JSON.stringify({ scope: plan.scope, profile, documentIds }));
          requests.prepare("UPDATE requests SET prepared=? WHERE request_id=?").run(JSON.stringify(result), requestId);
          requests.exec("COMMIT");
        } catch (error) {
          requests.exec("ROLLBACK");
          throw error;
        }
        return result;
      });
    });
  }
  async function retireLegacyPreparations() {
    if (!hasLegacy) return;
    const armed = requests.prepare("SELECT request_id,materials,arm_request,revision FROM automatic_preparations WHERE finished=0 AND arm_request IS NOT NULL");
    if (!armed.get()) return;
    await withPreparationLock(dir, async () => {
      for (const row of armed.all()) {
        const { documentIds } = JSON.parse(row.materials);
        await local.withdraw({ request: row.arm_request, staged: row.revision, docs: JSON.stringify(documentIds) });
        requests.prepare("UPDATE automatic_preparations SET finished=1 WHERE request_id=?").run(row.request_id);
      }
    });
  }
  return { preview, stage, start, provision, retireLegacyPreparations, close: () => requests.close(), channel: {
    name: calendarPreparationEvent,
    description: "A shared calendar meeting starts within an hour. Call prepare_upcoming_meeting with this event's request ID. ExtraBrain holds the materials for this exact occurrence.",
    payload: { requestId: z.uuid(), title: z.string().max(240), startsAt: z.iso.datetime({ offset: true }) },
    next,
  } };
}
