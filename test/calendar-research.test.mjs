import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Webhook } from "standardwebhooks";
import { z } from "zod";
import { openCalendar } from "../src/calendar.mjs";
import { calendarPreparation, calendarPreparationFilters } from "../src/calendar-preparation.mjs";
import { reportEvents, scopedEventChannel } from "../src/events.mjs";
import { openSharedResearch } from "../src/shared-research.mjs";
import { parseSessionLink, sessionLink } from "../src/session-link.mjs";

const directory = (t) => mkdtempSync(join(tmpdir(), "ft-calendar-"));

test("verified calendar history, preview revision and scoped preparation use the same occurrence", async (t) => {
  const dir = directory(t);
  const calendar = openCalendar(dir);
  t.after(() => { staging.close(); calendar.close(); rmSync(dir, { recursive: true, force: true }); });
  let now = Date.parse("2026-12-10T21:00:00Z");
  const id = randomUUID();
  const session = { id, title: "Audio handoff", summary: "The headset switch loses a word.", startedAt: now / 1000 - 3600, minutes: 12 };
  const url = "https://www.google.com/calendar/event?eid=selected";
  const past = { eventId: "past", occurrenceId: "past", title: session.title, startsAt: new Date(session.startedAt * 1000).toISOString(), endsAt: new Date((session.startedAt + 720) * 1000).toISOString(), status: "confirmed", url, sessionIds: [id] };
  const upcoming = { ...past, eventId: "series", occurrenceId: "actual-instance", title: "Check audio handoff", startsAt: new Date(now + 900000).toISOString(), endsAt: new Date(now + 1800000).toISOString(), agenda: "Review the microphone trace." };
  calendar.save([past, upcoming], [session]);
  assert.deepEqual(calendar.view([session], now).past, { [id]: url });
  assert.deepEqual(calendar.view([{ ...session, minutes: 13 }], now).past, {});
  const profile = { kind: "system", id: "meeting", name: "Meeting" };
  const progress = [];
  const staging = calendarPreparation({
    dir, calendar, now: () => now, sessions: async () => [session],
    evidence: () => [{ label: "Check the trace", quote: "I’ll check the trace.", owner: "Maya" }],
    local: {
      profiles: async () => [profile],
      supportsCalendarStart: async () => true,
      provision: async (input) => {
        assert.match(input.documents[0], /Check audio handoff/);
        assert.match(input.documents[1], /I’ll check the trace/);
        assert.equal(input.profile, undefined);
        input.progress("indexing");
        input.progress("verifying");
        return { profile: { kind: "custom", id: "handoff-profile" }, documentIds: ["agenda", "notes"] };
      },
    },
  });
  const preview = await staging.preview(upcoming);
  assert.ok(preview.sessions[0].matched);
  const args = { ...upcoming, revision: preview.revision, sessionIds: [id], referenceIds: [], profile };
  assert.deepEqual(await staging.stage(args, (phase) => progress.push(phase)), { status: "Prepared in ExtraBrain", documents: 2 });
  assert.deepEqual(progress, ["checking-evidence", "indexing", "verifying"]);
  calendar.save([{ ...upcoming, agenda: "New scope." }], [session]);
  await assert.rejects(staging.stage(args, () => {}), /calendar event changed/);
  now = Date.parse(upcoming.endsAt);
  await assert.rejects(staging.preview(upcoming), /already ended/);
});

test("a standing calendar watch prepares the exact occurrence without affecting ordinary recordings", async (t) => {
  const dir = directory(t);
  const now = Math.floor(Date.now() / 1000) * 1000;
  const calendar = openCalendar(dir);
  const session = { id: randomUUID(), title: "Audio handoff", summary: "Handoff action items", startedAt: now / 1000 - 3600, minutes: 15 };
  const reference = { id: "runbook", title: "Capture runbook", url: "https://docs.google.com/document/d/runbook/edit", excerpt: "Verify the microphone before recording." };
  const occurrence = { eventId: "weekly", occurrenceId: "current", title: "Audio reliability review", startsAt: new Date(now + 900000).toISOString(), endsAt: new Date(now + 1800000).toISOString(), status: "confirmed", url: "https://calendar.google.com/calendar/event?eid=selected", agenda: "Review the handoff.", sessionIds: [session.id], references: [reference] };
  calendar.save([occurrence, { ...occurrence, occurrenceId: "cancelled", status: "cancelled" }], [session]);
  let runs = 0;
  let recording = "existing-recording";
  let starts = 0;
  const profile = { kind: "custom", id: "meeting-profile" };
  const documentIds = ["agenda", "notes", "runbook"];
  const preparation = calendarPreparation({ dir, calendar, now: () => now, sessions: async () => [session], evidence: () => [], local: {
    currentSessionId: async () => recording,
    profiles: async () => [{ kind: "system", id: "meeting", name: "Meeting" }],
    provision: async ({ db, documents }) => {
      runs++;
      assert.equal(documents.length, 3);
      assert.match(documents[1], /Handoff action items/);
      assert.match(documents[2], /Verify the microphone/);
      db.prepare("UPDATE draft SET docs=? WHERE id=1").run(JSON.stringify(documentIds));
      return { profile, documentIds };
    },
    supportsCalendarStart: async () => true,
    slot: async () => ({ revision: 11, preparation: null }),
    startCalendar: async ({ calendar: target, expectedPreparationRevision }) => {
      assert.deepEqual(target, { eventId: occurrence.eventId, occurrenceId: occurrence.occurrenceId, profile, documentIds });
      assert.equal(expectedPreparationRevision, 11);
      if (recording) throw Object.assign(new Error("A different ExtraBrain session is active"), { startDeclined: true });
      starts++;
      return "calendar-recording";
    },
  } });
  const key = "whsec_" + randomBytes(32).toString("base64");
  const messages = [];
  const channel = reportEvents({ dir, scope: "calendar-watch", repeating: calendarPreparationFilters, channel: preparation.channel, now: () => now, send: async (_, body, headers) => {
    const payload = new Webhook(key).verify(body, headers);
    if (payload.type === "verification") return JSON.stringify({ challenge: payload.challenge });
    messages.push(payload);
    return "";
  } });
  t.after(() => { channel.close(); preparation.close(); calendar.close(); rmSync(dir, { recursive: true, force: true }); });
  await channel.subscribe({ name: preparation.channel.name, arguments: calendarPreparationFilters, delivery: { mode: "webhook", url: "https://connectors.api.openai.com/calendar-prepare-test", secret: key } });
  await channel.tick();
  assert.equal(messages.length, 0);
  recording = null;
  await channel.tick();
  await channel.tick();
  assert.equal(messages.length, 1);
  const { requestId, ...details } = messages[0].data;
  assert.deepEqual(details, { scope: "shared-calendar", title: occurrence.title, startsAt: occurrence.startsAt });
  await assert.rejects(preparation.provision(randomUUID()), /unavailable/);
  assert.deepEqual(await preparation.provision(requestId), { status: "Prepared in ExtraBrain", title: occurrence.title, documents: 3 });
  await preparation.provision(requestId);
  assert.equal(runs, 1);
  const preview = await preparation.preview(occurrence);
  assert.equal(preview.references[0].matched, true);
  const args = { ...occurrence, revision: preview.revision, profile: preview.profiles[0], sessionIds: [session.id], referenceIds: [reference.id] };
  const wrong = { ...occurrence, occurrenceId: "next-repeat" };
  calendar.save([wrong], [session]);
  await assert.rejects(preparation.start({ ...args, occurrenceId: wrong.occurrenceId }, () => {}), /calendar event changed/);
  recording = "unrelated-recording";
  await assert.rejects(preparation.start(args, () => {}), /different ExtraBrain session/);
  assert.equal(starts, 0);
  recording = null;
  assert.deepEqual(await preparation.start(args, () => {}), { status: "Recording started", sessionId: "calendar-recording" });
  await preparation.start(args, () => {});
  assert.equal(starts, 1);
  assert.equal(runs, 1);
});

test("Dot receives a signed request bound to the selected session and returns approved citations", async (t) => {
  const dir = directory(t);
  const sessionId = randomUUID();
  const requestId = randomUUID();
  const key = "whsec_" + randomBytes(32).toString("base64");
  const approved = "https://www.iana.org/help/example-domains";
  const jobs = openSharedResearch(dir, async () => [{ id: sessionId }]);
  const name = "meeting.source_research_requested";
  const subscribers = { eventId: sessionId, occurrenceId: requestId };
  let delivered;
  const channel = scopedEventChannel({
    dir, scope: "test", scopes: jobs.scopes,
    channel: { name, description: "Verify approved sources.", payload: { question: z.string(), sources: z.array(z.url()) } },
    read: async ({ occurrenceId }) => {
      const request = await jobs.get(occurrenceId);
      return { question: request.question, sources: request.sources };
    },
    send: async (_, body, headers) => {
      const payload = new Webhook(key).verify(body, headers);
      if (payload.type === "verification") return JSON.stringify({ challenge: payload.challenge });
      delivered = payload;
      return "";
    },
  });
  t.after(() => { channel.close(); jobs.close(); rmSync(dir, { recursive: true, force: true }); });
  const job = await jobs.create({ requestId, sessionId, question: "Which domains are reserved for documentation examples?", sources: [approved] });
  const params = { name, arguments: subscribers, delivery: { mode: "webhook", url: "https://connectors.api.openai.com/synthetic-calendar-research", secret: key } };
  await assert.rejects(channel.subscribe({ ...params, arguments: { ...subscribers, eventId: "another-session" } }));
  await channel.subscribe(params);
  await channel.tick();
  assert.equal(channel.status(subscribers), "delivered");
  assert.deepEqual(delivered.data.sources, job.sources);
  assert.equal(delivered.data.occurrenceId, requestId);
  await assert.rejects(jobs.save({ requestId, answer: "Unapproved citation", citations: [{ label: "Other", url: "https://www.example.com/" }] }), /approved/);
  await jobs.save({ requestId, answer: "Use example.com.", citations: [{ label: "IANA", url: approved }] });
  assert.equal((await jobs.latest(sessionId)).answer, "Use example.com.");
  const link = new URL(sessionLink("https://chatgpt.com/plugins/extra/app/open", sessionId, 677));
  assert.deepEqual(parseSessionLink(link.searchParams.get("path")), { sessionId, entrySecond: 677 });
  await channel.unsubscribe(params);
});
