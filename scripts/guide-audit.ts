/**
 * Guide audit: how many of a batch of real orders would get a guide that can
 * go straight to the customer, and why the rest are held back.
 *
 * Splits each order folder the way the import page does, writes every
 * cabinet (.3ds, fitting locations, geometry and split details) under --out,
 * builds its guide with the assembly harness, and scores it with
 * lib/assembly/readiness — including the step check, which the import page
 * can't run. Prints one line per cabinet and a tally; writes summary.json.
 *
 *   npx jiti scripts/guide-audit.ts --out <dir> "<CUSTOMERS>/Name #13692" ...
 *
 * The per-cabinet files are what review agents read: <order>/<cabinet>.txt is
 * the guide with parts lists, .geometry.json every object's bounds. Order
 * folders are only read. Use --lib <dir> to build the guides with another copy
 * of lib/ (e.g. before a change) to compare.
 */

import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { read3ds } from "../lib/threeDs";
import { detectProject, stripCommonRoot, type ImportEntry } from "../lib/importFolder";
import { splitProjectModels } from "../lib/projectSplitImport";
import { assessReadiness } from "../lib/assembly/readiness";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const outRoot = flag("--out");
const lib = flag("--lib");
const folders = args.filter((a, i) => !a.startsWith("--") && !["--out", "--lib"].includes(args[i - 1]));
if (!outRoot || folders.length === 0) {
  console.error('Usage: jiti scripts/guide-audit.ts --out <dir> [--lib <dir>] "<order folder>" ...');
  process.exit(1);
}

const EXPORTS = /\.(3ds|dxf|csv|txt|pb-proj|png|jpe?g|bmp)$/i;

function readFolder(root: string): ImportEntry[] {
  const out: ImportEntry[] = [];
  const walk = (dir: string, rel: string) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const relPath = `${rel}/${name}`;
      const stat = fs.statSync(full);
      if (stat.isDirectory()) walk(full, relPath);
      else if (EXPORTS.test(name)) {
        out.push({ path: relPath, size: stat.size, data: new Blob([fs.readFileSync(full)]), lastModified: stat.mtimeMs });
      }
    }
  };
  walk(root, path.basename(root));
  return out;
}

const harness = path.join(__dirname, "assembly-harness.ts");
// Run jiti's CLI with node itself: no shell, so paths with spaces stay whole
const jiti = path.join(__dirname, "..", "node_modules", "jiti", "lib", "jiti-cli.mjs");

function buildGuide(model: string): { text: string; issues: number | null } {
  const run = spawnSync(process.execPath, [jiti, harness, "--parts", "--fittings", ...(lib ? ["--lib", lib] : []), model], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const text = run.stdout ?? "";
  const m = text.match(/issues=(\d+)/);
  return { text, issues: m ? Number(m[1]) : null };
}

async function main() {
  const rows: Record<string, unknown>[] = [];
  const tally: Record<string, number> = {};

  for (const folder of folders) {
    const order = (path.basename(folder).match(/(\d+)\s*$/) ?? ["", path.basename(folder)])[1];
    const dir = path.join(outRoot!, order);
    fs.mkdirSync(dir, { recursive: true });
    const { root, entries } = stripCommonRoot(readFolder(folder));
    const detection = detectProject(entries, root);
    const result = await splitProjectModels(detection.projectModels);
    fs.writeFileSync(
      path.join(dir, "_split.json"),
      JSON.stringify(
        {
          order,
          warnings: [...detection.warnings, ...result.warnings],
          cabinets: result.candidates.map((c) => ({
            name: c.suggestedName,
            kind: c.kind,
            dims: c.dims,
            groupKeys: c.groupKeys,
            partNames: c.partNames,
            fittings: c.fittings,
          })),
        },
        null,
        1
      )
    );
    if (result.candidates.length === 0) {
      console.log(`${order}  (no project model to split)`);
      continue;
    }

    for (const [i, c] of result.candidates.entries()) {
      const stem = `${String(i + 1).padStart(2, "0")} ${c.suggestedName}`
        .replace(/[#·\\/:*?"<>|]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      const model = path.join(dir, `${stem}.3ds`);
      const bytes = c.build();
      fs.writeFileSync(model, bytes);
      fs.writeFileSync(
        path.join(dir, `${stem}.fittings.json`),
        JSON.stringify(c.fittings.fittings.map((f) => ({ partId: f.partId, qty: f.qty })))
      );
      if (c.fittingLocations) {
        fs.writeFileSync(path.join(dir, `${stem}.locations.json`), JSON.stringify(c.fittingLocations, null, 1));
      }
      const objects = read3ds(bytes).objects.map((o) => ({
        name: o.name,
        min: o.min.map(Math.round),
        max: o.max.map(Math.round),
        size: [0, 1, 2].map((a) => Math.round(o.max[a] - o.min[a])),
      }));
      fs.writeFileSync(path.join(dir, `${stem}.geometry.json`), JSON.stringify({ objects }, null, 1));

      const guide = c.readiness.status === "ready" || c.readiness.status === "hold" ? buildGuide(model) : null;
      if (guide) fs.writeFileSync(path.join(dir, `${stem}.txt`), guide.text);
      const readiness = guide
        ? assessReadiness({
            kind: c.kind,
            name: c.suggestedName,
            groupKeys: c.groupKeys,
            fittings: c.fittings.fittings,
            unrecognisedFittings: c.fittings.unrecognised,
            split: c.readiness.reasons.some((r) => r.startsWith("Cabinets were worked out")) ? "guessed" : "dxf",
            validationIssues: guide.issues ?? undefined,
          })
        : c.readiness;

      tally[readiness.status] = (tally[readiness.status] ?? 0) + 1;
      rows.push({ order, cabinet: stem, ...readiness });
      console.log(`${order}  ${stem.slice(0, 34).padEnd(34)} ${readiness.status.padEnd(10)} ${readiness.reasons.join(" | ")}`);
    }
  }

  fs.writeFileSync(path.join(outRoot!, "summary.json"), JSON.stringify({ tally, cabinets: rows }, null, 1));
  console.log("\n", tally);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
