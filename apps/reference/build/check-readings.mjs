// Optional local proof against the production bundle, using the same Chrome as preview-verify.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { preview } from "vite";

const policy = readFileSync("dist/_headers", "utf8").match(/Content-Security-Policy: (.+)/)[1];
const site = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 0, headers: { "Content-Security-Policy": policy } },
});
const url = site.resolvedUrls.local[0] + "patterns/readings";
const output = process.env.SCREENSHOTS;
const row = ".sc-reading-row";
const dialog = '[role="dialog"]';
const filter = 'input[type="search"]';
const range = 'input[type="range"]';

async function journey(browser, width, mode) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.setDefaultTimeout(15000);
  await page.setViewport({ width, height: width < 500 ? 844 : 900 });
  await page.emulateMediaFeatures([
    { name: "prefers-color-scheme", value: mode },
    { name: "prefers-reduced-motion", value: "reduce" },
  ]);
  const capture = async (name) => {
    if (output)
      await page.screenshot({ path: join(output, mode + "-" + width + "-" + name + ".png") });
  };
  const contains = (selector, text) =>
    page.waitForFunction(
      (s, t) => document.querySelector(s)?.textContent.includes(t),
      {},
      selector,
      text,
    );
  const press = (key) => page.keyboard.press(key);
  const focused = (selector) =>
    page.waitForFunction((s) => document.activeElement?.matches(s), {}, selector);
  const select = async (selector) => {
    await page.focus(selector);
    await press("Enter");
  };
  try {
    await page.goto(url);
    await page.waitForSelector(row);
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.mode), mode);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await capture("list");
    const mark = ".reference-mark";
    if (width >= 700) {
      const colours = () =>
        page.$eval(mark, (el) => [el, el.firstElementChild].map((n) => getComputedStyle(n).color));
      const before = await colours();
      assert.notEqual(before[0], before[1]);
      await page.hover(mark);
      assert.deepEqual(await colours(), before);
    }
    assert.equal(
      await page.$eval(
        row + '[aria-current="true"]',
        (el) => getComputedStyle(el).borderInlineStartWidth,
      ),
      "3px",
    );
    for (const preset of ["kumo", "secretcity"]) {
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, preset);
      await page.click(range);
      await contains(".sc-reading-list h2", "09:15");
      await press("Home");
      await contains(".sc-reading-list h2", "09:00");
      assert.equal(await page.$eval(range, (el) => getComputedStyle(el).position), "absolute");
      assert.notEqual(await page.$eval(range, (el) => getComputedStyle(el).outlineStyle), "none");
      await select(".sc-reading-summary button:nth-of-type(2)");
      await contains(".sc-reading-list h2", "09:19");
    }
    await page.focus(range);
    await press("ArrowLeft");
    await contains(".sc-reading-list h2", "09:18");
    await select(".sc-reading-plot summary");
    await select(".sc-reading-plot li:nth-child(20) button");
    await contains(".sc-reading-list h2", "09:19");
    await select(".sc-reading-plot summary");
    await page.keyboard.down("Control");
    await press("k");
    await page.keyboard.up("Control");
    await focused(filter);
    await page.keyboard.type("Service B");
    await page.waitForFunction(() => document.querySelectorAll(".sc-reading-row").length === 1);
    await select(row);
    await contains(dialog, "Service B");
    await contains(dialog, "09:19");
    await page.waitForFunction(() => document.activeElement?.closest('[role="dialog"]'));
    const link = page.url();
    const value = await page.$eval(row + " [data-standard-form]", (el) => el.textContent);
    await contains(dialog, value);
    await contains(".sc-reading-plot h2", "Service B");
    if (width < 500)
      assert.ok((await page.$eval(dialog, (el) => el.getBoundingClientRect().width)) >= width - 2);
    await focused(dialog);
    assert.equal(await page.$eval(dialog, (el) => getComputedStyle(el).transitionDuration), "0s");
    assert.equal(await page.$eval(dialog, (el) => getComputedStyle(el).opacity), "1");
    await capture("detail");
    await press("Escape");
    await focused(row);
    assert.equal(await page.$eval(filter, (el) => el.value), "Service B");
    await select(".sc-reading-summary button");
    await contains(row, "Failed");
    await select(row);
    await contains(dialog, "Collection failed");
    await contains(dialog, "09:26");
    await focused(dialog);
    assert.equal(await page.$eval(dialog, (el) => getComputedStyle(el).opacity), "1");
    await capture("failure");
    await select('::-p-aria(Show last complete minute[role="button"])');
    await focused(row);
    await contains(".sc-reading-list h2", "09:25");
    await contains(row, "Normal");
    await page.focus(filter);
    await page.keyboard.type("zzz");
    await contains(".sc-reading-list", "No matching readings");
    await select('::-p-aria(Clear filters[role="button"])');
    await focused(filter);
    await page.goto(link);
    await contains(dialog, "Service B");
    await contains(dialog, "09:19");
    await focused(dialog);
    await press("Escape");
    await focused(row + '[aria-current="true"]');
    assert.deepEqual(errors, []);
    console.log(mode, width, "passed");
  } catch (error) {
    console.error(
      mode,
      width,
      page.url(),
      errors,
      await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 145)),
    );
    await capture("error");
    throw error;
  } finally {
    await page.close();
  }
}

try {
  const browser = await puppeteer.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
  );
  try {
    for (const mode of ["light", "dark"])
      for (const width of [1280, 390, 320]) await journey(browser, width, mode);
  } finally {
    await browser.close();
  }
} finally {
  await site.close();
}
