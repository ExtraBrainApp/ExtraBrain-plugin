import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Webhook } from "standardwebhooks";
import { event } from "../src/workflow.mjs";
import { reportEvents } from "../src/events.mjs";
import { openResearch, question } from "../src/research.mjs";

// This rehearsal uses a synthetic cue and an in-process receiver bound to
// loopback. Production endpoint validation and the presenting Dot are untouched.
const dir = mkdtempSync(join(tmpdir(), "research-rehearsal-"));
const key = "whsec_" + randomBytes(32).toString("base64");
let spokenQuestion = "",
  ended = false;
const evidence = [];
const receiver = createServer(async (request, response) => {
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const payload = new Webhook(key).verify(
      Buffer.concat(chunks).toString(),
      request.headers,
    );
    if (payload.type === "verification") {
      response.end(JSON.stringify({ challenge: payload.challenge }));
      return;
    }
    evidence.push(payload);
    response.writeHead(204).end();
  } catch {
    response.writeHead(400).end();
  }
});
await new Promise((resolve) => receiver.listen(0, "127.0.0.1", resolve));
const research = openResearch({
  dir,
  scope: "rehearsal",
  source: {
    detect: async () => (spokenQuestion === question ? "synthetic-product-demo" : null),
    ended: () => ended,
  },
});
const events = reportEvents({
  dir,
  scope: "events",
  event,
  channel: research.channel,
  send: async (_verifiedUrl, body, headers) => {
    const res = await fetch("http://127.0.0.1:" + receiver.address().port, {
      method: "POST",
      body,
      headers,
    });
    if (!res.ok) throw Error("Receiver rejected the signed request");
    return res.text();
  },
});
try {
  await events.subscribe({
    name: research.channel.name,
    arguments: { eventId: event.eventId, occurrenceId: event.occurrenceId },
    delivery: {
      mode: "webhook",
      url: "https://connectors.api.openai.com/rehearsal",
      secret: key,
    },
  });
  await events.tick();
  assert.equal(evidence.length, 0);
  spokenQuestion = question;
  await events.tick();
  assert.equal(
    evidence.length,
    1,
    "The public source evidence must be reachable and verified.",
  );
  assert.equal(evidence[0].data.question, question);
  assert.equal(evidence[0].data.location, "live");
  assert.equal(evidence[0].data.sources.length, 2);
  ended = true;
  assert.equal(research.card().location, "recap");
  await events.tick();
  assert.equal(evidence.length, 1);
  console.log(
    JSON.stringify(
      {
        mode: "Synthetic ExtraBrain AI product demo and local webhook receiver",
        question: evidence[0].data.question,
        answer: evidence[0].data.answer,
        publicSources: evidence[0].data.sources,
        event: evidence[0].name,
        verifiedDeliveries: evidence.length,
        afterSession: research.card().location,
      },
      null,
      2,
    ),
  );
} finally {
  events.close();
  research.close();
  await new Promise((resolve) => receiver.close(resolve));
}
