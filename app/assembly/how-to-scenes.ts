/**
 * The 3D scenes behind the how-tos in lib/howTos.ts: simple shapes in
 * millimetres, Y up, one animated pose per captioned step.
 *
 * Each step's pose(t) sets, absolutely, only what that step moves, for t
 * from 0 to 1. To show step k the player resets the scene, applies every
 * earlier step at t = 1, then plays step k from 0. So a step can always be
 * jumped to, and played again.
 *
 * The fittings are modelled to look like the real thing, not drawn from the
 * PolyBoard models: there the cam is a flat symbol and the pin isn't drawn.
 */

import * as THREE from "three";
import type { HowToId } from "@/lib/howTos";

export interface HowToStep {
  /** How long the step's movement takes */
  ms: number;
  pose: (t: number) => void;
}

export interface HowToScene {
  root: THREE.Group;
  steps: HowToStep[];
  /** Put everything back where it starts, before step 1 */
  reset: () => void;
  camera: { position: [number, number, number]; target: [number, number, number] };
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** t rescaled to run 0..1 over [from, to] of a step, clamped */
const span = (t: number, from: number, to: number) => Math.min(1, Math.max(0, (t - from) / (to - from)));

const ACCENT = 0x0071e3;

function materials() {
  return {
    wood: new THREE.MeshStandardMaterial({ color: 0xd9c4a3, roughness: 0.85 }),
    // The panel that turns see-through to show the fitting inside it
    xray: new THREE.MeshStandardMaterial({ color: 0xd9c4a3, roughness: 0.85, transparent: true }),
    metal: new THREE.MeshStandardMaterial({ color: 0xb9bcc0, metalness: 0.6, roughness: 0.35 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 0.6 }),
    handle: new THREE.MeshStandardMaterial({ color: 0xc45a2a, roughness: 0.5 }),
    accent: new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true }),
  };
}

function box(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

/** A cylinder along Y, centred on (x, y, z) */
function cyl(r: number, h: number, mat: THREE.Material, x = 0, y = 0, z = 0, segments = 32): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, segments), mat);
  m.position.set(x, y, z);
  return m;
}

/** A solid arrow along +X from the origin: shaft and head */
function arrow(length: number, thickness: number, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const head = thickness * 3;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(thickness / 2, thickness / 2, length - head, 16), mat);
  shaft.rotation.z = -Math.PI / 2;
  shaft.position.x = (length - head) / 2;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(thickness * 1.6, head, 24), mat);
  tip.rotation.z = -Math.PI / 2;
  tip.position.x = length - head / 2;
  g.add(shaft, tip);
  return g;
}

/** A screwdriver standing on its tip at the origin, flat blade along X */
function screwdriver(m: ReturnType<typeof materials>): THREE.Group {
  const g = new THREE.Group();
  g.add(box(6, 6, 1.2, m.metal, 0, 3, 0));
  g.add(cyl(2.2, 70, m.metal, 0, 41, 0));
  g.add(cyl(11, 80, m.handle, 0, 116, 0));
  return g;
}

/**
 * Rafix: a side panel standing up, a bottom panel joining it. The pin
 * screws into the side's face, the cam drops into the bottom's top, the
 * panels meet, and the cam turns to lock.
 */
function rafix(): HowToScene {
  const m = materials();
  const root = new THREE.Group();

  // Side panel: inner face at x = 0
  root.add(box(18, 180, 180, m.wood, -9, -30, 0));

  // Pin, along +X from the side's face, at the bottom panel's mid-thickness
  const pin = new THREE.Group();
  // Threaded end, into the side
  const thread = cyl(2.5, 11, m.metal, -5.5, 0, 0, 16);
  thread.rotation.z = Math.PI / 2;
  pin.add(thread);
  const collar = cyl(4.5, 2, m.metal, 1, 0, 0);
  collar.rotation.z = Math.PI / 2;
  const neck = cyl(2.6, 20, m.metal, 12, 0, 0, 16);
  neck.rotation.z = Math.PI / 2;
  const head = new THREE.Mesh(new THREE.SphereGeometry(3.8, 24, 16), m.metal);
  head.position.x = 22;
  // Ridges, so the screwing turn shows
  for (let i = 0; i < 4; i++) {
    const ridge = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.5, 6, 16), m.dark);
    ridge.rotation.y = Math.PI / 2;
    ridge.position.x = -2 - i * 2.4;
    pin.add(ridge);
  }
  const flat = box(0.8, 5, 1, m.dark, 2, 0, 0);
  pin.add(collar, neck, head, flat);
  pin.position.set(0, -9, 0);
  root.add(pin);

  // Bottom panel, with its cam, slides in along X; its edge meets the side at x = 0
  const bottom = new THREE.Group();
  const bottomPanel = box(220, 18, 180, m.xray, 110, -9, 0);
  bottom.add(bottomPanel);
  // The cam's hole, a dark ring on the top face
  const hole = cyl(10.4, 0.4, m.dark, 24, 0.2, 0);
  bottom.add(hole);
  const cam = new THREE.Group();
  // Its top a hair proud of the panel, so the two don't flicker into one
  cam.add(cyl(10, 12.5, m.metal, 0, -5.75, 0));
  // Slot for the screwdriver, and the arrow that points to the edge (-X)
  cam.add(box(15, 1.4, 1.6, m.dark, 0, 0.8, 0));
  const camArrow = arrow(12, 1.6, m.accent);
  camArrow.rotation.y = Math.PI; // to -X
  camArrow.position.set(5, 1.4, 4.5);
  cam.add(camArrow);
  cam.position.set(24, 0, 0);
  bottom.add(cam);
  root.add(bottom);

  // A large arrow above, while the cam goes in: "this way to the edge"
  const guide = arrow(46, 5, m.accent);
  guide.rotation.y = Math.PI;
  guide.position.set(64, 26, 0);
  bottom.add(guide);

  const driver = screwdriver(m);
  driver.position.set(24, 0.3, 0);
  root.add(driver);

  const reset = () => {
    pin.position.x = 40;
    pin.rotation.x = 0;
    cam.position.y = 45;
    cam.rotation.y = 0;
    hole.visible = true;
    m.accent.opacity = 1;
    guide.visible = false;
    bottom.position.x = 80;
    m.xray.opacity = 1;
    m.xray.depthWrite = true;
    driver.visible = false;
    driver.rotation.y = 0;
  };

  const steps: HowToStep[] = [
    {
      ms: 2600,
      pose: (t) => {
        const e = ease(t);
        pin.position.x = lerp(40, 0, e);
        pin.rotation.x = lerp(0, -10 * Math.PI, e);
      },
    },
    {
      ms: 2400,
      pose: (t) => {
        guide.visible = true;
        cam.position.y = lerp(45, 0, ease(span(t, 0.15, 0.9)));
        // The hole's ring would hide the seated cam's top
        hole.visible = t < 0.9;
      },
    },
    {
      ms: 2400,
      pose: (t) => {
        guide.visible = t < 0.15;
        bottom.position.x = lerp(80, 0, ease(t));
        // See through the bottom once the pin is nearly in
        m.xray.opacity = lerp(1, 0.35, span(t, 0.5, 0.9));
        m.xray.depthWrite = m.xray.opacity > 0.99;
      },
    },
    {
      ms: 3400,
      pose: (t) => {
        driver.visible = t > 0 && t < 1;
        driver.position.y = 0.3 + lerp(110, 0, ease(span(t, 0, 0.25))) + lerp(0, 110, ease(span(t, 0.85, 1)));
        // Clockwise from above: a quarter turn
        const turn = lerp(0, -Math.PI / 2, ease(span(t, 0.3, 0.8)));
        cam.rotation.y = turn;
        driver.rotation.y = turn;
      },
    },
  ];

  return { root, steps, reset, camera: { position: [175, 135, 255], target: [40, -20, 0] } };
}

/**
 * Hinge: the plate on the side's inner face, the hinge cup into the door,
 * the door clipped on, then nudged by the adjusting screws.
 */
function hinge(): HowToScene {
  const m = materials();
  const root = new THREE.Group();

  // Cabinet side: inner face x = 0, front edge z = 0
  root.add(box(18, 260, 220, m.wood, -9, 0, -110));

  // Hinge plate on the inner face, with two screws
  const plate = new THREE.Group();
  plate.add(box(10, 48, 14, m.metal, 5, 0, -37));
  const plateScrews = [-16, 16].map((y) => {
    const s = cyl(3.5, 3, m.dark, 0, 0, 0);
    s.rotation.z = Math.PI / 2;
    const g = new THREE.Group();
    g.add(s);
    g.position.set(11, y, -37);
    plate.add(g);
    return g;
  });
  root.add(plate);

  // The door, full overlay: its back at z = 2, covering the side's edge
  const door = new THREE.Group();
  door.add(box(280, 260, 18, m.wood, 122, 0, 11));
  door.add(cyl(17.8, 0.4, m.dark, 4, 0, 1.8).rotateX(Math.PI / 2));
  // Hinge: cup in the door, arm reaching back to the plate
  const hingeBody = new THREE.Group();
  const cup = cyl(17.5, 11, m.metal, 0, 0, 0);
  cup.rotation.x = Math.PI / 2;
  cup.position.set(4, 0, 7);
  const arm = box(14, 20, 44, m.metal, 6, 0, -20);
  const wing = box(40, 8, 2, m.metal, 4, 0, 2);
  const adjuster = cyl(3, 2, m.dark, 13, 0, -14);
  adjuster.rotation.z = Math.PI / 2;
  hingeBody.add(cup, arm, wing, adjuster);
  door.add(hingeBody);
  root.add(door);

  // Arrows for the adjusting step
  const side = arrow(30, 4, m.accent);
  side.position.set(150, 150, 25);
  const up = arrow(30, 4, m.accent);
  up.rotation.z = Math.PI / 2;
  up.position.set(270, 120, 25);
  root.add(side, up);

  const reset = () => {
    plate.position.x = 40;
    for (const s of plateScrews) {
      s.position.x = 30;
      s.rotation.x = 0;
    }
    hingeBody.position.z = -40;
    hingeBody.visible = false;
    door.position.set(0, 0, 130);
    door.rotation.y = 0;
    side.visible = false;
    up.visible = false;
  };

  const steps: HowToStep[] = [
    {
      ms: 2800,
      pose: (t) => {
        plate.position.x = lerp(40, 0, ease(span(t, 0, 0.45)));
        for (const s of plateScrews) {
          const k = ease(span(t, 0.45, 1));
          s.position.x = lerp(30, 11, k);
          s.rotation.x = lerp(0, 6 * Math.PI, k);
        }
      },
    },
    {
      ms: 2400,
      pose: (t) => {
        hingeBody.visible = true;
        hingeBody.position.z = lerp(-40, 0, ease(t));
      },
    },
    {
      ms: 2800,
      pose: (t) => {
        // Swing in and hook the front, then press the back home
        door.position.z = lerp(130, 0, ease(span(t, 0, 0.75)));
        door.rotation.y = lerp(0.35, 0, ease(span(t, 0.4, 1)));
      },
    },
    {
      ms: 3600,
      pose: (t) => {
        side.visible = t > 0 && t < 0.5;
        up.visible = t >= 0.5 && t < 1;
        // Exaggerated so it shows: the real movement is a few millimetres
        door.position.x = t < 0.5 ? 10 * Math.sin(span(t, 0, 0.5) * Math.PI * 2) : 0;
        door.position.y = t >= 0.5 ? 10 * Math.sin(span(t, 0.5, 1) * Math.PI * 2) : 0;
      },
    },
  ];

  return { root, steps, reset, camera: { position: [240, 150, -240], target: [30, 0, -10] } };
}

/** Shelf pins: four pins into matching holes, then the shelf onto them. */
function shelfPin(): HowToScene {
  const m = materials();
  const root = new THREE.Group();
  const W = 300;
  const HOLES = 8;
  const PITCH = 32;
  const LEVEL = 3; // the hole the pins go in, counted from 0 at the bottom
  const y0 = -112;

  root.add(box(18, 300, 280, m.wood, -W / 2 - 9, 0, 0));
  root.add(box(18, 300, 280, m.wood, W / 2 + 9, 0, 0));
  root.add(box(W, 18, 280, m.wood, 0, -159, 0));

  // System holes: two columns per side; each hole its own colour, to count
  const holeMats: THREE.MeshBasicMaterial[] = [];
  for (let i = 0; i < HOLES; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: 0x3a3a3a });
    holeMats.push(mat);
    for (const sx of [-1, 1]) {
      for (const z of [-100, 100]) {
        const h = cyl(2.6, 0.6, mat, sx * (W / 2 - 0.2), y0 + i * PITCH, z, 16);
        h.rotation.z = Math.PI / 2;
        root.add(h);
      }
    }
  }

  // Pins: a peg into the hole and a flat ledge for the shelf
  const pins = [-1, 1].flatMap((sx) =>
    [-100, 100].map((z) => {
      const g = new THREE.Group();
      const peg = cyl(2.5, 8, m.metal, 0, 0, 0, 16);
      peg.rotation.z = Math.PI / 2;
      peg.position.x = -sx * 2; // half into the side
      const ledge = box(10, 2, 8, m.metal, sx * -7, -1, 0);
      g.add(peg, ledge);
      g.position.set(sx * (W / 2), y0 + LEVEL * PITCH, z);
      root.add(g);
      return { g, sx };
    })
  );

  const shelf = box(W - 4, 18, 270, m.wood, 0, 0, 0);
  root.add(shelf);
  const shelfRest = y0 + LEVEL * PITCH + 9;

  const reset = () => {
    for (const { g, sx } of pins) g.position.x = sx * (W / 2 - 40);
    for (const mat of holeMats) mat.color.setHex(0x3a3a3a);
    shelf.position.y = 230;
  };

  const steps: HowToStep[] = [
    {
      ms: 2600,
      pose: (t) => {
        pins.forEach(({ g, sx }, i) => {
          const k = ease(span(t, i * 0.15, i * 0.15 + 0.55));
          g.position.x = sx * lerp(W / 2 - 40, W / 2, k);
        });
      },
    },
    {
      ms: 2400,
      pose: (t) => {
        // Light the holes one by one, up to the pins' level
        const lit = Math.floor(t * (LEVEL + 1.999));
        holeMats.forEach((mat, i) => mat.color.setHex(i <= lit && i <= LEVEL ? ACCENT : 0x3a3a3a));
      },
    },
    {
      ms: 2400,
      pose: (t) => {
        shelf.position.y = lerp(230, shelfRest, ease(t));
      },
    },
  ];

  return { root, steps, reset, camera: { position: [0, 150, 520], target: [0, -30, 0] } };
}

export const HOW_TO_SCENES: Record<HowToId, () => HowToScene> = { rafix, hinge, shelfPin };
