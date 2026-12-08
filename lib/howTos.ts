/**
 * Short animated how-tos for the fittings customers handle most: what each
 * one is called, its captioned steps, and which build steps and fittings it
 * goes with. The 3D scenes that play them are in
 * app/assembly/how-to-scenes.ts, one per id here.
 *
 * Pure: no three.js, so the guide can list how-tos without loading it.
 */

export type HowToId = "rafix" | "hinge" | "shelfPin";

export interface HowTo {
  id: HowToId;
  /** Verb first: "Lock a Rafix cam" */
  title: string;
  /** One line for the list it's offered in */
  summary: string;
  /** Catalogue fittings it shows (lib/fittings.ts ids) */
  partIds: string[];
  /** The captions, one per animated step, in order */
  captions: string[];
}

export const HOW_TOS: Record<HowToId, HowTo> = {
  rafix: {
    id: "rafix",
    title: "Lock a Rafix cam",
    summary: "Pins in, cams in with the arrow to the edge, then a turn to lock.",
    partIds: ["RAFIX_CAM", "RAFIX_PIN", "RAFIX_PIN_SHORT"],
    captions: [
      "Screw the pin into its hole until the collar meets the panel.",
      "Press the cam into its round hole, with its arrow pointing to the panel's edge.",
      "Push the panels together so the pin goes into the edge and through the cam.",
      "Turn the cam clockwise with a screwdriver until it's snug. Don't over-tighten.",
    ],
  },
  hinge: {
    id: "hinge",
    title: "Fit and adjust a hinge",
    summary: "Plate on the side, hinge in the door, clip on, then adjust.",
    partIds: ["HINGE_PLATE", "FULL_HINGE_ARM", "HALF_HINGE_ARM", "INSET_HINGE_ARM"],
    captions: [
      "Screw the hinge plate to the inside of the cabinet side, at the marked holes.",
      "Press the hinge's round cup into the hole in the door and screw it in.",
      "Hook the front of the hinge onto the plate, then press the back until it clicks.",
      "Adjust for an even 3 mm gap: the plate sets the height, the hinge's screws set the side and depth.",
    ],
  },
  shelfPin: {
    id: "shelfPin",
    title: "Put in an adjustable shelf",
    summary: "Four pins at the same height, then rest the shelf on them.",
    partIds: ["SHELF_PIN"],
    captions: [
      "Push a pin into a hole on each side, front and back, all at the same height.",
      "Count the holes from the bottom so the four pins match.",
      "Lower the shelf onto the pins until it sits flat.",
    ],
  },
};

/** Panels whose joints are Rafix cams: carcass, dividers and rails */
const CAM_PANELS = /\b(side|top|bottom|division|divider|fixed shelf|rail|plinth|wall bar|stretcher)\b/i;
const DOOR_PANELS = /\bdoor\b/i;
const SHELF_PANELS = /\b(mobile|adjustable) shelf\b/i;

/**
 * The how-tos for one build step: from its panels' names, and only for
 * fittings this cabinet has.
 */
export function howTosForStep(
  step: { usesFittings?: boolean },
  panelNames: string[],
  cabinetPartIds: Iterable<string>
): HowTo[] {
  const has = new Set(cabinetPartIds);
  const hasAny = (ids: string[]) => ids.some((id) => has.has(id));
  const out: HowTo[] = [];
  if (step.usesFittings && hasAny(HOW_TOS.rafix.partIds) && panelNames.some((n) => CAM_PANELS.test(n))) {
    out.push(HOW_TOS.rafix);
  }
  if (hasAny(HOW_TOS.hinge.partIds) && panelNames.some((n) => DOOR_PANELS.test(n))) {
    out.push(HOW_TOS.hinge);
  }
  if (hasAny(HOW_TOS.shelfPin.partIds) && panelNames.some((n) => SHELF_PANELS.test(n))) {
    out.push(HOW_TOS.shelfPin);
  }
  return out;
}

/** The how-to for a catalogue fitting, if there is one */
export function howToForFitting(partId: string): HowTo | null {
  return Object.values(HOW_TOS).find((h) => h.partIds.includes(partId)) ?? null;
}

/** Asks the page's how-to host (app/assembly/how-to-host.tsx) to open one */
export const OPEN_HOW_TO = "assembly:open-how-to";

/**
 * Open a how-to over the page, from anywhere: a step, or a fitting's
 * details in the menu. Menus close themselves on it.
 */
export function openHowTo(id: HowToId): void {
  window.dispatchEvent(new CustomEvent<HowToId>(OPEN_HOW_TO, { detail: id }));
}
