import assert from "node:assert/strict";
import relay from "./netlify/functions/relay.mjs";
const request = (key) =>
  new Request("https://example.com/.netlify/functions/relay", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
  });
const key = "private-test-access-1234";
process.env.RELAY_ACCESS = key;
process.env.TURN_KEY_ID = "test";
process.env.TURN_KEY_API_TOKEN = "test-only";
assert.equal((await relay(request("incorrect"))).status, 403);
delete process.env.TURN_KEY_API_TOKEN;
assert.equal((await relay(request(key))).status, 503);
console.log("PASS relay access checks");
