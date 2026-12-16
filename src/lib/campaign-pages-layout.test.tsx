import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CampaignPageView } from "../components/campaign-pages/page-view";
import { CampaignPublicLayout } from "../components/campaign-pages/public-layout";
import { cleanContent, EMPTY_CONTENT } from "./campaign-pages/content";
import { ownerImageFrom } from "./campaign-pages/public";

const content = { ...EMPTY_CONTENT, name: "Visit the truck", headline: "Tacos at the market", summary: "Saturdays 10 to 4.", ctaLabel: "Visit the truck", ctaUrl: "https://ola.example" };

test("public campaign pages get the owner's header and a slim footer, no platform menu", () => {
  const html = renderToStaticMarkup(
    <CampaignPublicLayout ownerName="Ag Olomola" pageName="Ola's Food Truck" code="ola-s-food-truck">
      <CampaignPageView content={content} ownerName="Ag Olomola" imageUrl="" device="desktop" ctaHref="/p/ola-s-food-truck/go" />
    </CampaignPublicLayout>,
  );
  assert.match(html, /Ola&#x27;s Food Truck/);
  assert.match(html, /by Ag Olomola/);
  assert.equal((html.match(/Ag Olomola/g) ?? []).length, 1, "the owner's name is not repeated above the headline");
  assert.match(html, /Made with Influrios/);
  assert.match(html, /Report this page/);
  assert.match(html, /campaign-page%3Aola-s-food-truck/);
  assert.match(html, /href="\/legal\/privacy-policy"/);
  assert.match(html, /href="\/legal\/terms-of-service"/);
  assert.match(html, /href="\/p\/ola-s-food-truck\/go"/, "the one tracked button");
  for (const nav of ["Pricing", "Discover", "Join Influrios", "Log in", "Sign up"]) assert.doesNotMatch(html, new RegExp(nav), `${nav} is not on a campaign page`);
  assert.equal((html.match(/<header/g) ?? []).length, 1, "only the campaign header");
});

test("the editor preview draws the same frame with links that go nowhere", () => {
  const html = renderToStaticMarkup(
    <CampaignPublicLayout ownerName="Ola's Food Truck" code="ola" preview>
      <CampaignPageView content={content} ownerName="Ola's Food Truck" imageUrl="" device="mobile" />
    </CampaignPublicLayout>,
  );
  assert.match(html, /Made with Influrios/);
  assert.match(html, /Report this page/);
  assert.doesNotMatch(html, /href=/);
  const editor = readFileSync("src/components/campaign-pages/editor.tsx", "utf8");
  assert.equal((editor.match(/<CampaignPublicLayout /g) ?? []).length, 2, "mobile and desktop previews both use the public layout");
});

test("the owner's picture shows only from our uploads or https", () => {
  assert.equal(ownerImageFrom("/uploads/avatars/a.webp"), "/uploads/avatars/a.webp");
  assert.equal(ownerImageFrom("https://cdn.example/a.jpg"), "https://cdn.example/a.jpg");
  assert.equal(ownerImageFrom("//evil.example/a.jpg"), "");
  assert.equal(ownerImageFrom("javascript:alert(1)"), "");
  assert.equal(ownerImageFrom(null), "");
  const html = renderToStaticMarkup(<CampaignPublicLayout ownerName="ola" code="x">{null}</CampaignPublicLayout>);
  assert.match(html, />O</, "an initial when there is no picture");
});

test("the image description is kept as plain text with a limit", () => {
  assert.equal(cleanContent({ imageIdea: "  Red truck\r\n\r\n\r\nat sunset  " }).imageIdea, "Red truck\n\nat sunset");
  assert.equal(cleanContent({ imageIdea: "x".repeat(400) }).imageIdea.length, 300);
  assert.equal(cleanContent({}).imageIdea, "");
});

test("growth landing pages use the focused layout: logo, no site menu, slim footer", async () => {
  const { FocusedLandingLayout } = await import("../components/marketing/focused-layout");
  const html = renderToStaticMarkup(<FocusedLandingLayout><p>Create my Influrios Card</p></FocusedLandingLayout>);
  assert.match(html, /Influrios/);
  assert.match(html, /<header[^>]*><div class="[^"]*justify-center[^"]*"><a[^>]*href="\/"/, "the logo sits in the centre of the top bar");
  assert.match(html, /href="\/legal\/privacy-policy"/);
  assert.match(html, /href="\/legal\/terms-of-service"/);
  for (const nav of ["Pricing", "Discover", "Categories", "Join Influrios", "Log in"]) assert.doesNotMatch(html, new RegExp(nav));
  for (const dir of ["get-your-card", "collab-ideas", "campaign-brief", "global-collab"]) {
    const layout = readFileSync(`src/app/${dir}/layout.tsx`, "utf8");
    assert.match(layout, /<FocusedLandingLayout>/, `${dir} uses the focused layout`);
    assert.match(layout, /<TrafficBeacon page=/, `${dir} still counts visits`);
  }
});
