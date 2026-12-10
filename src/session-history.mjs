import { DatabaseSync } from "node:sqlite";
import { realpathSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { meetings } from "../fixtures/history/meetings.mjs";
import { shortMeetings } from "../fixtures/history/short-meetings.mjs";
import { clockSeconds } from "./meeting-time.mjs";
import { call, DemoError } from "./workflow.mjs";

export const intervalMs = 5 * 60 * 1000;
export const meetingPresets = new Map([...meetings, ...shortMeetings].map((meeting) => [meeting.id, meeting]));
const seconds = (value) =>
  value > 10_000_000_000 ? Math.floor(value / 1000) : value;
const stamp = (ms) => {
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
};
export function fixtureWindow(meeting, index) {
  const rows = readFileSync(
    join(process.cwd(), "fixtures/history", meeting.key + ".txt"),
    "utf8",
  )
    .trim()
    .split("\n");
  return rows.flatMap((line) => {
    const [time, speaker, ...words] = line.split("|");
    const startTimeMs = clockSeconds(time) * 1000;
    return Math.floor(startTimeMs / intervalMs) === index
      ? [{ startTimeMs, speaker, text: words.join("|") }]
      : [];
  });
}
export function workshopMaterials(meeting) {
  return (meeting?.screens ?? []).map(
    ([time, kind, title, labels, values, caption], i) => ({
      time,
      title,
      plate: meeting.key + "-" + (i + 1),
      ...(kind === "chart"
        ? {
            chart: {
              caption,
              data: labels
                .split("|")
                .map((label, index) => ({
                  label,
                  tick: label,
                  value: Number(values.split("|")[index]),
                })),
            },
          }
        : {}),
    }),
  );
}

// Discover generated meetings only inside the isolated desktop profile.
// A session with even one non-demo transcript never enters this catalog.
const shared = `s.status='completed' AND s.summary_status='completed'
  AND EXISTS (SELECT 1 FROM speech_transcripts t WHERE t.session_id=s.id AND t.source='demo')
  AND NOT EXISTS (SELECT 1 FROM speech_transcripts t WHERE t.session_id=s.id AND t.source IS NOT 'demo')`;
export function generatedHistory(stateDir) {
  const profile = dirname(realpathSync(stateDir));
  if (!/^\/private\/tmp\/ebft-app\.[^/]+$/.test(profile)) return null;
  return readGeneratedHistory(join(profile, "logs", "extrabrain.db"));
}
export function readGeneratedHistory(path) {
  function snapshot(read) {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      db.exec("BEGIN");
      return read(db);
    } finally {
      db.close();
    }
  }
  return {
    list() {
      return snapshot((db) =>
        db
          .prepare(
            `SELECT s.id, s.started_at, s.ended_at, s.summary_title, s.summary_description
        FROM agent_sessions s WHERE ${shared} ORDER BY CASE WHEN s.started_at>10000000000 THEN s.started_at/1000 ELSE s.started_at END DESC, s.id`,
          )
          .all()
          .map((row) => {
            const preset = meetingPresets.get(row.id);
            const groups = db
              .prepare(
                "SELECT CAST(start_time_ms / ? AS INTEGER) AS bin, count(*) AS n FROM speech_transcripts WHERE session_id=? AND start_time_ms>=0 GROUP BY bin ORDER BY bin",
              )
              .all(intervalMs, row.id);
            const startedAt = seconds(row.started_at);
            const minutes = Math.max(
              0,
              Math.round((seconds(row.ended_at) - startedAt) / 60),
            );
            const activity = Array(
              Math.max(Math.ceil(minutes / 5), (groups.at(-1)?.bin ?? -1) + 1),
            ).fill(0);
            for (const group of groups) activity[group.bin] = group.n;
            const facts = db
              .prepare(
                "SELECT fact_text,created_at FROM conversation_facts WHERE session_id=? AND status='active' ORDER BY created_at,id",
              )
              .all(row.id)
              .map((f) => ({
                text: f.fact_text,
                time: stamp(
                  Math.max(0, seconds(f.created_at) - startedAt) * 1000,
                ),
              }));
            const plates = workshopMaterials(preset);
            const materials = db
              .prepare(
                "SELECT id,context_description,created_at FROM screenshots WHERE session_id=? ORDER BY created_at,id",
              )
              .all(row.id)
              .map((screen) => {
                const plate =
                  preset &&
                  plates.find(
                    (_, i) =>
                      screen.id ===
                      "harbor-demo-" + preset.key + "-screen-" + i,
                  );
                return {
                  ...plate,
                  plate: plate?.plate ?? screen.id,
                  time: stamp(
                    Math.max(0, seconds(screen.created_at) - startedAt) * 1000,
                  ),
                  title:
                    screen.context_description?.split(" — ")[0] ||
                    plate?.title ||
                    "Screenshot",
                };
              });
            return {
              id: row.id,
              title: row.summary_title || "Untitled meeting",
              summary: row.summary_description || "",
              startedAt,
              minutes,
              theme: preset?.theme ?? "",
              activity,
              transcriptCount: groups.reduce((sum, g) => sum + g.n, 0),
              facts,
              materials,
              hasFollowUpBrief: row.id === call.sessionId,
            };
          }),
      );
    },
    window(id, index) {
      return snapshot((db) => {
        if (
          !db
            .prepare(
              `SELECT s.id FROM agent_sessions s WHERE s.id=? AND ${shared}`,
            )
            .get(id)
        )
          throw new DemoError("This meeting is no longer shared.");
        return db
          .prepare(
            `SELECT start_time_ms AS startTimeMs,speaker,content AS text FROM speech_transcripts
          WHERE session_id=? AND start_time_ms>=? AND start_time_ms<? ORDER BY start_time_ms,id`,
          )
          .all(id, index * intervalMs, (index + 1) * intervalMs);
      });
    },
  };
}
