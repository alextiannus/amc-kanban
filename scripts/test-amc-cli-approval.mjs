import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    const stubs = {
      "@/lib/auth-v2": "export const authenticateRequest = r => globalThis.testPrincipal(r);",
      "@/lib/video-assistant/runtime": "export const videoAssistant = globalThis.testVideoAssistant;",
    };
    if (specifier in stubs) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
    if (specifier === "@/lib/video-assistant/cli-approval") {
      return next(new URL("../src/lib/video-assistant/cli-approval.ts", import.meta.url).href, context);
    }
    return next(specifier, context);
  },
});
const user = { userId: "owner", authVersion: 4, source: "api_key" };
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const keys = publicKey.export({ type: "spki", format: "pem" });
const now = Math.floor(Date.now() / 1000);
const claims = {
  iss: "amc-generation-approval-v1", aud: "amc-video-generation", sub: "owner",
  authVersion: 4, approvalId: "one", brandId: "b", projectId: "p",
  revision: "rev-1", inputHash: "hash-1", quoteId: "quote-1", credits: 300,
  supplierEstimate: null, currency: "USD", allowUnknown: true, iat: now - 3, exp: now + 30,
};
const preview = {
  id: "one", kind: "generation",
  project: { projectId: "p", brandId: "b", revision: "rev-1" },
  estimate: { id: "quote-1", inputHash: "hash-1", amcCredit: { amount: 300, unit: "AMC Credit" },
              estimatedAmount: null, currency: "USD", providerEstimateUnavailable: true },
};
globalThis.testPrincipal = r => r.headers.get("authorization") ? user : null;
let calls = 0;
globalThis.testVideoAssistant = {
  async preview() { return preview; },
  async confirm(actor, id, unknown, requiredKind) {
    assert.deepEqual(actor, { userId: "owner", authVersion: 4 });
    assert.deepEqual([id, unknown, requiredKind], ["one", true, "generation"]);
    calls++;
    return { state: "submitted" };
  },
};
const { POST } = await import("../src/app/api/video-assistant/confirm/[id]/cli/route.ts");
function token(c, key = privateKey) {
  const s = Buffer.from(JSON.stringify(c)).toString("base64url");
  return s + "." + sign(null, Buffer.from(s), key).toString("base64url");
}
function post(body, auth = true, id = "one") {
  return POST(new Request("https://example.test/", {
    method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: "Bearer fixture" } : {}) },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });
}
assert.equal((await post({ receipt: token(claims) })).status, 503);
process.env.AMC_CLI_GENERATION_APPROVAL_PUBLIC_KEY = keys;
process.env.AMC_CLI_GENERATION_APPROVAL_USER_ID = "owner";
assert.equal((await post({ receipt: token(claims) }, false)).status, 401);
assert.equal((await post({ receipt: "x".repeat(7000) })).status, 413);
assert.equal((await post({ receipt: token(claims), confirmed: true })).status, 400);
assert.equal((await post({ receipt: token(claims, generateKeyPairSync("ed25519").privateKey) })).status, 403);
for (const changed of [
  { sub: "other" }, { authVersion: 3 }, { approvalId: "other" },
  { aud: "publication" }, { iat: now - 301 }, { iat: now - 30, exp: now - 1 },
  { allowUnknown: false },
]) assert.equal((await post({ receipt: token({ ...claims, ...changed }) })).status, 403);
for (const changed of [
  { brandId: "different" }, { projectId: "different" }, { revision: "rev-2" }, { credits: 299 },
  { inputHash: "different" }, { quoteId: "different" }, { supplierEstimate: 0, allowUnknown: false },
]) assert.equal((await post({ receipt: token({ ...claims, ...changed }) })).status, 409);
assert.equal(calls, 0);
const result = await post({ receipt: token(claims) });
assert.equal(result.status, 200);
assert.equal((await result.json()).state, "submitted");
assert.equal(calls, 1);
console.log("PASS real CLI route with independently signed fixture and invalid authorization/scope cases");
