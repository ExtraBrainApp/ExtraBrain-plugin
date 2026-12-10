import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { liveResearchEvent, liveResearchFilters, openLiveResearch } from "../src/live-research.mjs";
import { mkdtempSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { Webhook } from "standardwebhooks";
import {
  desktopResearchSource,
  openResearch,
  publicResearch,
  question,
} from "../src/research.mjs";
import { reportEvents } from "../src/events.mjs";
import { event } from "../src/workflow.mjs";

const receipt = {
  revision: 4,
  documentIds: ["approved-scope", "selected-brief"],
};
const prepared = { ...receipt, profile: { id: "meeting", kind: "system" } };
const fakePublicText = (url) =>
  url.includes("extrabrain.app")
    ? "<td>Local (NVIDIA Parakeet)</td><td>On your computer</td>"
    : "Keep application fields inside the event data. ChatGPT receives the event.";

test("one standing subscription sends two selected questions from the same opted-in call", async () => {
  const dir = mkdtempSync(join(tmpdir(), "standing-research-"));
  mkdirSync(join(dir, "logs"));
  const database = new DatabaseSync(join(dir, "logs", "extrabrain.db"));
  database.exec(`CREATE TABLE agent_sessions(id TEXT PRIMARY KEY,ended_at INTEGER);
    CREATE TABLE mcp_session_preparation_snapshots(session_id TEXT PRIMARY KEY,preparation_json TEXT);
    CREATE TABLE speech_transcripts(session_id TEXT,content TEXT);
    CREATE TABLE analyses(session_id TEXT, request TEXT);
    CREATE TABLE session_chat_turns(session_id TEXT,user_prompt TEXT);`);
  let active, time = Date.now();
  const deliveries = [], saved = [], native = new Map();
  const secret = "whsec_" + randomBytes(32).toString("base64");
  const subscription = { name: liveResearchEvent, arguments: liveResearchFilters, delivery: {
    mode: "webhook", url: "https://connectors.api.openai.com/standing-examples", secret,
  }};
  const options = {
    dir, profile: dir, now: () => time,
    load: async (url) => fakePublicText(url),
    local: {
      currentSessionId: async () => active,
      desktopResearch: {
        supportsWriteBack: async () => true,
        prepare: async ({ researchId, sessionId, deliveryToken }) => {
          assert.equal(sessionId, active);
          native.set(researchId, { sessionId, deliveryToken });
          return { researchId, expiresAt: Math.floor(time / 1000) + 3600 };
        },
        save: async ({ researchId, deliveryToken, result }) => {
          assert.equal(deliveryToken, native.get(researchId).deliveryToken);
          saved.push({ sessionId: native.get(researchId).sessionId, result });
        },
      },
    },
  };
  let watch, events;
  function startAdapter() {
    watch = openLiveResearch(options);
    events = reportEvents({
      dir, scope: "live", repeating: liveResearchFilters, channel: watch.channel, now: () => time,
      send: async (_url, body, headers) => {
        const event = new Webhook(secret).verify(body, headers);
        if (event.type === "verification") return JSON.stringify({ challenge: event.challenge });
        deliveries.push({ id: headers["X-MCP-Subscription-Id"], event });
        return "";
      },
    });
  }
  function analyzeQuestion(id, prompt, researchSource) {
    database.prepare("INSERT INTO analyses VALUES(?,?)").run(
      id,
      JSON.stringify({ prompt, researchSource }),
    );
  }
  function openMeeting(id, revision, optIn = true) {
    active = id;
    const prepared = { revision, documentIds: [`brief-${revision}`], profile: { kind: "custom", id: `meeting-${revision}` } };
    database.prepare("INSERT INTO agent_sessions VALUES(?,NULL)").run(id);
    database.prepare("INSERT INTO mcp_session_preparation_snapshots VALUES(?,?)").run(id, JSON.stringify(prepared));
    database.prepare("INSERT INTO speech_transcripts VALUES(?,?)").run(id, question);
    if (optIn) watch.setPreparation(prepared, true);
  }
  function endMeeting() {
    database.prepare("UPDATE agent_sessions SET ended_at=? WHERE id=?").run(time++, active);
    active = null;
  }
  try {
    startAdapter();
    const { id } = await events.subscribe(subscription);
    openMeeting("unshared", 1, false);
    analyzeQuestion("unshared", question, "detected_question");
    await events.tick();
    assert.equal(deliveries.length, 0);
    endMeeting();
    openMeeting("pilot", 2);
    const questions = [
      "Can Parakeet transcribe a meeting on a Mac without an API key?",
      "Does ChatGPT renew a webhook subscription automatically?",
    ];
    analyzeQuestion("pilot", questions[0]);
    await events.tick();
    assert.equal(deliveries.length, 0);
    analyzeQuestion("pilot", questions[0], "detected_question");
    analyzeQuestion("pilot", questions[0], "detected_question");
    database.prepare("INSERT INTO analyses VALUES(?,?)").run("pilot", JSON.stringify({
      prompt: "Analyze the selected excerpt.",
      selectionContext: { text: "One more launch check. " + questions[1] },
      researchSource: "transcript",
    }));
    await events.tick();
    assert.equal(deliveries.length, 1);
    events.close();
    watch.close();
    startAdapter();
    await events.tick();
    assert.equal(deliveries.length, 1);
    for (const [index, question] of questions.entries()) {
      await events.tick();
      assert.equal(deliveries.length, index + 1);
      const delivery = deliveries[index];
      assert.equal(delivery.id, id);
      assert.equal(delivery.event.data.question, question);
      assert.equal(Object.hasOwn(delivery.event.data, "sessionId"), false);
      const answer = index
        ? "ChatGPT renews expiring webhook subscriptions automatically."
        : "Local Parakeet can transcribe without an API key.";
      const quote = index
        ? "Keep application fields inside the event data."
        : "Local (NVIDIA Parakeet) On your computer";
      const result = {
        requestId: delivery.event.data.requestId,
        answer,
        citations: [{ url: delivery.event.data.sources[index].url, quote }],
      };
      await assert.rejects(
        watch.save({ ...result, citations: [{ ...result.citations[0], quote: "This fabricated quote is absent from the source." }] }),
        /citation quote/,
      );
      await watch.save(result);
      assert.equal(saved[index].sessionId, "pilot");
      assert.equal(saved[index].result.answer, answer);
    }
    assert.equal(watch.latest().card.location, "live");
    endMeeting();
    assert.equal(watch.latest().card.location, "recap");
    assert.notEqual(deliveries[0].event.eventId, deliveries[1].event.eventId);
    assert.notEqual(deliveries[0].event.data.requestId, deliveries[1].event.data.requestId);
    events.unsubscribe(subscription);
    openMeeting("after-unsubscribe", 4);
    analyzeQuestion("after-unsubscribe", questions[0], "detected_question");
    await events.tick();
    assert.equal(deliveries.length, 2);
  } finally {
    events?.close();
    watch?.close();
    database.close();
  }
});

test("independent research starts only for the subscribed, active, specifically prepared session and retains the cited card when the meeting ends", async () => {
  const dir = mkdtempSync(join(tmpdir(), "meeting-research-"));
  mkdirSync(join(dir, "logs"));
  const local = new DatabaseSync(join(dir, "logs", "extrabrain.db"));
  local.exec(`CREATE TABLE mcp_session_preparation_snapshots(session_id TEXT PRIMARY KEY,preparation_json TEXT);
    CREATE TABLE agent_sessions(id TEXT PRIMARY KEY,ended_at INTEGER);
    CREATE TABLE speech_transcripts(session_id TEXT,content TEXT);
    CREATE TABLE analyses(session_id TEXT, request TEXT);
    CREATE TABLE session_chat_turns(session_id TEXT,user_prompt TEXT);
    CREATE TABLE composer_submissions(session_id TEXT,message TEXT);
    INSERT INTO agent_sessions VALUES ('demo-b', NULL),('unrelated',NULL)`);
  local
    .prepare("INSERT INTO mcp_session_preparation_snapshots VALUES (?,?)")
    .run("demo-b", JSON.stringify(prepared));
  local
    .prepare("INSERT INTO analyses VALUES (?,?)")
    .run("unrelated", JSON.stringify({ prompt: question, researchSource: "detected_question" }));
  let active = "unrelated",
    requested = 0,
    time = Date.now();
  const source = desktopResearchSource(
    dir,
    async () => active,
    () => receipt,
  );
  local.prepare("INSERT INTO analyses VALUES (?,?)").run("demo-b", JSON.stringify({
    prompt: "Can we keep meeting audio on the device while using that?",
    researchSource: "detected_question",
  }));
  active = "demo-b";
  assert.equal(await source.detect(), "demo-b");
  local.prepare("DELETE FROM analyses WHERE session_id=?").run("demo-b");
  active = "unrelated";
  const lookup = async () => {
    requested++;
    // The meeting ends while the two independent public reads are completing.
    local
      .prepare("UPDATE agent_sessions SET ended_at=? WHERE id='demo-b'")
      .run(time);
    active = null;
    return publicResearch(async (url) => fakePublicText(url));
  };
  const options = { scope: "research", dir, source, lookup, now: () => time };
  let research = openResearch(options);
  const messages = [];
  const secret = "whsec_" + randomBytes(32).toString("base64");
  const channel = reportEvents({
    dir,
    scope: "research-events",
    channel: research.channel,
    event,
    now: () => time,
    send: async (_url, body, headers) => {
      const payload = new Webhook(secret).verify(body, headers);
      if (payload.type === "verification")
        return JSON.stringify({ challenge: payload.challenge });
      messages.push(payload);
      if (messages.length === 1) throw Error("interrupted");
      return "";
    },
  });
  const input = {
    name: "meeting.research_ready",
    arguments: { eventId: event.eventId, occurrenceId: event.occurrenceId },
    delivery: {
      mode: "webhook",
      url: "https://connectors.api.openai.com/test",
      secret,
    },
  };
  await channel.tick();
  assert.equal(requested, 0);
  await channel.subscribe(input);
  await channel.tick();
  assert.equal(requested, 0);
  active = "demo-b";
  await channel.tick();
  assert.equal(requested, 0);
  local
    .prepare("INSERT INTO composer_submissions VALUES (?,?)")
    .run(active, JSON.stringify({ prompt: question, attachments: [] }));
  await channel.tick();
  assert.equal(requested, 0);
  local
    .prepare("INSERT INTO analyses VALUES (?,?)")
    .run(active, JSON.stringify({
      prompt: "Can we keep meeting audio on the device while using that for life research?",
      researchSource: "detected_question",
    }));
  await channel.tick();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].data.question, "Can we keep meeting audio on the device while using Dot for live research?");
  assert.deepEqual(messages[0].data.answer.split("\n\n"), [
    "🎙️ Keep audio on the Mac · Choose Local (NVIDIA Parakeet) in Settings → Audio.",
    "🔎 Dot gets the approved question and public source links through the webhook.",
  ]);
  assert.equal(messages[0].data.location, "recap");
  assert.equal(messages[0].data.sources.length, 2);
  assert.equal(JSON.stringify(messages).includes("demo-b"), false);
  time += 30000;
  await channel.tick();
  await channel.tick();
  assert.equal(messages.length, 2);
  assert.equal(messages[1].eventId, messages[0].eventId);
  assert.equal(requested, 1);
  channel.unsubscribe(input);
  channel.close();
  research.close();
  research = openResearch(options);
  assert.equal(research.card().question, question);
  assert.equal(research.card().location, "recap");
  research.close();
  local.close();
});

test("source validation fails closed when public evidence cannot support the answer", async () => {
  await assert.rejects(
    publicResearch(async () => "unrelated page"),
    /evidence has changed/,
  );
});

test("Dot can claim one request and write back only the verified, cited structured result", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dot-research-"));
  let ended = false;
  let prepared;
  const deliveries = [];
  const research = openResearch({
    dir,
    scope: "topic",
    source: { detect: async () => "synthetic", ended: () => ended },
    lookup: () => publicResearch(async (url) => fakePublicText(url)),
    desktopDelivery: {
      supportsWriteBack: async () => true,
      prepare: async (request) => {
        prepared = request;
        return { researchId: request.researchId };
      },
      save: async (delivery) => {
        deliveries.push(delivery);
        if (deliveries.length === 1) throw Error("Desktop disconnected during delivery");
      },
    },
  });
  const request = await research.requestChannel.next();
  assert.ok(request.requestId);
  assert.equal(prepared.sessionId, "synthetic");
  assert.equal(prepared.researchId, request.requestId);
  assert.match(prepared.deliveryToken, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(JSON.stringify(request).includes(prepared.deliveryToken), false);
  assert.equal(await research.channel.next(), null);
  const response = {
    requestId: request.requestId,
    transcription: "local_parakeet",
    sourceUrls: request.sources.map((s) => s.url),
    webhookData: "approved_question_and_sources",
  };
  await assert.rejects(research.save({ ...response, requestId: "other" }));
  await assert.rejects(
    research.save({ ...response, transcription: "cloud" }),
  );
  await assert.rejects(
    research.save({ ...response, sourceUrls: ["https://elsewhere.invalid"] }),
  );
  await assert.rejects(research.save(response), /Desktop disconnected/);
  assert.equal(research.card(), null);
  assert.deepEqual(await research.save(response), { saved: true });
  assert.deepEqual(await research.save(response), { saved: true });
  assert.equal(deliveries.length, 2);
  assert.equal(deliveries[1].researchId, prepared.researchId);
  assert.equal(deliveries[1].deliveryToken, prepared.deliveryToken);
  assert.deepEqual(deliveries[1].result.sources.map(({ url }) => url), response.sourceUrls);
  assert.equal(research.card().location, "live");
  ended = true;
  assert.equal(research.card().location, "recap");
  assert.equal(await research.requestChannel.next(), null);
  research.close();
});

test("slow public research releases the desktop database before a normal Ask can write", async () => {
  const dir = mkdtempSync(join(tmpdir(), "research-concurrency-"));
  mkdirSync(join(dir, "logs"));
  const desktop = new DatabaseSync(join(dir, "logs", "extrabrain.db"));
  desktop.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE mcp_session_preparation_snapshots(session_id TEXT PRIMARY KEY,preparation_json TEXT);
    CREATE TABLE agent_sessions(id TEXT PRIMARY KEY,ended_at INTEGER);
    CREATE TABLE speech_transcripts(session_id TEXT,content TEXT);
    CREATE TABLE analyses(session_id TEXT, request TEXT);
    CREATE TABLE session_chat_turns(session_id TEXT,user_prompt TEXT);
    INSERT INTO agent_sessions VALUES ('practice',NULL);`);
  desktop
    .prepare("INSERT INTO mcp_session_preparation_snapshots VALUES (?,?)")
    .run("practice", JSON.stringify(prepared));
  desktop
    .prepare("INSERT INTO analyses VALUES (?,?)")
    .run("practice", JSON.stringify({ prompt: question, researchSource: "detected_question" }));
  const began = Promise.withResolvers();
  const release = Promise.withResolvers();
  const research = openResearch({
    dir,
    scope: "concurrent",
    source: desktopResearchSource(
      dir,
      async () => "practice",
      () => receipt,
    ),
    lookup: async () => {
      began.resolve();
      await release.promise;
      return publicResearch(async (url) => fakePublicText(url));
    },
  });
  try {
    const waiting = research.next();
    await began.promise;
    desktop.exec("BEGIN IMMEDIATE");
    desktop
      .prepare("INSERT INTO session_chat_turns VALUES(?,?)")
      .run("practice", "Which screenshot belongs in the product guide?");
    desktop.exec("COMMIT");
    assert.equal(research.card(), null);
    release.resolve();
    assert.equal((await waiting).location, "live");
  } finally {
    release.resolve();
    research.close();
    desktop.close();
  }
});
