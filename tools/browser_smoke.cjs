const {chromium} = require("../build/browser-test/node_modules/playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

(async () => {
  const out = path.resolve("build/visual-review/companion");
  fs.mkdirSync(out, {recursive:true});
  const browser = await chromium.launch({channel:"chrome", headless:true});
  try {
    const context = await browser.newContext({viewport:{width:390,height:844}, isMobile:true, hasTouch:true, deviceScaleFactor:1, serviceWorkers:"block"});
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    await page.route("https://ntfy.sh/**", route => route.fulfill({status:200, contentType:"application/json", body:'{"id":"fixture"}'}));
    await page.route("https://**/*", route => {
      if (new URL(route.request().url()).hostname === "ntfy.sh") return route.fallback();
      return route.abort();
    });
    const screenshot = name => page.screenshot({path:path.join(out, name + ".png"), fullPage:true});
    async function layout() {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Horizontal overflow");
    }
    async function tab(name) {
      await page.locator("button[data-pg=" + name + "]").click();
      await page.locator("#pg-" + name).waitFor({state:"visible"});
      await layout();
    }
    await page.goto("http://127.0.0.1:8765/");
    await page.waitForFunction(() => document.querySelector("#mirror").getContext("2d").getImageData(200,150,1,1).data[3] > 0);
    await layout();
    await screenshot("mobile-now");

    await tab("notes");
    const message = "A sunrise, a little coffee, and you. ❤️\nI’m grateful for you.";
    await page.locator("#noteText").fill(message);
    await page.locator("#noteFrom").fill("Daniel");
    await page.waitForFunction(() => document.querySelector("#notePreviewStatus").textContent.includes("Exact"));
    await screenshot("mobile-note-preview");
    await page.locator("#btnSendNote").click();
    await page.locator("#noteHistory img").waitFor();
    assert.match(await page.locator("#noteHistory").textContent(), /I’m grateful for you/);
    await page.reload();
    await tab("notes");
    await page.locator("#noteHistory img").waitFor();
    await screenshot("mobile-note-history");
    const tooLong = "A long note ".repeat(40);
    await page.locator("#noteText").fill(tooLong);
    assert.equal(await page.locator("#noteText").inputValue(), tooLong);
    await page.waitForFunction(() => document.querySelector("#btnSendNote").disabled);
    assert.match(await page.locator("#notePreviewStatus").textContent(), /Shorten/);
    await page.locator("#noteText").fill("unsupported 🧑‍🚀");
    await page.waitForFunction(() => document.querySelector("#notePreviewStatus").textContent.includes("cannot print"));
    await page.locator("#noteText").clear();
    await tab("verses");
    await screenshot("mobile-verses");
    await tab("gallery");
    await page.locator("#bgGrid button").first().waitFor();
    await page.waitForTimeout(3800);
    await screenshot("mobile-scenes");
    await tab("settings");
    await page.locator("#otaStatus").waitFor();
    await screenshot("mobile-settings");

    await page.route("**/api/status", async route => {
      const original = await route.fetch();
      const status = await original.json();
      status.mode = "spotify";
      status.track = {id:"fixture",title:"Morning Light", artist:"The Meadow Sessions",
        album:"Field Notes", device:"Living Room", device_active:true, playing:true,
        progress:68000,duration:229000};
      status.lyrics.state = "ready";
      await route.fulfill({json:status});
    });
    await page.route("**/api/screen", route => route.fulfill({
      status:200,contentType:"application/octet-stream",
      body:fs.readFileSync("build/visual-review/packed/spotify.bin")
    }));
    await page.reload();
    await tab("now");
    await page.getByText("Morning Light",{exact:true}).waitFor();
    await screenshot("mobile-spotify");
    await page.setViewportSize({width:1280,height:1000});
    await layout();
    await screenshot("desktop-spotify");
    await page.setViewportSize({width:390,height:844});
    await page.goto("http://127.0.0.1:8765/send-note.html?token=frame-note-0000-0000-0000-0000");
    await layout();
    await page.locator("#text").fill("Good morning, love. 🌸");
    await page.waitForFunction(() => document.querySelector("#previewStatus").textContent.includes("Exact"));
    await screenshot("remote-note-preview");
    await page.locator("#send").click();
    await page.getByText("Relay accepted the note. Display on the frame is unconfirmed.",{exact:true}).waitFor();
    await page.locator("#noteHistory img").waitFor();
    await screenshot("remote-note-sent");
    assert.deepEqual(errors, []);
    console.log("Mobile and desktop layout, local preview/history/validation, Spotify fixture, and remote relay mock passed.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
