# Meeting research

## Prepare upcoming meetings with Dot

Ask Dot once to prepare upcoming shared-calendar meetings in ExtraBrain. Dot uses `get_calendar_preparation_watch` to subscribe to `meeting.calendar_preparation_requested` with `scope: "shared-calendar"`. For each event it calls `prepare_upcoming_meeting` with the event’s request ID and keeps the watch enabled.

The event is available in the hour before a confirmed, shared calendar occurrence. ExtraBrain Pro creates a custom profile named for the meeting and imports its agenda, linked session notes and shared reference excerpts into **Documents** on the Mac. In the calendar card, open **Preview brief** and choose **Start recording**. The calendar event and occurrence IDs are saved together with the exact profile and documents in the recording. The desktop’s **New** button starts an ordinary recording without consuming calendar materials. Calendar recording requires a desktop build that supports the calendar start action.

In the ChatGPT plugin, open **Meeting research**, pick a shared session, and add a question and the public URLs you want checked. **Create research request** creates one request for that session. Use **Copy Dot setup** to subscribe a private Dot to that request. The page reports delivery and shows the saved answer and citations when Dot writes back. The scoped event carries only the question, selected URLs and a session link.

## Standing live research watch

In the private Dot conversation, ask once to set up a standing ExtraBrain live research watch for opted-in meetings. Dot uses `get_live_research_watch` and subscribes to `meeting.live_research_requested` with `scope: "opted-in-meetings"`. Ask Dot to verify the event’s public sources, call `save_live_meeting_research` for each request, and keep the watch enabled.

When you prepare a meeting with the **Meeting** profile, select **Enable live research for this meeting**. During the call, choose **Analyze** on any question you want checked, from its detected-question card or finalized transcript entry. The standing watch queues each distinct selected question as a separate request with approved documentation links and its own opaque request ID. It sends the next question after Dot writes back or the reply window passes. The answers stay with the same meeting in **Research**. Stop the standing watch from Dot when you want to stop delivery.

For a product rehearsal, ask whether local speech-to-text works on a Mac without an API key, then ask whether ChatGPT renews the webhook subscription before it expires. Choose **Analyze** on each question and look for two answers under **Research**. The standing watch currently supplies the ExtraBrain transcription guide and OpenAI MCP Events documentation as its source list.

## Live meeting rehearsal

Before starting the synthetic ExtraBrain AI product demo, attach the private ExtraBrain plugin in Dot and say **“Watch my next live session for research and save the answer back to ExtraBrain.”** The plugin’s `get_live_research_subscription` tool supplies the current occurrence filters and one-shot save instructions. The tunnel is configured in the plugin connection.

- **Cited card with the existing plugin.** “Subscribe to meeting.research_ready for this event and occurrence. When the card arrives, check its two public sources and post the answer with citations once in this conversation. Then unsubscribe.” This route uses the existing brief read tool for its card. The adapter independently checks the ExtraBrain transcription guide and OpenAI MCP Events docs.
- **Dot-led research.** The plugin guides Dot to the scoped `meeting.research_requested` subscription. The first research provider to claim the occurrence owns it. One occurrence yields at most one research card.

Start the prepared synthetic call in the isolated ExtraBrain desktop. Say **Can we keep meeting audio on the device while using Dot for live research?** Click **Analyze** on the detected-question card, or hover over the finalized transcript entry and click **Analyze** there. The watcher checks the explicit analysis request, active session, preparation revision and document IDs. The request event contains the approved question and two public source URLs.

The card recommends local Parakeet in **Settings → Audio** and explains what the Dot webhook shares. Open **Meeting research** in the ChatGPT plugin to see the answer and both source links. The card remains available in the meeting recap. The Dot-led write-back checks both official sources before saving.

The Dot-facing plugin still uses `save_meeting_research`. When the desktop advertises both research tools, the local adapter calls `prepare_session_research` before publishing the webhook. It binds the approved question to the active session and keeps the delivery token on the Mac. After verifying the two sources, the adapter calls `save_session_research` to write the answer and citations to that same session. The desktop can accept the result after the session has ended if the request is still valid.

For a fresh rehearsal, put a new UUID in `demo-occurrence.json` in the private adapter state directory, using the shape `{"occurrenceId":"<new UUID>"}`. Rebuild to reload the watched adapter. If the private plugin predates the discovery tool, refresh its tools in Settings once. Attach the plugin in Dot and use the short prompt above. In the workspace, refresh the report, add its question to the next brief and prepare the demo. Start the synthetic session in ExtraBrain, say the approved question, and click **Analyze**. Chat shows **Research in progress** while the request is pending. When **Research ready** appears, read the cited answer in Chat or select **View research**. Reusing an occurrence preserves its existing result.

Run `node scripts/rehearse-research.mjs` for a recording-free rehearsal using live public pages, a synthetic session cue and a local signature-verifying webhook receiver. `npm test` also covers wrong-session isolation, retries, separate research providers and persistence.

## End-of-session recap

After preparing the demo meeting, ask Dot **“When my next prepared ExtraBrain meeting ends, summarize the recap and offer to help with follow-ups.”** Dot uses `get_session_recap_subscription` to subscribe once to `meeting.session_recap_ready`.

The event waits for the exact prepared recording to end and ExtraBrain to save its generated summary. It sends the title, summary, and numbered highlights. If the recap already exists, Dot can organize it immediately. Dot categorizes supported decisions, action items, and open questions through `save_session_recap`. The dashboard shows the saved recap and categories. Dot can offer to prepare a brief or draft a calendar invitation in its reply.

[ExtraBrain transcription providers](https://extrabrain.app/help/providers/transcription-parakeet-vs-deepgram/) · [OpenAI MCP Events](https://developers.openai.com/plugins/build/mcp-events)
