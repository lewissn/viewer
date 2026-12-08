/**
 * The part numbers printed on panel labels (and on the customer's exploded
 * diagrams), from PolyBoard's labelled ERP export: the project CSV saved at
 * the tooling check since 18 Nov 2026. A panel row there reads
 *
 *   project,cabinet,part,length,width,material,number
 *   Earl Deng - 13086,UPPER 1-A,Left Side,720.00,300.00,1----sig - SAGE …,3
 *
 * A cabinet placed more than once is lettered per copy ("UPPER 1-A",
 * "UPPER 1-B"), and from the second copy PolyBoard appends the copy's
 * number to each part name ("Top1", "Fixed Shelf [1]2"); that is taken off
 * here. Numbers run from 1 within each copy. The rows after the panels
 * are hardware ("HAFELE REAR HOLE,4") and are skipped.
 *
 * Each label also carries three codes: a QR of the project, and barcodes of
 * the cabinet and of the number. readScan() says which a scanned value is.
 *
 * Pure.
 */

export interface PanelLabel {
  /** Part name as PolyBoard writes it: "Left Side", "Door 1 (Double) [1]" */
  name: string;
  number: number;
  /** mm, as exported */
  length: number;
  width: number;
}

export interface CabinetLabels {
  /** The cabinet as its labels name it: "UPPER 1-A" */
  cabinet: string;
  parts: PanelLabel[];
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Every cabinet's labelled panels, keyed by the cabinet as labelled
 * (lower case). Null when the file isn't the labelled layout (an older
 * export has no numbers).
 */
export function readLabelledCsv(text: string): Map<string, CabinetLabels> | null {
  const table = new Map<string, CabinetLabels>();
  let panels = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = splitCsvLine(line);
    if (cells.length !== 7) continue;
    const [, cabinet, name, length, width, , number] = cells;
    const n = Number(number);
    if (!cabinet || !name || !Number.isInteger(n) || n < 1) continue;
    // "UPPER 1-B": the second copy, its part names ending "1"
    const copy = /-([A-Z])$/.exec(cabinet.trim());
    const copyIndex = copy ? copy[1].charCodeAt(0) - 65 : 0;
    const suffix = String(copyIndex);
    const part = copyIndex > 0 && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
    const k = key(cabinet);
    let entry = table.get(k);
    if (!entry) table.set(k, (entry = { cabinet, parts: [] }));
    entry.parts.push({ name: part, number: n, length: Number(length) || 0, width: Number(width) || 0 });
    panels++;
  }
  return panels > 0 ? table : null;
}

/** "A" for the first copy, "B" for the second… */
const copyLetter = (index: number) => String.fromCharCode(65 + index);

/**
 * The labels for one cabinet of the guide: PolyBoard's cabinet name, which
 * copy it is, and how many copies the project places.
 */
export function labelsForCabinet(
  table: Map<string, CabinetLabels>,
  code: string,
  index: number,
  copies: number
): CabinetLabels | null {
  const tries = copies > 1 ? [`${code}-${copyLetter(index)}`] : [code, `${code}-A`];
  for (const t of tries) {
    const found = table.get(key(t));
    if (found) return found;
  }
  return null;
}

/**
 * A part name without PolyBoard's endings for pieces of one part: "Back_1"
 * and "Back_2" (a back in two halves), "Door 1 (Double) [1]_2" (a pair),
 * "Bookcase FF [1]_LU" (a face frame's left upright)
 */
const baseName = (n: string) => key(n).replace(/(_[a-z0-9]+)+$/, "");

/**
 * The label numbers of a panel by its name: its own, or, when the labels
 * number its pieces separately (two halves of a back, a pair of doors, a
 * face frame), all of theirs. Same-named pieces are the same size, so
 * either label fits either.
 */
export function numbersFor(labels: CabinetLabels | undefined | null, partName: string): number[] {
  if (!labels) return [];
  const k = key(partName);
  let found = labels.parts.filter((p) => key(p.name) === k);
  if (found.length === 0) {
    const b = baseName(partName);
    found = labels.parts.filter((p) => baseName(p.name) === b);
  }
  return found.map((p) => p.number).sort((a, b) => a - b);
}

/** Whether two part names are one panel, or pieces of one (see numbersFor) */
export function samePart(a: string, b: string): boolean {
  return key(a) === key(b) || baseName(a) === baseName(b);
}

/** "Part 3", "Part 7 or 8", or "Parts 20–24" for a run */
export function partNumberText(numbers: number[]): string | null {
  if (numbers.length === 0) return null;
  if (numbers.length === 1) return `Part ${numbers[0]}`;
  const first = numbers[0];
  const last = numbers[numbers.length - 1];
  if (numbers.length > 2 && last - first === numbers.length - 1) return `Parts ${first}–${last}`;
  return `Part ${numbers.slice(0, -1).join(", ")} or ${last}`;
}

export type LabelScan =
  | { kind: "part"; number: number }
  | { kind: "project"; value: string }
  | { kind: "cabinet"; value: string };

/** What a code read off a panel label is: its part number, project, or cabinet */
export function readScan(raw: string): LabelScan | null {
  const v = raw.trim();
  if (!v) return null;
  if (/^\d{1,3}$/.test(v)) return { kind: "part", number: Number(v) };
  if (/^.+ - \d+$/.test(v)) return { kind: "project", value: v };
  if (v.length <= 40) return { kind: "cabinet", value: v };
  return null;
}

/** Whether a scanned cabinet code is this cabinet's (case and spacing aside) */
export function sameCabinet(scanned: string, labels: CabinetLabels | undefined | null): boolean {
  if (!labels) return false;
  const squash = (s: string) => s.toLowerCase().replace(/\s+/g, "");
  return squash(scanned) === squash(labels.cabinet);
}

/**
 * The panel a scanned label is for, among a guide's cabinets: by the
 * cabinet barcode, or, with only one labelled cabinet, by the number alone.
 * Otherwise a message for the customer.
 */
export function findScannedPanel<C extends { panelLabels?: CabinetLabels }>(
  cabinets: C[],
  cabinetCode: string | null,
  number: number
): { ok: true; cabinet: C; labels: CabinetLabels; part: PanelLabel } | { ok: false; message: string } {
  const labelled = cabinets.filter((c) => c.panelLabels);
  const cabinet = cabinetCode
    ? labelled.find((c) => sameCabinet(cabinetCode, c.panelLabels))
    : labelled.length === 1
      ? labelled[0]
      : undefined;
  if (!cabinet?.panelLabels) {
    return {
      ok: false,
      message: cabinetCode
        ? `That label is for cabinet ${cabinetCode}, which isn't in this guide.`
        : "Hold the whole label in view, so its cabinet barcode is read too.",
    };
  }
  const part = cabinet.panelLabels.parts.find((p) => p.number === number);
  if (!part) return { ok: false, message: `Cabinet ${cabinet.panelLabels.cabinet} has no part ${number}.` };
  return { ok: true, cabinet, labels: cabinet.panelLabels, part };
}
