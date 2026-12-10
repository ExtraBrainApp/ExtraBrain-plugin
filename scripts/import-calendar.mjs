import { readFileSync, realpathSync } from "node:fs";
import { openCalendar } from "../src/calendar.mjs";
import { generatedHistory } from "../src/session-history.mjs";

const [path] = process.argv.slice(2);
if (!path) throw Error("Provide the isolated adapter state directory and a JSON array on stdin.");
const dir = realpathSync(path);
const history = generatedHistory(dir);
if (!history) throw Error("Use the isolated ExtraBrain demo profile.");
const snapshots = JSON.parse(readFileSync(0, "utf8"));
process.umask(0o077);
const calendar = openCalendar(dir);
try {
  console.log(`Imported ${calendar.save(snapshots, history.list())} selected calendar occurrences.`);
} finally {
  calendar.close();
}
