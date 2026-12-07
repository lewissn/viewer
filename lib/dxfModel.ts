/**
 * Draw a project's 3D model from its PolyBoard 3D DXF, for when there is no
 * .3ds or the .3ds is from an earlier revision (the DXF is re-exported when
 * a design is checked; the .3ds often isn't).
 *
 * The DXF holds every solid the .3ds does — each panel and fitting, same
 * shape, same room coordinates (checked on six orders, 1–508 solids, every
 * one matched) — plus the cabinet and part names. What it lacks is the
 * .3ds's texture mapping, so panels are drawn in their board's plain colour
 * (the wood or MDF image's average colour for a textured decor).
 *
 * The .3ds written here follows PolyBoard's own .3ds export, which the rest
 * of the import and the guide are built around:
 *
 * - Every panel first, each cabinet's in its part order with the copies of a
 *   cabinet placed more than once side by side, then every fitting.
 * - Each object is named "<part> <n>", n counting from 1 through the file,
 *   where a fitting takes the part of the last panel written (PolyBoard names
 *   fittings that way, which is why the DXF is needed to place them).
 * - Each DXF face becomes four vertices and two triangles (the second is
 *   empty when the face is a triangle). That fixes every fitting's vertex
 *   and face counts, which is how hardwareFittings.ts recognises it.
 *
 * Pure: no Node APIs.
 */

import type { DxfLeaf, DxfStructure } from "./polyboardDxf";

const MAIN = 0x4d4d;
const VERSION = 0x0002;
const EDITOR = 0x3d3d;
const MESH_VERSION = 0x3d3e;
const MATERIAL = 0xafff;
const MATERIAL_NAME = 0xa000;
const AMBIENT = 0xa010;
const DIFFUSE = 0xa020;
const SPECULAR = 0xa030;
const COLOR_24 = 0x0011;
const OBJECT = 0x4000;
const TRIMESH = 0x4100;
const VERTICES = 0x4110;
const FACES = 0x4120;
const FACE_MATERIAL = 0x4130;

/** The most faces one object can hold: four u16-indexed vertices each */
const MAX_FACES = Math.floor(0xffff / 4);

type Rgb = [number, number, number];

/** Fittings (cams, hinges, screws) and hanging rails */
const METAL: Rgb = [150, 150, 150];
/** A board the table below doesn't know: a neutral light finish */
const BOARD: Rgb = [222, 218, 210];

/**
 * Board colours by the decor name in the DXF layer ("1----sig - SAGE - soft3
 * - sp", "a----CS-MDF"), longest name first so "WHITE MAPLE" beats "WHITE".
 * Painted decors are the colour PolyBoard's .3ds gives them; wood and MDF
 * decors, which the .3ds draws with a texture image, are that image's
 * average colour. From 300 orders, Dec 2026.
 */
const BOARD_COLOURS: [string, Rgb][] = (
  [
    // Painted Signature decors (the .3ds's colour)
    ["CASHMERE", [225, 213, 201]],
    ["CLAY", [145, 100, 84]],
    ["GLACIER", [189, 198, 200]],
    ["HERITAGE GREEN", [80, 96, 95]],
    ["MIDNIGHT BLUE", [16, 32, 59]],
    ["NATURAL GREY", [206, 202, 199]],
    ["REED GREEN", [140, 150, 130]],
    ["SAGE", [146, 141, 116]],
    ["STONE", [174, 165, 154]],
    ["TERRACOTTA", [199, 95, 91]],
    ["TRUFFLE", [95, 83, 71]],
    ["WHITE", [252, 248, 247]],
    ["BLACK", [0, 0, 0]],
    // Textured decors (the texture's average colour)
    ["BLACK OAK", [85, 80, 77]],
    ["COUNTRY OAK", [214, 164, 121]],
    ["DENVER OAK", [185, 150, 118]],
    ["DRIFTWOOD", [229, 226, 221]],
    ["HERITAGE OAK", [199, 164, 129]],
    ["HICKORY", [212, 187, 152]],
    ["LIGHT WALNUT", [182, 165, 142]],
    ["LINEN", [199, 189, 179]],
    ["NATURAL WALNUT", [160, 118, 78]],
    ["OAK VENEER", [186, 160, 124]],
    ["RICH WALNUT", [119, 81, 60]],
    ["WALNUT", [140, 118, 102]],
    ["WHITE MAPLE", [248, 234, 206]],
    ["MDF", [200, 172, 124]],
    ["GLASS", [64, 64, 64]],
    ["HANGING RAIL", METAL],
  ] as [string, Rgb][]
).sort((a, b) => b[0].length - a[0].length);

/** A material's colour from its layer name, e.g. "1----sig - SAGE - soft3 - sp". */
export function boardColour(layer: string): Rgb {
  const words = ` ${layer.toUpperCase().replace(/[^A-Z0-9]+/g, " ")} `;
  return BOARD_COLOURS.find(([name]) => words.includes(` ${name} `))?.[1] ?? BOARD;
}

function colourOf(layer: string, fitting: boolean): Rgb {
  if (fitting || !layer || layer === "0") return METAL;
  return boardColour(layer);
}

class Writer {
  private parts: Uint8Array[] = [];
  private length = 0;

  bytes(b: Uint8Array) {
    this.parts.push(b);
    this.length += b.length;
  }
  u16(n: number) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, n, true);
    this.bytes(b);
  }
  u32(n: number) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, n, true);
    this.bytes(b);
  }
  f32s(values: number[]) {
    const b = new Uint8Array(values.length * 4);
    const v = new DataView(b.buffer);
    values.forEach((x, i) => v.setFloat32(i * 4, x, true));
    this.bytes(b);
  }
  str(s: string) {
    // latin1, as PolyBoard writes names
    const b = new Uint8Array(s.length + 1);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
    this.bytes(b);
  }
  /** A chunk: id, length, then whatever `body` writes */
  chunk(id: number, body: (w: Writer) => void) {
    const inner = new Writer();
    body(inner);
    this.u16(id);
    this.u32(6 + inner.length);
    for (const p of inner.parts) this.bytes(p);
  }
  done(): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(this.length);
    let pos = 0;
    for (const p of this.parts) {
      out.set(p, pos);
      pos += p.length;
    }
    return out;
  }
}

/** The order PolyBoard writes a project's solids in, and each one's .3ds name. */
export function dxfObjectOrder(dxf: DxfStructure): { leaf: DxfLeaf; name: string }[] {
  const cabinetOrder = [...new Set(dxf.cabinets.map((c) => c.name))];
  // Each cabinet's parts in the order its first copy lists them
  const partOrder = new Map<string, number>();
  for (const l of dxf.leaves) {
    const key = `${l.cabinet}\u0000${l.part}`;
    if (!partOrder.has(key)) partOrder.set(key, partOrder.size);
  }
  const position = new Map(dxf.leaves.map((l, i) => [l, i]));
  const panels = dxf.leaves
    .filter((l) => l.kind === "panel")
    .sort(
      (a, b) =>
        cabinetOrder.indexOf(a.cabinet) - cabinetOrder.indexOf(b.cabinet) ||
        partOrder.get(`${a.cabinet}\u0000${a.part}`)! - partOrder.get(`${b.cabinet}\u0000${b.part}`)! ||
        a.copy - b.copy ||
        position.get(a)! - position.get(b)!
    );
  const fittings = dxf.leaves.filter((l) => l.kind === "fitting");

  // Drawer box parts carry a "_<n>" the DXF numbers with gaps ("Back 35-D
  // [1]_1, _7, _13") and the .3ds counts 1, 2, 3 in the same order
  const numbers = new Map<string, number[]>();
  const suffixed = (l: DxfLeaf) => /^(.*)_(\d+)$/.exec(l.part);
  const groupOf = (l: DxfLeaf, stem: string) => `${l.cabinet}\u0000${l.copy}\u0000${stem}`;
  for (const l of panels) {
    const m = suffixed(l);
    if (!m) continue;
    const list = numbers.get(groupOf(l, m[1])) ?? [];
    if (!list.includes(Number(m[2]))) list.push(Number(m[2]));
    numbers.set(groupOf(l, m[1]), list);
  }
  for (const list of numbers.values()) list.sort((a, b) => a - b);
  const partName = (l: DxfLeaf) => {
    const m = suffixed(l);
    return m ? `${m[1]}_${numbers.get(groupOf(l, m[1]))!.indexOf(Number(m[2])) + 1}` : l.part;
  };

  let lastPanel = "";
  return [...panels, ...fittings].map((leaf, i) => {
    if (leaf.kind === "panel") lastPanel = partName(leaf);
    return { leaf, name: `${lastPanel || leaf.part} ${i + 1}` };
  });
}

/**
 * The .3ds of a whole project, drawn from its 3D DXF. The DXF must have been
 * read with { faces: true }.
 */
export function dxfModel(dxf: DxfStructure): Uint8Array<ArrayBuffer> {
  const objects = dxfObjectOrder(dxf);
  if (objects.some(({ leaf }) => !leaf.faces)) {
    throw new Error("The DXF was read without its faces, so no model can be drawn from it.");
  }

  // One material per board layer, one for all fittings
  const materials = new Map<string, Rgb>();
  const materialOf = (leaf: DxfLeaf, layer: string) => {
    const name = leaf.kind === "fitting" || !layer || layer === "0" ? "Fittings" : layer;
    if (!materials.has(name)) materials.set(name, colourOf(layer, leaf.kind === "fitting"));
    return name;
  };
  const faceMaterials = objects.map(({ leaf }) => leaf.faces!.map((f) => materialOf(leaf, f.layer)));

  const w = new Writer();
  w.chunk(MAIN, (main) => {
    main.chunk(VERSION, (c) => c.u32(3));
    main.chunk(EDITOR, (editor) => {
      editor.chunk(MESH_VERSION, (c) => c.u32(3));
      for (const [name, rgb] of materials) {
        editor.chunk(MATERIAL, (m) => {
          m.chunk(MATERIAL_NAME, (c) => c.str(name));
          for (const id of [AMBIENT, DIFFUSE]) m.chunk(id, (c) => c.chunk(COLOR_24, (cc) => cc.bytes(new Uint8Array(rgb))));
          m.chunk(SPECULAR, (c) => c.chunk(COLOR_24, (cc) => cc.bytes(new Uint8Array([40, 40, 40]))));
        });
      }
      objects.forEach(({ leaf, name }, n) => {
        const faces = leaf.faces!;
        if (faces.length > MAX_FACES) {
          throw new Error(`"${leaf.part}" in ${leaf.cabinet} has ${faces.length} faces, more than one .3ds object can hold.`);
        }
        editor.chunk(OBJECT, (o) => {
          o.str(name);
          o.chunk(TRIMESH, (t) => {
            t.chunk(VERTICES, (c) => {
              c.u16(faces.length * 4);
              c.f32s(faces.flatMap((f) => [0, 1, 2, 3].flatMap((k) => f.v[k] ?? f.v[2])));
            });
            t.chunk(FACES, (c) => {
              c.u16(faces.length * 2);
              faces.forEach((_, i) => {
                const a = i * 4;
                c.u16(a); c.u16(a + 1); c.u16(a + 2); c.u16(7);
                c.u16(a); c.u16(a + 2); c.u16(a + 3); c.u16(7);
              });
              // Faces by material
              const byMaterial = new Map<string, number[]>();
              faceMaterials[n].forEach((m, i) => byMaterial.set(m, [...(byMaterial.get(m) ?? []), i * 2, i * 2 + 1]));
              for (const [m, list] of byMaterial) {
                c.chunk(FACE_MATERIAL, (g) => {
                  g.str(m);
                  g.u16(list.length);
                  for (const f of list) g.u16(f);
                });
              }
            });
          });
        });
      });
    });
  });
  return w.done();
}
