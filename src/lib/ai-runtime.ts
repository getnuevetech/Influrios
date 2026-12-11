import { prisma } from "@/lib/db";
import { explainMatchFromFactors, flattenSpecialtyCatalog, suggestSpecialties, type SpecialtySuggestion } from "@/lib/ai-suggest";
import { aiEndpointAllowed, routeAiFunction } from "@/lib/providers";
import { decryptSecret } from "@/lib/provider-secrets";
import { SPECIALTY_TAXONOMY } from "@/lib/seed-data";

function chatUrl(baseUrl: string): string | null {
  if (!aiEndpointAllowed(baseUrl)) return null;
  const url = new URL(baseUrl);
  // Accept the host alone, ".../v1" (the admin form's example) or the full endpoint.
  const path = url.pathname.replace(/\/+$/, "");
  if (url.hostname === "api.openai.com" && (path === "" || path === "/v1")) {
    url.pathname = "/v1/chat/completions";
  }
  if (url.hostname === "api.anthropic.com" && (path === "" || path === "/v1")) {
    url.pathname = "/v1/messages";
  }
  return url.toString();
}

/** Exposed for tests and the admin connection check. */
export function chatEndpointFor(baseUrl: string): string | null {
  try {
    return chatUrl(baseUrl);
  } catch {
    return null;
  }
}

function slugsFromBody(body: string, allowed: Set<string>): string[] {
  const match = body.match(/\{[\s\S]*\}/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]) as { slugs?: unknown };
    if (!Array.isArray(parsed.slugs)) return [];
    return parsed.slugs.filter((slug): slug is string => typeof slug === "string" && allowed.has(slug));
  } catch {
    return [];
  }
}

async function recordProviderFailure(functionKey: string, message: string) {
  try {
    await prisma.job.create({
      data: {
        kind: "ai_provider",
        status: "failed",
        lastError: message.slice(0, 500),
        attempts: 1,
        payload: { functionKey },
      },
    });
  } catch {
    /* the fallback suggestion still returns */
  }
}

type FailureRecorder = (functionKey: string, message: string) => Promise<void>;
let failureRecorder: FailureRecorder = recordProviderFailure;

export function setAiFailureRecorderForTests(next: FailureRecorder | null) {
  failureRecorder = next ?? recordProviderFailure;
}

type AiRouteOverride = { endpoint: string; secret: string; model?: string };

function jsonFromAssistant(raw: string): unknown {
  let text = raw;
  try {
    const parsed = JSON.parse(raw) as {
      choices?: { message?: { content?: unknown } }[];
      content?: { text?: unknown }[];
    };
    const openai = parsed.choices?.[0]?.message?.content;
    if (typeof openai === "string") text = openai;
    const anthropic = parsed.content?.[0]?.text;
    if (typeof anthropic === "string") text = anthropic;
  } catch {
    /* the body itself may be the JSON object */
  }
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

async function postChat(input: {
  endpoint: string;
  secret: string;
  model: string;
  prompt: string;
  fetchImpl?: typeof fetch;
}) {
  const model = input.model.trim();
  if (!model) throw new Error("No model is assigned.");
  const fetchImpl = input.fetchImpl ?? fetch;
  const host = new URL(input.endpoint).hostname;
  const init: RequestInit =
    host === "api.anthropic.com"
      ? {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": input.secret,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model,
            max_tokens: 400,
            messages: [{ role: "user", content: input.prompt }],
          }),
        }
      : {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${input.secret}` },
          body: JSON.stringify({
            model,
            messages: [{ role: "user", content: input.prompt }],
          }),
        };
  const response = await fetchImpl(input.endpoint, { ...init, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Provider returned ${response.status}`);
  return response.text();
}

async function resolveAiRoute(functionKey: string, override?: AiRouteOverride | null) {
  if (override) return override;
  if (override === null) return null;
  const route = await prisma.aiFunctionRoute
    .findUnique({ where: { functionKey }, include: { provider: true } })
    .catch(() => null);
  const decision = routeAiFunction({
    functionKey,
    providerCode: route?.provider?.code,
    providerEnabled: route?.provider?.enabled,
    hasSecret: Boolean(route?.provider?.secretCipher),
    routeEnabled: route?.enabled,
  });
  if (decision.mode === "fallback" || !route?.provider) return null;
  const endpoint = chatUrl(route.provider.baseUrl ?? "");
  const secret = route.provider.secretCipher ? decryptSecret(route.provider.secretCipher) : null;
  if (!endpoint || !secret) return null;
  const model =
    typeof route.provider.extraJson === "object" &&
    route.provider.extraJson &&
    "model" in route.provider.extraJson &&
    typeof (route.provider.extraJson as { model?: string }).model === "string"
      ? (route.provider.extraJson as { model: string }).model
      : "";
  return { endpoint, secret, model };
}

/**
 * Suggest specialties. A disabled, missing, or failing provider leaves the keyword list.
 * This does not write the profile.
 */
export async function classifyProfileTopics(
  text: string,
  options?: { fetchImpl?: typeof fetch; route?: AiRouteOverride | null },
): Promise<{
  suggestions: SpecialtySuggestion[];
  source: "fallback" | "provider";
  providerError?: string;
}> {
  const catalog = flattenSpecialtyCatalog(SPECIALTY_TAXONOMY);
  const fallback = suggestSpecialties(text, catalog, 3);
  const allowed = new Set(catalog.map((item) => item.slug));
  const called = await providerJson(
    "profile_topic_classification",
    `Suggest up to 3 specialty slugs from this list only: ${[...allowed].join(", ")}. Profile:\n${text.slice(0, 1200)}\nReply with JSON {"slugs":[]} only.`,
    options,
  );
  if (!called.ok) {
    return { suggestions: fallback, source: "fallback", ...(called.message ? { providerError: called.message } : {}) };
  }
  const slugs = slugsFromBody(JSON.stringify(called.json), allowed);
  if (!slugs.length) return { suggestions: fallback, source: "fallback" };
  const suggestions = slugs.slice(0, 3).map((slug) => {
    const item = catalog.find((row) => row.slug === slug);
    return { slug, name: item?.name ?? slug, reason: "The assigned provider suggested this specialty. Confirm it before it is saved." };
  });
  return { suggestions, source: "provider" };
}

/** Deterministic explanation. The collaboration page keeps its stored factor list. */
export function suggestMatchExplanation(factors: { label: string; value: number }[]) {
  return explainMatchFromFactors(factors);
}

export function rankCreatorsByBrief(brief: string, creators: { slug: string; specialties: string[] }[]) {
  const words = brief
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2);
  return creators
    .map((creator) => {
      const hay = creator.specialties.join(" ").toLowerCase();
      const score = words.reduce((total, word) => total + (hay.includes(word) ? 1 : 0), 0);
      return { slug: creator.slug, score };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug))
    .map((row) => row.slug);
}

export function emptyProfileDraft() {
  return { title: "", bio: "", specialties: [] as string[] };
}

async function providerJson(functionKey: string, prompt: string, options?: { fetchImpl?: typeof fetch; route?: AiRouteOverride | null }) {
  const route = await resolveAiRoute(functionKey, options?.route);
  if (!route || !route.model?.trim()) {
    return { ok: false as const, unassigned: options?.route !== undefined ? options.route === null || !options.route.model?.trim() : true };
  }
  try {
    const raw = await postChat({ ...route, model: route.model ?? "", prompt, fetchImpl: options?.fetchImpl });
    const json = jsonFromAssistant(raw);
    if (!json || typeof json !== "object") throw new Error("Provider response was not the expected JSON.");
    return { ok: true as const, json };
  } catch (error) {
    const message = error instanceof Error ? error.message : "AI provider call failed";
    await failureRecorder(functionKey, message);
    return { ok: false as const, unassigned: false, message };
  }
}

export async function explainCollaborationMatch(
  factors: { label: string; value: number }[],
  options?: { fetchImpl?: typeof fetch; route?: AiRouteOverride | null },
): Promise<{ explanation: string; source: "rules" | "provider" }> {
  const rules = explainMatchFromFactors(factors);
  const called = await providerJson(
    "collaboration_match_explanation",
    `Explain this collaboration match. Reply with JSON {"explanation":""} only. Factors: ${JSON.stringify(factors).slice(0, 1500)}`,
    options,
  );
  if (!called.ok) return { explanation: rules, source: "rules" };
  const explanation = (called.json as { explanation?: unknown }).explanation;
  if (typeof explanation !== "string" || !explanation.trim()) {
    await failureRecorder("collaboration_match_explanation", "Provider JSON did not include an explanation.");
    return { explanation: rules, source: "rules" };
  }
  return { explanation: explanation.trim(), source: "provider" };
}

/**
 * The opportunity report for a suggested group of 2–3 influencers. The provider writes the words (the
 * summary, benefits per member, content ideas, industries, brands, reasons, risks); every number comes
 * from the rules report, built from the profiles, so the provider cannot invent audience or earnings.
 */
export async function writeOpportunityReport(
  members: import("@/lib/seed-data").SeedCreator[],
  rules: import("@/lib/pairing-groups").OpportunityReport,
  options?: { fetchImpl?: typeof fetch; route?: AiRouteOverride | null },
): Promise<import("@/lib/pairing-groups").OpportunityReport> {
  const facts = {
    members: members.map((member) => ({
      slug: member.slug,
      name: member.displayName,
      field: member.title,
      specialties: member.specialties,
      location: [member.locationCity, member.locationCountry].filter(Boolean).join(", "),
      languages: member.languages,
      platforms: member.socials.map((social) => social.platform),
      offers: member.offer ?? "",
      needs: member.need ?? "",
    })),
    combinedAudience: rules.combinedAudience,
    audienceShares: rules.audienceShares,
    estimatedJointDeal: rules.earningRange,
  };
  const called = await providerJson(
    "collaboration_opportunity_report",
    [
      "You help influencers decide whether to collaborate. Write an opportunity report for this group, using only these facts.",
      "Cover: the benefits for each member, the content they could make together, the industries and kinds of brands that would hire this group,",
      "the business and financial opportunities, all good reasons to collaborate, and honest risks. Do not state numbers; they are added separately.",
      'Reply with JSON only: {"summary":"","memberBenefits":{"<slug>":[""]},"contentIdeas":[""],"industries":[""],"brandTypes":[""],"whyCollaborate":[""],"risks":[""]}',
      `Facts: ${JSON.stringify(facts).slice(0, 3500)}`,
    ].join("\n"),
    options,
  );
  if (!called.ok) return rules;
  const { mergeProviderReport } = await import("@/lib/pairing-groups");
  const merged = mergeProviderReport(rules, called.json, members.map((member) => member.slug));
  if (merged.source !== "provider") await failureRecorder("collaboration_opportunity_report", "Provider JSON was not a report.");
  return merged;
}

export async function matchCreatorsForBrief(
  input: { brief: string; creators: { slug: string; specialties: string[] }[] },
  options?: { fetchImpl?: typeof fetch; route?: AiRouteOverride | null },
): Promise<{ slugs: string[]; source: "rules" | "provider" }> {
  const rules = rankCreatorsByBrief(input.brief, input.creators);
  const allowed = new Set(input.creators.map((creator) => creator.slug));
  const called = await providerJson(
    "business_creator_match",
    `Rank creator slugs for this brief. Use only these slugs: ${[...allowed].join(", ")}. Reply with JSON {"slugs":[]} only. Brief:\n${input.brief.slice(0, 1500)}`,
    options,
  );
  if (!called.ok) return { slugs: rules, source: "rules" };
  const slugs = (called.json as { slugs?: unknown }).slugs;
  if (!Array.isArray(slugs)) {
    await failureRecorder("business_creator_match", "Provider JSON did not include slugs.");
    return { slugs: rules, source: "rules" };
  }
  const picked = slugs.filter((slug): slug is string => typeof slug === "string" && allowed.has(slug));
  if (!picked.length) {
    await failureRecorder("business_creator_match", "Provider JSON did not include a known creator slug.");
    return { slugs: rules, source: "rules" };
  }
  return { slugs: picked, source: "provider" };
}

export async function extractProfileDraft(
  text: string,
  options?: { fetchImpl?: typeof fetch; route?: AiRouteOverride | null },
): Promise<{ title: string; bio: string; specialties: string[]; source: "rules" | "provider" }> {
  const rules = emptyProfileDraft();
  const called = await providerJson(
    "profile_draft_extraction",
    `Extract a profile draft. Reply with JSON {"title":"","bio":"","specialties":[]} only. Source:\n${text.slice(0, 1500)}`,
    options,
  );
  if (!called.ok) return { ...rules, source: "rules" };
  const record = called.json as { title?: unknown; bio?: unknown; specialties?: unknown };
  if (typeof record.title !== "string" || typeof record.bio !== "string" || !Array.isArray(record.specialties)) {
    await failureRecorder("profile_draft_extraction", "Provider JSON did not match the profile draft schema.");
    return { ...rules, source: "rules" };
  }
  const specialties = record.specialties.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  return { title: record.title.trim(), bio: record.bio.trim(), specialties, source: "provider" };
}

/** Admin "Test connection": one tiny request to a saved provider. Nothing is stored except a failure job. */
export async function testAiProvider(
  providerId: string,
  options?: { fetchImpl?: typeof fetch },
): Promise<{ ok: true; model: string } | { ok: false; error: string }> {
  const provider = await prisma.integrationProvider.findFirst({ where: { id: providerId, kind: "ai" } });
  if (!provider) return { ok: false, error: "That provider no longer exists." };
  const endpoint = chatEndpointFor(provider.baseUrl ?? "");
  if (!endpoint) return { ok: false, error: "Set the base URL to https://api.openai.com/v1 or https://api.anthropic.com." };
  const secret = provider.secretCipher ? decryptSecret(provider.secretCipher) : null;
  if (!secret) return { ok: false, error: "Save an API secret first." };
  const extra = provider.extraJson && typeof provider.extraJson === "object" ? (provider.extraJson as { model?: unknown }) : {};
  const model = typeof extra.model === "string" ? extra.model.trim() : "";
  if (!model) return { ok: false, error: "Enter a model id first." };
  try {
    const raw = await postChat({ endpoint, secret, model, prompt: 'Reply with JSON {"ok":true} only.', fetchImpl: options?.fetchImpl });
    if (!jsonFromAssistant(raw)) throw new Error("The provider answered, but not with the expected JSON.");
    return { ok: true, model };
  } catch (error) {
    const message = error instanceof Error ? error.message : "AI provider call failed";
    await failureRecorder(`test:${provider.code}`, message);
    return { ok: false, error: message };
  }
}

/** Latest provider failures for the admin AI page. */
export async function recentAiFailures(limit = 5) {
  const rows = await prisma.job
    .findMany({ where: { kind: "ai_provider" }, orderBy: { createdAt: "desc" }, take: limit })
    .catch(() => []);
  return rows.map((row) => {
    const payload = row.payload && typeof row.payload === "object" ? (row.payload as { functionKey?: unknown }) : {};
    return {
      id: row.id,
      at: row.createdAt,
      functionKey: typeof payload.functionKey === "string" ? payload.functionKey : "",
      error: row.lastError ?? "",
    };
  });
}
