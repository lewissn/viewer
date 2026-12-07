/**
 * Run the automatic guide build (lib/assembly/autoBuild) on order folders
 * from disk and print what it would save: the order's status, each cabinet's
 * verdict and the notes. Nothing is uploaded or saved; folders are only read.
 *
 *   npx jiti scripts/auto-build.ts "<CUSTOMERS>/Name #13692" ...
 */

import * as fs from "fs";
import * as path from "path";
import { buildOrderGuides } from "../lib/assembly/autoBuild";
import type { ImportEntry } from "../lib/importFolder";

const EXPORTS = /\.(3ds|dxf|csv|txt|pb-proj|png|jpe?g|bmp)$/i;

function readFolder(root: string): ImportEntry[] {
  const out: ImportEntry[] = [];
  const walk = (dir: string, rel: string) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) walk(full, `${rel}/${name}`);
      else if (EXPORTS.test(name)) {
        out.push({ path: `${rel}/${name}`, size: stat.size, data: new Blob([fs.readFileSync(full)]), lastModified: stat.mtimeMs });
      }
    }
  };
  walk(root, path.basename(root));
  return out;
}

async function main() {
  const log = console.log;
  for (const folder of process.argv.slice(2)) {
    const started = Date.now();
    console.log = () => {};
    let build;
    try {
      build = await buildOrderGuides(readFolder(folder), path.basename(folder));
    } finally {
      console.log = log;
    }
    log(`\n${build.order} ${build.customerName}: ${build.status.toUpperCase()}  (${Date.now() - started} ms)`);
    for (const r of build.reasons) log(`  ! ${r}`);
    for (const c of build.cabinets) log(`  - ${c.name}: ${c.status}${c.steps ? `, ${c.steps} steps` : ""}${c.cabinet ? "" : " (left out)"}`);
    for (const n of build.notes) log(`  note: ${n}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
