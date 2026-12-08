/**
 * Checks lib/panelLabels.ts: npx tsx scripts/test-panel-labels.ts
 */
import assert from "node:assert/strict";
import {
  labelsForCabinet,
  numbersFor,
  partNumberText,
  readLabelledCsv,
  readScan,
  sameCabinet,
  findScannedPanel,
} from "../lib/panelLabels";

const csv = [
  "Earl Deng - 13086,BASE 2,Top,563.60,402.60,1----sig - SAGE - soft3 - sp; 18.20,1",
  "Earl Deng - 13086,BASE 2,Left Side,681.80,431.80,1----sig - SAGE - soft3 - sp; 18.20,3",
  "Earl Deng - 13086,UPPER 1-A,Door 1 (Double) [1],720.00,297.00,1----sig - SAGE - soft3 - sp; 18.20,7",
  "Earl Deng - 13086,UPPER 1-A,Door 1 (Double) [1],720.00,297.00,1----sig - SAGE - soft3 - sp; 18.20,8",
  "Earl Deng - 13086,UPPER 1-B,Left Side1,720.00,300.00,1----sig - SAGE - soft3 - sp; 18.20,3",
  "Earl Deng - 13086,UPPER 1-C,Fixed Shelf [1]2,560.00,280.00,1----sig - SAGE - soft3 - sp; 18.20,6",
  "HAFELE REAR HOLE,4",
  "30mm Panhead Screw (Back Panel),14",
].join("\r\n");

const table = readLabelledCsv(csv);
assert.ok(table, "labelled layout read");
assert.equal(table.size, 4);

// A single placement: by its name; copies: lettered
const base2 = labelsForCabinet(table, "BASE 2", 0, 1);
assert.equal(base2?.cabinet, "BASE 2");
assert.equal(labelsForCabinet(table, "UPPER 1", 1, 2)?.cabinet, "UPPER 1-B");
assert.equal(labelsForCabinet(table, "UPPER 1", 0, 2)?.cabinet, "UPPER 1-A");
assert.equal(labelsForCabinet(table, "NOT THERE", 0, 1), null);

// Numbers by name, case and spacing aside; a pair gives both
assert.deepEqual(numbersFor(base2, "left  side"), [3]);
const upperA = labelsForCabinet(table, "UPPER 1", 0, 2);
assert.deepEqual(numbersFor(upperA, "Door 1 (Double) [1]"), [7, 8]);
assert.deepEqual(numbersFor(base2, "Back"), []);
assert.equal(partNumberText([3]), "Part 3");
assert.equal(partNumberText([7, 8]), "Part 7 or 8");
assert.equal(partNumberText([]), null);

// Later copies: PolyBoard's copy number taken off the part name
assert.deepEqual(numbersFor(labelsForCabinet(table, "UPPER 1", 1, 3), "Left Side"), [3]);
assert.deepEqual(numbersFor(labelsForCabinet(table, "UPPER 1", 2, 3), "Fixed Shelf [1]"), [6]);

// Pieces numbered separately: halves of a back, a pair, a face frame
const pieces = readLabelledCsv(
  ["Back_1,5", "Back_2,6", "Door 1 (Double) [1]_1,9", "Door 1 (Double) [1]_2,10", "Bookcase FF [1]_UCB,20", "Bookcase FF [1]_LU,21", "Bookcase FF [1]_RU,22"]
    .map((r) => { const [n, k] = r.split(","); return `P - 1,LDC,${n},1,1,m,${k}`; })
    .join("\n")
)!;
const ldc = labelsForCabinet(pieces, "LDC", 0, 1);
assert.deepEqual(numbersFor(ldc, "Back"), [5, 6]);
assert.deepEqual(numbersFor(ldc, "Door 1 (Double) [1]"), [9, 10]);
assert.deepEqual(numbersFor(ldc, "Bookcase FF [1]_LU"), [21]);
assert.deepEqual(numbersFor(ldc, "Bookcase FF [1]"), [20, 21, 22]);
assert.equal(partNumberText([20, 21, 22]), "Parts 20–22");
assert.equal(partNumberText([5, 9, 12]), "Part 5, 9 or 12");

// An older export, without numbers
assert.equal(readLabelledCsv("1----sig - SAGE - soft3 - sp; 18.20,853.60,210.00,Top"), null);

// The three codes on a label
assert.deepEqual(readScan(" 12 "), { kind: "part", number: 12 });
assert.deepEqual(readScan("Earl Deng - 13086"), { kind: "project", value: "Earl Deng - 13086" });
assert.deepEqual(readScan("UPPER 1-A"), { kind: "cabinet", value: "UPPER 1-A" });
assert.equal(sameCabinet("upper1-a", upperA), true);
assert.equal(sameCabinet("UPPER 1-B", upperA), false);

// Scans: by cabinet barcode, or by number alone with one cabinet
const two = [
  { cabinetId: "a", panelLabels: labelsForCabinet(table, "UPPER 1", 0, 2)! },
  { cabinetId: "b", panelLabels: labelsForCabinet(table, "UPPER 1", 1, 3)! },
];
assert.equal(findScannedPanel(two, "UPPER 9", 1).ok, false);
assert.equal(findScannedPanel(two, null, 3).ok, false, "two cabinets: the number alone isn't enough");
assert.ok(findScannedPanel([two[0]], null, 7).ok, "one cabinet: the number alone is");
const missing = findScannedPanel(two, "UPPER 1-A", 99);
assert.ok(!missing.ok && missing.message.includes("no part 99"));

console.log("panel labels: all checks pass");
