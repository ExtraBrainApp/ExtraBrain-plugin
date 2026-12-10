// Dedicated integration check. No adapter or ExtraBrain instance is required beforehand.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const token = randomBytes(32).toString("hex");
const child = spawn(process.execPath, ["dist/server.cjs", "--http"], {
  stdio: "ignore",
  env: {
    ...process.env,
    FOLLOW_THROUGH_TOKEN: token,
    FOLLOW_THROUGH_PORT: "38498",
    FOLLOW_THROUGH_MODE: "fixture",
    FOLLOW_THROUGH_STATE: mkdtempSync(join(tmpdir(), "ft-http-")),
  },
});
const url = new URL("http://127.0.0.1:38498/mcp");
const client = new Client({ name: "private-http-check", version: "1" });
try {
  let status;
  for (let i = 0; i < 50; i++) {
    if (child.exitCode !== null) throw Error("Test listener failed to bind.");
    try {
      status = (await fetch(url, { method: "POST" })).status;
      break;
    } catch {
      await delay(100);
    }
  }
  assert.equal(status, 401);
  const headers = { Authorization: "Bearer " + token };
  assert.equal(
    (
      await fetch(url, {
        method: "POST",
        headers: { ...headers, Origin: "https://example.com" },
      })
    ).status,
    403,
  );
  await client.connect(
    new StreamableHTTPClientTransport(url, { requestInit: { headers } }),
  );
  assert.equal(client.getServerVersion().icons[0].src, "https://extrabrain.app/assets/images/logo-512.png");
  const list = await client.listTools();
  assert.equal(list.tools.length, 11);
  const remove = list.tools.find((tool) => tool.name === "remove_from_next_brief");
  assert.deepEqual(remove._meta.ui.visibility, ["app"]);
  assert.equal(remove.annotations.readOnlyHint, false);
  const entry = list.tools.find((tool) => tool.name === "open_follow_through");
  assert.equal(entry.icons[0].mimeType, "image/svg+xml");
  assert.deepEqual(entry.icons[0].sizes, ["any"]);
  assert.equal(Buffer.from(entry.icons[0].src.split(",")[1], "base64").toString("utf8"), readFileSync("assets/brand/sidebar-mark.svg", "utf8"));
  const setup = list.tools.find((tool) => tool.name === "open_quick_start");
  assert.equal(setup._meta.ui.resourceUri, entry._meta.ui.resourceUri);
  assert.equal(setup.annotations.readOnlyHint, true);
  const guide = await client.callTool({ name: setup.name, arguments: {} });
  assert.equal(guide._meta.openQuickStart, true);
  for (const uri of [
    entry._meta.ui.resourceUri,
    "ui://extrabrain/meetings-v4.html",
    ...[1, 2, 3].map((v) => "ui://extrabrain/follow-through-v" + v + ".html"),
  ]) {
    const { contents } = await client.readResource({ uri });
    assert.equal(contents[0].uri, uri);
    assert.ok(contents[0].text.includes("<title>ExtraBrain</title>"));
  }
  const brief = await client.callTool({
    name: "get_next_meeting_brief",
    arguments: {},
  });
  const sessions = brief.structuredContent.sessions;
  assert.deepEqual(
    sessions.map((s) => s.transcriptCount),
    [288, 285, 302],
  );
  for (const session of sessions)
    assert.equal(
      session.activity.reduce((sum, n) => sum + n, 0),
      session.transcriptCount,
    );
  const range = await client.callTool({
    name: "get_transcript_window",
    arguments: { sessionId: sessions[0].id, bin: 2 },
  });
  assert.equal(range._meta.entries.length, sessions[0].activity[2]);
  assert.ok(
    range._meta.entries.every(
      (row) =>
        row.startTimeMs >= 600000 && row.startTimeMs < 900000 && row.text,
    ),
  );
  assert.ok(!range.content[0].text.includes(range._meta.entries[0].text));
  assert.equal(
    (
      await client.callTool({
        name: "get_transcript_window",
        arguments: { sessionId: "unknown", bin: 0 },
      })
    ).isError,
    true,
  );
  // This SDK version strips newer extension keys while parsing InitializeResult.
  const wireInit = await fetch(url, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 90,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "events-discovery", version: "1" },
      },
    }),
  });
  assert.deepEqual((await wireInit.json()).result.capabilities.events, {});
  const response = await fetch(url, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 91,
      method: "events/list",
      params: {},
    }),
  });
  const payload = await response.json();
  assert.equal(payload.result.events[0].name, "meeting.report_ready");
  const result = await client.callTool({
    name: "get_session_report",
    arguments: {},
  });
  assert.equal(
    result.structuredContent.report.questions[0].text,
    "Should live research be included in the first release?",
  );
  assert.equal(
    (
      await client.callTool({
        name: "get_session_report",
        arguments: { sessionId: "other" },
      })
    ).isError,
    true,
  );
  console.log(
    "Authentication, origin restriction, discovery, scoped report and input rejection passed.",
  );
} finally {
  await client.close();
  if (child.exitCode === null) {
    const stopped = once(child, "exit");
    child.kill();
    await stopped;
  }
}
