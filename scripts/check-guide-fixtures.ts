/**
 * Regression check for the assembly guide against real cabinets.
 *
 * scripts/fixtures/guides holds cabinets from real orders as the harness
 * reads them (each object's bounds, fitting locations and fittings list), each with the
 * guide it should produce in <name>.expected.txt: the step lines, each
 * step's fittings and hardware notes, and the validator summary. Each fixture
 * is named after what it covers. Builds every guide with the assembly harness
 * and fails if any differ.
 *
 *   npx jiti scripts/check-guide-fixtures.ts            # check
 *   npx jiti scripts/check-guide-fixtures.ts --update   # accept current output
 *
 * After a deliberate change to the guide, run with --update and review the
 * .expected.txt diff before committing it.
 */

import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

const dir = path.join(__dirname, "fixtures", "guides");
const update = process.argv.includes("--update");
const jiti = path.join(__dirname, "..", "node_modules", "jiti", "lib", "jiti-cli.mjs");
const harness = path.join(__dirname, "assembly-harness.ts");

const fixtures = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".json") && !/\.(locations|fittings)\.json$/.test(f))
  .sort();

let failed = 0;
for (const f of fixtures) {
  const name = f.replace(/\.json$/, "");
  const run = spawnSync(process.execPath, [jiti, harness, "--fittings", path.join(dir, f)], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const got = (run.stdout ?? "")
    .split("\n")
    .filter((l) => /^ +(\d+\.|\+|\?) /.test(l) || / issues=\d+/.test(l))
    .map((l) => l.trimEnd())
    .join("\n");
  const expectedPath = path.join(dir, `${name}.expected.txt`);

  if (update || !fs.existsSync(expectedPath)) {
    fs.writeFileSync(expectedPath, got + "\n");
    console.log(`wrote  ${name}`);
    continue;
  }
  // Git may check the file out with CRLF line endings on Windows
  const want = fs.readFileSync(expectedPath, "utf8").replace(/\r\n/g, "\n").trimEnd();
  if (got === want) {
    console.log(`ok     ${name}`);
  } else {
    failed++;
    console.log(`DIFFERS ${name}`);
    const a = want.split("\n");
    const b = got.split("\n");
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] !== b[i]) {
        if (a[i] !== undefined) console.log(`  - ${a[i]}`);
        if (b[i] !== undefined) console.log(`  + ${b[i]}`);
      }
    }
  }
}

console.log(failed ? `\n${failed} of ${fixtures.length} guides differ` : `\nAll ${fixtures.length} guides match`);
process.exit(failed ? 1 : 0);
