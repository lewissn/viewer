/**
 * Import from a whole-project model.
 *
 * Splits each project .3ds into cabinets in the browser, then hands each one
 * to the normal upload path as a synthetic per-cabinet export: its own .3ds
 * (re-origined like PolyBoard's), the textures it uses, its part names and
 * fittings. Nothing about the guide changes — it is still built from the
 * mesh names in the cabinet's model.
 *
 * With the project's 3D DXF export beside the .3ds, the cabinets, their
 * PolyBoard names and which fitting belongs to which cabinet come from the
 * DXF. When there is no .3ds, or it is from another revision than the DXF
 * (the DXF is re-exported when a design is checked, the .3ds often isn't),
 * the model itself is drawn from the DXF (dxfModel.ts), in plain colours.
 * Only with no DXF are the cabinets worked out from how PolyBoard writes the
 * .3ds.
 */

import { materialTextures, read3ds, write3ds, type ThreeDsFile } from "./threeDs";
import {
  baseName,
  describeGroup,
  dxfMismatch,
  groupDimensions,
  groupObjects,
  groupOffset,
  splitProject,
  splitProjectByDxf,
  type GroupDimensions,
  type GroupKind,
  type ProjectSplit,
  type SplitGroup,
} from "./splitProject";
import { readPolyboardDxf, type DxfStructure } from "./polyboardDxf";
import { dxfModel } from "./dxfModel";
import {
  assignFittings,
  fittingLabel,
  parseHardwareList,
  type FittingsSource,
  type HardwareBlock,
  type ProjectCabinets,
} from "./hardwareFittings";
import { hardwareListOrder, readPolyboardProject, type ProjectFitting } from "./polyboardProject";
import { classifyPart } from "./classifyPart";
import { assessReadiness, type Readiness } from "./assembly/readiness";
import type { DetectedCabinet, ImportEntry, ProjectModelSource } from "./importFolder";
import type { FittingLocation } from "./projects";

/** A project saved this long after its model was exported is worth flagging. */
const STALE_AFTER_MS = 60_000;

export interface SplitCandidate {
  /** Stable id for review-screen state */
  key: string;
  kind: GroupKind;
  /**
   * Starting name: the PolyBoard cabinet name ("980 DOUBLE") when a 3D DXF
   * gave one, else a description, e.g. "Base unit · 1393 wide · 3 doors · 2 dividers"
   */
  suggestedName: string;
  dims: GroupDimensions;
  panelCount: number;
  hardwareCount: number;
  /** Panel names as a CSV would list them, for the saved parts list */
  partNames: string[];
  /** Guide groups the panels fall into */
  groupKeys: string[];
  fittings: FittingsSource;
  /** Each fitting mesh's panel and face, by mesh name, when a 3D DXF gave them */
  fittingLocations?: Record<string, FittingLocation>;
  /** Whether its guide can go to the customer as it is, from the exports alone */
  readiness: Readiness;
  textures: ImportEntry[];
  /** Project model it came from */
  modelPath: string;
  /** Write the cabinet's own .3ds */
  build: () => Uint8Array<ArrayBuffer>;
}

export interface StaleModel {
  modelPath: string;
  projectPath: string;
  /** How much later the project was saved, in ms */
  newerBy: number;
}

export interface ProjectSplitResult {
  candidates: SplitCandidate[];
  stale: StaleModel[];
  warnings: string[];
}

function fileName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
}

/** Only the textures a cabinet's materials use; all of them if none match. */
function texturesFor(
  file: ThreeDsFile,
  group: SplitGroup,
  textures: ImportEntry[],
  byMaterial: Map<string, string>
): ImportEntry[] {
  const wanted = new Set<string>();
  for (const o of groupObjects(group)) {
    for (const m of o.materials) {
      const tex = byMaterial.get(m);
      if (tex) wanted.add(fileName(tex).toLowerCase());
    }
  }
  const matched = textures.filter((t) => wanted.has(fileName(t.path).toLowerCase()));
  return matched.length > 0 || wanted.size === 0 ? matched : textures;
}

/** A group's fitting placements keyed by mesh name, as the cabinet's .3ds names them. */
function fittingLocations(group: SplitGroup): Record<string, FittingLocation> | undefined {
  if (!group.placements) return undefined;
  const out: Record<string, FittingLocation> = {};
  for (const [o, { part, face }] of group.placements) {
    const label = fittingLabel(o);
    out[o.name] = label ? { part, face, label } : { part, face };
  }
  return out;
}

/** "3 days", "40 minutes" */
function describeGap(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 120) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hours`;
  return `${Math.round(hours / 24)} days`;
}

export function staleMessage(s: StaleModel): string {
  const what = /\.dxf$/i.test(s.modelPath) ? "3D DXF" : ".3ds";
  return (
    `${fileName(s.projectPath)} was saved ${describeGap(s.newerBy)} after ${fileName(s.modelPath)} ` +
    `was exported, so the model may not match the final design. Re-export the project ${what} from ` +
    `PolyBoard and import again.`
  );
}

/**
 * What the PolyBoard project says about the split cabinets, when they carry
 * their PolyBoard names (split by a 3D DXF). Without the project file the
 * DXF's names still give the hardware list's order.
 */
async function projectCabinets(
  groups: SplitGroup[],
  projectFile: ImportEntry | undefined,
  warnings: string[]
): Promise<ProjectCabinets | undefined> {
  const named = [...new Set(groups.flatMap((g) => (g.name ? [g.name] : [])))];
  if (!named.length) return undefined;
  const fittings = new Map<string, ProjectFitting[]>();
  let names = named;
  if (projectFile) {
    try {
      const project = readPolyboardProject(new Uint8Array(await projectFile.data.arrayBuffer()));
      for (const w of project.warnings) warnings.push(`${fileName(projectFile.path)}: ${w}`);
      const inProject = project.cabinets.map((c) => c.name);
      const missing = named.filter((n) => !inProject.includes(n));
      if (missing.length) {
        warnings.push(
          `${fileName(projectFile.path)} has no cabinet named ${missing.join(", ")} — it looks like ` +
            `another revision of the design, so it wasn't used.`
        );
      } else {
        names = inProject;
        for (const c of project.cabinets) fittings.set(c.name, c.fittings);
      }
    } catch (err) {
      warnings.push(`${fileName(projectFile.path)}: ${err instanceof Error ? err.message : "could not be read."}`);
    }
  }
  return { listOrder: hardwareListOrder(names), fittings };
}

/** PolyBoard writes DXF in the Windows ANSI code page, not UTF-8. */
async function readDxfText(entry: ImportEntry): Promise<string> {
  return new TextDecoder("windows-1252").decode(await entry.data.arrayBuffer());
}

/**
 * Split every project model into review candidates.
 */
export async function splitProjectModels(sources: ProjectModelSource[]): Promise<ProjectSplitResult> {
  const candidates: SplitCandidate[] = [];
  const stale: StaleModel[] = [];
  const warnings: string[] = [];

  for (const [m, source] of sources.entries()) {
    // No .3ds at all: the source's model is the DXF, and the model is drawn from it
    const dxfOnly = /\.dxf$/i.test(source.model.path);
    const modelName = fileName(source.model.path);

    const projectTime = source.projectFile?.lastModified;
    for (const exported of dxfOnly ? [source.dxf] : [source.model, source.dxf]) {
      const modelTime = exported?.lastModified;
      if (source.projectFile && exported && modelTime && projectTime && projectTime - modelTime > STALE_AFTER_MS) {
        stale.push({
          modelPath: exported.path,
          projectPath: source.projectFile.path,
          newerBy: projectTime - modelTime,
        });
      }
    }

    let dxf: DxfStructure | null = null;
    const dxfName = source.dxf ? fileName(source.dxf.path) : "";
    if (source.dxf) {
      try {
        dxf = readPolyboardDxf(await readDxfText(source.dxf), dxfName.replace(/\.dxf$/i, ""), { faces: true });
      } catch (err) {
        warnings.push(`${dxfName}: ${err instanceof Error ? err.message : "could not be read."}`);
      }
    }

    let file: ThreeDsFile | null = null;
    if (!dxfOnly) {
      try {
        file = read3ds(new Uint8Array(await source.model.data.arrayBuffer()));
      } catch (err) {
        warnings.push(`${modelName}: ${err instanceof Error ? err.message : "could not be read."}`);
      }
    }

    let split: ProjectSplit | null = file && dxf ? splitProjectByDxf(file.objects, dxf) : null;
    if (!split && dxf) {
      // No .3ds, or one from another revision: draw the model from the DXF,
      // which has every panel and fitting, without the .3ds's textures
      if (file) {
        const modelTime = source.model.lastModified;
        const dxfTime = source.dxf!.lastModified;
        const modelOlder = modelTime && dxfTime && dxfTime - modelTime > STALE_AFTER_MS;
        warnings.push(
          `${dxfName} doesn't line up with ${modelName} (${dxfMismatch(file.objects, dxf)})` +
            (modelOlder ? `: the .3ds was exported ${describeGap(dxfTime - modelTime)} before the DXF` : "") +
            `. The model was drawn from the DXF instead, in plain colours rather than the .3ds's textures.`
        );
      }
      try {
        const drawn = read3ds(dxfModel(dxf));
        split = splitProjectByDxf(drawn.objects, dxf);
        if (split) {
          file = drawn;
          // The .3ds wasn't used, so how old it is doesn't matter
          for (let i = stale.length - 1; i >= 0; i--) if (stale[i].modelPath === source.model.path && !dxfOnly) stale.splice(i, 1);
        }
        else warnings.push(`${dxfName}: the model drawn from it couldn't be split into cabinets.`);
      } catch (err) {
        warnings.push(`${dxfName}: no model could be drawn from it (${err instanceof Error ? err.message : String(err)}).`);
      }
    }
    if (!file) continue;
    const splitBy: "dxf" | "guessed" = split ? "dxf" : "guessed";
    split ??= splitProject(file.objects);
    for (const w of split.warnings) warnings.push(`${modelName}: ${w}`);

    const blocks: HardwareBlock[] = [];
    for (const list of source.hardwareLists) {
      blocks.push(...parseHardwareList(await list.data.text()));
    }
    const fittings = assignFittings(
      split.groups,
      blocks,
      await projectCabinets(split.groups, source.projectFile, warnings)
    );
    const byMaterial = materialTextures(file);

    split.groups.forEach((group, g) => {
      const partNames = group.panels.map((p) => baseName(p.name));
      const groupKeys = [...new Set(partNames.map((n) => classifyPart(n).groupKey))].sort();
      candidates.push({
        key: `${m}:${g}`,
        kind: group.kind,
        suggestedName: group.name ?? describeGroup(group),
        dims: groupDimensions(group),
        panelCount: group.panels.length,
        hardwareCount: group.hardware.length,
        partNames,
        groupKeys,
        fittings: fittings[g],
        readiness: assessReadiness({
          kind: group.kind,
          name: group.name,
          groupKeys,
          fittings: fittings[g].fittings,
          unrecognisedFittings: fittings[g].unrecognised,
          split: splitBy,
        }),
        fittingLocations: fittingLocations(group),
        textures: texturesFor(file, group, source.textures, byMaterial),
        modelPath: source.model.path,
        build: () => write3ds(file, groupObjects(group), groupOffset(group)),
      });
    });
  }

  return { candidates, stale, warnings };
}

/** Readable, storage-safe file stem from a cabinet name. */
function fileStem(name: string): string {
  return (
    name
      .replace(/·/g, "-")
      .replace(/[^\w\s.-]+/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || "cabinet"
  );
}

/**
 * Turn the chosen candidates into cabinets for the upload path, numbering
 * repeated names the way repeated per-cabinet exports are.
 */
export function candidatesToCabinets(
  chosen: { candidate: SplitCandidate; name: string }[]
): DetectedCabinet[] {
  const counts = new Map<string, number>();
  return chosen.map(({ candidate, name }) => {
    const code = name.trim() || candidate.suggestedName;
    const index = counts.get(code) ?? 0;
    counts.set(code, index + 1);

    const bytes = candidate.build();
    const model: ImportEntry = {
      path: `${fileStem(code)}${index ? ` ${index + 1}` : ""}.3ds`,
      size: bytes.byteLength,
      data: new Blob([bytes]),
    };

    return {
      code,
      index,
      model,
      textures: candidate.textures,
      prepared: {
        parts: candidate.partNames,
        fittings: candidate.fittings.fittings,
        warnings: candidate.fittings.notes,
        fittingLocations: candidate.fittingLocations,
        readiness: candidate.readiness,
      },
    };
  });
}
