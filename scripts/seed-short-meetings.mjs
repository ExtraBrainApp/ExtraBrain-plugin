import { realpathSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { meetings } from "../fixtures/history/meetings.mjs";
import { shortMeetings } from "../fixtures/history/short-meetings.mjs";
import { clockSeconds } from "../src/meeting-time.mjs";

const profilePath = process.argv[2];
if (!profilePath) throw Error("Provide the isolated ExtraBrain demo profile path.");
const profile = realpathSync(profilePath);
if (!/^\/private\/tmp\/ebft-app\.[^/]+$/.test(profile))
  throw Error("Use the isolated ExtraBrain demo profile.");

const db = new DatabaseSync(join(profile, "logs", "extrabrain.db"));
function save(table, row) {
  const columns = Object.keys(row);
  const changes = columns.filter((name) => name !== "id").map((name) => `${name}=excluded.${name}`);
  db.prepare(
    `INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map(() => "?")}) ON CONFLICT(id) DO UPDATE SET ${changes.join(",")}`,
  ).run(...Object.values(row));
}

try {
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE");
  const release = meetings[2];
  const anchor = db.prepare("SELECT started_at,summary_title FROM agent_sessions WHERE id=?").get(release.id);
  if (anchor?.summary_title !== release.title) throw Error("The release-review session is missing.");
  const anchorTime = anchor.started_at > 10_000_000_000 ? Math.floor(anchor.started_at / 1000) : anchor.started_at;
  for (const meeting of shortMeetings) {
    const present = db.prepare("SELECT summary_title FROM agent_sessions WHERE id=?").get(meeting.id);
    const otherEntries = db.prepare("SELECT 1 FROM speech_transcripts WHERE session_id=? AND source IS NOT 'demo' LIMIT 1").get(meeting.id);
    if (otherEntries || (present && present.summary_title !== meeting.title))
      throw Error(`The session ID is already in use: ${meeting.id}`);

    const start = anchorTime - meeting.hoursBefore * 3600;
    const duration = meeting.minutes * 60;
    const end = start + duration;
    const entryId = (stamp) => `${meeting.id}-speech-${stamp.replace(":", "")}`;
    const facts = Object.fromEntries(meeting.outcomes.map((outcome) => [outcome.at, outcome]));
    save("agent_sessions", {
      id: meeting.id,
      started_at: start,
      ended_at: end,
      status: "completed",
      summary_status: "completed",
      summary_title: meeting.title,
      summary_description: meeting.description,
      summary_generated_at: end + 1,
      summary_bullets: JSON.stringify(meeting.outcomes.map((outcome) => outcome.label)),
    });
    for (const [index, [stamp, speaker, content]] of meeting.transcript.entries()) {
      const at = clockSeconds(stamp);
      const next = meeting.transcript[index + 1];
      const nextAt = next ? clockSeconds(next[0]) : duration;
      if (at < 0 || at >= nextAt || nextAt > duration) throw Error(`Invalid transcript offset: ${meeting.key} ${stamp}`);
      const seconds = Math.min(nextAt - at, Math.ceil(content.split(/\s+/).length / 2.4));
      save("speech_transcripts", {
        id: entryId(stamp),
        session_id: meeting.id,
        content,
        speaker,
        source: "demo",
        audio_source: speaker === "Maya" ? "microphone" : "system",
        start_time_ms: at * 1000,
        end_time_ms: (at + seconds) * 1000,
        duration_ms: seconds * 1000,
        created_at: start + at,
      });
      const fact = facts[stamp];
      if (!fact) continue;
      const id = `${meeting.id}-fact-${at}`;
      save("conversation_facts", {
        id,
        session_id: meeting.id,
        fact_text: fact.label,
        category: "general",
        status: "active",
        reasoning: `Transcript excerpt at ${stamp}`,
        created_at: start + at,
        updated_at: start + at,
      });
      save("fact_transcripts", {
        id: `${id}-source`,
        fact_id: id,
        transcript_id: entryId(stamp),
        created_at: start + at,
      });
      delete facts[stamp];
    }
    if (Object.keys(facts).length) throw Error(`An outcome is missing its source: ${meeting.key}`);
    save("analyses", {
      id: `${meeting.id}-analysis`,
      session_id: meeting.id,
      question: "What did we decide and what should we follow up on?",
      result_text: meeting.outcomes.map(({ kind, label, owner, due }) => `- **${kind}** — ${label}${owner ? ` (${owner}${due ? ` · ${due}` : ""})` : ""}`).join("\n"),
      status: "completed",
      created_at: end + 1,
      updated_at: end + 1,
      selected_profile: "meeting",
      display_profile_label: "Meeting",
    });
  }
  db.exec("COMMIT");
  console.log(`Seeded ${shortMeetings.length} meetings in the isolated ExtraBrain profile.`);
} catch (error) {
  if (db.isTransaction) db.exec("ROLLBACK");
  throw error;
} finally {
  db.close();
}
