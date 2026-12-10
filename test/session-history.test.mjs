import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readGeneratedHistory } from "../src/session-history.mjs";

test("re-read new sessions, edited summaries and exact transcript boundaries", () => {
  const profile = mkdtempSync(
    join(realpathSync(tmpdir()), "ebft-app.history-"),
  );
  const dbPath = join(profile, "logs");
  mkdirSync(dbPath);
  const db = new DatabaseSync(join(dbPath, "extrabrain.db"));
  try {
    db.exec(`CREATE TABLE agent_sessions (id TEXT, started_at, ended_at,status,summary_status,summary_title,summary_description);
      CREATE TABLE speech_transcripts(id TEXT, session_id, source,speaker,start_time_ms,content);
      CREATE TABLE conversation_facts(id,session_id,created_at,status,fact_text);
      CREATE TABLE screenshots(id,session_id,created_at,context_description);`);
    db.exec(
      "INSERT INTO agent_sessions VALUES ('first',0,3600,'completed','completed','First','Old summary')",
    );
    const row = db.prepare(
      "INSERT INTO speech_transcripts VALUES (?,?,?,?,?,?)",
    );
    row.run("a", "first", "demo", "A", 299999, "First window");
    row.run("b", "first", "demo", "B", 300000, "Second window");
    const history = readGeneratedHistory(join(dbPath, "extrabrain.db"));
    assert.equal(history.list()[0].summary, "Old summary");
    assert.deepEqual(
      history.window("first", 0).map((r) => r.text),
      ["First window"],
    );
    assert.deepEqual(
      history.window("first", 1).map((r) => r.text),
      ["Second window"],
    );
    db.exec(
      "UPDATE agent_sessions SET summary_description='Updated summary'; INSERT INTO agent_sessions VALUES ('new',7200,11000,'completed','completed','New session','New summary')",
    );
    row.run("c", "new", "demo", "C", 3600000, "Beyond an hour");
    assert.deepEqual(
      history.list().map((s) => s.summary),
      ["New summary", "Updated summary"],
    );
    assert.equal(history.list()[0].activity[12], 1);
    row.run("d", "new", "microphone", "D", 3800000, "Personal");
    assert.deepEqual(
      history.list().map((s) => s.id),
      ["first"],
    );
    assert.throws(() => history.window("new", 0), /no longer shared/);
  } finally {
    db.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
