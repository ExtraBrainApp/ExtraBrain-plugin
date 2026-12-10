import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import ipaddr from "ipaddr.js";
import { Webhook } from "standardwebhooks";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

const reportName = "meeting.report_ready";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const invalid = (reason) =>
  new McpError(-32602, "Invalid subscription for this meeting.", { reason });
const callbackError = (reason = "challenge_failed", status) =>
  new McpError(-32015, "Callback verification failed.", {
    reason,
    ...(status === undefined ? {} : { httpStatus: status }),
  });
const allowedHosts = new Set(
  [
    "chatgpt.com",
    "api.openai.com",
    "connectors.api.openai.com",
    process.env.FOLLOW_THROUGH_CALLBACK_HOST,
  ].filter(Boolean),
);
function endpoint(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw invalid("callback_url");
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hash
  )
    throw invalid("callback_url");
  if (!allowedHosts.has(url.hostname)) throw invalid("callback_host");
  return url;
}
async function deliver(url, body, headers) {
  const addresses = await lookup(url.hostname, { all: true });
  if (
    !addresses.length ||
    addresses.some(
      ({ address }) => ipaddr.process(address).range() !== "unicast",
    )
  )
    throw callbackError("callback_address");
  const dest = addresses[0];
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST",
        agent: false,
        servername: url.hostname,
        autoSelectFamily: false,
        family: dest.family,
        lookup: (_name, _opts, cb) => cb(null, dest.address, dest.family),
        signal: AbortSignal.timeout(6500),
        headers: { ...headers, "content-type": "application/json" },
      },
      (res) => {
        const chunks = [];
        let n = 0;
        res.on("error", reject);
        res.on("data", (buf) => {
          n += buf.length;
          if (n > 16384) req.destroy(callbackError());
          else chunks.push(buf);
        });
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300)
            return reject(
              callbackError("callback_http_status", res.statusCode),
            );
          resolve(Buffer.concat(chunks).toString());
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
export function reportEvents({
  dir,
  scope,
  event,
  read,
  channel,
  repeating,
  send = deliver,
  now = Date.now,
}) {
  const name = channel?.name ?? reportName;
  const db = new DatabaseSync(join(dir, scope + "-subscriptions.sqlite"));
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS subscriptions(id TEXT PRIMARY KEY,url TEXT NOT NULL,secret TEXT NOT NULL,previous TEXT,rotated INTEGER,expires INTEGER,verified INTEGER);
    CREATE TABLE IF NOT EXISTS deliveries(id TEXT PRIMARY KEY,state TEXT NOT NULL DEFAULT 'pending',next INTEGER NOT NULL DEFAULT 0,attempt INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS subscription_diagnostic(
      id INTEGER PRIMARY KEY CHECK(id=1), recorded INTEGER NOT NULL, attempts INTEGER NOT NULL,
      stage TEXT NOT NULL, http_status INTEGER, receiver_host TEXT);
    CREATE TABLE IF NOT EXISTS occurrence(id INTEGER PRIMARY KEY,body TEXT NOT NULL);`);
  const keys = repeating ?? { eventId: event.eventId, occurrenceId: event.occurrenceId };
  const keySchema = z.strictObject(Object.fromEntries(
    Object.entries(keys).map(([key, value]) => [key, z.literal(value)]),
  ));
  if (repeating) db.exec(`
    CREATE TABLE IF NOT EXISTS standing_occurrences(id TEXT PRIMARY KEY, body TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS standing_deliveries(
      event_id TEXT NOT NULL, subscription_id TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
      next INTEGER NOT NULL DEFAULT 0, attempt INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(event_id, subscription_id)
    );`);
  const discoverySchema = ["meeting.research_requested", "meeting.session_recap_ready"].includes(name)
    ? z.strictObject({
        eventId: z.uuid().describe(name === "meeting.session_recap_ready" ? "Read from get_session_recap_subscription." : "Read from get_live_research_subscription."),
        occurrenceId: z.uuid().describe(name === "meeting.session_recap_ready" ? "Read from get_session_recap_subscription." : "Read from get_live_research_subscription."),
      })
    : keySchema;
  const descriptor = {
    name,
    description: channel?.description ??
      "A saved synthetic meeting report has an unresolved scope question ahead of the selected follow-up.",
    delivery: ["webhook"],
    inputSchema: z.toJSONSchema(discoverySchema),
    payloadSchema: z.toJSONSchema(
      z.strictObject({
        ...discoverySchema.shape,
        ...(channel?.payload ?? { question: z.string(), scope: z.string() }),
      }),
    ),
  };
  const idFor = (url) =>
    "sub_" + hash(JSON.stringify([scope, url, name, keys])).slice(0, 40);
  function signature(id, msg, sub, body) {
    const t = new Date(now());
    const secrets = [sub.secret];
    if (sub.previous && now() - sub.rotated < 5 * 60 * 1000)
      secrets.push(sub.previous);
    return {
      "webhook-id": msg,
      "webhook-timestamp": String(Math.floor(+t / 1000)),
      "webhook-signature": secrets
        .map((s) => new Webhook(s).sign(msg, t, body))
        .join(" "),
      "X-MCP-Subscription-Id": id,
    };
  }
  function identity(p) {
    if (p.name !== name) throw invalid("event_name");
    if (p.delivery?.mode !== "webhook") throw invalid("delivery_mode");
    if (!keySchema.safeParse(p.arguments).success)
      throw invalid("event_filters");
    const url = endpoint(p.delivery.url);
    return { url, id: idFor(url.href) };
  }
  async function verifyAndStore(p) {
    const { url, id } = identity(p);
    const secret = p.delivery.secret;
    if (
      typeof secret !== "string" ||
      !/^whsec_[A-Za-z0-9+/]{32,86}={0,2}$/.test(secret)
    )
      throw invalid("signing_key");
    const key = Buffer.from(secret.slice(6), "base64");
    if (
      key.length < 24 ||
      key.length > 64 ||
      key.toString("base64").replace(/=+$/, "") !==
        secret.slice(6).replace(/=+$/, "")
    )
      throw invalid("signing_key");
    const ttl = p.ttlMs ?? 3600000;
    if (!Number.isSafeInteger(ttl) || ttl <= 0) throw invalid("ttl");
    const prev = db.prepare("SELECT * FROM subscriptions WHERE id=?").get(id);
    if (
      prev?.secret !== secret ||
      prev.expires <= now() ||
      now() - prev.verified > 300000
    ) {
      const challenge = randomUUID(),
        body = JSON.stringify({ type: "verification", challenge });
      try {
        const ack = JSON.parse(
          await send(url, body, signature(id, randomUUID(), { secret }, body)),
        );
        if (
          typeof ack.challenge !== "string" ||
          !timingSafeEqual(
            Buffer.from(hash(ack.challenge)),
            Buffer.from(hash(challenge)),
          )
        )
          throw callbackError();
      } catch (error) {
        if (error instanceof McpError) throw error;
        if (error instanceof SyntaxError)
          throw callbackError("challenge_response");
        throw callbackError("callback_transport");
      }
    }
    const expiry = now() + Math.min(ttl, 86400000);
    const rotated = prev && prev.secret !== secret;
    db.prepare(
      "INSERT OR REPLACE INTO subscriptions VALUES (?,?,?,?,?,?,?)",
    ).run(
      id,
      url.href,
      secret,
      rotated ? prev.secret : (prev?.previous ?? null),
      rotated ? now() : (prev?.rotated ?? null),
      expiry,
      now(),
    );
    return {
      id,
      refreshBefore: new Date(expiry).toISOString(),
      cursor: null,
      truncated: false,
    };
  }
  // Keep one bounded local receipt. Callback URLs, payloads, signing keys and
  // provider error messages never enter this table.
  const recordAttempt = db.prepare(`
    INSERT INTO subscription_diagnostic VALUES (1, ?, 1, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET recorded=excluded.recorded,
      attempts=attempts+1, stage=excluded.stage, http_status=excluded.http_status, receiver_host=excluded.receiver_host
  `);
  async function subscribe(p) {
    try {
      const result = await verifyAndStore(p);
      recordAttempt.run(now(), "subscribed", null, null);
      return result;
    } catch (error) {
      const detail = error instanceof McpError ? error.data : undefined;
      // The receiver hostname helps identify official ingress changes. Never log a path or query.
      const target = typeof p.delivery?.url === "string" ? URL.parse(p.delivery.url) : null;
      const receiverHost = target && /(^|\.)(openai|chatgpt)\.com$/.test(target.hostname) ? target.hostname : null;
      recordAttempt.run(
        now(),
        detail?.reason ?? "storage_or_internal",
        detail?.httpStatus ?? null,
        receiverHost,
      );
      throw error;
    }
  }
  function unsubscribe(p) {
    db.prepare("DELETE FROM subscriptions WHERE id=?").run(identity(p).id);
    return {};
  }
  const activeSubscription = (id) => db
    .prepare("SELECT * FROM subscriptions WHERE id=? AND expires>?")
    .get(id, now());
  async function post(active, body, id) {
    try {
      await send(endpoint(active.url), body, signature(active.id, id, active, body));
      return "sent";
    } catch (error) {
      return [410, 413].includes(error.data?.httpStatus) ? "failed" : "pending";
    }
  }
  const retryAfter = (attempt) => now() + Math.min(300000, 2000 * 2 ** Math.min(8, attempt));
  const standingId = (requestId) =>
    "evt_" + hash(JSON.stringify([scope, name, requestId])).slice(0, 40);
  async function tickStanding() {
    const subscribers = db.prepare("SELECT id FROM subscriptions").all();
    if (!subscribers.length) return;
    for (const data of await channel.next()) await deliverStanding(data, subscribers);
  }
  async function deliverStanding(data, subscribers) {
    const id = standingId(data.requestId);
    db.prepare("INSERT OR IGNORE INTO standing_occurrences VALUES(?,?,?)").run(
      id, JSON.stringify({ eventId: id, name, timestamp: new Date(now()).toISOString(), data: { ...keys, ...data }, cursor: null }), now(),
    );
    const { body } = db.prepare("SELECT body FROM standing_occurrences WHERE id=?").get(id);
    for (const sub of subscribers) {
      const active = activeSubscription(sub.id);
      if (!active) continue;
      db.prepare("INSERT OR IGNORE INTO standing_deliveries(event_id,subscription_id) VALUES(?,?)").run(id, sub.id);
      const delivery = db.prepare(`UPDATE standing_deliveries SET state='sending',next=?,attempt=attempt+1
        WHERE event_id=? AND subscription_id=? AND state IN ('pending','sending') AND next<=? AND attempt<8
        RETURNING attempt`).get(now() + 30000, id, sub.id, now());
      if (!delivery) continue;
      const status = await post(active, body, id);
      db.prepare("UPDATE standing_deliveries SET state=?,next=? WHERE event_id=? AND subscription_id=?")
        .run(status, retryAfter(delivery.attempt), id, sub.id);
    }
  }
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      db.prepare("DELETE FROM subscriptions WHERE expires<=?").run(now());
      if (repeating) {
        await tickStanding();
        return;
      }
      const waiting = db
        .prepare(
          "SELECT s.* FROM subscriptions s LEFT JOIN deliveries d ON d.id=s.id WHERE d.id IS NULL OR (d.state!='sent' AND d.next<=?)",
        )
        .all(now());
      if (!waiting.length) return;
      let data;
      if (channel) {
        data = await channel.next();
      } else {
        const view = await read();
        const remaining = Date.parse(view.event.startsAt) - now();
        if (view.report && remaining >= 0 && remaining <= 3600000 && !["Mac unavailable", "Desktop connection busy"].includes(view.status))
          data = { question: view.report.questions[0].text, scope: view.report.decisions[0].text };
      }
      if (!data) return;
      db.prepare("INSERT OR IGNORE INTO occurrence VALUES(1,?)").run(
        JSON.stringify({
          eventId: "evt_" + hash(scope + (channel ? "-" + name : "-report-ready")).slice(0, 40),
          name,
          timestamp: new Date(now()).toISOString(),
          data: { ...keys, ...data },
          cursor: null,
        }),
      );
      const { body } = db
        .prepare("SELECT body FROM occurrence WHERE id=1")
        .get();
      const msg = JSON.parse(body).eventId;
      for (const sub of waiting) {
        const active = activeSubscription(sub.id);
        if (!active) continue;
        db.prepare("INSERT OR IGNORE INTO deliveries(id) VALUES(?)").run(
          sub.id,
        );
        const claimed = db
          .prepare(
            "UPDATE deliveries SET state='sending',next=?,attempt=attempt+1 WHERE id=? AND state!='sent' AND next<=? RETURNING attempt",
          )
          .get(now() + 30000, sub.id, now());
        if (!claimed) continue;
        const status = await post(active, body, msg);
        db.prepare("UPDATE deliveries SET state=?,next=? WHERE id=?")
          .run(status === "failed" ? "pending" : status, retryAfter(claimed.attempt), sub.id);
      }
    } finally {
      busy = false;
    }
  }
  return {
    descriptor, subscribe, unsubscribe, tick,
    isSubscribed: () => Boolean(db.prepare("SELECT 1 FROM subscriptions WHERE expires>? LIMIT 1").get(now())),
    deliveryStatus: (requestId) => {
      if (repeating) {
        if (!requestId) return null;
        const id = standingId(requestId);
        if (db.prepare("SELECT 1 FROM standing_deliveries WHERE event_id=? AND state='sent' LIMIT 1").get(id)) return "delivered";
        return db.prepare("SELECT 1 FROM standing_occurrences WHERE id=?").get(id) ? "queued" : null;
      }
      if (db.prepare("SELECT 1 FROM deliveries WHERE state='sent' LIMIT 1").get()) return "delivered";
      if (db.prepare("SELECT 1 FROM occurrence LIMIT 1").get()) return "queued";
      return null;
    },
    register: (server) => registerEventChannels(server, [{ descriptor, subscribe, unsubscribe }]),
    close: () => db.close(),
  };
}

export function registerEventChannels(server, channels) {
  const params = z.object({}).passthrough();
  server.registerCapabilities({ events: {} });
  for (const [method, operation] of [
    ["events/list", "list"],
    ["events/subscribe", "subscribe"],
    ["events/unsubscribe", "unsubscribe"],
  ]) {
    server.setRequestHandler(
      z.object({ method: z.literal(method), params: params.optional() }),
      (request) => {
        if (operation === "list") return { events: channels.map((entry) => entry.descriptor) };
        const input = request.params ?? {};
        const entry = channels.find((item) => item.descriptor.name === input.name);
        if (!entry) throw invalid("event_name");
        return entry[operation](input);
      },
    );
  }
}

export function scopedEventChannel({ dir, scope, channel, scopes, read, send }) {
  const keySchema = { eventId: z.string().min(1).max(256), occurrenceId: z.string().min(1).max(256) };
  const descriptor = {
    name: channel.name,
    description: channel.description,
    delivery: ["webhook"],
    inputSchema: z.toJSONSchema(z.strictObject(keySchema)),
    payloadSchema: z.toJSONSchema(z.strictObject({ ...keySchema, ...channel.payload })),
  };
  const routes = new Map();
  let ticking = false;
  function lookup(event) {
    const key = hash(JSON.stringify([event.eventId, event.occurrenceId]));
    if (!routes.has(key)) routes.set(key, { route: reportEvents({
      dir, scope: `${scope}-${key}`, event, send,
      channel: { ...channel, next: () => read(event) },
    }), active: 0 });
    return { key, ...routes.get(key) };
  }
  function current(params) {
    const input = z.strictObject(keySchema).safeParse(params?.arguments);
    const selected = input.success && scopes().find((event) => event.eventId === input.data.eventId && event.occurrenceId === input.data.occurrenceId);
    if (!selected) throw invalid("event_filters");
    const { key } = lookup(selected);
    return routes.get(key);
  }
  async function change(operation, params) {
    const state = current(params);
    state.active++;
    try { return await state.route[operation](params); }
    finally { state.active--; }
  }
  return {
    descriptor,
    subscribe: (params) => change("subscribe", params),
    unsubscribe: (params) => change("unsubscribe", params),
    status: (scope) => lookup(scope).route.deliveryStatus(),
    async tick() {
      if (ticking) return;
      ticking = true;
      try {
        const active = new Set();
        for (const event of scopes()) {
          const { key, route } = lookup(event);
          active.add(key);
          await route.tick().catch(() => {});
        }
        for (const [key, state] of routes) {
          if (state.active || active.has(key)) continue;
          state.route.close();
          routes.delete(key);
        }
      } finally {
        ticking = false;
      }
    },
    close: () => { for (const { route } of routes.values()) route.close(); routes.clear(); },
  };
}
