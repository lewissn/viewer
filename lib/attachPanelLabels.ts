import type { DetectedCabinet, ProjectModelSource } from "./importFolder";
import { labelsForCabinet, readLabelledCsv, type CabinetLabels } from "./panelLabels";

/**
 * Give each cabinet split from a project the part numbers on its labels,
 * from the project's labelled CSV (panelLabels.ts). Cabinets are named by
 * PolyBoard's cabinet name, whatever staff renamed them to; copies of one
 * cabinet go in the order they were split. Unchanged when no source has a
 * labelled CSV (exports before 18 Nov 2026).
 */
export async function attachPanelLabels(
  cabinets: DetectedCabinet[],
  polyboardNames: string[],
  sources: ProjectModelSource[]
): Promise<DetectedCabinet[]> {
  const tables: Map<string, CabinetLabels>[] = [];
  for (const s of sources) {
    if (!s.projectCsv) continue;
    const table = readLabelledCsv(await s.projectCsv.data.text());
    if (table) tables.push(table);
  }
  if (tables.length === 0) return cabinets;

  const copies = new Map<string, number>();
  for (const n of polyboardNames) copies.set(n, (copies.get(n) ?? 0) + 1);
  const seen = new Map<string, number>();
  return cabinets.map((cabinet, i) => {
    const name = polyboardNames[i] ?? cabinet.code;
    const index = seen.get(name) ?? 0;
    seen.set(name, index + 1);
    let labels: CabinetLabels | null = null;
    for (const t of tables) labels ??= labelsForCabinet(t, name, index, copies.get(name) ?? 1);
    if (!labels || !cabinet.prepared) return cabinet;
    return { ...cabinet, prepared: { ...cabinet.prepared, labels } };
  });
}
