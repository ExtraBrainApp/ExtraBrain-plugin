import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Webhook } from "standardwebhooks";
import { reportEvents } from "../src/events.mjs";
import {
  call,
  event,
  fixtureSource,
  validatedReport,
} from "../src/workflow.mjs";

test("opt-in, callback challenge, durable delivery, re-signing, deduplication and unsubscribe", async () => {
  let timestamp = Date.now(),
    ready = false;
  const attempts = [],
    challenges = [];
  const secret = "whsec_" + randomBytes(32).toString("base64");
  const p = {
    name: "meeting.report_ready",
    arguments: { eventId: event.eventId, occurrenceId: event.occurrenceId },
    delivery: {
      mode: "webhook",
      url: "https://connectors.api.openai.com/synthetic-callback",
      secret,
    },
  };
  const opts = {
    dir: mkdtempSync(join(tmpdir(), "ft-event-")),
    scope: "test",
    event,
    now: () => timestamp,
    read: async () => {
      if (!ready) throw Error("pending");
      return {
        event: { ...event, startsAt: new Date(timestamp + 900000) },
        report: validatedReport(fixtureSource, call.sessionId),
      };
    },
    send: async (_url, body, h) => {
      const payload = new Webhook(secret).verify(body, h);
      if (payload.type === "verification") {
        challenges.push(h);
        return JSON.stringify({ challenge: payload.challenge });
      }
      attempts.push({ body, h });
      if (attempts.length === 1) throw Error("transient failure");
      return "";
    },
  };
  let events = reportEvents(opts);
  await assert.rejects(
    events.subscribe({
      ...p,
      arguments: { ...p.arguments, occurrenceId: "other" },
    }),
  );
  await assert.rejects(
    events.subscribe({
      ...p,
      delivery: { ...p.delivery, url: "http://127.0.0.1:1234/" },
    }),
  );
  const diagnostics = new DatabaseSync(
    join(opts.dir, "test-subscriptions.sqlite"),
    { readOnly: true },
  );
  const receipt = () =>
    diagnostics
      .prepare(
        "select attempts, stage, http_status from subscription_diagnostic",
      )
      .get();
  assert.equal(receipt().stage, "callback_url");
  await assert.rejects(
    events.subscribe({
      ...p,
      delivery: { ...p.delivery, url: "https://outside.example/private" },
    }),
  );
  assert.equal(receipt().stage, "callback_host");
  const first = await events.subscribe(p);
  assert.equal((await events.subscribe(p)).id, first.id);
  assert.equal(challenges.length, 1);
  assert.equal(receipt().stage, "subscribed");
  diagnostics.close();
  await assert.rejects(events.tick());
  assert.equal(attempts.length, 0);
  ready = true;
  await events.tick();
  assert.equal(attempts.length, 1);
  events.close();
  events = reportEvents(opts);
  timestamp += 15000;
  await events.tick();
  await events.tick();
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].body, attempts[1].body);
  assert.notEqual(
    attempts[0].h["webhook-signature"],
    attempts[1].h["webhook-signature"],
  );
  assert.equal(
    attempts[0].h["webhook-id"],
    JSON.parse(attempts[0].body).eventId,
  );
  events.unsubscribe(p);
  events.unsubscribe(p);
  events.close();
});
