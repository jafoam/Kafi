#!/usr/bin/env node
/**
 * Downloads the Tilawa v3 lite ONNX model (23.72 MiB, under Cloudflare Pages' 25 MiB per-file limit)
 * and the Tilawa v5 word-microscope verifier model (2.19 MiB) from the official yazinsai/tilawa
 * GitHub Release into public/tilawa/v3/ and verifies their SHA-256 checksums.
 *
 *   node scripts/fetch-tilawa-model.mjs [outBase]
 *
 * Existing files with matching size and SHA-256 are skipped, so it is safe to re-run.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MODELS = [
  {
    label: "tilawa-v3-lite",
    sourceUrl:
      "https://github.com/yazinsai/tilawa/releases/download/models-v3/tilawa-v3-lite-c16-l256-int8-1.onnx",
    relPath: "models/tilawa-v3-lite-c16-l256-int8/1/model.onnx",
    expectedBytes: 24_869_045,
    expectedSha256: "532f6195f75e4801ce4f99797de891debc5dc6bde27d9cfc4d9a8ab87409533a",
  },
  {
    label: "tilawa-v5-word-microscope",
    sourceUrl:
      "https://github.com/yazinsai/tilawa/releases/download/models-v3/tilawa-v5-word-microscope-int8-1.onnx",
    relPath: "models/tilawa-v5-word-microscope-int8/1/model.onnx",
    expectedBytes: 2_293_351,
    expectedSha256: "419d9d508b8898e015043e64611961d63cbcee956f963f965b62f63827058013",
  },
];

const outBase = process.argv[2] ?? "public/tilawa/v3";

function sha256Of(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

async function downloadModel(spec) {
  const dest = path.join(outBase, spec.relPath);
  if (fs.existsSync(dest) && fs.statSync(dest).size === spec.expectedBytes) {
    const existingHash = sha256Of(fs.readFileSync(dest));
    if (existingHash === spec.expectedSha256) {
      console.log(`${spec.label} already verified at ${dest}`);
      return;
    }
  }

  fs.mkdirSync(path.dirname(dest), { recursive: true });

  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(spec.sourceUrl, { headers: { "User-Agent": "kafi-data-build" } });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} downloading ${spec.sourceUrl}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length !== spec.expectedBytes) {
        throw new Error(`Size mismatch for ${spec.label}: got ${buf.length}, expected ${spec.expectedBytes}`);
      }
      const hash = sha256Of(buf);
      if (hash !== spec.expectedSha256) {
        throw new Error(`SHA-256 mismatch for ${spec.label}: got ${hash}, expected ${spec.expectedSha256}`);
      }
      const tmp = `${dest}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, dest);
      console.log(`${spec.label} verified (${buf.length} bytes) -> ${dest}`);
      return;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 800 * attempt));
    }
  }

  throw lastErr ?? new Error(`Failed to download ${spec.label}`);
}

for (const spec of MODELS) {
  await downloadModel(spec);
}
