// Keep one negotiated desktop session across dashboard reads and preparation writes.
export function desktopConnection(connect, now = Date.now) {
  let pending;
  let retryAt = 0;
  let rateError;
  let closed = false;

  async function acquire() {
    if (closed) throw Error("Desktop connection closed.");
    if (now() < retryAt) throw rateError;
    pending ??= connect().catch((error) => {
      pending = undefined;
      if (error.code === 429) {
        rateError = error;
        retryAt = now() + 60_000;
      }
      throw error;
    });
    return pending;
  }

  async function release(connection) {
    const active = pending;
    if (!active || connection !== (await active) || active !== pending) return;
    pending = undefined;
    await connection.close();
  }

  return {
    async run(work, retryRead = false) {
      const connection = await acquire();
      try {
        return await work(connection.client);
      } catch (error) {
        // Only replay a read when the desktop explicitly expired its session.
        if (error.code !== 404) throw error;
        await release(connection);
        if (!retryRead) throw error;
        const fresh = await acquire();
        return work(fresh.client);
      }
    },
    async close() {
      closed = true;
      const connection = await pending?.catch(() => undefined);
      if (connection) await release(connection);
    },
  };
}
