import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { marketplaceProviderLabel } from "./marketplace-ledger";
import { decryptSecret, encryptSecret, resetProviderSecretKeyCacheForTests } from "./provider-secrets";
import {
  aiEndpointAllowed,
  aiRouteProblem,
  isImageModel,
  assessGateway,
  buildGatewayRemovalBlockers,
  countryDisplayName,
  routeAiFunction,
  signingCanQueue,
} from "./providers";

describe("provider secrets", () => {
  it("round-trips a gateway secret without storing plaintext", () => {
    resetProviderSecretKeyCacheForTests();
    const cipher = encryptSecret("flw_secret_test");
    assert.equal(cipher.includes("flw_secret_test"), false);
    assert.equal(decryptSecret(cipher), "flw_secret_test");
    assert.equal(decryptSecret("nope"), null);
  });
});

describe("payment country routes", () => {
  it("marks a configured gateway ready when enabled with a secret — assignment is admin-only", () => {
    const nigeria = assessGateway({
      countryCode: "ng",
      providerCode: "flutterwave",
      providerName: "Flutterwave",
      routeActive: true,
      providerEnabled: true,
      hasSecret: true,
    });
    const us = assessGateway({
      countryCode: "US",
      providerCode: "stripe",
      providerName: "Stripe",
      routeActive: true,
      providerEnabled: true,
      hasSecret: true,
    });
    assert.equal(nigeria.ready, true);
    assert.equal(nigeria.providerCode, "flutterwave");
    assert.equal(us.providerCode, "stripe");
    const catalog = readFileSync("src/lib/providers.ts", "utf8");
    assert.equal(catalog.includes('gateway: "flutterwave"'), false);
    assert.equal(catalog.includes("GATEWAY_SHELLS"), false);
  });

  it("does not call a disabled or keyless gateway ready", () => {
    assert.equal(
      assessGateway({ countryCode: "NG", providerCode: "flutterwave", routeActive: true, providerEnabled: false, hasSecret: true }).reason,
      "disabled",
    );
    assert.equal(
      assessGateway({ countryCode: "NG", providerCode: "flutterwave", routeActive: true, providerEnabled: true, hasSecret: false }).reason,
      "missing_secret",
    );
    assert.equal(assessGateway({ countryCode: "JP" }).reason, "no_route");
  });

  it("names Nigeria from the starter route list when no country row name is passed", () => {
    assert.equal(countryDisplayName("NG"), "Nigeria");
    assert.equal(countryDisplayName("ng", "Federal Republic of Nigeria"), "Federal Republic of Nigeria");
  });

  it("blocks gateway removal while countries or the default backup still depend on it", () => {
    const blockers = buildGatewayRemovalBlockers({
      countries: [{ countryCode: "NG", countryName: "Nigeria" }],
      isDefaultBackup: true,
    });
    assert.equal(blockers.length, 2);
    assert.match(blockers[0]!, /Nigeria \(NG\)/);
    assert.match(blockers[1]!, /default backup/);
    assert.deepEqual(buildGatewayRemovalBlockers({ countries: [], isDefaultBackup: false }), []);
  });
});

describe("ai function routing", () => {
  it("keeps the platform fallback until a provider is enabled with a secret", () => {
    assert.equal(routeAiFunction({ functionKey: "collaboration_match_explanation" }).mode, "fallback");
    assert.equal(
      routeAiFunction({
        functionKey: "collaboration_match_explanation",
        providerCode: "openai",
        providerEnabled: false,
        hasSecret: true,
      }).mode,
      "fallback",
    );
    const live = routeAiFunction({
      functionKey: "profile_topic_classification",
      providerCode: "openai",
      providerEnabled: true,
      hasSecret: true,
      routeEnabled: true,
    });
    assert.equal(live.mode, "provider");
    if (live.mode === "provider") assert.equal(live.providerCode, "openai");
    assert.equal(
      routeAiFunction({
        functionKey: "profile_topic_classification",
        providerCode: "openai",
        providerEnabled: true,
        hasSecret: true,
        routeEnabled: false,
      }).mode,
      "fallback",
    );
  });

  it("keeps a new function off and does not invent a model", () => {
    const providers = readFileSync("src/lib/providers.ts", "utf8");
    const runtime = readFileSync("src/lib/ai-runtime.ts", "utf8");
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    assert.match(providers, /create: \{ functionKey: fn\.key, enabled: false \}/);
    assert.equal(providers.includes("update: { providerId: provider?.id ?? null, enabled: true }"), false);
    assert.match(schema, /model AiFunctionRoute \{[\s\S]*enabled\s+Boolean\s+@default\(false\)/);
    assert.equal(runtime.includes("gpt-4o-mini"), false);
    assert.equal(runtime.includes("claude-3-5-haiku-latest"), false);
  });

  it("allows only the documented model hosts", () => {
    assert.equal(aiEndpointAllowed("https://api.openai.com/v1"), true);
    assert.equal(aiEndpointAllowed("https://api.anthropic.com"), true);
    assert.equal(aiEndpointAllowed("http://api.openai.com"), false);
    assert.equal(aiEndpointAllowed("https://evil.example"), false);
  });
});

describe("entered provider names", () => {
  it("does not save a blank search or Connect name as a product label", () => {
    const search = readFileSync("src/app/admin/search/actions.ts", "utf8");
    const gateways = readFileSync("src/app/admin/gateways/actions.ts", "utf8");
    const searchPage = readFileSync("src/app/admin/search/search-panel.tsx", "utf8");
    const gatewayPage = readFileSync("src/app/admin/gateways/gateways-panel.tsx", "utf8");
    assert.equal(search.includes('|| "Meilisearch"'), false);
    assert.equal(gateways.includes('|| "Stripe Connect"'), false);
    assert.equal(gateways.includes('|| "stripe"'), false);
    assert.match(searchPage, /name="name" required/);
    assert.match(gatewayPage, /action=\{actionSaveConnect\}[\s\S]*name="name" required/);
  });

  it("shows a stored marketplace provider name and leaves a blank name as the code", () => {
    assert.equal(marketplaceProviderLabel("Airwallex", "primary"), "Airwallex (primary)");
    assert.equal(marketplaceProviderLabel("  ", "primary"), "primary");
    assert.equal(marketplaceProviderLabel(null, "primary"), "primary");
    const ledger = readFileSync("src/lib/marketplace-ledger.ts", "utf8");
    const page = readFileSync("src/app/admin/marketplace/deal-settings.tsx", "utf8");
    const catalog = readFileSync("src/app/admin/marketplace/provider-catalog.ts", "utf8");
    assert.equal(ledger.includes('?? "Marketplace provider"'), false);
    assert.equal(ledger.includes('name: "Marketplace provider"'), false);
    assert.equal(ledger.includes("airwallex"), false);
    assert.match(catalog, /buildMarketplaceProviderOptions/);
    assert.match(catalog, /paymentGateways/);
    assert.match(page, /listProviders\("payment"\)/);
    assert.match(page, /name="code"/);
    assert.match(page, /name="enabled"/);
    assert.match(page, /Webhook signing secret/);
    assert.match(page, /providerFormDefault/);
    assert.match(ledger, /ensureMarketplaceProviderForCode/);
    assert.equal(ledger.includes("(input.code || PROVIDER_CODE)"), false);
    assert.equal(page.includes("disabled\n                      defaultValue={row.code}"), false);
    assert.equal(page.includes("disabled\n                      defaultValue"), false);
  });
});

describe("document signing", () => {
  it("queues only an accepted collaboration with one enabled channel", () => {
    assert.equal(signingCanQueue({ enabled: true, hasSecret: true, collaborationStatus: "sent" }).ok, false);
    assert.equal(
      signingCanQueue({ enabled: false, hasSecret: false, collaborationStatus: "accepted", providerCode: "docusign" }).ok,
      false,
    );
    assert.equal(
      signingCanQueue({ enabled: true, hasSecret: true, collaborationStatus: "accepted", providerCode: "docusign" }).ok,
      true,
    );
    assert.equal(
      signingCanQueue({ enabled: true, hasSecret: false, collaborationStatus: "accepted", providerCode: "influrios" }).ok,
      true,
    );
    assert.equal(signingCanQueue({ enabled: true, hasSecret: false, collaborationStatus: "accepted" }).ok, false);
    assert.equal(
      signingCanQueue({ enabled: false, hasSecret: false, collaborationStatus: "accepted", providerCode: "influrios" }).ok,
      false,
    );
  });
});

describe("aiRouteProblem", () => {
  const openai = (over: Partial<{ enabled: boolean; baseUrl: string | null; secretCipher: string | null; model: string }> = {}) => ({
    name: "OpenAI",
    enabled: over.enabled ?? true,
    baseUrl: over.baseUrl === undefined ? "https://api.openai.com/v1" : over.baseUrl,
    secretCipher: over.secretCipher === undefined ? encryptSecret("sk-test") : over.secretCipher,
    extraJson: { model: over.model ?? "" },
  });
  const route = (over: Partial<{ enabled: boolean; primaryModel: string; provider: ReturnType<typeof openai> | null; secondaryProvider: ReturnType<typeof openai> | null }> = {}) => ({
    enabled: over.enabled ?? true,
    primaryModel: over.primaryModel ?? "gpt-image-1",
    secondaryModel: "",
    provider: over.provider === undefined ? openai() : over.provider,
    secondaryProvider: over.secondaryProvider ?? null,
  });

  it("is ready when the primary has a key, an allowed host and a model", () => {
    assert.equal(aiRouteProblem(route()), null);
    assert.equal(aiRouteProblem(route({ primaryModel: "", provider: openai({ model: "gpt-image-1" }) })), null);
  });

  it("names the condition that stops the call", () => {
    assert.match(aiRouteProblem(null) ?? "", /never been saved/);
    assert.match(aiRouteProblem(route({ enabled: false })) ?? "", /switched off in Admin > AI/);
    assert.match(aiRouteProblem(route({ provider: null })) ?? "", /no AI is chosen/);
    assert.match(aiRouteProblem(route({ provider: openai({ enabled: false }) })) ?? "", /OpenAI is switched off/);
    assert.match(aiRouteProblem(route({ provider: openai({ secretCipher: null }) })) ?? "", /no API key/);
    assert.match(aiRouteProblem(route({ provider: openai({ baseUrl: null }) })) ?? "", /no API base URL/);
    assert.match(aiRouteProblem(route({ provider: openai({ baseUrl: "https://example.com/v1" }) })) ?? "", /allowed AI hosts/);
    assert.match(aiRouteProblem(route({ provider: openai({ secretCipher: "v1.bad.bad.bad" }) })) ?? "", /can't be read/);
    assert.match(aiRouteProblem(route({ primaryModel: "" })) ?? "", /no model is set/);
  });

  it("is ready when only the secondary can answer", () => {
    assert.equal(aiRouteProblem(route({ provider: openai({ secretCipher: null }), secondaryProvider: openai({ model: "gpt-image-1" }) })), null);
  });
});

describe("image models", () => {
  it("knows image models from chat models", () => {
    for (const id of ["gpt-image-1", "gpt-image-1-mini", "dall-e-3", "imagen-4.0-generate-001", "gemini-2.5-flash-image", "grok-2-image"]) assert.equal(isImageModel(id), true, id);
    for (const id of ["gpt-4o-mini", "gpt-4.1", "gemini-2.0-flash", "", "claude-sonnet"]) assert.equal(isImageModel(id), false, id);
  });

  it("names a chat model on the image task", () => {
    const provider = { name: "OpenAI", enabled: true, baseUrl: "https://api.openai.com/v1", secretCipher: encryptSecret("sk-test"), extraJson: { model: "gpt-4o-mini" } };
    const route = { enabled: true, primaryModel: "", secondaryModel: "", provider, secondaryProvider: null };
    assert.match(aiRouteProblem(route, "image") ?? "", /gpt-4o-mini can't make images/);
    assert.equal(aiRouteProblem(route, "text"), null);
    assert.equal(aiRouteProblem({ ...route, primaryModel: "gpt-image-1" }, "image"), null);
  });
});
