/**
 * Automatic guide build: from one order's PolyBoard exports to the cabinets
 * of its assembly guide, each judged by the readiness check.
 *
 * Does what a person does on the import page, with the import page's
 * defaults: split the project .3ds into cabinets (by its 3D DXF where it has
 * one), keep the cabinets and leave loose parts out, keep PolyBoard's cabinet
 * names. On top of that it builds every cabinet's guide headlessly, so the
 * step check counts toward readiness, which the import page can't do.
 *
 * The model comes from the .3ds when it matches the 3D DXF, else it is drawn
 * from the DXF (projectSplitImport.ts), so an order needs only its DXF: the
 * file re-exported when a design is checked. With neither, a doors order is
 * still recognised from its fittings list; anything else is held.
 *
 * Pure: no storage or database. The build API route saves the result.
 */

import { classifyPart } from "../classifyPart";
import { resolveFittingsWithReport } from "../fittings";
import { parseHardwareList } from "../hardwareFittings";
import { detectProject, stripCommonRoot, type DetectedCabinet, type ImportEntry } from "../importFolder";
import { readPolyboardDxf } from "../polyboardDxf";
import { attachPanelLabels } from "../attachPanelLabels";
import { candidatesToCabinets, splitProjectModels, staleMessage } from "../projectSplitImport";
import { baseName } from "../splitProject";
import { assessReadiness, type Readiness, type ReadinessStatus } from "./readiness";
import { buildGuideHeadless } from "./headlessGuide";

export interface AutoCabinet {
  /** PolyBoard's cabinet name, or a description when the split was guessed */
  name: string;
  status: ReadinessStatus;
  reasons: string[];
  /** Steps in its guide; absent when no guide was built (doors only, loose parts) */
  steps?: number;
  /** Ready to upload and save, for cabinets that go in the guide */
  cabinet?: DetectedCabinet;
}

export interface OrderGuideBuild {
  /** Order number from the folder name ("13692") */
  order: string;
  customerName: string;
  folderName: string;
  /**
   * The whole order: "hold" if any cabinet is held, else "ready" if any
   * cabinet has a guide, else "doors-only", else "no-guide".
   */
  status: ReadinessStatus;
  /** Why the order is held (or has no guide), one sentence each, naming the cabinet */
  reasons: string[];
  cabinets: AutoCabinet[];
  /** Worth knowing but not holding the guide for, e.g. the project saved after its exports */
  notes: string[];
}

/** Cabinets that go into the saved guide. */
const IN_GUIDE = new Set<ReadinessStatus>(["ready", "hold", "doors-only"]);

export async function buildOrderGuides(files: ImportEntry[], rootFolderName: string): Promise<OrderGuideBuild> {
  const { root, entries } = stripCommonRoot(files);
  const detection = detectProject(entries, root || rootFolderName);
  const base = {
    order: detection.projectId,
    customerName: detection.customerName,
    folderName: rootFolderName,
  };

  if (detection.projectModels.length === 0) {
    if (detection.cabinets.length > 0) {
      return {
        ...base,
        status: "hold",
        reasons: ["Exported as separate cabinet files, not one project .3ds: import it by hand on the viewer."],
        cabinets: [],
        notes: detection.warnings,
      };
    }
    // The detection's own warning here ("No cabinets found…") is what this explains
    return { ...base, ...(await withoutModel(entries)), cabinets: [], notes: [] };
  }

  const split = await splitProjectModels(detection.projectModels);
  const notes = [...detection.warnings, ...split.warnings, ...split.stale.map(staleMessage)];
  const candidates = split.candidates.filter((c) => c.kind === "cabinet");

  // No carcass anywhere: doors for a carcass the customer has, a replacement
  // panel or loose parts. Told apart by the DXF's panels and the fittings list.
  if (candidates.length === 0 && split.candidates.length > 0) {
    const loose = split.candidates.length;
    return {
      ...base,
      ...(await withoutModel(entries)),
      cabinets: [],
      notes: [
        ...notes.filter((n) => !n.includes("No cabinet carcass")),
        `${loose} group${loose === 1 ? "" : "s"} of parts with no carcass.`,
      ],
    };
  }
  // With each panel's label number, when the export has them
  const detected = await attachPanelLabels(
    candidatesToCabinets(candidates.map((candidate) => ({ candidate, name: candidate.suggestedName }))),
    candidates.map((c) => c.suggestedName),
    detection.projectModels
  );

  const cabinets: AutoCabinet[] = [];
  for (const [i, c] of candidates.entries()) {
    const cabinet = detected[i];
    let readiness: Readiness = c.readiness;
    let steps: number | undefined;
    if (readiness.status === "ready" || readiness.status === "hold") {
      const model = new Uint8Array(await cabinet.model.data.arrayBuffer());
      try {
        const guide = buildGuideHeadless(model, {
          fittingLocations: c.fittingLocations,
          fittings: c.fittings.fittings,
        });
        steps = guide.steps.length;
        readiness = assessReadiness({
          kind: c.kind,
          name: c.suggestedName,
          groupKeys: c.groupKeys,
          fittings: c.fittings.fittings,
          unrecognisedFittings: c.fittings.unrecognised,
          split: c.readiness.reasons.some((r) => r.startsWith("Cabinets were worked out")) ? "guessed" : "dxf",
          validationIssues: guide.validationIssues,
        });
      } catch (err) {
        readiness = {
          status: "hold",
          reasons: [`The guide could not be built: ${err instanceof Error ? err.message : String(err)}`],
        };
      }
    }
    cabinets.push({
      name: cabinet.code + (cabinet.index ? ` (${cabinet.index + 1})` : ""),
      status: readiness.status,
      reasons: readiness.reasons,
      steps,
      cabinet: IN_GUIDE.has(readiness.status) ? { ...cabinet, prepared: { ...cabinet.prepared!, readiness } } : undefined,
    });
  }

  const loose = split.candidates.length - candidates.length;
  if (loose > 0) notes.push(`${loose} group${loose === 1 ? "" : "s"} of loose parts left out of the guide.`);

  const has = (s: ReadinessStatus) => cabinets.some((c) => c.status === s);
  const status: ReadinessStatus = has("hold")
    ? "hold"
    : has("ready")
      ? "ready"
      : has("doors-only")
        ? "doors-only"
        : cabinets.length === 0 && split.candidates.length === 0
          ? "hold"
          : "no-guide";
  // (A .3ds that doesn't match the DXF no longer holds a guide: the model is
  // drawn from the DXF instead, and the notes say so.)
  const reasons =
    cabinets.length === 0 && split.candidates.length === 0
      ? ["No cabinets could be read from the exports."]
      : cabinets.filter((c) => c.status === status && status !== "ready").flatMap((c) => c.reasons.map((r) => `${c.name}: ${r}`));

  return { ...base, status, reasons, cabinets, notes };
}

/**
 * Exports with no cabinet carcass in them: doors only (fronts with no carcass
 * joints), a replacement panel or loose parts. Told apart by the 3D DXF's
 * panels and the fittings list, with the readiness rules.
 */
async function withoutModel(entries: ImportEntry[]): Promise<{ status: ReadinessStatus; reasons: string[] }> {
  const ext = (e: ImportEntry) => e.path.slice(e.path.lastIndexOf(".") + 1).toLowerCase();
  const dxf = entries.find((e) => ext(e) === "dxf");
  const lists = entries.filter((e) => ext(e) === "txt");
  if (!dxf) {
    return { status: "hold", reasons: ["No .3ds or 3D DXF in the exports, so there is nothing to build a guide from."] };
  }

  let parts: string[];
  try {
    const text = new TextDecoder("windows-1252").decode(await dxf.data.arrayBuffer());
    parts = readPolyboardDxf(text)
      .leaves.filter((l) => l.kind === "panel")
      .map((l) => baseName(l.part));
  } catch (err) {
    return { status: "hold", reasons: [`The 3D DXF could not be read: ${err instanceof Error ? err.message : String(err)}`] };
  }
  const rows: { name: string; qty: number }[] = [];
  for (const list of lists) {
    for (const block of parseHardwareList(await list.data.text())) rows.push(...block.rows);
  }
  const { fittings } = resolveFittingsWithReport(rows);
  const groupKeys = [...new Set(parts.map((p) => classifyPart(p).groupKey))];
  const verdict = assessReadiness({ kind: "cabinet", groupKeys, fittings });

  if (verdict.status === "doors-only") {
    return { status: "doors-only", reasons: ["Doors only, with no carcass: no build guide needed."] };
  }
  if (verdict.status === "no-guide") return verdict;
  return {
    status: "hold",
    reasons: ["The fittings list has carcass joints, but no cabinet carcass could be found in the 3D DXF: import it by hand on the viewer."],
  };
}
