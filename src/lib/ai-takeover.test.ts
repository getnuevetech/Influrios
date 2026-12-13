import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  aiCapabilitiesText,
  attemptOrder,
  cleanRouteLimits,
  outcomeForError,
  parseAiCapabilities,
  parseTakeoverSettings,
  shouldSkipPrimary,
  summarizeAiCalls,
} from "./ai-takeover";
import {
  chatEndpointFor,
  explainCollaborationMatch,
  matchCreatorsForBrief,
  setAiCallLoggerForTests,
  setAiFailureRecorderForTests,
} from "./ai-runtime";
import { aiEndpointAllowed } from "./providers";

const primary = { endpoint: "https://api.openai.com/v1/chat/completions", secret: "sk-a", model: "model-a" };
const secondary = { endpoint: "https://api.anthropic.com/v1/messages", secret: "sk-b", model: "model-b" };

function openaiAnswer(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
}
function anthropicAnswer(text: string) {
  return new Response(JSON.stringify({ content: [{ text }] }), { status: 200 });
}

type Logged = { role: string; outcome: string; takeover: boolean; secondOption: boolean };

async function withQuietLogs<T>(run: (logs: Logged[]) => Promise<T>) {
  const logs: Logged[] = [];
  setAiCallLoggerForTests(async (entry) => {
    logs.push({ role: entry.role, outcome: entry.outcome, takeover: entry.takeover, secondOption: entry.secondOption });
  });
  setAiFailureRecorderForTests(async () => undefined);
  try {
    return await run(logs);
  } finally {
    setAiCallLoggerForTests(null);
    setAiFailureRecorderForTests(null);
  }
}

describe("primary and secondary AI: order", () => {
  it("asks the primary first, then the secondary", () => {
    assert.deepEqual(attemptOrder({ hasPrimary: true, hasSecondary: true }), ["primary", "secondary"]);
    assert.deepEqual(attemptOrder({ hasPrimary: true, hasSecondary: false }), ["primary"]);
    assert.deepEqual(attemptOrder({ hasPrimary: false, hasSecondary: true }), ["secondary"]);
    assert.deepEqual(attemptOrder({ hasPrimary: false, hasSecondary: false }), []);
  });

  it("sends 'try another version' to the secondary, or to the primary when there is none", () => {
    assert.deepEqual(attemptOrder({ hasPrimary: true, hasSecondary: true, secondOption: true }), ["secondary", "primary"]);
    assert.deepEqual(attemptOrder({ hasPrimary: true, hasSecondary: false, secondOption: true }), ["primary"]);
  });

  it("skips a cooling-down primary only when a secondary exists", () => {
    assert.deepEqual(attemptOrder({ hasPrimary: true, hasSecondary: true, skipPrimary: true }), ["secondary", "primary"]);
    assert.deepEqual(attemptOrder({ hasPrimary: true, hasSecondary: false, skipPrimary: true }), ["primary"]);
  });
});

describe("primary and secondary AI: skipping a failing primary", () => {
  const settings = parseTakeoverSettings({ failures: 5, windowMinutes: 10, cooldownMinutes: 15 });
  const now = new Date("2026-12-14T12:00:00Z");
  it("skips after enough failures, inside the cool-down", () => {
    assert.equal(shouldSkipPrimary({ settings, recentFailures: 5, lastFailureAt: new Date(now.getTime() - 60_000), now }), true);
    assert.equal(shouldSkipPrimary({ settings, recentFailures: 4, lastFailureAt: new Date(now.getTime() - 60_000), now }), false);
    assert.equal(shouldSkipPrimary({ settings, recentFailures: 9, lastFailureAt: new Date(now.getTime() - 16 * 60_000), now }), false);
  });
  it("never skips when the admin sets 0 failures", () => {
    const off = parseTakeoverSettings({ failures: 0 });
    assert.equal(shouldSkipPrimary({ settings: off, recentFailures: 50, lastFailureAt: now, now }), false);
  });
  it("cleans stored settings and limits", () => {
    assert.deepEqual(parseTakeoverSettings(null), { failures: 5, windowMinutes: 10, cooldownMinutes: 15 });
    assert.deepEqual(parseTakeoverSettings({ failures: "-3", windowMinutes: "x", cooldownMinutes: 99999 }), {
      failures: 0,
      windowMinutes: 10,
      cooldownMinutes: 1440,
    });
    assert.deepEqual(cleanRouteLimits({ timeoutSeconds: "1", maxTokens: "100000" }), { timeoutMs: 2000, maxTokens: 8000 });
    assert.deepEqual(cleanRouteLimits({}), { timeoutMs: 8000, maxTokens: 400 });
  });
  it("tells a timeout from another error", () => {
    const timeout = new Error("The operation was aborted due to timeout");
    timeout.name = "TimeoutError";
    assert.equal(outcomeForError(timeout).outcome, "timeout");
    assert.equal(outcomeForError(new Error("Provider returned 500")).outcome, "error");
  });
});

describe("primary and secondary AI: capabilities and hosts", () => {
  it("reads what a provider can do, defaulting to text", () => {
    assert.deepEqual(parseAiCapabilities(undefined), ["text"]);
    assert.deepEqual(parseAiCapabilities("image, vision,bogus"), ["image", "vision"]);
    assert.equal(aiCapabilitiesText(["text", "image", "text"]), "text,image");
  });
  it("allows the listed AI hosts and builds their chat address", () => {
    assert.equal(aiEndpointAllowed("https://generativelanguage.googleapis.com/v1beta/openai"), true);
    assert.equal(aiEndpointAllowed("https://evil.example/v1"), false);
    assert.equal(
      chatEndpointFor("https://generativelanguage.googleapis.com/v1beta/openai"),
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    );
    assert.equal(chatEndpointFor("https://api.mistral.ai/v1"), "https://api.mistral.ai/v1/chat/completions");
    assert.equal(chatEndpointFor("https://api.x.ai"), "https://api.x.ai/v1/chat/completions");
    assert.equal(chatEndpointFor("https://api.deepseek.com"), "https://api.deepseek.com/chat/completions");
    assert.equal(chatEndpointFor("https://openrouter.ai/api/v1"), "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(chatEndpointFor("https://api.openai.com/v1"), "https://api.openai.com/v1/chat/completions");
  });
});

describe("primary and secondary AI: takeover in the runtime", () => {
  it("uses the primary's answer when it is good", async () => {
    await withQuietLogs(async (logs) => {
      const result = await explainCollaborationMatch([{ label: "Niche", value: 80 }], {
        routes: { primary, secondary },
        fetchImpl: async () => openaiAnswer('{"explanation":"From the primary."}'),
      });
      assert.equal(result.explanation, "From the primary.");
      assert.deepEqual(logs, [{ role: "primary", outcome: "ok", takeover: false, secondOption: false }]);
    });
  });

  it("lets the secondary take over when the primary errors", async () => {
    await withQuietLogs(async (logs) => {
      const result = await explainCollaborationMatch([{ label: "Niche", value: 80 }], {
        routes: { primary, secondary },
        fetchImpl: async (url) =>
          String(url).includes("openai") ? new Response("down", { status: 503 }) : anthropicAnswer('{"explanation":"From the secondary."}'),
      });
      assert.equal(result.source, "provider");
      assert.equal(result.explanation, "From the secondary.");
      assert.deepEqual(
        logs.map((row) => `${row.role}:${row.outcome}:${row.takeover}`),
        ["primary:error:false", "secondary:ok:true"],
      );
    });
  });

  it("lets the secondary take over when the primary's answer fails the task's check", async () => {
    await withQuietLogs(async (logs) => {
      const result = await matchCreatorsForBrief(
        { brief: "beauty launch", creators: [{ slug: "ada", specialties: ["beauty"] }, { slug: "ben", specialties: ["food"] }] },
        {
          routes: { primary, secondary },
          fetchImpl: async (url) =>
            String(url).includes("openai") ? openaiAnswer('{"slugs":["nobody"]}') : anthropicAnswer('{"slugs":["ben"]}'),
        },
      );
      assert.deepEqual(result, { slugs: ["ben"], source: "provider" });
      assert.deepEqual(logs.map((row) => `${row.role}:${row.outcome}`), ["primary:invalid", "secondary:ok"]);
    });
  });

  it("falls back to the rules result when both fail", async () => {
    await withQuietLogs(async (logs) => {
      const result = await explainCollaborationMatch([{ label: "Niche", value: 80 }], {
        routes: { primary, secondary },
        fetchImpl: async () => {
          throw new Error("network down");
        },
      });
      assert.equal(result.source, "rules");
      assert.equal(logs.length, 2);
    });
  });

  it("answers 'try another version' with the secondary first", async () => {
    await withQuietLogs(async (logs) => {
      const result = await explainCollaborationMatch([{ label: "Niche", value: 80 }], {
        routes: { primary, secondary },
        secondOption: true,
        fetchImpl: async (url) =>
          String(url).includes("anthropic") ? anthropicAnswer('{"explanation":"Another take."}') : openaiAnswer('{"explanation":"Primary."}'),
      });
      assert.equal(result.explanation, "Another take.");
      assert.deepEqual(logs, [{ role: "secondary", outcome: "ok", takeover: false, secondOption: true }]);
    });
  });
});

describe("primary and secondary AI: admin totals", () => {
  it("counts calls, success, failures as primary and takeovers per provider", () => {
    const stats = summarizeAiCalls([
      { providerId: "p1", providerCode: "openai", role: "primary", outcome: "ok", takeover: false, latencyMs: 1000 },
      { providerId: "p1", providerCode: "openai", role: "primary", outcome: "timeout", takeover: false, latencyMs: 8000 },
      { providerId: "p2", providerCode: "anthropic", role: "secondary", outcome: "ok", takeover: true, latencyMs: 2000 },
      { providerId: "p2", providerCode: "anthropic", role: "test", outcome: "ok", takeover: false, latencyMs: 10 },
    ]);
    assert.deepEqual(stats[0], {
      providerId: "p1",
      providerCode: "openai",
      calls: 2,
      ok: 1,
      successRate: 50,
      takeovers: 0,
      primaryFailures: 1,
      averageMs: 4500,
    });
    assert.equal(stats[1].takeovers, 1);
    assert.equal(stats[1].calls, 1);
  });
});
