import assert from "node:assert/strict";
import { test } from "node:test";
import { photoPicker } from "@/lib/marketing/result-photos";
import { categoryImageFor } from "@/lib/seed-data";

test("result photos: partner field first, never repeated on one page", () => {
  const pick = photoPicker(
    [
      { id: "a", specialties: ["beauty"] },
      { id: "b", specialties: ["beauty"] },
      { id: "c", specialties: ["beauty"] },
    ],
    "beauty",
  );
  const first = pick("a");
  const second = pick("b");
  const third = pick("c");
  assert.equal(first, categoryImageFor("beauty"));
  assert.equal(new Set([first, second, third]).size, 3);
});

test("result photos: a beauty page falls back to neighbouring fields, not food or tech", () => {
  const pick = photoPicker([{ id: "a", specialties: ["beauty"] }, { id: "b", specialties: ["beauty"] }], "beauty");
  pick("a");
  const next = pick("b");
  const related = ["hair", "fashion", "luxury", "health", "weddings", "lifestyle"].map((field) => categoryImageFor(field));
  assert.ok(related.includes(next), next);
  assert.notEqual(next, categoryImageFor("food"));
  assert.notEqual(next, categoryImageFor("tech"));
});

test("result photos: unknown partner uses the extra fields given", () => {
  const pick = photoPicker([], "food");
  assert.equal(pick("", ["travel"]), categoryImageFor("travel"));
  assert.equal(pick("x"), categoryImageFor("food"));
});
