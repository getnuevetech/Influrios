import assert from "node:assert/strict";
import test from "node:test";

import {
  cleanContent,
  contentIssuesForSubmit,
  ctaLabelFor,
  ctaUrlProblem,
  EMPTY_CONTENT,
  isTimeZone,
  suggestPageCode,
} from "./campaign-pages/content";
import { campaignBasePath } from "./campaign-pages/paths";
import { campaignMediaPath } from "./campaign-pages/media";
import { listFilter } from "./campaign-pages/pages";

test("content is cleaned and unknown values fall back", () => {
  const c = cleanContent({
    name: "  Studio   open day ",
    goal: "nonsense",
    template: "event",
    headline: "x".repeat(200),
    summary: "Line one\r\n\r\n\r\n\r\nLine two\u0007",
    assetId: "../../etc/passwd",
    focusX: 140,
    focusY: "abc",
    startDate: "2027-02-30x",
    endDate: "2027-03-20",
    html: "<script>",
  });
  assert.equal(c.name, "Studio open day");
  assert.equal(c.goal, "sales");
  assert.equal(c.template, "event");
  assert.equal(c.headline.length, 80);
  assert.equal(c.summary, "Line one\n\nLine two");
  assert.equal(c.assetId, "");
  assert.equal(c.focusX, 100);
  assert.equal(c.focusY, 50);
  assert.equal(c.startDate, "");
  assert.equal(c.endDate, "2027-03-20");
  assert.equal("html" in c, false);
  assert.deepEqual(cleanContent(null), EMPTY_CONTENT);
});

test("button labels default by template", () => {
  assert.equal(ctaLabelFor({ ctaLabel: "", template: "event" }), "Register");
  assert.equal(ctaLabelFor({ ctaLabel: "Book", template: "event" }), "Book");
  assert.equal(ctaLabelFor({ ctaLabel: "", template: "work_with_me" }), "Get in touch");
});

test("button links must be https on an allowed host", () => {
  assert.equal(ctaUrlProblem("https://shop.example.com/x", []), null);
  assert.match(ctaUrlProblem("", []) ?? "", /Add the link/);
  assert.match(ctaUrlProblem("http://shop.example.com", []) ?? "", /https/);
  assert.match(ctaUrlProblem("javascript:alert(1)", []) ?? "", /https/);
  assert.match(ctaUrlProblem("https://user:pw@shop.example.com", []) ?? "", /username/);
  assert.match(ctaUrlProblem("https://10.0.0.1/x", []) ?? "", /number address/);
  assert.match(ctaUrlProblem("https://go.bad.example/x", ["bad.example"]) ?? "", /aren't allowed/);
});

test("submit needs name, copy, link, image with alt text and dates in order", () => {
  const fields = contentIssuesForSubmit(EMPTY_CONTENT, []).map((i) => i.field);
  assert.deepEqual(fields, ["name", "headline", "summary", "ctaUrl", "assetId", "startDate", "endDate"]);
  const ready = cleanContent({
    name: "Open day",
    headline: "Come see",
    summary: "Join us",
    ctaUrl: "https://example.com",
    assetId: "cabcdefghij1234567890",
    altText: "Studio",
    startDate: "2027-03-10",
    endDate: "2027-03-10",
  });
  assert.deepEqual(contentIssuesForSubmit(ready, []), []);
  const backwards = contentIssuesForSubmit({ ...ready, endDate: "2027-03-09" }, []);
  assert.deepEqual(backwards.map((i) => i.field), ["endDate"]);
  const noAlt = contentIssuesForSubmit({ ...ready, altText: "" }, []);
  assert.deepEqual(noAlt.map((i) => i.field), ["altText"]);
});

test("page codes are suggested from names", () => {
  assert.equal(suggestPageCode("Studio open day!"), "studio-open-day");
  assert.equal(suggestPageCode("Café Crème"), "cafe-creme");
  assert.equal(suggestPageCode("ok"), "campaign-ok");
  assert.equal(suggestPageCode(""), "campaign-page");
});

test("time zones, paths, filters and private media paths", () => {
  assert.equal(isTimeZone("America/Chicago"), true);
  assert.equal(isTimeZone("Mars/Base"), false);
  assert.equal(isTimeZone(""), false);
  assert.equal(campaignBasePath("creator"), "/creator/campaign-pages");
  assert.equal(campaignBasePath("business"), "/business/campaign-pages");
  assert.equal(listFilter("live"), "live");
  assert.equal(listFilter("bogus"), "all");
  assert.ok(campaignMediaPath("u_abc/file.png"));
  assert.equal(campaignMediaPath("../secret"), null);
  assert.equal(campaignMediaPath("/etc/passwd"), null);
  assert.equal(campaignMediaPath(""), null);
});
