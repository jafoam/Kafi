#!/usr/bin/env node
/**
 * Downloads the Tilawa v6 Lite ONNX stream model (24.54 MiB, under Cloudflare Pages' 25 MiB per-file limit)
 * and the mandatory Tilawa v6 local acoustic verifier (13.06 MiB) from the official tilawa.dev/v6 mirror
 * into public/tilawa/v6/ and verifies their SHA-256 checksums.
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
    label: "tilawa-v6-lite",
    sourceUrl:
      "https://tilawa.dev/v6/models/tilawa-v6-lite-int8/2/model.onnx",
    relPath: "models/tilawa-v6-lite-int8/2/model.onnx",
    expectedBytes: 25_730_001,
    expectedSha256: "fa3afec750979740f4477cee9837f9fbe07290eea239e11743baddb06f19d8a0",
  },
  {
    label: "tilawa-v6-verifier",
    sourceUrl:
      "https://tilawa.dev/v6/models/tilawa-v6-verifier-int8/2/verifier.onnx",
    relPath: "models/tilawa-v6-verifier-int8/2/verifier.onnx",
    expectedBytes: 13_692_713,
    expectedSha256: "292b3eb01361e3d6c43b4ab07f68770026708e74abd0f9b0a91fc95057299a2a",
  },
];

const outBase = process.argv[2] ?? "public/tilawa/v6";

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
