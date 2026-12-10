import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  mkdtempSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const name = "extrabrain-meetings";
const scratch = mkdtempSync(join(tmpdir(), name + "-"));
const bundle = join(scratch, name);
const id = process.env.FOLLOW_THROUGH_TUNNEL;
if (id && !/^tunnel_[a-z0-9]{32}$/.test(id)) throw Error("Invalid tunnel ID.");
const files = [
  "plugin.json",
  "skills/extrabrain-quick-start/SKILL.md",
  "skills/extrabrain-live-follow-up/SKILL.md",
  "assets/logo.png",
  ...(id
    ? []
    : [
        "dist/server.cjs",
        "dist/sidebar.html",
        "assets/brand/sidebar-mark.svg",
        "fixtures/approved-scope.txt",
        ...["kickoff", "readiness", "routing"].map(
          (key) => "fixtures/history/" + key + ".txt",
        ),
      ]),
];
for (const file of files) {
  mkdirSync(join(bundle, file, ".."), { recursive: true });
  copyFileSync(file, join(bundle, file));
}
const mcp = JSON.parse(readFileSync("mcp.json", "utf8"));
if (id)
  mcp.mcpServers["follow-through"] = {
    type: "streamable-http",
    extensions: { "com.openai": { tunnelId: id, auth: { type: "none" } } },
  };
writeFileSync(join(bundle, "mcp.json"), JSON.stringify(mcp, null, 2));
mkdirSync("artifacts", { recursive: true });
const output = resolve(
  "artifacts",
  name + (id ? "-tunnel" : "-local") + ".zip",
);
const zipped = join(scratch, "package.zip");
execFileSync("zip", ["-q", "-r", zipped, name], { cwd: scratch });
copyFileSync(zipped, output);
console.log(execFileSync("unzip", ["-Z", "-1", output], { encoding: "utf8" }));
console.log(output);
