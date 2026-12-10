import { randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { z } from "zod";
import {
  desktopResearchSource,
  loadSource,
  requestPayload,
  researchSources,
} from "./research.mjs";
import { DemoError } from "./workflow.mjs";

export const liveResearchEvent = "meeting.live_research_requested";
export const liveResearchFilters = { scope: "opted-in-meetings" };
const replyWindowMs = 60_000;

function clickedQuestions(text) {
  const clean = text.trim().replace(/\s+/gu, " ");
  const match = clean.match(/(?:^|[.!?]\s+)(?:dot[,.:—]?\s+)?([^.!?]{8,232})\?/iu)
    ?? clean.match(/^(?:dot[,.:—]?\s+)?((?:how|what|when|where|which|who|why|can|could|would|should|do|does|did|is|are|will|have|has|may|must)\b[^.!?]{4,232})\.?$/iu);
  if (!match) return [];
  const words = match[1].trim();
  return [words[0].toUpperCase() + words.slice(1) + "?"];
}

export const liveResearchResult = {
  requestId: z.uuid(),
  answer: z.string().trim().min(10).max(800),
  citations: z.array(z.strictObject({
    url: z.enum(researchSources.map(({ url }) => url)),
    quote: z.string().trim().min(20).max(225),
  })).min(1).max(researchSources.length),
};

function evidenceText(value) {
  return value.replace(/<[^>]+>/gu, " ").replace(/[`*_]/gu, "")
    .replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"').replace(/\s+/gu, " ").trim().toLowerCase();
}

export function openLiveResearch({ dir, profile, local, load = loadSource, now = Date.now }) {
  const db = new DatabaseSync(join(dir, "live-research.sqlite"));
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS enabled_preparations(revision INTEGER PRIMARY KEY, documents TEXT NOT NULL, profile TEXT);
    CREATE TABLE IF NOT EXISTS enabled_calendar_preparations(occurrence TEXT PRIMARY KEY, receipt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS directed_research_requests(
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, question TEXT NOT NULL, question_key TEXT NOT NULL,
      created INTEGER NOT NULL, delivery_token TEXT, expires INTEGER, card TEXT, offered_at INTEGER,
      UNIQUE(session_id, question_key)
    );`);
  if (!db.prepare("PRAGMA table_info(directed_research_requests)").all().some(({ name }) => name === "offered_at")) {
    db.exec("ALTER TABLE directed_research_requests ADD COLUMN offered_at INTEGER");
  }
  if (!db.prepare("PRAGMA table_info(enabled_preparations)").all().some(({ name }) => name === "profile"))
    db.exec("ALTER TABLE enabled_preparations ADD COLUMN profile TEXT");
  const occurrenceKey = ({ eventId, occurrenceId }) => JSON.stringify([eventId, occurrenceId]);
  function preparation(revision, calendarOccurrence) {
    if (calendarOccurrence) {
      const row = db.prepare("SELECT receipt FROM enabled_calendar_preparations WHERE occurrence=?").get(occurrenceKey(calendarOccurrence));
      return row ? JSON.parse(row.receipt) : null;
    }
    const row = db.prepare("SELECT documents,profile FROM enabled_preparations WHERE revision=?").get(revision);
    return row ? { revision, documentIds: JSON.parse(row.documents), profile: JSON.parse(row.profile) } : null;
  }
  function setPreparation(receipt, enabled) {
    if (!receipt) throw new DemoError("The prepared recording could not be verified.");
    if (receipt.calendarOccurrence) {
      const key = occurrenceKey(receipt.calendarOccurrence);
      if (enabled) db.prepare("INSERT OR REPLACE INTO enabled_calendar_preparations VALUES(?,?)").run(key, JSON.stringify(receipt));
      else db.prepare("DELETE FROM enabled_calendar_preparations WHERE occurrence=?").run(key);
      return;
    }
    if (enabled) {
      db.prepare("INSERT OR REPLACE INTO enabled_preparations(revision,documents,profile) VALUES(?,?,?)")
        .run(receipt.revision, JSON.stringify(receipt.documentIds), receipt.profile ? JSON.stringify(receipt.profile) : null);
    } else {
      db.prepare("DELETE FROM enabled_preparations WHERE revision=?").run(receipt.revision);
    }
  }
  const source = desktopResearchSource(profile, local.currentSessionId, preparation);
  const desktop = local.desktopResearch;
  const bySession = db.prepare("SELECT * FROM directed_research_requests WHERE session_id=? ORDER BY created,rowid");
  const byId = db.prepare("SELECT * FROM directed_research_requests WHERE id=?");
  async function prepare(request) {
    if (!request.expires) {
      const prepared = await desktop.prepare({
        requestId: request.id,
        researchId: request.id,
        sessionId: request.session_id,
        question: request.question,
        deliveryToken: request.delivery_token,
      });
      if (prepared.researchId !== request.id || !Number.isSafeInteger(prepared.expiresAt)) {
        throw new DemoError("ExtraBrain could not verify the live research request.");
      }
      db.prepare("UPDATE directed_research_requests SET expires=? WHERE id=?")
        .run(prepared.expiresAt * 1000, request.id);
    }
    return { requestId: request.id, question: request.question, sources: researchSources };
  }
  async function next() {
    const session = await source.directedQuestions(clickedQuestions);
    if (!session) return [];
    const { sessionId, questions } = session;
    const seen = new Set(bySession.all(sessionId).map(({ question_key }) => question_key));
    const additional = questions.filter((question) => !seen.has(question.toLowerCase()));
    if (additional.length && await desktop.supportsWriteBack()) {
      const insert = db.prepare(`INSERT OR IGNORE INTO directed_research_requests
        (id,session_id,question,question_key,created,delivery_token) VALUES(?,?,?,?,?,?)`);
      for (const question of additional) {
        insert.run(randomUUID(), sessionId, question, question.toLowerCase(), now(), randomBytes(32).toString("base64url"));
      }
    }
    const pending = bySession.all(sessionId).filter(({ card, expires }) => !card && (!expires || expires > now()));
    const candidates = [];
    // Dot can still be processing a delivered event when another question arrives.
    // Offer the next question after write-back, with a bounded wait if Dot stalls.
    let awaitingReply = pending.some(({ offered_at }) => offered_at !== null && now() - offered_at < replyWindowMs);
    for (const request of pending) {
      if (request.offered_at === null && awaitingReply) continue;
      try {
        candidates.push(await prepare(request));
        if (request.offered_at === null) {
          db.prepare("UPDATE directed_research_requests SET offered_at=? WHERE id=?").run(now(), request.id);
          awaitingReply = true;
        }
      }
      catch (error) {
        if (pending.length === 1) throw error;
      }
    }
    return candidates;
  }
  async function save(result) {
    const request = byId.get(result.requestId);
    if (!request) throw new DemoError("This live research request is unavailable.");
    if (request.card) return { saved: true };
    if (!request.expires || request.expires <= now()) {
      throw new DemoError("This live research request has expired.");
    }
    const usedSources = new Set();
    const sources = await Promise.all(result.citations.map(async ({ url, quote }) => {
      const source = researchSources.find((entry) => entry.url === url);
      if (!source || usedSources.has(url)) throw new DemoError("Use distinct, approved sources from this research request.");
      usedSources.add(url);
      const page = await load(new URL(url).hostname === "developers.openai.com" ? url + ".md" : url);
      const excerpt = evidenceText(quote);
      if (excerpt.length < 20 || !evidenceText(page).includes(excerpt)) {
        throw new DemoError("A citation quote was not found in its source. Use an exact quote from the approved page.");
      }
      return source;
    }));
    const checked = { question: request.question, answer: result.answer, sources };
    await desktop.save({
      requestId: randomUUID(),
      researchId: request.id,
      deliveryToken: request.delivery_token,
      result: {
        answer: checked.answer,
        sources: checked.sources.map(({ label, url }) => ({ title: label, url })),
      },
    });
    db.prepare("UPDATE directed_research_requests SET card=?,delivery_token=NULL WHERE id=? AND card IS NULL")
      .run(JSON.stringify({ ...checked, checkedAt: new Date(now()).toISOString() }), request.id);
    return { saved: true };
  }
  function latest() {
    const row = db.prepare("SELECT id,session_id,expires,card FROM directed_research_requests ORDER BY created DESC, rowid DESC LIMIT 1").get();
    if (!row) return null;
    const ended = source.ended(row.session_id);
    return {
      requestId: row.id,
      pending: !ended && !row.card && (!row.expires || row.expires > now()),
      card: row.card ? { ...JSON.parse(row.card), location: ended ? "recap" : "live" } : null,
    };
  }
  return {
    setPreparation,
    isEnabled: (revision) => Boolean(preparation(revision)),
    latest,
    save,
    close: () => db.close(),
    channel: {
      name: liveResearchEvent,
      description: "Standing watch for questions the user chooses to analyze in opted-in ExtraBrain meetings. Each question has a separate request ID. Research using the supplied public docs and save the answer with exact citation quotes.",
      payload: requestPayload,
      next,
    },
  };
}
