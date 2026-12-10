import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { event, itemId } from "../src/workflow.mjs";
const client = new Client({ name: "follow-through-demo", version: "0.1.0" });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["dist/server.cjs"],
  env: process.env,
  stderr: "inherit",
});
await client.connect(transport);
try {
  const tools = await client.listTools();
  console.log("Discovered:", tools.tools.map((t) => t.name).join(", "));
  const ids = { eventId: event.eventId, occurrenceId: event.occurrenceId };
  const sequence = [
    ["get_session_report", {}],
    ["add_to_next_brief", { ...ids, itemId }],
  ];
  if (process.argv.includes("--confirm-synthetic-call-b"))
    sequence.push(["prepare_next_session", { ...ids, startingNow: true }]);
  for (const [name, args] of sequence) {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw Error(result.content[0].text);
    const d = result.structuredContent;
    console.log(
      name,
      d.mode,
      d.status,
      "·",
      d.brief.questions.length,
      "questions in brief",
    );
  }
} finally {
  await client.close();
}
