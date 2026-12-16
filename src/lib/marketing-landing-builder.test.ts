import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { cleanSlug, LANDING_TYPES, normalizePresets, RESERVED_SLUGS, singleSegment, slugProblem } from "@/lib/marketing/landing-types";

const read = (path: string) => readFileSync(path, "utf8");

test("no admin page can take an address the site already uses", () => {
  for (const entry of readdirSync("src/app", { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith("[") || entry.name.startsWith("(")) continue;
    assert.ok(RESERVED_SLUGS.has(entry.name), `add "${entry.name}" to RESERVED_SLUGS in landing-types.ts`);
  }
  for (const entry of readdirSync("public", { withFileTypes: true })) {
    if (entry.isDirectory()) assert.ok(RESERVED_SLUGS.has(entry.name), `add "${entry.name}" to RESERVED_SLUGS in landing-types.ts`);
  }
  for (const type of LANDING_TYPES) assert.equal(slugProblem(type.path.slice(1)), "That address belongs to another part of Influrios. Choose another.");
});

test("addresses are one lower case segment", () => {
  assert.equal(cleanSlug(" /Fitness Creators_Lagos/ "), "fitness-creators-lagos");
  assert.equal(cleanSlug("a//b"), "ab");
  assert.equal(slugProblem("fitness-lagos"), null);
  assert.match(slugProblem("") ?? "", /Enter an address/);
  assert.match(slugProblem("ab") ?? "", /at least 3/);
  assert.match(slugProblem("a--b") ?? "", /single dashes/);
  assert.match(slugProblem("Fit") ?? "", /lower case/);
  assert.equal(singleSegment("/fitness-lagos"), "fitness-lagos");
  assert.equal(singleSegment("/fitness-lagos/"), "fitness-lagos");
  assert.equal(singleSegment("/p/abc"), "");
  assert.equal(singleSegment("/"), "");
});

test("form presets keep only known, non-empty choices", () => {
  assert.deepEqual(normalizePresets({ specialty: " fitness ", country: "", other: "x", city: 4 }), { specialty: "fitness", city: "4" });
  assert.deepEqual(normalizePresets(null), {});
});

test("each page type draws from one view, used by its built-in page and by admin pages", () => {
  const route = read("src/app/lp/[slug]/page.tsx");
  for (const type of LANDING_TYPES) {
    const dir = `src/app${type.path}`;
    const view = read(`${dir}/view.tsx`);
    const page = read(`${dir}/page.tsx`);
    assert.match(page, new RegExp(`builtInLanding\\("${type.key}"\\)`), type.path);
    const name = /export async function (\w+View)\(/.exec(view)?.[1];
    assert.ok(name, type.path);
    assert.match(route, new RegExp(`${type.key}: ${name}`), type.path);
    // Links and forms follow the page they are on, never the built-in address.
    assert.equal(view.includes(`"${type.path}`), false, `${type.path}: use landing.path`);
    assert.equal(view.includes("`" + type.path), false, `${type.path}: use landing.path`);
    const actions = read(`${dir}/actions.ts`);
    const exported = actions.match(/export async function \w+\([^)]*\)[^{]*\{\n/g) ?? [];
    assert.ok(exported.length > 0, type.path);
    for (const head of exported) {
      const start = actions.indexOf(head) + head.length;
      assert.match(actions.slice(start, start + 80), new RegExp(`^  const page = await actionLandingPath\\("${type.key}"\\);`), `${type.path}: ${head.trim()}`);
    }
  }
});

test("admin pages show only when live, or to admins as a preview, and never index previews", () => {
  const route = read("src/app/lp/[slug]/page.tsx");
  assert.match(route, /page\.status === "live"/);
  assert.match(route, /hasPermission\(admin, "marketing\.view"\)/);
  assert.match(route, /preview \|\| one\(query, "r"\) \|\| one\(query, "step"\)/);
  assert.match(read("src/app/globals.css"), /body:has\(\[data-focused-landing\]\) \[data-site-chrome\]/);
  // A fallback rewrite: only addresses no page, route or file answers reach the admin pages.
  assert.match(read("next.config.ts"), /fallback: \[\{ source: "\/:slug\(\[a-z0-9\]\+\(\?:-\[a-z0-9\]\+\)\*\)", destination: "\/lp\/:slug" \}\]/);
  assert.match(read("src/components/chrome-frame.tsx"), /data-site-chrome/);
});

test("the first-channel cookie gives only the channel, so forms after a tracked visit save", () => {
  // The cookie also keeps the first page; spreading that into marketing rows broke every form after a tracked link.
  assert.match(read("src/lib/marketing/traffic-store.ts"), /return touch \? \{ source: touch\.source, medium: touch\.medium, campaign: touch\.campaign \} : null;/);
});
