# ExtraBrain plugin

Browse ExtraBrain meetings, inspect timestamped evidence, and prepare for the next conversation. The ChatGPT and Dot integration supports opt-in live research with citations, end-of-session recaps, and preparation for explicitly selected calendar occurrences.

## Run the example

Requires Node.js 22.13 or newer, npm, and a POSIX shell.

```sh
npm ci
npm run build
npm test
npm run demo -- --confirm-synthetic-call-b
```

The default demo runs over MCP stdio using fictional meetings, transcripts, and calendar events. It needs neither a ChatGPT account nor a live ExtraBrain installation. Set `FOLLOW_THROUGH_STATE` to a fresh private directory to replay the demo.

`npm run package` builds a local plugin archive after `npm run build`. The archive runs the bundled adapter with Node.js. See the [walkthrough](WALKTHROUGH.md) and [research and recap guide](RESEARCH.md).

## Connect your own ExtraBrain deployment

For local integration testing, use a disposable ExtraBrain profile and enable its local MCP access. Use the [ExtraBrain CLI](https://github.com/ExtraBrainApp/ExtraBrain-cli) to check capabilities with `extrabrain --json capabilities`. Use a compatible desktop build for calendar recording and research write-back.

- Set `FOLLOW_THROUGH_MODE=local`, `EXTRABRAIN_PORT` to the app's local MCP port, and `FOLLOW_THROUGH_SESSION` to the ID of your own synthetic kickoff session. The prerecorded fixture checks expect the fictional content in `fixtures/call-a.json`.
- For ChatGPT, connect your own [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels). Provide `CONTROL_PLANE_API_KEY` and `FOLLOW_THROUGH_TUNNEL` locally, then run `./scripts/run-tunnel.sh`. The script shares a fresh process-only bearer token between the loopback adapter and the tunnel client.
- Set `FOLLOW_THROUGH_APP_ENTRY` to your own HTTPS ChatGPT app entry URL if you need shareable session links. Without it, the adapter uses relative session references and omits absolute links from outbound events.
- Enable live research for a particular meeting and click **Analyze** on the question you want checked. The recap uses the saved title, overview, and selected highlights from the prepared recording.

The repository contains source code and synthetic materials. Keep runtime credentials, personal meeting data, and deployment identifiers in your local environment or private state directory. The HTTP adapter listens on loopback and requires a bearer token. A private tunnel is intended for a single account or controlled workspace.

## Checks

```sh
npm test
npm run test:http
```

The second command checks the bundled HTTP adapter and requires loopback access. Generate the fictional workshop sheets with `node scripts/history-screens.mjs assets/workshop` after installing Playwright Chromium. The font licenses are in `assets/brand`.
