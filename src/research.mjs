import { randomBytes, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { meetingProfile, sameProfile } from "./workflow.mjs";

export const question =
  "Can we keep meeting audio on the device while using Dot for live research?";
export const researchTopic = "meeting-audio-privacy";
export const researchSources = [
  {
    label: "ExtraBrain · Transcription providers",
    url: "https://extrabrain.app/help/providers/transcription-parakeet-vs-deepgram/",
  },
  {
    label: "OpenAI · MCP Events",
    url: "https://developers.openai.com/plugins/build/mcp-events",
  },
];
const sources = researchSources;
const answer = [
  "🎙️ Keep audio on the Mac · Choose Local (NVIDIA Parakeet) in Settings → Audio.",
  "🔎 Dot gets the approved question and public source links through the webhook.",
].join("\n\n");
const cue = "can we keep meeting audio on the device while using dot";
// Local speech recognition can hear “Dot” as “that” and “live” as “life”.
const spokenCueVariant =
  "*can we keep meeting audio on the device while using that for li[fv]e research*";
const shortSpokenCueVariant = "*can we keep meeting audio on the device while using that";

const selectedQuestionsSql = `
  SELECT coalesce(json_extract(request,'$.selectionContext.text'),
                  json_extract(request,'$.prompt')) AS question
  FROM analyses
  WHERE session_id=?
    AND json_extract(request,'$.researchSource') IN ('detected_question','transcript')`;

// The local query sees only the selected text of explicit Analyze actions.
export function desktopResearchSource(
  profile,
  currentSessionId,
  preparationReceipt,
  acceptPreparation = () => true,
) {
  const path = join(profile, "logs", "extrabrain.db");
  function withDatabase(read) {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return read(db);
    } finally {
      db.close();
    }
  }
  async function withActivePreparation(read) {
      const id = await currentSessionId();
      if (!id) return null;
      return withDatabase((db) => {
        const snapshot = db
          .prepare(
            `SELECT p.preparation_json FROM mcp_session_preparation_snapshots p
          JOIN agent_sessions s ON s.id=p.session_id WHERE p.session_id=? AND s.ended_at IS NULL`,
          )
          .get(id);
        if (!snapshot) return null;
        const prep = JSON.parse(snapshot.preparation_json);
        const receipt = preparationReceipt(prep.revision, prep.calendarOccurrence);
        if (
          !receipt ||
          prep.revision !== receipt.revision ||
          prep.calendarOccurrence?.eventId !== receipt.calendarOccurrence?.eventId ||
          prep.calendarOccurrence?.occurrenceId !== receipt.calendarOccurrence?.occurrenceId ||
          !sameProfile(prep.profile, receipt.profile || meetingProfile) ||
          JSON.stringify(prep.documentIds) !==
            JSON.stringify(receipt.documentIds) ||
          !acceptPreparation(prep.revision)
        )
          return null;
        return read(db, id);
      });
  }
  return {
    detect() {
      return withActivePreparation((db, id) => {
        const match = db.prepare(
          `SELECT 1 FROM (${selectedQuestionsSql})
           WHERE instr(lower(question),?) > 0
             OR lower(question) GLOB ?
             OR rtrim(lower(question),' .?!') GLOB ?
           LIMIT 1`,
        ).get(id, cue, spokenCueVariant, shortSpokenCueVariant);
        return match ? id : null;
      });
    },
    directedQuestions(extract) {
      return withActivePreparation((db, sessionId) => {
        const rows = db.prepare(`${selectedQuestionsSql} ORDER BY rowid DESC LIMIT 512`).all(sessionId);
        return {
          sessionId,
          questions: rows.reverse().flatMap(({ question }) => extract(question ?? "")),
        };
      });
    },
    ended(id) {
      return withDatabase((db) =>
        Boolean(
          db.prepare("SELECT ended_at FROM agent_sessions WHERE id=?").get(id)
            ?.ended_at,
        ),
      );
    },
  };
}

export async function loadSource(url) {
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw Error("Public source unavailable");
  const parts = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > 256000) throw Error("Public source too large");
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

export async function publicResearch(load = loadSource) {
  const [transcription, events] = await Promise.all([
    load(sources[0].url),
    load(sources[1].url + ".md"),
  ]);
  const guide = transcription
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();
  if (
    !/local \(nvidia parakeet\)\s+on your computer/.test(guide) ||
    !events.includes("Keep application fields inside") ||
    !events.includes("ChatGPT receives the event")
  )
    throw Error("Public evidence has changed");
  return { question, answer, sources };
}

export async function verifyResearchResult(result, lookup = publicResearch) {
  if (
    result.transcription !== "local_parakeet" ||
    result.webhookData !== "approved_question_and_sources" ||
    !sources.every(({ url }) => result.sourceUrls.includes(url))
  )
    throw Error("The research facts or citations could not be verified.");
  return lookup();
}

export const savedResearchInput = {
  requestId: z.uuid(),
  transcription: z.literal("local_parakeet"),
  webhookData: z.literal("approved_question_and_sources"),
  sourceUrls: z.array(z.enum(sources.map(({ url }) => url))).length(sources.length),
};

export const requestPayload = {
  requestId: z.uuid(),
  question: z.string(),
  sources: z.array(z.object({ label: z.string(), url: z.url() })),
};
export const publicResearchRequest = (requestId) => ({ requestId, question, sources });

export function openResearch({
  dir,
  scope,
  source,
  lookup = publicResearch,
  now = Date.now,
  desktopDelivery,
}) {
  const db = new DatabaseSync(join(dir, scope + "-research.sqlite"));
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS research(id INTEGER PRIMARY KEY CHECK(id=1),session_id TEXT NOT NULL,
      card TEXT,attempt INTEGER NOT NULL DEFAULT 0,retry_at INTEGER NOT NULL DEFAULT 0);`);
  // One provider owns the occurrence. A second subscriber cannot launch or
  // announce another lookup. Keep the choice and opaque request ID on restart.
  db.exec(
    `CREATE TABLE IF NOT EXISTS provider(id INTEGER PRIMARY KEY CHECK(id=1),name TEXT NOT NULL,request_id TEXT NOT NULL,topic TEXT);`,
  );
  if (!db.prepare("PRAGMA table_info(provider)").all().some(({ name }) => name === "topic")) {
    db.exec("ALTER TABLE provider ADD COLUMN topic TEXT");
  }
  db.exec(`CREATE TABLE IF NOT EXISTS desktop_delivery(
    id INTEGER PRIMARY KEY CHECK(id=1), token TEXT NOT NULL, research_id TEXT
  );`);
  const owner = () => db.prepare("SELECT * FROM provider WHERE id=1").get();
  const row = () => db.prepare("SELECT * FROM research WHERE id=1").get();
  async function claim(name) {
    if (!row()) {
      const id = await source.detect();
      if (!id) return false;
      db.prepare(
        "INSERT OR IGNORE INTO research(id,session_id) VALUES(1,?)",
      ).run(id);
    }
    db.prepare("INSERT OR IGNORE INTO provider VALUES(1,?,?,?)").run(
      name,
      randomUUID(),
      researchTopic,
    );
    const provider = owner();
    return provider.name === name && provider.topic === researchTopic;
  }
  function card() {
    const job = row();
    if (!job?.card || owner()?.topic !== researchTopic) return null;
    return {
      ...JSON.parse(job.card),
      location: source.ended(job.session_id) ? "recap" : "live",
    };
  }
  async function next() {
    if (!(await claim("adapter"))) return null;
    const existing = card();
    if (existing) return existing;
    // The lease allows a bounded retry after a failed read or a daemon restart.
    const lock = db
      .prepare(
        `UPDATE research SET retry_at=?,attempt=attempt+1
      WHERE id=1 AND card IS NULL AND retry_at<=? AND attempt<4 RETURNING attempt`,
      )
      .get(now() + 30000, now());
    if (!lock) return null;
    try {
      const findings = await lookup();
      db.prepare("UPDATE research SET card=? WHERE id=1 AND card IS NULL").run(
        JSON.stringify({
          ...findings,
          checkedAt: new Date(now()).toISOString(),
        }),
      );
      return card();
    } catch {
      return null;
    }
  }
  async function request() {
    if (!(await claim("dot")) || row().card) return null;
    const requestId = owner().request_id;
    await prepareDesktopDelivery(requestId);
    return publicResearchRequest(requestId);
  }
  const desktopTarget = () => db.prepare("SELECT * FROM desktop_delivery WHERE id=1").get();
  async function prepareDesktopDelivery(requestId) {
    if (!desktopDelivery) return;
    let target = desktopTarget();
    if (target?.research_id) return;
    if (!target) {
      if (!(await desktopDelivery.supportsWriteBack())) return;
      db.prepare("INSERT OR IGNORE INTO desktop_delivery VALUES(1,?,NULL)")
        .run(randomBytes(32).toString("base64url"));
      target = desktopTarget();
    }
    const { researchId } = await desktopDelivery.prepare({
      requestId: randomUUID(),
      researchId: requestId,
      sessionId: row().session_id,
      question,
      deliveryToken: target.token,
    });
    if (!z.uuid().safeParse(researchId).success)
      throw Error("ExtraBrain did not return a valid research receipt.");
    db.prepare("UPDATE desktop_delivery SET research_id=? WHERE id=1").run(researchId);
  }
  async function save(result) {
    const provider = owner();
    if (provider?.name !== "dot" || provider.topic !== researchTopic || result.requestId !== provider.request_id)
      throw Error("Research request does not match this occurrence.");
    if (row().card) return { saved: true };
    // Confirm the two public pages still support Dot's structured findings.
    // Free-form content, new URLs, and meeting decisions cannot be written here.
    const checked = await verifyResearchResult(result, lookup);
    const target = desktopTarget();
    if (target?.research_id) {
      await desktopDelivery.save({
        requestId: randomUUID(),
        researchId: target.research_id,
        deliveryToken: target.token,
        result: {
          answer: checked.answer,
          sources: checked.sources.map(({ label, url }) => ({ title: label, url })),
        },
      });
    }
    db.prepare("UPDATE research SET card=? WHERE id=1 AND card IS NULL").run(
      JSON.stringify({ ...checked, checkedAt: new Date(now()).toISOString() }),
    );
    db.prepare("DELETE FROM desktop_delivery WHERE id=1").run();
    return { saved: true };
  }
  return {
    card,
    provider: () => owner()?.name,
    pending: () => {
      const job = row();
      return Boolean(job && owner()?.topic === researchTopic && !job.card && !source.ended(job.session_id));
    },
    next,
    save,
    requestChannel: {
      name: "meeting.research_requested",
      description:
        "An opted-in meeting asked how to keep meeting audio on-device while using Dot for live research. Check the supplied public sources and save the verified answer with save_meeting_research. Choose this event or meeting.research_ready.",
      payload: requestPayload,
      next: request,
    },
    close: () => db.close(),
    channel: {
      name: "meeting.research_ready",
      description:
        "One cited research card for a prepared meeting after its approved question about on-device meeting audio is asked.",
      payload: {
        question: z.string(),
        answer: z.string(),
        checkedAt: z.string(),
        location: z.enum(["live", "recap"]),
        sources: z.array(z.object({ label: z.string(), url: z.url() })),
      },
      next,
    },
  };
}

export function researchProfile(dir) {
  const profile = dirname(realpathSync(dir));
  return /^\/private\/tmp\/ebft-app\.[^/]+$/.test(profile) ? profile : null;
}

export function researchForDemo({ dir, scope, local, flow, acceptPreparation }) {
  if (!local) return null;
  const profile = researchProfile(dir);
  if (!profile) return null;
  return openResearch({
    dir,
    scope,
    desktopDelivery: local.desktopResearch,
    source: desktopResearchSource(
      profile,
      local.currentSessionId,
      flow.preparationReceipt,
      acceptPreparation,
    ),
  });
}
