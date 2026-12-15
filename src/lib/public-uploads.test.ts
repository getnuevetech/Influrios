import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { publicUploadPath, readPublicUpload } from "./public-uploads";

test("public uploads fallback serves images inside public/uploads only", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "uploads-"));
  try {
    await fs.mkdir(path.join(root, "campaign"));
    await fs.writeFile(path.join(root, "campaign", "abc.png"), Buffer.from([1, 2, 3]));
    await fs.writeFile(path.join(root, "notes.txt"), "secret");
    const file = await readPublicUpload(["campaign", "abc.png"], root);
    assert.equal(file?.mime, "image/png");
    assert.equal(file?.bytes.length, 3);
    assert.equal(await readPublicUpload(["campaign", "missing.png"], root), null);
    assert.equal(await readPublicUpload(["campaign"], root), null);
    assert.equal(publicUploadPath(["notes.txt"], root), null, "only images");
    assert.equal(publicUploadPath(["..", "secret.png"], root), null);
    assert.equal(publicUploadPath(["campaign", "..", "..", "x.png"], root), null);
    assert.equal(publicUploadPath(["a/../../x.png"], root), null);
    assert.equal(publicUploadPath([], root), null);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
