import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/marketplace/webhook/route";
import { prisma } from "../db";

describe("Airwallex events arriving", () => {
  it("counts a correctly signed test event, and ignores one with a wrong signature", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const saved = { id: process.env.AIRWALLEX_CLIENT_ID, key: process.env.AIRWALLEX_API_KEY, wh: process.env.AIRWALLEX_WEBHOOK_SECRET };
    process.env.AIRWALLEX_CLIENT_ID = saved.id || "client";
    process.env.AIRWALLEX_API_KEY = saved.key || "key";
    process.env.AIRWALLEX_WEBHOOK_SECRET = "whsec_arriving_test";
    const row = await prisma.integrationProvider.findUnique({ where: { kind_code: { kind: "payment", code: "airwallex" } } });
    if (row?.enabled) return t.skip("an enabled Airwallex row would override the test secret");
    const eventId = `evt_test_${Date.now().toString(36)}`;
    const body = JSON.stringify({ id: eventId, name: "payment_intent.succeeded", data: { object: { id: "int_made_up", status: "SUCCEEDED", amount: 1, currency: "USD" } } });
    const send = (signature: string) => {
      const timestamp = String(Date.now());
      const sig = signature || createHmac("sha256", "whsec_arriving_test").update(`${timestamp}${body}`).digest("hex");
      return POST(
        new NextRequest("http://localhost/api/marketplace/webhook", {
          method: "POST",
          body,
          headers: { "content-type": "application/json", "x-timestamp": timestamp, "x-signature": sig },
        }),
      );
    };
    try {
      const refused = await send("0".repeat(64));
      assert.equal(refused.status, 401);
      assert.equal(await prisma.processedWebhook.count({ where: { provider: "airwallex:received", eventId } }), 0);

      const accepted = await send("");
      assert.equal(accepted.status, 200);
      const arrived = await prisma.processedWebhook.findUnique({ where: { provider_eventId: { provider: "airwallex:received", eventId } } });
      assert.equal(arrived?.eventType, "payment_intent.succeeded");
    } finally {
      await prisma.processedWebhook.deleteMany({ where: { provider: "airwallex:received", eventId } }).catch(() => undefined);
      for (const [name, value] of [["AIRWALLEX_CLIENT_ID", saved.id], ["AIRWALLEX_API_KEY", saved.key], ["AIRWALLEX_WEBHOOK_SECRET", saved.wh]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});
