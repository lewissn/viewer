/**
 * Guide readiness: whether a cabinet's guide can go to the customer as it is.
 *
 * The guide is built from the exports alone, so it is only as good as they
 * are. Anything the import can tell is missing or doubtful holds the guide
 * back for a person to look at, with the reasons, instead of sending a
 * customer a guide that is wrong:
 *
 * - The model was split by guesswork (no 3D DXF, or a DXF from a different
 *   revision than the .3ds), so cabinet boundaries and names are uncertain.
 * - The hardware list names fittings the catalogue doesn't know, so the
 *   customer's fittings list would silently miss them.
 * - Adjustable shelves with no shelf pins listed (PolyBoard's "Regular
 *   drillings" add the holes but no pins).
 * - The step validator still finds a step that can't be done.
 *
 * Some cabinets shouldn't get a carcass guide at all: loose parts and
 * replacement panels get none, and doors for an existing carcass get the
 * short doors-only card instead.
 *
 * Pure module, shared by the import page, the saved project and the audit
 * scripts.
 */

export type ReadinessStatus = "ready" | "hold" | "doors-only" | "no-guide";

export interface ReadinessInput {
  /** From the split: "cabinet", or "loose" for parts that aren't one */
  kind?: string;
  /** The cabinet's name, as PolyBoard or the shop gave it */
  name?: string;
  /** Guide groups the cabinet's panels fall into */
  groupKeys: string[];
  /** Resolved fittings, by catalogue id */
  fittings: { partId: string; qty: number }[];
  /** Hardware-list names the catalogue doesn't cover */
  unrecognisedFittings?: string[];
  /**
   * How the cabinet was cut out of the project model: by its 3D DXF, by
   * guesswork (no DXF, or one that didn't match), or not at all (a
   * per-cabinet export).
   */
  split?: "dxf" | "guessed" | "none";
  /** Step-validator issues left after repair, when the guide has been built */
  validationIssues?: number;
}

export interface Readiness {
  status: ReadinessStatus;
  /** Why it isn't "ready", one plain sentence each, for the shop */
  reasons: string[];
}

/** Fittings that join carcass panels to each other */
const JOINT_FITTINGS = /^(RAFIX_|CLAMEX|BACK_CORNER_SCREW|KEKU)/;
/** Groups that make a carcass, as opposed to fronts on someone else's */
const CARCASS_GROUPS = new Set(["Left Side", "Right Side", "Top", "Bottom", "Back", "Vertical Division"]);

export function assessReadiness(input: ReadinessInput): Readiness {
  const groups = new Set(input.groupKeys);
  const has = (id: string) => input.fittings.some((f) => f.partId === id && f.qty > 0);
  const hasJoints = input.fittings.some((f) => JOINT_FITTINGS.test(f.partId) && f.qty > 0);
  const hasCarcass = [...groups].some((g) => CARCASS_GROUPS.has(g));
  const hasDoors = groups.has("Door") || [...groups].some((g) => g.startsWith("Drawer"));

  if (input.kind && input.kind !== "cabinet") {
    return { status: "no-guide", reasons: ["Loose parts, not a cabinet to assemble."] };
  }
  // Fronts with no joints: doors for a carcass the customer already has.
  // PolyBoard often models a stand-in frame for the opening, with no cams.
  if (hasDoors && !hasJoints) {
    return { status: "doors-only", reasons: ["Doors only: no carcass joints, so a doors card instead of a build guide."] };
  }
  if (!hasJoints || !hasCarcass) {
    return { status: "no-guide", reasons: ["No carcass joints in the model (a replacement panel or loose parts)."] };
  }

  const reasons: string[] = [];
  if (input.name && /replacement|\bonly\b/i.test(input.name)) {
    reasons.push(`Named "${input.name}": it may be a replacement or part order, not a full build.`);
  }
  if (input.split === "guessed") {
    reasons.push(
      "Cabinets were worked out from the .3ds alone: there was no 3D DXF, or it didn't match the .3ds. Re-export both from the final project."
    );
  }
  const unknown = [...new Set(input.unrecognisedFittings ?? [])];
  if (unknown.length) {
    reasons.push(`Fittings the catalogue doesn't know: ${unknown.map((n) => `"${n}"`).join(", ")}.`);
  }
  if (groups.has("Shelf") && !has("SHELF_PIN")) {
    reasons.push("Adjustable shelves but no shelf pins listed (Regular drillings?).");
  }
  const hangs = input.fittings.some((f) => /^(CABINET_HANGER|UNHANDED_BRACKET|SPIDER_BRACKET)$/.test(f.partId) && f.qty > 0);
  const stands = input.fittings.some((f) => /^(LEG_|THIN_LEG_|MINI_FOOT$)/.test(f.partId) && f.qty > 0);
  if (hangs && stands) {
    reasons.push("Both legs and wall hangers are listed: legs on a wall unit are usually a design slip.");
  }
  if (input.fittings.some((f) => !Number.isInteger(f.qty))) {
    reasons.push("A fitting has a part quantity.");
  }
  if (groups.has("Other")) {
    reasons.push("Some panels aren't a recognised part, so the guide doesn't know where they go.");
  }
  if (input.validationIssues) {
    reasons.push(
      `${input.validationIssues} step${input.validationIssues === 1 ? "" : "s"} the step check couldn't make work (a panel with no way in, or nothing to fix to).`
    );
  }

  return { status: reasons.length ? "hold" : "ready", reasons };
}
