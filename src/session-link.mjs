const sessionPath = /^\/sessions\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
export const defaultSessionEntry = null;

export function parseSessionLink(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return null;
  const parsed = new URL(value, "https://app.invalid");
  const sessionId = sessionPath.exec(parsed.pathname)?.[1];
  if (!sessionId || parsed.hash) return null;
  const at = parsed.searchParams.get("at");
  const entrySecond = at === null ? undefined : /^\d{1,8}$/.test(at) ? Number(at) : NaN;
  return Number.isNaN(entrySecond) ? null : { sessionId, entrySecond };
}

export function sessionLink(base, sessionId, at) {
  const path = `/sessions/${sessionId}${at == null ? "" : `?at=${at}`}`;
  if (!base) return path;
  const url = new URL(base);
  url.searchParams.set("path", path);
  return url.toString();
}
