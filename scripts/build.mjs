import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RotateCw, X, ChevronRight, ChevronLeft, ArrowRight, Search, Trash2 } from "lucide-react";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { resolve } from "node:path";
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
mkdirSync("dist", { recursive: true });
const widget = await build({
  entryPoints: ["src/sidebar.mjs"],
  bundle: true,
  minify: true,
  format: "iife",
  write: false,
});
const html = readFileSync("src/sidebar.html", "utf8").replace(
  "/*BUNDLE*/",
  () => widget.outputFiles[0].text.replace(/<\/script/gi, "<\\/script"),
);
const embed = (path, type) =>
  "data:" + type + ";base64," + readFileSync(path).toString("base64");
const controls = await postcss([tailwind()]).process(
  readFileSync("src/ui/theme.css", "utf8"),
  { from: resolve("src/ui/theme.css") },
);
const styles =
  controls.css +
  "\n" +
  readFileSync("src/sidebar.css", "utf8")
    .replace("__GEIST__", embed("assets/brand/geist-latin.woff2", "font/woff2"))
    .replace("__MONO__", embed("assets/brand/geist-mono-latin.woff2", "font/woff2"))
    .replace("__SERIF__", embed("assets/brand/instrument-serif-italic-latin.woff2", "font/woff2")) + "\n" + readFileSync("src/quick-start.css", "utf8") + "\n" + readFileSync("src/hero.css", "utf8");
const componentLicense = ["src/ui/LICENSE.md", ...["geist", "geistmono", "instrumentserif"].map(f => "assets/brand/" + f + "-OFL.txt")].map(path => readFileSync(path,"utf8")).join("\n");
writeFileSync(
  "dist/sidebar.html",
  html
    .replace(
      "__WORKSHOP_IMAGES__",
      JSON.stringify(
        Object.fromEntries(
          readdirSync("assets/workshop")
            .filter((x) => x.endsWith(".jpg"))
            .map((x) => [
              x.slice(0, -4),
              embed("assets/workshop/" + x, "image/jpeg"),
            ]),
        ),
      ),
    )
    .replace(
      "/*STYLES*/",
      () => "/* " + componentLicense + " */\n" + styles,
    )
    .replaceAll("__REFRESH_ICON__", () =>
      renderToStaticMarkup(
        createElement(RotateCw, {
          className: "refresh-icon",
          size: 18,
          strokeWidth: 1.75,
          "aria-hidden": true,
        }),
      ),
    )
    .replace(/__QUICK_(CLOSE|PREV|NEXT|OPEN)__/g, (_, key) =>
      renderToStaticMarkup(createElement(
        { CLOSE: X, PREV: ChevronLeft, NEXT: ChevronRight, OPEN: ArrowRight }[key],
        { size: key === "CLOSE" ? 16 : 14, strokeWidth: 1.75, "aria-hidden": true },
      )),
    )
    .replace("__SESSION_SEARCH_ICON__", () =>
      renderToStaticMarkup(createElement(Search, { size: 15, "aria-hidden": true })),
    )
    .replace("__REMOVE_QUESTION_ICON__", () =>
      renderToStaticMarkup(createElement(Trash2, { size: 16, "aria-hidden": true })),
    )
    .replace("__COSMO__", embed("assets/brand/cosmo.webp", "image/webp"))
    .replaceAll("__MARK__", embed("assets/brand/mark.svg", "image/svg+xml"))
    .replace("__WORDMARK__", () =>
      readFileSync("assets/brand/wordmark.svg", "utf8"),
    ),
);
await build({
  entryPoints: ["src/server.mjs"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: "dist/server.cjs",
});
