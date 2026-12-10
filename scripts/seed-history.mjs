import { DatabaseSync } from "node:sqlite";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { meetings } from "../fixtures/history/meetings.mjs";

const [profile, images, phase = "full"] = process.argv.slice(2);
if (!profile || !images || !["prepare", "full"].includes(phase))
  throw Error(
    "Usage: node scripts/seed-history.mjs <isolated-demo-profile> <screens-directory> [prepare|full]",
  );
const root = realpathSync(profile);
if (!root.startsWith("/private/tmp/ebft-app."))
  throw Error("Select the disposable ExtraBrain demo profile.");
const db = new DatabaseSync(join(root, "logs/extrabrain.db"), {
  readOnly: false,
});
const anchor = db
  .prepare("SELECT started_at, summary_title FROM agent_sessions WHERE id=?")
  .get(meetings[2].id);
if (!anchor || ![meetings[2].title, "Harbor pilot kickoff"].includes(anchor.summary_title))
  throw Error("Expected the isolated product demo session.");
const clock = (s) => {
  const [m, sec] = s.split(":").map(Number);
  return m * 60 + sec;
};
function save(table, row) {
  const cols = Object.keys(row),
    update = cols.filter((k) => k !== "id").map((k) => k + "=excluded." + k);
  db.prepare(
    `INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map(() => "?")}) ON CONFLICT(id) DO UPDATE SET ${update}`,
  ).run(...Object.values(row));
}
try {
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE");
  for (const m of meetings) {
    const start = anchor.started_at - m.daysBefore * 86400;
    const transcript = readFileSync(
      new URL(`../fixtures/history/${m.key}.txt`, import.meta.url),
      "utf8",
    )
      .trim()
      .split("\n")
      .map((line) => line.split("|"));
    if (new Set(transcript.map(([t]) => t)).size !== transcript.length)
      throw Error("Duplicate timestamp in " + m.key);
    const prefix = "harbor-demo-" + m.key + "-";
    // Keep stored demo IDs stable across presentation revisions.
    const utteranceId = (t) =>
      m.key === "kickoff" && ["00:05", "00:32"].includes(t)
        ? "ebft-synthetic-" + (t === "00:05" ? 0 : 1)
        : prefix + t.replace(":", "");
    if (db.prepare("SELECT 1 FROM speech_transcripts WHERE session_id=? AND source IS NOT 'demo' LIMIT 1").get(m.id))
      throw Error("The target session contains a non-demo transcript.");
    if (phase === "full") {
      const retained = new Set(transcript.map(([stamp]) => utteranceId(stamp)));
      const existing = db.prepare("SELECT id FROM speech_transcripts WHERE session_id=? AND source='demo'").all(m.id);
      const remove = db.prepare("DELETE FROM speech_transcripts WHERE id=? AND session_id=? AND source='demo'");
      for (const {id} of existing) {
        if (!retained.has(id) && id.startsWith(prefix)) remove.run(id, m.id);
      }
    }
    save("agent_sessions", {
      id: m.id,
      started_at: start,
      ended_at: start + 3600,
      status: "completed",
      summary_status: "completed",
      summary_title: m.title,
      summary_description: m.description,
      summary_generated_at: start + 3601,
      summary_bullets: JSON.stringify(m.facts.map(([fact]) => fact)),
    });
    for (const [i, [stamp, speaker, content]] of transcript.entries()) {
      if (phase === "prepare" && m.key === "kickoff" && clock(stamp) > 32)
        continue;
      const at = clock(stamp),
        duration = Math.min(
          (transcript[i + 1] ? clock(transcript[i + 1][0]) : 3600) - at,
          Math.ceil(content.split(/\s+/).length / 2.4),
        );
      save("speech_transcripts", {
        id: utteranceId(stamp),
        session_id: m.id,
        content,
        speaker,
        source: "demo",
        audio_source: speaker === "Maya" ? "microphone" : "system",
        start_time_ms: at * 1000,
        end_time_ms: (at + duration) * 1000,
        duration_ms: duration * 1000,
        created_at: start + at,
      });
    }
    for (const [index, [stamp, , title, ...details]] of m.screens.entries()) {
      const data = readFileSync(
        resolve(images, m.key + "-" + (index + 1) + ".jpg"),
      );
      if (data[0] !== 255 || data[1] !== 216) throw Error("Invalid JPEG");
      save("screenshots", {
        id: prefix + "screen-" + index,
        session_id: m.id,
        image_content_binary: data,
        width: 1440,
        height: 810,
        file_size: data.length,
        created_at: start + clock(stamp),
        context_description: title + " — " + details[0].replaceAll("|", " · "),
        capture_source: "screen",
      });
    }
    for (const [i, [fact, stamp]] of m.facts.entries()) {
      const id = prefix + "fact-" + i;
      save("conversation_facts", {
        id,
        session_id: m.id,
        fact_text: fact,
        category: "general",
        status: "active",
        reasoning: "Recorded in the synthetic workshop at " + stamp,
        created_at: start + clock(stamp),
        updated_at: start + clock(stamp),
      });
      if (
        db
          .prepare("SELECT 1 FROM speech_transcripts WHERE id=?")
          .get(utteranceId(stamp))
      )
        save("fact_transcripts", {
          id: id + "-source",
          fact_id: id,
          transcript_id: utteranceId(stamp),
          created_at: start + clock(stamp),
        });
    }
    save("analyses", {
      id: prefix + "analysis",
      session_id: m.id,
      question: m.analysis[0],
      result_text: m.analysis[1],
      status: "completed",
      created_at: start + 3550,
      updated_at: start + 3552,
      selected_profile: "meeting",
      display_profile_label: "Meeting",
    });
  }
  db.exec("COMMIT");
} catch (e) {
  db.exec("ROLLBACK");
  throw e;
} finally {
  db.close();
}
