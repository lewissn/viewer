/**
 * Build a cabinet's assembly guide without a browser.
 *
 * Runs the real AssemblyGuideController.initDynamic() — classification,
 * refinements, steps, validation and repair — against a stand-in for the 3D
 * viewer made of one box per object in the cabinet's .3ds. Used by the
 * automatic guide build on the server and by the regression harness, so both
 * judge a guide exactly as the customer page would build it.
 */

// @ts-expect-error three ships no type declarations here; this only builds
// plain meshes and groups with it
import * as THREE from "three";
import { AssemblyGuideController } from "../assemblyGuideController";
import { read3ds } from "../threeDs";
import type { FittingLocation, GuideOverrides } from "../projects";

export interface BoxObject {
  name: string;
  min: [number, number, number];
  max: [number, number, number];
}

// ── Viewer stand-in ──
// Mirrors what online-3d-viewer gives the controller for a 3DS model with no
// keyframer nodes: one mesh per object with its vertices in the file's
// coordinates, every mesh under one root node that turns the Z-up file Y-up
// (world = (x, z, -y)). Explode offsets apply in the file's frame.

// Column-major, as THREE stores it
const Z_UP_TO_Y_UP = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
const toWorld = (v: { x: number; y: number; z: number }) => ({ x: v.x, y: v.z, z: -v.y });

/**
 * A real three.js mesh (a box of the object's bounds) under the Z-up to Y-up
 * root, so the guide can build on it as it does in the viewer: the cam pins
 * it draws are real geometry, and the step check sees them, as in the app.
 */
function boxMesh(o: BoxObject, root: { add(mesh: unknown): void }) {
  const corner = (i: number) => ({
    x: i & 1 ? o.max[0] : o.min[0],
    y: i & 2 ? o.max[1] : o.min[1],
    z: i & 4 ? o.max[2] : o.min[2],
  });
  const geometry = new THREE.BufferGeometry();
  const points = Array.from({ length: 8 }, (_, i) => corner(i)).flatMap((c) => [c.x, c.y, c.z]);
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(points), 3));
  geometry.computeBoundingBox();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  mesh.userData = {
    originalMeshInstance: {
      node: { GetName: () => "" },
      GetMesh: () => ({
        GetName: () => o.name,
        VertexCount: () => 8,
        GetVertex: corner,
      }),
    },
  };
  root.add(mesh);
  return mesh;
}

/** What the controller reads from online-3d-viewer's EmbeddedViewer. */
export function fakeViewer(objects: BoxObject[]) {
  const root = new THREE.Group();
  root.matrix.fromArray(Z_UP_TO_Y_UP);
  root.matrixAutoUpdate = false;
  root.updateMatrixWorld(true);
  const meshes = objects.map((o) => boxMesh(o, root));
  const engine = {
    mainModel: {
      EnumerateMeshesAndLines: (cb: (m: unknown) => void) => meshes.forEach(cb),
    },
    GetBoundingSphere(pred: (ud: unknown) => boolean) {
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      let any = false;
      for (const m of meshes) {
        if (!pred(m.userData)) continue;
        any = true;
        const b = m.geometry.boundingBox;
        const p = m.position;
        for (const c of [b.min, b.max]) {
          const w = toWorld({ x: c.x + p.x, y: c.y + p.y, z: c.z + p.z });
          lo[0] = Math.min(lo[0], w.x); hi[0] = Math.max(hi[0], w.x);
          lo[1] = Math.min(lo[1], w.y); hi[1] = Math.max(hi[1], w.y);
          lo[2] = Math.min(lo[2], w.z); hi[2] = Math.max(hi[2], w.z);
        }
      }
      if (!any) return null;
      return {
        center: { x: (lo[0] + hi[0]) / 2, y: (lo[1] + hi[1]) / 2, z: (lo[2] + hi[2]) / 2 },
        radius: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2,
      };
    },
    FitSphereToWindow() {},
    Render() {},
    SetMeshesHighlight() {},
  };
  return { GetViewer: () => engine };
}

export interface HeadlessGuide {
  /** Each step's instruction, in order */
  steps: string[];
  /** Step-validator issues left after repair (parts placed nowhere not counted) */
  validationIssues: number;
}

/** Build the guide for one cabinet's .3ds, as the customer page would. */
export function buildGuideHeadless(
  model: Uint8Array,
  options: {
    overrides?: GuideOverrides;
    fittingLocations?: Record<string, FittingLocation>;
    fittings?: { partId: string; qty: number }[];
  } = {}
): HeadlessGuide {
  const objects: BoxObject[] = read3ds(model).objects.map((o) => ({ name: o.name, min: o.min, max: o.max }));
  const controller = new AssemblyGuideController();
  controller.initDynamic(
    fakeViewer(objects),
    { RGBColor: class {} },
    options.overrides ?? {},
    options.fittingLocations,
    options.fittings
  );
  const state = controller.getState();
  return {
    steps: state.activeSteps.map((s) => s.copy),
    validationIssues: (state.validationIssues ?? []).filter((i) => i.kind !== "unplaced").length,
  };
}
