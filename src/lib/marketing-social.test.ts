import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MARKETING_SOCIAL_CODES, marketingSocialCallbackUrl, socialCallbackUrl } from "./social-connect";

describe("Card page social connect", () => {
  it("offers Instagram, TikTok and YouTube only", () => {
    assert.deepEqual([...MARKETING_SOCIAL_CODES], ["instagram", "tiktok", "youtube"]);
  });
  it("uses its own callback, never the creator one", () => {
    assert.equal(marketingSocialCallbackUrl("instagram", "https://influrios.com"), "https://influrios.com/api/marketing-social/callback");
    assert.equal(marketingSocialCallbackUrl("youtube", "https://influrios.com"), "https://influrios.com/api/marketing-social/callback");
    assert.equal(marketingSocialCallbackUrl("tiktok", "https://influrios.com"), "https://influrios.com/api/marketing-social/callback/");
    assert.notEqual(marketingSocialCallbackUrl("instagram", "https://influrios.com"), socialCallbackUrl("https://influrios.com"));
  });
  it("never stores an access token and writes no creator rows", () => {
    const lib = readFileSync("src/lib/social-connect.ts", "utf8");
    const marketing = lib.slice(lib.indexOf("export const MARKETING_SOCIAL_CODES"));
    assert.doesNotMatch(marketing, /encryptSecret|tokenCipher|socialConnection\.|socialAccount\.|creator\./);
    const route = readFileSync("src/app/api/marketing-social/callback/route.ts", "utf8");
    assert.doesNotMatch(route, /accessToken|tokenCipher/);
  });
  it("uses each attempt once, from the same browser, within the OAuth window", () => {
    const route = readFileSync("src/app/api/marketing-social/callback/route.ts", "utf8");
    assert.match(route, /marketingSocialAttempt\.deleteMany\(\{ where: \{ id: attempt\.id \} \}\)/);
    assert.match(route, /attempt\.guestKeyHash !== \(await guestKeyHash\(\)\)/);
    assert.match(route, /OAUTH_ATTEMPT_TTL_MS/);
    assert.match(route, /!settings\.socialConnectEnabled/);
  });
  it("is behind its own switch, off by default", () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    assert.match(schema, /socialConnectEnabled Boolean @default\(false\)/);
    const page = (readFileSync("src/app/get-your-card/page.tsx", "utf8") + readFileSync("src/app/get-your-card/view.tsx", "utf8"));
    assert.match(page, /settings\.socialConnectEnabled \? await marketingSocialNetworks\(\)/);
  });
  it("binds the network into the Connect action, because React renames a formAction button", () => {
    const page = (readFileSync("src/app/get-your-card/page.tsx", "utf8") + readFileSync("src/app/get-your-card/view.tsx", "utf8"));
    assert.match(page, /formAction=\{actionConnectSocial\.bind\(null, network\.code\)\}/);
    assert.doesNotMatch(page, /name="network"/);
    const actions = readFileSync("src/app/get-your-card/actions.ts", "utf8");
    assert.match(actions, /export async function actionConnectSocial\(network: string, formData: FormData\)/);
  });
});
