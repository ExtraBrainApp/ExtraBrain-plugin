import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const footage = process.env.FOLLOW_THROUGH_VIDEO;
const width = 1250,
  height = 960;
const scratch = mkdtempSync(join(tmpdir(), "follow-through-ui-"));
const env = {
  ...process.env,
  FOLLOW_THROUGH_MODE: "fixture",
  FOLLOW_THROUGH_STATE: scratch,
};
const client = new Client({ name: "sidebar-check", version: "1" });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["dist/server.cjs"],
  env,
  stderr: "inherit",
});
const bridge = await build({
  stdin: {
    contents: `
import {AppBridge,PostMessageTransport} from '@modelcontextprotocol/ext-apps/app-bridge';
let frame=document.querySelector('iframe');
let b=new AppBridge(null,{name:'Local MCP Apps test host',version:'1'},{serverTools:{}});
b.oncalltool=p=>window.forward(p);
b.onupdatemodelcontext=p=>{window.historyContext=p;return {}};
window.showLive=async result=>{await b.sendToolInput({arguments:{}});await b.sendToolResult(result);};
b.connect(new PostMessageTransport(frame.contentWindow,frame.contentWindow)).then(()=>{frame.srcdoc=window.widgetHtml;});
`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  minify: true,
  write: false,
});
await client.connect(transport);
const tools = await client.listTools();
const entry = tools.tools.find((t) =>
  t._meta?.["openai/ui"]?.entrypoints?.some((e) => e.type === "global"),
);
const resource = await client.readResource({ uri: entry._meta.ui.resourceUri });
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
});
try {
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: true,
    ...(footage
      ? { recordVideo: { dir: footage, size: { width, height } } }
      : {}),
  });
  const page = await context.newPage();
  let release;
  function holdNextRequest() {
    const next = new Promise((resolve) => {
      release = resolve;
    });
    gate = next;
  }
  let gate;
  let researchMeta;
  let preparePhase;
  let sharedResearchRequest;
  holdNextRequest();
  await page.exposeFunction("forward", async (args) => {
    if (gate && args.name !== "get_latest_session_recap") {
      const pending = gate;
      gate = null;
      await pending;
    }
    if (["list_demo_sessions", "get_demo_session"].includes(args.name))
      throw Error("MCP error -32001: Unknown tool");
    if (args.arguments?.preparationProgressId && preparePhase)
      return { _meta: { preparationPhase: preparePhase } };
    if (args.arguments?.researchOnly && researchMeta) return { _meta: researchMeta };
    if (args.name === "get_shared_research") return { structuredContent: { research: sharedResearchRequest ?? null } };
    if (args.name === "request_shared_research") {
      sharedResearchRequest = { ...args.arguments, status: "ready", answer: null };
      return { structuredContent: { research: sharedResearchRequest } };
    }
    return client.callTool(args);
  });
  const hostUrl = "https://extrabrain.test/";
  await page.route(hostUrl, (route) => route.fulfill({
    contentType: "text/html",
    body: '<body style="margin:0"><div style="background:#e9ece8;padding:8px 18px;font:14px system-ui">Local MCP Apps test host · synthetic walkthrough</div><iframe style="border:0;width:100%;height:calc(100vh - 36px)"></iframe></body>',
  }));
  async function mountApp() {
    await page.goto(hostUrl);
    if (footage) await page.evaluate(() => localStorage.setItem("extrabrain.meetings.welcome-seen.v1", "true"));
    await page.evaluate((text) => (window.widgetHtml = text), resource.contents[0].text);
    await page.addScriptTag({ content: bridge.outputFiles[0].text });
  }
  await mountApp();
  const f = page.frameLocator("iframe");
  const pause = (ms) => (footage ? page.waitForTimeout(ms) : Promise.resolve());
  await f.locator("#follow-up[aria-busy=true] .skeleton").first().waitFor();
  assert.ok(await f.locator("#check").isVisible());
  assert.ok(await f.locator("#status-line").isHidden());
  assert.equal(await f.locator("#check[data-pending=true]").count(), 0);
  const shellBoxes = async () => {
    const boxes = {};
    for (const viewWidth of [390, width]) {
      await page.setViewportSize({ width: viewWidth, height });
      boxes[viewWidth] = await f.locator("#dashboard-overview > *").evaluateAll(cards => cards.map(card => {
        const { x, y, width, height } = card.getBoundingClientRect();
        return [x, y, width, height];
      }));
    }
    return boxes;
  };
  await page.frames()[1].evaluate(() => document.fonts.ready);
  const loadingBoxes = await shellBoxes();
  release();
  await f.getByRole("heading", { name: "No recap yet" }).waitFor();
  if (!footage) {
    const firstUse = f.getByRole("dialog", { name: "Quick start" });
    await firstUse.waitFor();
    await firstUse.getByRole("button", { name: "Close quick start" }).click();
    await firstUse.waitFor({ state: "hidden" });
  }
  await f
    .getByRole("link", { name: "ExtraBrain dashboard" })
    .waitFor();
  assert.match(await f.locator("body").evaluate(el => getComputedStyle(el).fontFamily), /^Geist/);
  await f.getByRole("heading", { name: "Dashboard", exact: true }).waitFor();
  const recent = f.getByRole("region", { name: "Recent sessions" });
  assert.equal(await recent.getByRole("button").count(), 3);
  await f
    .locator(".dashboard-totals")
    .getByRole("button", { name: "Decisions 8" })
    .waitFor();
  const loadedBoxes = await shellBoxes();
  for (const viewWidth of [390, width]) {
    loadingBoxes[viewWidth].forEach((box, i) => box.forEach((n, j) => {
      assert.ok(Math.abs(n - loadedBoxes[viewWidth][i][j]) <= 1, JSON.stringify({ viewWidth, loadingBoxes, loadedBoxes }));
    }));
  }
  const graph = f.locator("#daily-activity");
  assert.equal(await graph.getByRole("button").count(), 7);
  assert.equal(await graph.getByRole("button", {name: / · [24] decisions$/}).count(), 3);
  await f.locator("[data-metric='1']").click();
  await graph.getByRole("button").last().click();
  assert.match(await f.locator("#activity-value").textContent(), /1 open question/);
  await f.getByRole("button", { name: "0:32 Should live research be included in the first release?" }).waitFor();
  await f.locator("[data-metric='0']").click();
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    if (process.env.FOLLOW_THROUGH_PREVIEW) {
      await f.locator("#dashboard-overview").screenshot({
        path: process.env.FOLLOW_THROUGH_PREVIEW.replace(".png", "-overview-" + colorScheme + ".png"),
      });
    }
    const nav = await f.locator("main > header").evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        radius: style.borderRadius,
        blur: style.backdropFilter,
        controls: [...el.querySelectorAll("button")].map((b) => [
          b.offsetHeight,
          getComputedStyle(b).paddingInline,
        ]),
      };
    });
    assert.equal(nav.radius, "26px");
    assert.equal(nav.blur, "blur(18px)");
    assert.deepEqual(nav.controls, [
      [38, "14px"],
      [38, "14px"],
      [38, "14px"],
      [38, "14px"],
    ]);
  }
  await page.emulateMedia({ colorScheme: "light" });
  await pause(4500);
  holdNextRequest();
  await f
    .getByRole("button", { name: "Check latest meeting", exact: true })
    .click();
  await f.locator("#check[data-pending=true]").waitFor();
  assert.ok(await f.locator("#status-line").isHidden());
  release();
  await f.getByRole("heading", { name: "ExtraBrain AI release review" }).waitFor();
  if (!footage) {
    const timeline = f.locator(".decision-list");
    assert.equal(await timeline.getByRole("button").count(), 6);
    const plot = f.locator(".decision-plot");
    assert.equal(await plot.getByRole("button").count(), 6);
    for (const viewWidth of [390, width]) {
      await page.setViewportSize({ width: viewWidth, height });
      await page.frames()[1].waitForFunction(() => {
        const markers = Array.from(document.querySelectorAll(".decision-dot"),
          element => element.getBoundingClientRect());
        return markers.every((marker, i) => marker.top === markers[0].top &&
          (!i || marker.left >= markers[i - 1].right));
      });
    }
    const dot = plot.getByRole("button", { name: /39:36 Show the source quote/ });
    const row = timeline.getByRole("button", { name: /39:36 Show the source quote/ });
    await dot.hover();
    assert.equal(await row.getAttribute("data-highlighted"), "");
    assert.equal(await timeline.locator("[data-highlighted]").count(), 1);
    await f.getByText("Decision timeline", { exact: true }).hover();
    assert.equal(await row.getAttribute("data-highlighted"), null);
    await row.hover();
    assert.equal(await dot.getAttribute("data-highlighted"), "");
    assert.equal(await plot.locator("[data-highlighted]").count(), 1);
    await f.getByText("Decision timeline", { exact: true }).hover();
    await dot.focus();
    assert.equal(await row.getAttribute("data-highlighted"), "");
    await row.focus();
    assert.equal(await dot.getAttribute("data-highlighted"), "");
    await dot.click();
    await f.locator("details[open] blockquote").getByText("Show the single quote before submitting.", { exact: true }).waitFor();
    const highlight = await f.locator("summary[data-guide-target]").evaluate(el => {
      const label = el.querySelector(".evidence-label");
      return getComputedStyle(el, "::before").content === "none" &&
        getComputedStyle(label, "::before").height === "2px" &&
        label.getBoundingClientRect().width < el.getBoundingClientRect().width;
    });
    assert.ok(highlight, "Evidence highlight should be confined to its label.");
  }
  await pause(6500);
  await f
    .getByRole("button", {
      name: "Open evidence: 0:32 Live research proposed",
      exact: true,
    })
    .click();
  await pause(6000);
  await f
    .locator("summary")
    .filter({ hasText: "Approved project scope" })
    .click();
  await pause(5500);
  assert.equal(
    await f
      .getByRole("region", { name: "Next meeting" })
      .getByText("Should live research be included in the first release?", { exact: true })
      .count(),
    0,
  );
  holdNextRequest();
  await f.getByText("Add to next brief", { exact: true }).click();
  await f.locator(".add[aria-busy=true]").waitFor();
  assert.ok(await f.locator(".add").isDisabled());
  release();
  await f
    .getByRole("region", { name: "Next meeting" })
    .getByText("Should live research be included in the first release?")
    .waitFor();
  if (process.env.FOLLOW_THROUGH_PREVIEW)
    await page.screenshot({
      path: process.env.FOLLOW_THROUGH_PREVIEW.replace(".png", "-draft.png"),
    });
  await pause(10000);
  await f.getByRole("checkbox").check();
  await pause(3500);
  if (!footage) {
    preparePhase = "indexing";
    holdNextRequest();
  }
  await f.getByText("Simulate preparation", { exact: true }).click();
  if (!footage) {
    const preparing = f.getByRole("button", { name: "Preparing…" });
    await preparing.waitFor();
    assert.ok(await preparing.isDisabled());
    await f.getByRole("status").filter({ hasText: "Indexing brief…" }).waitFor();
    preparePhase = null;
    release();
  }
  await f.getByRole("status").filter({ hasText: "Preview ready" }).waitFor();
  if (!footage) {
    const prepareAgain = f.getByRole("button", { name: "Prepare again" });
    assert.ok(await prepareAgain.isEnabled());
    await prepareAgain.click();
    await f.getByRole("status").filter({ hasText: "Preview ready" }).waitFor();
    const remove = f.getByRole("button", { name: "Remove question from next brief" });
    assert.equal(await remove.locator("svg").count(), 1);
    assert.equal(await remove.innerText(), "");
    for (const viewWidth of [width, 390]) {
      await page.setViewportSize({ width: viewWidth, height });
      assert.ok(await remove.evaluate(button => {
        const bounds = button.getBoundingClientRect();
        const row = button.parentElement;
        const heading = row.querySelector(".brief-question-heading").getBoundingClientRect();
        const question = row.querySelector("strong").getBoundingClientRect();
        const icon = button.querySelector("svg").getBoundingClientRect();
        const centerY = rect => (rect.top + rect.bottom) / 2;
        const centerX = rect => (rect.left + rect.right) / 2;
        return Math.abs(centerY(bounds) - centerY(heading)) < 0.5 &&
          Math.abs(centerY(bounds) - centerY(icon)) < 0.5 &&
          Math.abs(centerX(bounds) - centerX(icon)) < 0.5 &&
          Math.abs(bounds.right - row.getBoundingClientRect().right) < 0.5 &&
          question.top >= bounds.bottom;
      }), "Trash icon should be centered in its button and align with the question heading.");
    }
    await page.setViewportSize({ width, height });
    await remove.hover();
    assert.equal(await remove.evaluate(button => getComputedStyle(button, "::before").insetInlineEnd), "0px");
    assert.equal(await f.locator("#next .scope b [aria-hidden=true]").textContent(), "✓");
    await remove.click();
    await f.getByRole("button", { name: "Add to next brief", exact: true }).waitFor();
    assert.ok(await f.getByRole("region", { name: "Next meeting" }).getByText("Open questions").isHidden());
    await f.getByRole("button", { name: "Add to next brief", exact: true }).click();
    await f.getByRole("button", { name: "Simulate preparation" }).waitFor();
    assert.ok(await f.getByRole("button", { name: "Simulate preparation" }).isDisabled());
  }
  await pause(6500);
  if (footage && process.env.FOLLOW_THROUGH_LIVE_RECEIPT) {
    const live = new Client({ name: "walkthrough-readback", version: "1" });
    await live.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["dist/server.cjs"],
        env: {
          ...env,
          FOLLOW_THROUGH_MODE: "local",
          FOLLOW_THROUGH_STATE: process.env.FOLLOW_THROUGH_LIVE_RECEIPT,
        },
      }),
    );
    try {
      const r = await live.callTool({
        name: "get_session_report",
        arguments: {},
      });
      assert.equal(r.structuredContent.status, "Staged in ExtraBrain");
      await page.evaluate(async (result) => {
        document.body.firstElementChild.textContent =
          "Local MCP Apps test host · live ExtraBrain readback";
        await window.showLive(result);
      }, r);
      await f.getByRole("status").filter({ hasText: "Prepared" }).waitFor();
      assert.equal(
        await f
          .getByText(
            /Manual check|synthetic call|Staged in ExtraBrain|No assigned tasks/i,
          )
          .count(),
        0,
      );
      assert.equal(await f.getByText("Prepared", { exact: true }).count(), 1);
      if (process.env.FOLLOW_THROUGH_PREVIEW)
        await page.screenshot({ path: process.env.FOLLOW_THROUGH_PREVIEW });
      await pause(20000);
    } finally {
      await live.close();
    }
  } else await pause(19000);
  if (!footage) {
    const desktop = page.frames()[1];
    await desktop.evaluate(() => window.scrollTo(0, 260));
    await desktop.waitForFunction(() => {
      const r = document.querySelector("main > header").getBoundingClientRect();
      return r.left === 0 && r.top === 0 && r.width === document.documentElement.clientWidth && r.height === 48;
    });
    await desktop.evaluate(() => window.scrollTo(0, 0));
    await desktop.waitForFunction(() => document.querySelector("main > header").getBoundingClientRect().height === 78);
  }
  await checkHeaderGeometry();
  await page.setViewportSize({ width: 390, height: 844 });
  async function checkHeaderGeometry() {
    const boxes = await Promise.all(
      ["show-dashboard", "show-history", "show-research", "check"].map(id => f.locator("#" + id).boundingBox()),
    );
    const [first, second] = boxes;
    for (const box of boxes) {
      assert.ok(second.width > first.width + 8);
      assert.ok(Math.abs(box.y - first.y) < 1);
      assert.equal(box.height, first.height);
    }
    const gap = second.x - first.x - first.width;
    for (let i = 2; i < boxes.length; i++)
      assert.ok(Math.abs(boxes[i].x - boxes[i - 1].x - boxes[i - 1].width - gap) < 1);
  }
  await checkHeaderGeometry();
  const metrics = await page.frames()[1].evaluate(() => ({
    content: document.documentElement.scrollWidth,
    viewport: innerWidth,
  }));
  assert.ok(
    metrics.content <= metrics.viewport,
    "Sidebar overflows the mobile viewport.",
  );
  // Match the floating composer in Work. Check the final card through the
  // visible viewport, including the host iframe offset and mobile safe area.
  const frame = page.frames()[1];
  const overlay = await page.evaluateHandle(() => {
    const composer = document.createElement("aside");
    composer.style.cssText =
      "position:fixed;bottom:16px;left:8%;right:8%;height:150px;background:white";
    document.body.append(composer);
    return composer;
  });
  await frame.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  await f.locator("main > header.compact").waitFor();
  await frame.waitForFunction(() => {
    const box = document.querySelector("main > header").getBoundingClientRect();
    return Math.abs(box.left) < 1 && Math.abs(box.right - document.documentElement.clientWidth) < 1 && box.height <= 54;
  });
  const sticky = await f.locator("main > header").evaluate(el => el.getBoundingClientRect().toJSON());
  assert.ok(Math.abs(sticky.top) < 1 && sticky.height <= 54, JSON.stringify(sticky));
  const lastCard = f.locator("#follow-up section:visible").last();
  const box = await lastCard.boundingBox();
  assert.ok(
    box.y + box.height <= (await overlay.boundingBox()).y - 8,
    "Last brief card is obscured by the chat composer.",
  );
  await overlay.evaluate((el) => el.remove());
  holdNextRequest();
  await f.getByRole("button", { name: "Session history", exact: true }).click();
  await f.locator("#history-skeleton").waitFor();
  assert.ok(await f.locator("#check").isDisabled());
  assert.equal(await f.locator("header [data-pending=true]").count(), 0);
  release();
  const search = f.getByRole("searchbox", { name: "Search sessions" });
  await search.fill("Audio transcription");
  assert.equal(await f.getByRole("navigation", { name: "Shared sessions" }).getByRole("button").count(), 1);
  await f.getByRole("button", { name: /Live transcription and capture lab/ }).click();
  await f.getByRole("heading", { name: /Live transcription and capture lab/ }).waitFor();
  await f.getByRole("tab", { name: "Facts" }).click();
  await f
    .getByText(
      "The capture rehearsal has sixteen planned checks: four input cases, three permission cases, six transcript cases and three control cases.",
    )
    .waitFor();
  await page.waitForFunction(
    () =>
      window.historyContext?.content?.[0]?.text.includes(
        "fb0c8192-968f-4c7d-9252-ddda990eb10a",
      ),
    {},
    { timeout: 4500 },
  );
  await f.getByRole("tab", { name: "Materials" }).click();
  await f
    .getByRole("img", { name: "Input selection workshop sheet" })
    .waitFor();
  assert.equal(await f.locator(".materials img").count(), 4);
  await f.getByRole("button", { name: "Enlarge Input selection" }).click();
  await f.getByRole("dialog", { name: /Input selection/ }).waitFor();
  await f.getByRole("button", { name: "Close", exact: true }).press("Escape");
  await f.getByRole("button", { name: "Enlarge Capture test matrix" }).click();
  const chartDialog = f.getByRole("dialog", { name: /Capture test matrix/ });
  const chartBar = chartDialog.locator(".recharts-bar-rectangle path");
  await chartBar.first().waitFor();
  const plot = chartDialog.getByRole("application");
  const plotBox = await plot.boundingBox();
  await plot.tap({ position: { x: Math.round(plotBox.width * 0.625), y: 55 } });
  await chartDialog
    .locator(".chart-tip")
    .getByText("Transcripts", { exact: true })
    .waitFor();
  assert.match(
    await chartDialog.locator(".chart-tip").innerText(),
    /Transcripts[\s\S]*6/,
  );
  await chartDialog.getByRole("button", { name: "Close" }).click();

  {
    await page.setViewportSize({ width: 1250, height: 960 });
    if (process.env.HARBOR_HISTORY_PREVIEW)
      await page.screenshot({
        path: process.env.HARBOR_HISTORY_PREVIEW.replace(
          ".png",
          "-materials.png",
        ),
      });
    await f.getByRole("tab", { name: "Summary" }).click();
    const chart = f.getByRole("figure", { name: "Transcript activity" });
    const interval = chart.getByRole("button", { name: "10–15 min · 23 entries" });
    await interval.hover();
    await chart.getByText("10–15 min · 23 entries").waitFor();
    await interval.click();
    const transcript = f.getByRole("region", { name: "Transcript entries" });
    await transcript.locator("li").first().waitFor();
    assert.equal(await transcript.locator("li").count(), 23);
    assert.ok(
      (await transcript.locator("li time").allTextContents()).every((time) =>
        /^1[0-4]:/.test(time),
      ),
    );
    assert.equal(
      await f
        .getByRole("tab", { name: "Entries" })
        .getAttribute("aria-selected"),
      "true",
    );
    await f.getByRole("tab", { name: "Summary" }).click();
    await interval.press("ArrowRight");
    await chart.getByText(/15–20 min · /).waitFor();
    await page.keyboard.press("Enter");
    await transcript.locator("li").first().waitFor();
    const filter = transcript.getByRole("combobox", {
      name: "Transcript range",
    });
    for (const width of [390, 1250]) {
      await page.setViewportSize({ width, height: 844 });
      const input = await filter.boundingBox();
      const icon = await transcript
        .locator('[data-slot="native-select-icon"]')
        .boundingBox();
      assert.ok(
        Math.abs(icon.y + icon.height / 2 - (input.y + input.height / 2)) < 1,
      );
      assert.ok(input.x + input.width - icon.x - icon.width >= 10);
    }
    await filter.selectOption("all");
    await transcript.locator("li").first().waitFor();
    const more = transcript.getByRole("button", { name: "Load more entries" });
    while (await more.count()) {
      const previous = await transcript.locator("li").count();
      await more.click();
      await transcript.locator("li").nth(previous).waitFor();
    }
    const times = await transcript.locator("li time").allTextContents();
    assert.equal(times.length, 285);
    const seconds = times.map((stamp) =>
      stamp.split(":").reduce((acc, part) => 60 * acc + Number(part), 0),
    );
    assert.deepEqual(
      seconds,
      [...seconds].sort((a, b) => a - b),
    );
    await f.getByRole("tab", { name: "Summary" }).click();
    await f.getByRole("heading", { name: /Live transcription and capture lab/ }).hover();
    if (process.env.HARBOR_HISTORY_PREVIEW) {
      await search.fill("");
      await page.frames()[1].evaluate(() => document.activeElement.blur());
      await f.locator("#library").screenshot({ path: process.env.HARBOR_HISTORY_PREVIEW });
      await search.fill("Audio transcription");
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    assert.ok(
      await page
        .frames()[1]
        .evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    );
    if (process.env.HARBOR_HISTORY_PREVIEW)
      await f.locator("#library").screenshot({
        path: process.env.HARBOR_HISTORY_PREVIEW.replace(".png", "-mobile.png"),
      });
    await f.getByRole("button", { name: "All sessions" }).click();
    assert.ok(await search.isVisible());
    assert.equal(await search.inputValue(), "Audio transcription");
    assert.ok(await f.getByRole("region", { name: "Selected session" }).isHidden());
    await search.fill("");
    assert.equal(await f.getByRole("navigation", { name: "Shared sessions" }).getByRole("button").count(), 3);
  }
  await f.getByRole("button", { name: "Dashboard", exact: true }).click();
  await recent.getByRole("button", { name: /ExtraBrain AI onboarding walkthrough/ }).click();
  await f.getByRole("heading", { name: /ExtraBrain AI onboarding walkthrough/ }).waitFor();
  await f
    .getByRole("link", { name: "ExtraBrain dashboard" })
    .press("Enter");
  await f.getByRole("heading", { name: "Dashboard", exact: true }).waitFor();
  assert.equal(await page.frames()[1].evaluate(() => window.scrollY), 0);
  await graph.getByRole("button", { name: "Dec 9 · 2 decisions" }).click();
  await f.getByRole("button", { name: /Keep the two capture examples side by side/ }).click();
  await f.getByRole("region", { name: "Transcript entries" }).getByText(
    "Keep the two examples side by side in the review notes.", { exact: true },
  ).waitFor();
  assert.equal(await f.getByRole("combobox", { name: "Transcript range" }).inputValue(), "3");
  await f.getByRole("button", { name: "Dashboard", exact: true }).click();
  await f.getByRole("button", { name: /transcript entries/ }).click();
  await f
    .getByRole("region", { name: "Transcript entries" })
    .locator("li")
    .first()
    .waitFor();
  assert.equal(
    await f.getByRole("combobox", { name: "Transcript range" }).inputValue(),
    "all",
  );
  await f.getByRole("button", { name: "Dashboard", exact: true }).click();
  const result = await client.callTool({
    name: "get_next_meeting_brief",
    arguments: {},
  });
  const simulateResearch = (researchCard, researchPending = false) => {
    researchMeta = { researchAvailable: true, researchEnabled: true, researchPending, researchCard };
    return page.evaluate((r) => window.showLive(r), {
      ...result,
      _meta: { ...result._meta, ...researchMeta },
    });
  };
  await simulateResearch(null);
  assert.ok(await f.locator("#meeting-research").isHidden());
  await f.locator("#next").getByRole("button", { name: "Research enabled" }).click();
  await f.getByText("Waiting for the question in the prepared session").waitFor();
  await simulateResearch(null, true);
  const panel = f.getByRole("region", { name: "Meeting research" });
  await panel.getByText("Research in progress").waitFor();
  const card = {
    question: "Which features are approved?",
    answer: "Session review and follow-up preparation are approved.",
    checkedAt: "2026-12-10T22:00:00.000Z",
    sources: [{ label: "IANA · Example Domains", url: "https://www.iana.org/help/example-domains" }],
    location: "live",
  };
  await simulateResearch(card);
  await panel.getByText("Available during the live session").waitFor();
  await panel.getByRole("heading", { name: card.question }).waitFor();
  assert.equal(await panel.getByRole("link", { name: card.sources[0].label }).getAttribute("href"), card.sources[0].url);
  researchMeta = { ...researchMeta, researchCard: { ...card, location: "recap" } };
  await f.getByRole("button", { name: "Refresh research" }).click();
  await panel.getByText("Saved to the meeting recap").waitFor();
  assert.equal(await panel.locator("time").getAttribute("datetime"), card.checkedAt);
  if (!footage) {
    await page.evaluate((r) => window.showLive(r), {
      ...result,
      _meta: { ...result._meta, ...researchMeta, calendar: { past: {}, upcoming: [] } },
    });
    const form = panel.locator("#shared-research-form");
    const session = form.getByRole("combobox", { name: "Session", exact: true });
    const question = form.getByRole("textbox", { name: "Question", exact: true });
    const sources = form.getByRole("textbox", { name: "Sources", exact: true });
    const submit = form.getByRole("button", { name: "Create research request" });
    await session.waitFor();
    for (const [viewWidth, colorScheme] of [[width, "light"], [390, "dark"]]) {
      await page.setViewportSize({ width: viewWidth, height });
      await page.emulateMedia({ colorScheme });
      const boxes = await Promise.all([session, question, sources, submit].map((control) => control.boundingBox()));
      assert.ok(boxes.every((box) => Math.abs(box.x - boxes[0].x) < 1));
      assert.ok(boxes.slice(0, 3).every((box) => Math.abs(box.width - boxes[0].width) < 1));
      assert.equal(boxes[0].height, boxes[1].height);
      const iconInset = await session.evaluate((select) => {
        const icon = select.parentElement.querySelector('[data-slot="native-select-icon"]').getBoundingClientRect();
        const bounds = select.getBoundingClientRect();
        return { right: bounds.right - icon.right, middle: 2 * (icon.y - bounds.y) + icon.height - bounds.height };
      });
      assert.ok(iconInset.right >= 10 && Math.abs(iconInset.middle) < 1);
    }
    await session.selectOption(result._meta.sessions[1].id);
    await question.fill("Which sources support this decision?");
    await sources.fill("invalid-url");
    await submit.click();
    assert.equal(await sources.getAttribute("aria-invalid"), "true");
    assert.equal(sharedResearchRequest, undefined);
    await sources.fill("https://www.iana.org/help/example-domains");
    await submit.click();
    await form.getByRole("button", { name: "Copy Dot setup" }).waitFor();
    assert.equal(sharedResearchRequest.sessionId, result._meta.sessions[1].id);
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: "light" });
  }
  await f.getByRole("button", { name: "Dashboard", exact: true }).click();
  await f.locator("#next").getByRole("button", { name: "View research" }).waitFor();
  if (!footage) {
    const guide = f.getByRole("dialog", { name: "Quick start" });
    assert.ok(await guide.isHidden());
    const setup = await client.callTool({ name: "open_quick_start", arguments: {} });
    await page.evaluate((result) => window.showLive(result), setup);
    await guide.waitFor();
    await guide.getByRole("button", { name: "Close quick start" }).press("Escape");
    await guide.waitFor({ state: "hidden" });
    assert.equal(await f.getByRole("button", { name: "Quick start", exact: true }).count(), 0);
    await page.evaluate((result) => window.showLive(result), setup);
    const rows = result._meta.sessions;
    for (const [width, colorScheme] of [[390, "dark"], [1250, "light"]]) {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme });
      await guide.getByRole("heading", { name: rows[0].title, exact: true }).waitFor();
      const bounds = await guide.boundingBox();
      assert.ok(bounds.width <= width - 32 && bounds.height < 430);
      await guide.getByRole("button", { name: "Next session" }).click();
      await guide.getByText(rows[1].facts[0].text, { exact: true }).waitFor();
      await guide.getByRole("button", { name: "Previous session" }).click();
    }
    await guide.getByRole("button", { name: "Next session" }).click();
    await guide.getByRole("button", { name: "Open session" }).click();
    await f.getByRole("heading", { name: rows[1].title, exact: true }).waitFor();
    await f.getByRole("tab", { name: "Entries" }).waitFor();
    await page.evaluate((result) => window.showLive(result), setup);
    await guide.getByRole("button", { name: "Dashboard", exact: true }).click();
    assert.ok(await recent.isVisible());
  }
  if (!footage) {
    const game = f.getByRole("region", { name: "Explore ExtraBrain with Cosmo" });
    const score = game.locator("output");
    const selectGoal = async (title, action) => {
      await game.getByRole("button", { name: title, exact: true }).click();
      await game.getByRole("button", { name: action, exact: true }).click();
    };
    const first = game.getByRole("button", { name: "Find a meeting", exact: true });
    await first.focus();
    await first.press("Tab");
    await page.keyboard.press("Shift+Tab");
    assert.ok(await first.getByRole("tooltip").isVisible());
    await first.press("Escape");
    assert.ok(await first.getByRole("tooltip").isHidden());
    assert.equal(await score.textContent(), "0 / 5");
    const track = game.locator(".cosmo-track");
    const trackBefore = (await track.boundingBox()).y;
    await first.click();
    assert.ok(Math.abs((await track.boundingBox()).y - trackBefore) < 1);
    for (const viewWidth of [390, width]) {
      await page.setViewportSize({width: viewWidth, height});
      const { centered, aligned } = await game.locator(".cosmo-close").evaluate(el => {
        const box = el.getBoundingClientRect(), icon = el.firstElementChild.getBoundingClientRect();
        const action = el.previousElementSibling.getBoundingClientRect();
        return {
          centered: Math.abs(icon.left + icon.width / 2 - box.left - box.width / 2) < 1 &&
            Math.abs(icon.top + icon.height / 2 - box.top - box.height / 2) < 1,
          aligned: box.height === action.height && Math.abs(box.top - action.top) < 1,
        };
      });
      assert.ok(centered && aligned, "The guide actions and close icon should share a centerline.");
    }
    await first.click();
    assert.equal(await first.getAttribute("aria-expanded"), "false");
    assert.ok(await game.locator(".cosmo-mission").isHidden());
    await selectGoal("Find a meeting", "Choose meeting");
    await f.getByRole("dialog", { name: "Quick start" }).getByRole("button", { name: "Open session" }).click();
    await game.getByText("Dot collected · Find a meeting").waitFor();
    const guidedTitle = f.locator(".session-document-heading h2[data-guide-target]");
    await guidedTitle.waitFor();
    assert.ok(await guidedTitle.evaluate(heading => {
      const label = heading.querySelector(".guide-text");
      return getComputedStyle(heading, "::before").content === "none" &&
        getComputedStyle(label).backgroundColor !== "rgba(0, 0, 0, 0)" &&
        label.getBoundingClientRect().width < heading.getBoundingClientRect().width;
    }));
    await selectGoal("Jump through time", "Find an interval");
    const activity = f.getByRole("figure", { name: "Transcript activity" });
    await f.locator(".activity[data-guide-target]").waitFor();
    await activity.getByRole("button").first().press("ArrowRight");
    await page.keyboard.press("Enter");
    await game.getByText("Dot collected · Jump through time").waitFor();
    await selectGoal("Find a fact", "Explore meeting");
    const guidedFact = f.locator('[data-guide="facts"][data-guide-target]');
    await guidedFact.waitFor();
    const focusStyle = () => guidedFact.evaluate(el => {
      const style = getComputedStyle(el), line = getComputedStyle(el, "::before");
      return [style.outlineStyle, style.boxShadow, line.height, line.animationName];
    });
    assert.deepEqual(await focusStyle(), ["none", "none", "3px", "guide-underline"]);
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.deepEqual(await focusStyle(), ["none", "none", "3px", "none"]);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await f.getByRole("tab", { name: "Facts", exact: true }).click();
    await game.getByText("Dot collected · Find a fact").waitFor();
    const tabMarks = await f.getByRole("tab", { name: "Facts", exact: true }).evaluate(el => ({
      border: getComputedStyle(el).borderBottomWidth,
      secondLine: getComputedStyle(el, "::after").display,
      scale: getComputedStyle(el, "::before").transform,
      animated: el.getAnimations({ subtree: true }).flatMap(a => a.effect.getKeyframes()).some(k => k.boxShadow && k.backgroundColor),
    }));
    assert.deepEqual(tabMarks, { border: "0px", secondLine: "none", scale: "none", animated: true });
    await game.getByRole("button", { name: "Explore meeting", exact: true }).click();
    await guidedFact.waitFor();
    await guidedFact.click();
    assert.equal(await score.textContent(), "3 / 5");
    await selectGoal("Inspect a screen share", "Browse materials");
    await f.getByRole("button", { name: /^Enlarge / }).first().click();
    await f.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    await game.getByText("Dot collected · Inspect a screen share").waitFor();
    await selectGoal("Trace a decision", "Find evidence");
    const source = f.locator("#recap summary[data-guide-target]");
    await source.waitFor();
    assert.ok(await source.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      return el === document.activeElement && bounds.top > 45 && bounds.bottom < innerHeight;
    }));
    await source.click();
    await game.getByText("Dot collected · Trace a decision").waitFor();
    assert.equal(await score.textContent(), "5 / 5");
    await game.getByRole("button", { name: "Find evidence", exact: true }).click();
    await source.waitFor();
    assert.equal(await score.textContent(), "5 / 5");
    const replay = game.getByRole("button", { name: "Restart Cosmo guide" });
    await replay.click();
    assert.equal(await score.textContent(), "0 / 5");
    assert.ok(await replay.isHidden());

    const sessions = result._meta.sessions;
    const newSession = { ...sessions[0], id: "new-session-for-badge", title: "New fixture session" };
    await page.evaluate(payload => window.showLive(payload), {
      ...result,
      _meta: { ...result._meta, sessions: [newSession, ...sessions] },
    });
    const badge = f.locator("#history-new");
    await badge.waitFor();
    assert.equal(await badge.textContent(), "1");
    await f.getByRole("button", { name: "Session history", exact: true }).click();
    await badge.waitFor({ state: "hidden" });

    await mountApp();
    await f.getByRole("heading", { name: "Meeting outcomes", exact: true }).waitFor();
    await f.locator("#dashboard-overview[aria-busy=false]").waitFor();
    assert.ok(await f.getByRole("dialog", { name: "Quick start" }).isHidden());
  }
  await context.close();
  console.log(
    "Sidebar actions verified.",
    footage ? await page.video().path() : "",
  );
} finally {
  await browser.close();
  await client.close();
}
