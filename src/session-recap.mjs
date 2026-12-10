import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { z } from "zod";
import { DemoError, meetingProfile } from "./workflow.mjs";

export const sessionRecapEvent = "meeting.session_recap_ready";
const resultFields = ["decisions", "actionItems", "openQuestions"];
const highlightNumbers = z.array(z.number().int().min(1).max(11)).max(8);
export const sessionRecapResult = {
  requestId: z.uuid(),
  decisions: highlightNumbers,
  actionItems: highlightNumbers,
  openQuestions: highlightNumbers,
};
const outcomeLabels = {
  decisions: "Decisions",
  actionItems: "Action items",
  openQuestions: "Open questions",
};

export function sessionRecapReply({ title, summary, outcome }) {
  const sections = resultFields.flatMap((field) => {
    const items = outcome[field];
    return items.length
      ? [`**${outcomeLabels[field]}**\n${items.map((text) => `- ${text}`).join("\n")}`]
      : [];
  });
  return [
    `I saved the recap for **${title}** in ExtraBrain.`,
    ...(sections.length ? sections : [summary].filter(Boolean)),
    "Would you like me to draft a follow-up?",
  ].join("\n\n");
}
const payload = {
  requestId: z.uuid(),
  title: z.string().max(120),
  summary: z.string().max(800),
  highlights: z.array(z.object({ number: z.number().int(), text: z.string().max(800) })).max(11),
};

const commitment = /^(.+?\b(?:will|agreed to|committed to)\s+\S+)\s/i;
const unresolved = /\b(?:remains? (?:open|undecided|unresolved)|(?:is|are) still (?:open|undecided|unresolved)|still needs? to be (?:chosen|decided|confirmed))\b/i;
const day = "(?:(?:next |this )?(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|today|tomorrow)";
const dated = new RegExp(`\\b(by|before|on)\\s+(${day})\\b`, "i");
const continuedDate = new RegExp(`^(by|before|on)\\s+(${day})\\b`, "i");
const dayOnly = new RegExp(`^(${day})(?:\\s*[.!?](?:\\s|$)|$)`, "i");
const clean = (text) => text.trim().replace(/[.!?]+$/, "").trim();
const comparable = (text) => clean(text).toLowerCase().replace(/\s+/g, " ");

function splitOutcomes(text) {
  const mixed = text.match(/^(.+?)\s*,?\s+and\s+([^,]+)$/i);
  if (!mixed || !commitment.test(mixed[1]) || !unresolved.test(mixed[2])) return [text];
  const [, action, open] = mixed;
  return [`${clean(action)}.`, open[0].toUpperCase() + open.slice(1)];
}

function openTopic(text) {
  const match = unresolved.exec(text);
  if (!match || match.index === 0) return "";
  return comparable(text.slice(0, match.index)).replace(/^(?:a|an|the)\s+/, "");
}

function distinctOverview(summary, highlights) {
  const listedTopics = new Set(highlights.map(({ text }) => openTopic(text)).filter(Boolean));
  return summary.split(/(?<=[.!?])\s+/).map((sentence) => {
    const clauses = sentence.split(/,\s+and\s+/i);
    const remaining = clauses.filter((clause) => !listedTopics.has(openTopic(clause)));
    if (remaining.length === clauses.length) return sentence;
    if (!remaining.length) return "";
    const text = remaining.join(", and ");
    return /^[.!?]$/.test(sentence.slice(-1)) && !/[.!?]$/.test(text)
      ? text + sentence.slice(-1) : text;
  }).filter(Boolean).join(" ");
}

function restoreDeadline(text, transcript) {
  const action = clean(text).match(commitment);
  if (!action || dated.test(text)) return text;
  const prefix = comparable(action[1]);
  const candidates = new Map();
  for (const [index, { content: line, speaker }] of transcript.entries()) {
    if (!comparable(line).startsWith(prefix + " ")) continue;
    const following = transcript[index + 1];
    const next = following?.speaker === speaker ? following?.content ?? "" : "";
    const inline = line.split(/[.!?](?:\s|$)/, 1)[0].match(dated);
    const continued = next.match(continuedDate);
    const standalone = next.match(dayOnly);
    const timing = inline ?? continued ?? (standalone && [null, "by", standalone[1]]);
    if (timing) {
      const phrase = `${timing[1].toLowerCase()} ${timing[2]}`;
      candidates.set(phrase.toLowerCase(), phrase);
    }
  }
  return candidates.size === 1 ? `${clean(text)} ${[...candidates.values()][0]}.` : text;
}

function readFinishedRecap(profile, receipt) {
  if (!receipt) return null;
  const db = new DatabaseSync(join(profile, "logs", "extrabrain.db"), { readOnly: true });
  try {
    const expected = receipt.profile || meetingProfile;
    const saved = db.prepare(`
      SELECT s.id, s.summary_title AS title, s.summary_description AS summary,
             s.summary_bullets AS bullets, p.preparation_json AS preparation
      FROM agent_sessions s
      JOIN mcp_session_preparation_snapshots p ON s.id=p.session_id
      WHERE s.status='completed' AND s.ended_at IS NOT NULL
        AND s.summary_status='completed'
        AND json_extract(p.preparation_json,'$.revision')=?
        AND json_extract(p.preparation_json,'$.profile.kind')=?
        AND json_extract(p.preparation_json,'$.profile.id')=?
        AND EXISTS (SELECT 1 FROM speech_transcripts t WHERE t.session_id=s.id)
      ORDER BY s.ended_at DESC, s.id DESC LIMIT 1
    `).get(receipt.revision, expected.kind, expected.id);
    if (!saved) return null;
    const preparation = JSON.parse(saved.preparation);
    if (JSON.stringify(preparation.documentIds) !== JSON.stringify(receipt.documentIds)) return null;
    const title = saved.title?.trim();
    const summary = saved.summary?.trim();
    if (!title || !summary) return null;
    const bullets = JSON.parse(saved.bullets ?? "[]");
    const rows = Array.isArray(bullets) ? bullets : [];
    const transcript = db.prepare(`
      SELECT content, speaker FROM speech_transcripts
      WHERE session_id=? AND length(trim(content)) > 0
      ORDER BY start_time_ms, created_at, id
    `).all(saved.id).map(({ content, speaker }) => ({ content: content.trim(), speaker }));
    const outcomes = rows.filter((row) => typeof row === "string").map((row) => row.trim()).filter(Boolean)
      .flatMap(splitOutcomes).map((text) => restoreDeadline(text, transcript));
    // Keep the general description as context unless it is the only evidence available.
    const unique = new Map((outcomes.length ? outcomes : [summary]).map((text) => [comparable(text), text]));
    const highlights = [...unique.values()]
      .slice(0, 11).map((text, index) => ({ number: index + 1, text: text.slice(0, 800) }));
    return {
      title: title.slice(0, 120),
      summary: distinctOverview(summary, highlights).slice(0, 800),
      highlights,
    };
  } finally {
    db.close();
  }
}

export function openSessionRecap({ dir, scope, profile, preparationReceipt }) {
  const db = new DatabaseSync(join(dir, scope + "-session-recap.sqlite"));
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS recap(id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL, outcome TEXT);`);
  const row = () => db.prepare("SELECT payload,outcome FROM recap WHERE id=1").get();
  function next() {
    const existing = row();
    if (existing) return JSON.parse(existing.payload);
    const recap = readFinishedRecap(profile, preparationReceipt());
    if (!recap) return null;
    db.prepare("INSERT OR IGNORE INTO recap(id,payload) VALUES(1,?)")
      .run(JSON.stringify({ requestId: randomUUID(), ...recap }));
    return JSON.parse(row().payload);
  }
  function view() {
    const stored = row();
    if (!stored) return null;
    return { ...JSON.parse(stored.payload), outcome: stored.outcome ? JSON.parse(stored.outcome) : null };
  }
  function save(input) {
    const recap = view();
    if (!recap || recap.requestId !== input.requestId) throw new DemoError("This meeting recap is unavailable.");
    const highlights = new Map(recap.highlights.map(({ number, text }) => [number, text]));
    const selected = new Set(resultFields.flatMap((field) => input[field]));
    for (const number of selected) {
      if (!highlights.has(number)) throw new DemoError("Choose only highlight numbers supplied in the recap.");
    }
    const assigned = new Map();
    for (const number of selected) {
      const text = highlights.get(number);
      const preferred = unresolved.test(text) || text.endsWith("?") ? "openQuestions"
        : commitment.test(text) ? "actionItems" : "decisions";
      assigned.set(number, input[preferred].includes(number) ? preferred
        : resultFields.find((field) => input[field].includes(number)));
    }
    const outcome = Object.fromEntries(resultFields.map((field) => [field,
      [...new Set(input[field])].filter((number) => assigned.get(number) === field)
        .map((number) => highlights.get(number)),
    ]));
    db.prepare("UPDATE recap SET outcome=? WHERE id=1 AND outcome IS NULL").run(JSON.stringify(outcome));
    return view();
  }
  return {
    view,
    save,
    close: () => db.close(),
    channel: {
      name: sessionRecapEvent,
      description: "Fires once after the opted-in prepared session ends and ExtraBrain saves its generated recap. Review the saved highlights, organize them, and offer follow-up help in Dot.",
      payload,
      next,
    },
  };
}
