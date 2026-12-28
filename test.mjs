import { chromium } from "playwright";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const url = "http://localhost:4173/";
  const a = await browser.newPage({ viewport: { width: 1366, height: 850 } }),
    b = await browser.newPage({ viewport: { width: 390, height: 844 } });
  for (const p of [a, b]) {
    p.setDefaultTimeout(8000);
    p.on("pageerror", console.error);
    await p.goto(url);
  }
  const click = (p, name) =>
    p.getByRole("button", { name, exact: true }).click();
  await a.screenshot({ path: "desktop.png" });
  await b.screenshot({ path: "mobile.png" });
  await click(a, "Pair device");
  const code = await a.locator("output").innerText();
  await click(b, "Enter code");
  await b.locator("input:visible").fill(code);
  await click(b, "Connect");
  await click(a, "Allow");
  const data = Buffer.alloc(4000000, 123);
  await a.locator("#files").setInputFiles([
    { name: "sample.bin", mimeType: "application/octet-stream", buffer: data },
    { name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) },
  ]);
  for (const expected of [data, Buffer.alloc(0)]) {
    await click(b, "Accept");
    const download = b.waitForEvent("download");
    await b
      .getByRole("button", { name: "Download" })
      .nth(expected.length ? 0 : 1)
      .waitFor();
    await b.getByRole("button", { name: "Download" }).first().click();
    assert.deepEqual(await readFile(await (await download).path()), expected);
  }
  await click(b, "Send text");
  await b.locator("textarea").fill("Hello back");
  await click(b, "Send");
  await a.getByText("Hello back").waitFor();
  await click(a, "Disconnect");
  await b.getByText("Pair device", { exact: true }).first().waitFor();
  assert(
    await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  console.log("PASS pairing, files, reverse text, disconnect, mobile");
  await click(a, "Pair device");
  const src = await a.locator("dialog img").getAttribute("src");
  const png = PNG.sync.read(Buffer.from(src.split(",")[1], "base64"));
  const link = jsQR(png.data, png.width, png.height).data;
  await b.goto(link);
  await click(a, "Allow");
  await b.locator("#files").waitFor({ state: "attached" });
  await a.evaluate(() => {
    window.showSaveFilePicker = async () =>
      (await navigator.storage.getDirectory()).getFileHandle("test.bin", {
        create: true,
      });
  });
  await b.evaluate(() => {
    const dt = new DataTransfer(),
      block = new Uint8Array(1048576).fill(74);
    dt.items.add(new File(Array(300).fill(block), "big.bin"));
    const input = document.querySelector("#files");
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click(a, "Save to disk");
  await click(b, "Pause");
  await click(b, "Resume");
  await a.getByText("Received 300 MB").waitFor({ timeout: 120000 });
  assert(
    await a.evaluate(async () => {
      const file = await (
        await (await navigator.storage.getDirectory()).getFileHandle("test.bin")
      ).getFile();
      for await (const block of file.stream())
        if (block.some((n) => n !== 74)) return false;
      return file.size === 300 * 1048576;
    }),
  );
  console.log("PASS QR LAN pairing, pause/resume and 300 MiB disk streaming");
  assert.equal(
    await b.locator("h1").evaluate((e) => getComputedStyle(e).color),
    "rgb(248, 248, 255)",
  );
} finally {
  await browser.close();
}
