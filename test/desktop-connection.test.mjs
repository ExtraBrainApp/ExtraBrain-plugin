import assert from "node:assert/strict";
import test from "node:test";
import { desktopConnection } from "../src/desktop-connection.mjs";

test("a busy native pool gets one handshake per cooldown and a shared session after recovery", async () => {
  let calls = 0,
    closes = 0,
    time = 0;
  const pool = desktopConnection(
    async () => {
      if (++calls === 1)
        throw Object.assign(Error("Desktop busy"), { code: 429 });
      return {
        client: calls,
        close: async () => {
          closes++;
        },
      };
    },
    () => time,
  );
  const read = (client) => client;
  const burst = () =>
    Promise.allSettled(Array.from({ length: 16 }, () => pool.run(read, true)));
  assert.ok((await burst()).every((x) => x.status === "rejected"));
  time = 59_999;
  await burst();
  assert.equal(calls, 1);
  time++;
  assert.ok((await burst()).every((x) => x.value === 2));
  assert.equal(await pool.run(read), 2);
  await pool.close();
  assert.equal(closes, 1);
});
test("only a read can retry an expired desktop session", async () => {
  let calls = 0,
    writes = 0;
  const pool = desktopConnection(async () => ({
    client: ++calls,
    close: async () => {},
  }));
  const expired = Object.assign(Error("Expired"), { code: 404 });
  assert.equal(
    await pool.run((id) => {
      if (id === 1) throw expired;
      return id;
    }, true),
    2,
  );
  await assert.rejects(
    pool.run(() => {
      writes++;
      throw expired;
    }),
  );
  assert.equal(writes, 1);
  assert.equal(calls, 2);
  await pool.close();
});
