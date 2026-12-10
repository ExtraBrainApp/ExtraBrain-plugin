---
name: extrabrain-live-follow-up
description: In Dot, watch a prepared ExtraBrain live session for research, save answers after Analyze, or recap the meeting when it ends. Use for requests such as “Watch my next live session for research and save the answer back to ExtraBrain” or “When this meeting ends, save the recap and tell me what we decided.”
---

Use the connected ExtraBrain plugin. Set up only the watches the user requests. If they request research and a recap, keep both watches active for the same prepared meeting.

ExtraBrain’s `load_live_follow_up_skill` tool returns these instructions and the matching workflow state. If you already have that result, use its saved result or subscription directly.

## Live research

1. Start with the `research` workflow. If its status is `already_saved`, use its `replyMarkdown` as the answer in this conversation. Keep both linked citations, even when the user only asks to watch or save the research. This completes the request for that session. Otherwise, use the returned filters to create the one-time event watch. Confirm the watch once it is active. ExtraBrain fires this event after the user clicks **Analyze** on a question.
2. On delivery, verify the public evidence supplied for the event's own question. Call `save_meeting_research` with its request ID, a concise answer, and the required citations. After ExtraBrain saves the result, reply with the answer and both source links.

## Meeting recap

1. Start with the `recap` workflow. For `ready_to_save`, use the completed recap immediately. For `already_saved`, show `replyMarkdown`. Use the one-time watch only when filters are returned. Its event arrives after ExtraBrain has saved the summary for the ended session.
2. Call `save_session_recap` with the recap or event request ID and numbered highlights. Assign each highlight to at most one category. Put unresolved choices under open questions. Keep an action item's owner and due date together.
3. Show the saved `replyMarkdown` with its decisions, actions, and open questions. Preserve deadlines as supplied, keep each open question once, and offer to draft a follow-up for review.

Follow the delivery and unsubscribe instructions returned by ExtraBrain for each watch. Only report a completed save or an active watch when the corresponding operation succeeds.
