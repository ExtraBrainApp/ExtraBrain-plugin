import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { z } from "zod";
import { DemoError } from "./workflow.mjs";

const timed = z.iso.datetime({ offset: true });
export const occurrenceSchema = z.strictObject({
  eventId: z.string().min(1).max(256),
  occurrenceId: z.string().min(1).max(256),
  title: z.string().trim().min(1).max(240),
  startsAt: timed,
  endsAt: timed,
  status: z.enum(["confirmed", "tentative", "cancelled"]),
  url: z.url({ protocol: /^https$/, hostname: /^(calendar\.google\.com|www\.google\.com)$/ }).refine((url) => {
    const { pathname, username, password, port } = new URL(url);
    return !username && !password && !port && /^\/(calendar\/)?event(?:edit)?\/?$/.test(pathname);
  }),
  agenda: z.string().trim().max(1600).default(""),
  sessionIds: z.array(z.uuid()).max(8).default([]),
  references: z.array(z.strictObject({
    id: z.string().min(1).max(128),
    title: z.string().trim().min(1).max(200),
    url: z.url({ protocol: /^https$/, hostname: /^(docs\.google\.com|drive\.google\.com|www\.notion\.so|www\.notion\.site|notion\.so|notion\.site)$/ }),
    excerpt: z.string().trim().min(1).max(2400),
  })).max(8).default([]),
});
export const occurrencesSchema = z.array(occurrenceSchema).min(1).max(20);

export function openCalendar(dir) {
  const db = new DatabaseSync(join(dir, "shared-calendar.sqlite"));
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS calendar_occurrences (
      occurrence_id TEXT PRIMARY KEY, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, snapshot TEXT NOT NULL
    )`);
  const upsert = db.prepare(`INSERT INTO calendar_occurrences VALUES (?,?,?,?)
    ON CONFLICT(occurrence_id) DO UPDATE SET start_ms=excluded.start_ms, end_ms=excluded.end_ms, snapshot=excluded.snapshot`);
  const list = db.prepare("SELECT snapshot FROM calendar_occurrences ORDER BY start_ms, occurrence_id");
  const lookup = db.prepare("SELECT snapshot FROM calendar_occurrences WHERE occurrence_id=?");
  function save(snapshots, sessions) {
    const selected = occurrencesSchema.parse(snapshots);
    const available = new Set(sessions.map((session) => session.id));
    const rows = selected.map((snapshot) => {
      const start = Date.parse(snapshot.startsAt);
      const end = Date.parse(snapshot.endsAt);
      if (start >= end) throw new DemoError("The calendar meeting needs a valid time range.");
      if (snapshot.sessionIds.some((id) => !available.has(id)))
        throw new DemoError("A linked ExtraBrain session is no longer shared.");
      return [snapshot.occurrenceId, start, end, JSON.stringify({ ...snapshot, sessionIds: [...new Set(snapshot.sessionIds)] })];
    });
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows) upsert.run(...row);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return rows.length;
  }
  function view(sessions, now = Date.now()) {
    const byId = new Map(sessions.map((session) => [session.id, session]));
    const past = {};
    const upcoming = [];
    for (const { snapshot: text } of list.all()) {
      const snapshot = JSON.parse(text);
      if (snapshot.status === "cancelled") continue;
      const begin = Date.parse(snapshot.startsAt);
      const end = Date.parse(snapshot.endsAt);
      const exact = snapshot.sessionIds.map((id) => byId.get(id)).filter(Boolean);
      if (end <= now) {
        for (const session of exact) {
          if (session.title === snapshot.title && session.startedAt === begin / 1000 && session.minutes * 60 === (end - begin) / 1000)
            past[session.id] = snapshot.url;
        }
      } else if (upcoming.length < 6) {
        const matches = exact.filter((session) => (session.startedAt + session.minutes * 60) * 1000 <= begin);
        const { references, ...details } = snapshot;
        upcoming.push({ ...details, sessionIds: matches.map((session) => session.id) });
      }
    }
    return { past, upcoming };
  }
  return {
    save,
    view,
    active: (now = Date.now()) => list.all().map(({ snapshot }) => occurrenceSchema.parse(JSON.parse(snapshot))).filter((event) => event.status === "confirmed" && Date.parse(event.endsAt) > now),
    get(eventId, occurrenceId) {
      const row = lookup.get(occurrenceId);
      const snapshot = row && occurrenceSchema.parse(JSON.parse(row.snapshot));
      if (snapshot?.eventId !== eventId || snapshot.status !== "confirmed")
        throw new DemoError("Select a current calendar occurrence.");
      return snapshot;
    },
    close: () => db.close(),
  };
}
