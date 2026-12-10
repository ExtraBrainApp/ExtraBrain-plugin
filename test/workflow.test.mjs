import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  openWorkflow,
  call,
  event,
  fixtureSource,
  validatedReport,
  itemId,
} from "../src/workflow.mjs";
const ids = { eventId: event.eventId, occurrenceId: event.occurrenceId };
const dir = () => mkdtempSync(join(tmpdir(), "follow-through-test-"));

test("saved summary and allowlisted synthetic evidence gate the report", () => {
  for (const change of [
    { summaryStatus: "pending" },
    { status: "in_progress" },
    { id: "different" },
    { endedAt: null },
    { summaryDescription: "" },
  ]) {
    assert.throws(() =>
      validatedReport(
        {
          ...fixtureSource,
          metadata: { ...fixtureSource.metadata, ...change },
        },
        call.sessionId,
      ),
    );
  }
  assert.throws(() =>
    validatedReport(
      {
        ...fixtureSource,
        rows: [...fixtureSource.rows, { content: "Canada was approved." }],
      },
      call.sessionId,
    ),
  );
  assert.deepEqual(validatedReport(fixtureSource, call.sessionId).tasks, []);
});
test("event-bound edits survive restart, tolerate repeats and only affect one occurrence", async () => {
  const options = { dir: dir() };
  let w = openWorkflow(options);
  assert.equal((await w.refresh()).brief.questions.length, 0);
  assert.throws(() => w.add({ ...ids, occurrenceId: "other", itemId }));
  w.add({ ...ids, itemId });
  w.add({ ...ids, itemId });
  w.close();
  w = openWorkflow(options);
  assert.equal((await w.inspect()).brief.questions.length, 1);
  await assert.rejects(w.prepare({ ...ids, startingNow: false }));
  assert.equal(
    (await w.prepare({ ...ids, startingNow: true })).status,
    "Fixture staged",
  );
  w.close();
  const other = openWorkflow({
    ...options,
    selectedEvent: { ...event, occurrenceId: "different" },
  });
  assert.equal((await other.inspect()).brief.questions.length, 0);
  other.close();
});
test("an intervening recording sees an empty slot while the brief is a draft", async () => {
  let writes = 0,
    slot = null;
  const local = {
    origin: "test",
    source: async () => fixtureSource,
    slot: async () => ({ revision: writes, preparation: slot }),
    stage: async () => {
      slot = { profile: "meeting" };
      return ++writes;
    },
  };
  const w = openWorkflow({ dir: dir(), mode: "local", local });
  await w.refresh();
  w.add({ ...ids, itemId });
  const record = () => {
    const inherited = slot;
    slot = null;
    return inherited;
  };
  assert.equal(record(), null);
  await assert.rejects(
    w.prepare({ ...ids, occurrenceId: "different", startingNow: true }),
  );
  assert.equal(writes, 0);
  await w.prepare({ ...ids, startingNow: true });
  assert.deepEqual(record(), { profile: "meeting" });
  await w.prepare({ ...ids, startingNow: true });
  assert.equal(writes, 1);
  local.slot = async () => {
    throw Error();
  };
  assert.equal((await w.inspect()).status, "Mac unavailable");
  w.close();
});

test("calendar match distinguishes recurring meetings with identical titles", async () => {
  const { resolveOccurrence } = await import("../src/workflow.mjs");
  const other = { ...event, occurrenceId: "different" };
  assert.equal(resolveOccurrence([other, event], ids), event);
  assert.throws(() => resolveOccurrence([event, event], ids));
  assert.throws(() => resolveOccurrence([other], ids));
});

test("redo replaces a prepared slot and removing the question returns the brief to a draft", async () => {
  let slot = { revision: 0, preparation: null };
  let refuseWithdrawal = false;
  const local = {
    origin: "test",
    source: async () => fixtureSource,
    slot: async () => slot,
    stage: async () => {
      slot = { revision: slot.revision + 1, preparation: { profile: "meeting" } };
      return slot.revision;
    },
    withdraw: async (draft) => {
      assert.equal(slot.revision, draft.staged);
      if (refuseWithdrawal) throw Error("slot changed");
      slot = { revision: slot.revision + 1, preparation: null };
    },
  };
  const w = openWorkflow({ dir: dir(), mode: "local", local });
  try {
    await w.refresh();
    w.add({ ...ids, itemId });
    await w.prepare({ ...ids, startingNow: true });
    await w.prepare({ ...ids, startingNow: true, again: true });
    assert.equal(slot.revision, 2);

    refuseWithdrawal = true;
    await assert.rejects(w.remove({ ...ids, itemId }), /slot changed/);
    assert.equal((await w.inspect()).brief.questions.length, 1);
    refuseWithdrawal = false;
    assert.equal((await w.remove({ ...ids, itemId })).brief.questions.length, 0);
    assert.equal(slot.preparation, null);
    await w.remove({ ...ids, itemId });
    assert.equal(slot.revision, 3);

    w.add({ ...ids, itemId });
    assert.equal((await w.inspect()).status, "Draft");
    assert.equal((await w.prepare({ ...ids, startingNow: true })).status, "Staged in ExtraBrain");
    assert.equal(slot.revision, 4);
  } finally {
    w.close();
  }
});
