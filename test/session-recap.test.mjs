import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Webhook } from "standardwebhooks";
import { reportEvents } from "../src/events.mjs";
import { openSessionRecap, sessionRecapEvent, sessionRecapReply } from "../src/session-recap.mjs";
import { event } from "../src/workflow.mjs";

test("Dot receives a saved recap for the opted-in recording and writes evidence-backed categories for the app", async () => {
  const dir = mkdtempSync(join(tmpdir(), "eb-recap-test-"));
  mkdirSync(join(dir, "logs"));
  const native = new DatabaseSync(join(dir, "logs", "extrabrain.db"));
  native.exec(`CREATE TABLE agent_sessions(id TEXT PRIMARY KEY,status TEXT,ended_at INTEGER,summary_status TEXT,
      summary_title TEXT,summary_description TEXT,summary_bullets TEXT);
    CREATE TABLE mcp_session_preparation_snapshots(session_id TEXT PRIMARY KEY,preparation_json TEXT);
    CREATE TABLE speech_transcripts(id INTEGER PRIMARY KEY,session_id TEXT,content TEXT,speaker TEXT,start_time_ms INTEGER,created_at INTEGER);
    INSERT INTO agent_sessions VALUES
      ('chosen','in_progress',NULL,'pending',NULL,NULL,NULL),
      ('other','completed',10,'completed','Private title','Private summary','[]');
    INSERT INTO speech_transcripts VALUES
      (1,'chosen','private raw transcript','Mic',1,1),
      (2,'other','other raw transcript','Mic',1,1),
      (3,'chosen','Avery will prepare the walkthrough using a private detail.','Mic',2,2),
      (4,'chosen','Friday. We still need to pick a','Mic',3,3),
      (5,'chosen','Presenter.','Mic',4,4),
      (6,'other','Avery will prepare the walkthrough by Monday.','Mic',2,2);`);
  const prepare = (revision) => JSON.stringify({ revision, documentIds: ["brief"], profile: { kind: "system", id: "meeting" } });
  native.prepare("INSERT INTO mcp_session_preparation_snapshots VALUES(?,?)").run("chosen", prepare(4));
  native.prepare("INSERT INTO mcp_session_preparation_snapshots VALUES(?,?)").run("other", prepare(8));
  const recap = openSessionRecap({ dir, scope: "one", profile: dir,
    preparationReceipt: () => ({ revision: 4, documentIds: ["brief"] }),
  });
  const secret = "whsec_" + randomBytes(32).toString("base64");
  const delivered = [];
  const events = reportEvents({ dir, scope: "one-recap", event, channel: recap.channel,
    send: async (_url, body, headers) => {
      const message = new Webhook(secret).verify(body, headers);
      if (message.type === "verification") return JSON.stringify({ challenge: message.challenge });
      delivered.push(message.data);
    },
  });
  const subscription = { name: sessionRecapEvent, arguments: { eventId: event.eventId, occurrenceId: event.occurrenceId },
    delivery: { mode: "webhook", url: "https://connectors.api.openai.com/recap", secret },
  };
  try {
    await events.subscribe(subscription);
    await events.tick();
    native.exec("UPDATE agent_sessions SET status='completed',ended_at=20 WHERE id='chosen'");
    await events.tick();
    assert.deepEqual(delivered, []);
    assert.equal(recap.view(), null);
    native.prepare(`UPDATE agent_sessions SET summary_status='completed',summary_title=?,
      summary_description=?,summary_bullets=? WHERE id='chosen'`).run(
      "Public demo handoff", "The team reviewed the demo plan. Audio storage was unconfirmed, and the presenter still needs to be chosen.", JSON.stringify([
        "The team chose local transcription.",
        "Avery will prepare the walkthrough, and the presenter remains undecided.",
        "The presenter remains undecided.",
      ]),
    );
    await events.tick();
    await events.tick();
    assert.equal(delivered.length, 1);
    const [payload] = delivered;
    assert.equal(payload.title, "Public demo handoff");
    assert.equal(payload.summary, "The team reviewed the demo plan. Audio storage was unconfirmed.");
    assert(!JSON.stringify(payload).match(/private raw transcript|other raw transcript|private detail|Private title|Private summary|chosen|Monday/i));
    assert(!Object.hasOwn(payload, "sessionId"));
    assert.deepEqual(payload.highlights, [
      { number: 1, text: "The team chose local transcription." },
      { number: 2, text: "Avery will prepare the walkthrough by Friday." },
      { number: 3, text: "The presenter remains undecided." },
    ]);
    assert.throws(() => recap.save({ requestId: payload.requestId, decisions: [9], actionItems: [], openQuestions: [] }));
    const saved = recap.save({ requestId: payload.requestId, decisions: [1], actionItems: [2, 3], openQuestions: [2, 3, 3] });
    assert.deepEqual(saved.outcome, {
      decisions: ["The team chose local transcription."],
      actionItems: ["Avery will prepare the walkthrough by Friday."],
      openQuestions: ["The presenter remains undecided."],
    });
    assert.match(sessionRecapReply(saved), /Avery will prepare the walkthrough by Friday\./);
    assert.equal(sessionRecapReply(saved).match(/presenter/gi).length, 1);
  } finally {
    events.close();
    recap.close();
    native.close();
  }
});
