import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { isIP } from "node:net";
import { z } from "zod";
import { DemoError } from "./workflow.mjs";

export const publicSource = z.url({ protocol: /^https$/ }).refine((value) => {
  const { hostname, username, password, port } = new URL(value);
  return hostname.includes(".") && !isIP(hostname) && !username && !password && !port && !/\.(invalid|local|localhost|internal|test|example)\.?$/i.test(hostname);
}, "Use a public HTTPS source URL.");
const sourceCitation = z.strictObject({ url: publicSource, label: z.string().trim().min(1).max(160) });
export const researchInput = {
  sessionId: z.uuid(), requestId: z.uuid(), question: z.string().trim().min(8).max(480),
  sources: z.array(publicSource).min(1).max(6), authorized: z.literal(true),
};
export const researchResult = {
  requestId: z.uuid(), answer: z.string().trim().min(1).max(4200), citations: z.array(sourceCitation).min(1).max(6),
};

export function openSharedResearch(dir, sessions) {
  const db = new DatabaseSync(join(dir, "shared-research.sqlite"));
  db.exec(`PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS requests (
    request_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, created INTEGER NOT NULL,
    question TEXT NOT NULL, sources TEXT NOT NULL, answer TEXT, citations TEXT
  )`);
  const select = db.prepare("SELECT * FROM requests WHERE request_id=?");
  const recent = db.prepare("SELECT request_id,session_id FROM requests WHERE created>? ORDER BY created DESC");
  const expiry = 24 * 3600000;
  async function session(id) {
    const row = (await sessions()).find((item) => item.id === id);
    if (!row) throw new DemoError("This session is no longer shared.");
    return row;
  }
  function format(row) {
    return { requestId: row.request_id, sessionId: row.session_id, question: row.question, sources: JSON.parse(row.sources), answer: row.answer, citations: row.citations ? JSON.parse(row.citations) : [], createdAt: row.created };
  }
  async function create(input) {
    await session(input.sessionId);
    const sources = JSON.stringify([...new Set(input.sources.map((value) => new URL(value).href))]);
    db.prepare("INSERT OR IGNORE INTO requests(request_id,session_id,created,question,sources) VALUES (?,?,?,?,?)").run(input.requestId, input.sessionId, Date.now(), input.question, sources);
    const row = select.get(input.requestId);
    if (row.session_id !== input.sessionId || row.question !== input.question || row.sources !== sources)
      throw new DemoError("The research request already exists with different sources.");
    return format(row);
  }
  async function get(requestId) {
    const row = select.get(requestId);
    if (!row) throw new DemoError("Research request unavailable.");
    await session(row.session_id);
    return format(row);
  }
  async function latest(sessionId) {
    await session(sessionId);
    const row = db.prepare("SELECT * FROM requests WHERE session_id=? ORDER BY created DESC, rowid DESC LIMIT 1").get(sessionId);
    return row ? format(row) : null;
  }
  async function save({ requestId, answer, citations }) {
    const row = await get(requestId);
    if (row.answer) return row;
    if (Date.now() - row.createdAt >= expiry) throw new DemoError("This research request expired.");
    const normalized = citations.map((citation) => ({ ...citation, url: new URL(citation.url).href }));
    if (normalized.some(({ url }) => !row.sources.includes(url)))
      throw new DemoError("Citations must come from sources approved for this request.");
    db.prepare("UPDATE requests SET answer=?,citations=? WHERE request_id=? AND answer IS NULL").run(answer, JSON.stringify(normalized), requestId);
    return format(select.get(requestId));
  }
  const scopes = () => recent.all(Date.now() - expiry).map(({ request_id: occurrenceId, session_id: eventId }) => ({ eventId, occurrenceId }));
  return { create, get, latest, save, scopes, close: () => db.close() };
}
