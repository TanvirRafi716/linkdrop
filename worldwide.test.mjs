import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const a = await browser.newPage(),
    b = await browser.newPage();
  for (const p of [a, b]) {
    if (process.env.RELAY_ONLY)
      await p.addInitScript(() => {
        const RTC = RTCPeerConnection;
        window.RTCPeerConnection = class extends RTC {
          constructor(config) {
            super({ ...config, iceTransportPolicy: "relay" });
            this.addEventListener("icecandidate", (e) => {
              if (e.candidate) console.warn("ICE type: " + e.candidate.type);
            });
          }
        };
      });
    p.setDefaultTimeout(20000);
    p.on("pageerror", console.error);
    p.on("console", (m) => {
      if (["error", "warning"].includes(m.type()))
        console.log(m.text().slice(0, 150));
    });
  }
  const click = (p, name) =>
    p.getByRole("button", { name, exact: true }).click();
  const app = await readFile("dist/index.html");
  for (const p of [a, b])
    await p.route("https://linkdrop.test/**", (r) =>
      r.fulfill({ body: app, contentType: "text/html" }),
    );
  const url=process.argv[2]||'https://linkdrop.test/';
  if(process.argv.includes('--drop'))await a.addInitScript(()=>{
    const Native=WebSocket;
    window.WebSocket=class extends Native{constructor(...args){super(...args);window.testSocket=this}};
  });
  await a.goto(url);
  assert.equal(
    await a.getByText("Worldwide", { exact: true }).count(),
    1,
    "Worldwide switch",
  );
  await click(a, "Worldwide");
  await click(a, "Pair device");
  const code = await a.locator("output").innerText();
  if(process.argv.includes('--drop')){
    await a.evaluate(()=>window.testSocket.close());
    await a.locator('output').waitFor({state:'hidden',timeout:5000});
    assert.equal(await a.locator('output').innerText({timeout:8000}),code);
  }
  if(process.argv.includes('--early')){
    await click(a,'Close');
  }
  if(process.argv.includes('--manual')){
    await b.goto(url);
    await click(b,'Worldwide');
    await click(b,'Enter code');
    await b.locator('input:visible').fill(code);
  } else await b.goto(url+"#world/" + code);
  assert.equal(await b.locator("input:visible").inputValue(), code);
  await click(b, "Connect");
  await Promise.race([click(a,'Allow'),b.locator('aside[role=status]').waitFor().then(async()=>{throw Error(await b.locator('aside').innerText())})]);
  const data = Buffer.alloc(1500000, 87);
  await b
    .locator("#files")
    .setInputFiles({
      name: "world.bin",
      mimeType: "application/octet-stream",
      buffer: data,
    });
  await click(a, "Accept");
  const dl = a.waitForEvent("download");
  await click(a, "Download");
  assert.deepEqual(await readFile(await (await dl).path()), data);
  await click(a, "Send text");
  await a.locator("textarea").fill("worldwide reply");
  await click(a, "Send");
  await b.getByText("worldwide reply").waitFor();
  await click(b, "Disconnect");
  await a.getByText("Pair device", { exact: true }).waitFor();
  console.log("PASS worldwide pairing, file bytes, reverse text, disconnect");
} finally {
  await browser.close();
}
