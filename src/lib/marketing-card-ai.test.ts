import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { cardIdeasReport } from "./marketing/demo-store";
import type { OpportunityReport } from "./pairing-groups";

const visitor = { key: "v", kind: "influencer" as const, displayName: "@amara", specialties: ["beauty"], country: "NG" };

describe("Card page AI ideas", () => {
  it("reuses text the provider already wrote, without asking again", async () => {
    const cached = { source: "provider", contentIdeas: ["A shared glow-up week"] } as unknown as OpportunityReport;
    const report = await cardIdeasReport({ kind: "draft", id: "d1", cached }, visitor, "x");
    assert.equal(report?.contentIdeas[0], "A shared glow-up week");
  });
  it("is behind its own switch, off by default, and counts on the card funnel", () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    assert.match(schema, /cardAiIdeasEnabled Boolean @default\(false\)/);
    const store = readFileSync("src/lib/marketing/demo-store.ts", "utf8");
    assert.match(store, /if \(!settings\.cardAiIdeasEnabled\) return null/);
    assert.match(store, /funnel: "card", useAi: true/);
  });
  it("shows provider text only, never the rules placeholder", () => {
    const store = readFileSync("src/lib/marketing/demo-store.ts", "utf8");
    assert.match(store, /if \(report\?\.source !== "provider"/);
    const page = (readFileSync("src/app/get-your-card/page.tsx", "utf8") + readFileSync("src/app/get-your-card/view.tsx", "utf8"));
    assert.match(page, /cardIdeasReport\(owner, visitor, creator\.partner\.id\)/);
  });
});
