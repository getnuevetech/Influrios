import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "./db";
import { answerProposedSplit, confirmPeerPayment, peerContractBody, savePeerSettings, startPeerCollaboration } from "./peer-collaboration";

describe("paired collaborations (influencers only, no business)", () => {
  it("writes the value as valued only, never charged", () => {
    const body = peerContractBody({
      title: "Joint series",
      scope: "A three-part series.",
      valueCents: 50_000,
      currency: "USD",
      splitSource: "audience",
      members: [
        { displayName: "Ada", role: "Workouts", shareBps: 2_500, chargeCents: 1_750, taxCents: 0 },
        { displayName: "Bola", role: "Nutrition", shareBps: 7_500, chargeCents: 5_250, taxCents: 0 },
      ],
      fees: [
        { kind: "collaboration_fee", label: "Collaboration fee", totalCents: 5_000, perMemberCents: [1_250, 3_750], ruleId: "r1" },
        { kind: "platform_fee", label: "Platform fee", totalCents: 2_000, perMemberCents: [500, 1_500], ruleId: "r2" },
      ],
    });
    assert.match(body, /valued at 500\.00 USD for the purpose of working out fees only/);
    assert.match(body, /NOT charged to any party/);
    assert.match(body, /Ada: 25\.00%, 17\.50 USD/);
    assert.match(body, /Bola: 75\.00%, 52\.50 USD/);
  });

  it("sets up from a connected group, shares the fees by audience, reverts a declined split, and starts once all have paid", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const users = await Promise.all(
      ["a", "b"].map((side) => prisma.user.create({ data: { email: `peer-${side}-${stamp}@example.com`, name: `Peer ${side}`, emailVerifiedAt: new Date(), role: "CREATOR" } as never })),
    );
    const creators = await Promise.all(
      users.map((user, index) =>
        prisma.creator.create({
          data: { slug: `peer${index}-${stamp}`, displayName: index ? "Bola Test" : "Ada Test", userId: user.id, locationCountry: "Nigeria", openToCollab: true } as never,
        }),
      ),
    );
    const [aSlug, bSlug] = creators.map((creator) => creator.slug).sort();
    const pairing = await prisma.influencerPairing.create({
      data: { aSlug: aSlug!, bSlug: bSlug!, groupKey: `${aSlug}:${bSlug}`, score: 70, status: "connected", reportJson: { earningRange: { low: 100 } } },
    });
    const rules = await Promise.all(
      (["peer_collaboration_fee", "peer_platform_fee"] as const).map((purpose, index) =>
        prisma.collaborationFeeRule.create({
          data: {
            id: `peer-rule-${purpose}-${stamp}`,
            name: `Test ${purpose}`,
            priority: 10_000,
            jurisdiction: "*",
            serviceLevel: "*",
            method: "percent",
            percentBps: index ? 400 : 1_000,
            payer: "split",
            purpose,
            effectiveFrom: new Date(Date.now() - 60_000).toISOString(),
          } as never,
        }),
      ),
    );
    const before = await prisma.platformSetting.findUnique({ where: { key: "peer.collaboration" } });
    await savePeerSettings({ splitMethod: "audience", minimumValueCents: { USD: 50_000 } });
    try {
      // A proposed 50/50 split that the other member declines: the default audience split applies.
      const started = await startPeerCollaboration({
        userId: users[0]!.id,
        pairingId: pairing.id,
        title: "Joint series",
        scope: "A three-part fitness and nutrition series on Instagram.",
        roles: {},
        proposedSplit: [5_000, 5_000],
      });
      assert.equal(started.ok, true, JSON.stringify(started));
      const id = started.ok ? started.id : "";
      let row = await prisma.peerCollaboration.findUniqueOrThrow({ where: { id }, include: { members: { orderBy: { sortOrder: "asc" } } } });
      assert.equal(row.status, "signing", "both have the same (empty) audience, so 50/50 is already the default: no vote needed");
      assert.equal(row.valueCents, 50_000, "valued at the minimum, above the report's 100 estimate");
      assert.ok(row.contractId, "contract issued");
      const contract = await prisma.contractDocument.findUniqueOrThrow({ where: { id: row.contractId! } });
      assert.equal(contract.documentType, "peer_collaboration");
      assert.equal((contract.termsSnapshotJson as { valueChargedToAnyone?: boolean }).valueChargedToAnyone, false);
      // Fees: 10% + 4% of the 500 USD value = 70 USD, shared 50/50.
      assert.deepEqual(row.members.map((member) => member.chargeCents), [3_500, 3_500]);

      // Payments arrive: it starts only when everyone has signed and paid.
      for (const member of row.members) await prisma.peerCollaborationMember.update({ where: { id: member.id }, data: { signedAt: new Date() } });
      await confirmPeerPayment({ memberId: row.members[0]!.id, gateway: "stripe", paymentRef: "cs_1" });
      assert.equal((await prisma.peerCollaboration.findUniqueOrThrow({ where: { id } })).status, "signing");
      const again = await confirmPeerPayment({ memberId: row.members[0]!.id, gateway: "stripe", paymentRef: "cs_1" });
      assert.equal(again.ok && again.duplicate, true);
      await confirmPeerPayment({ memberId: row.members[1]!.id, gateway: "stripe", paymentRef: "cs_2" });
      row = await prisma.peerCollaboration.findUniqueOrThrow({ where: { id }, include: { members: { orderBy: { sortOrder: "asc" } } } });
      assert.equal(row.status, "active");

      // A split vote: a declined proposal reverts to the default.
      const second = await prisma.peerCollaboration.create({
        data: {
          title: "Second",
          scope: "Another joint piece of content together.",
          currency: "USD",
          jurisdiction: "NG",
          valueCents: 50_000,
          status: "agreeing_split",
          proposedSplitJson: [7_000, 3_000],
          createdByUserId: users[0]!.id,
          members: {
            create: [
              { slug: aSlug!, userId: users[0]!.id, displayName: "Ada Test", sortOrder: 0, audience: 0, shareBps: 5_000, splitAccepted: true },
              { slug: bSlug!, userId: users[1]!.id, displayName: "Bola Test", sortOrder: 1, audience: 0, shareBps: 5_000 },
            ],
          },
        },
      });
      const answered = await answerProposedSplit({ userId: users[1]!.id, id: second.id, accept: false });
      assert.equal(answered.ok && answered.source, "audience");
      const shares = (await prisma.peerCollaborationMember.findMany({ where: { peerCollaborationId: second.id }, orderBy: { sortOrder: "asc" } })).map((m) => m.shareBps);
      assert.deepEqual(shares, [5_000, 5_000]);
    } finally {
      const peers = await prisma.peerCollaboration.findMany({ where: { createdByUserId: users[0]!.id }, select: { id: true, contractId: true } });
      await prisma.contractDocument.deleteMany({ where: { id: { in: peers.map((peer) => peer.contractId ?? "") } } }).catch(() => undefined);
      await prisma.peerCollaboration.deleteMany({ where: { id: { in: peers.map((peer) => peer.id) } } }).catch(() => undefined);
      await prisma.collaborationFeeRule.deleteMany({ where: { id: { in: rules.map((rule) => rule.id) } } }).catch(() => undefined);
      await prisma.influencerPairing.delete({ where: { id: pairing.id } }).catch(() => undefined);
      await prisma.accountNotice.deleteMany({ where: { userId: { in: users.map((user) => user.id) } } }).catch(() => undefined);
      await prisma.creator.deleteMany({ where: { id: { in: creators.map((creator) => creator.id) } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } }).catch(() => undefined);
      if (before) await prisma.platformSetting.update({ where: { key: "peer.collaboration" }, data: { value: before.value as never } });
      else await prisma.platformSetting.delete({ where: { key: "peer.collaboration" } }).catch(() => undefined);
    }
  });
});
