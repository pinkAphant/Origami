import * as THREE from "three";
import { buildIndexedSolid, weldSharedManifold } from "./manifold.ts";
import type { Vec2, Vec3, WheelPuckSpec } from "./types.ts";

export const DEFAULT_WHEEL_PUCK: WheelPuckSpec = {
  radius: 0.34,
  width: 0.24,
  rimRatio: 0.62,
  sides: 16,
  tireColorHex: 0x1e2229,
  rimColorHex: 0xd4dbe6,
};

/**
 * Closed, outward-wound, chamfered rectangular box (exact shared-vertex 2-manifold).
 */
export function makeChamferBox(
  size: Vec3,
  chamferM = 0.015,
  center: Vec3 = [0, 0, 0],
): THREE.BufferGeometry {
  const hx = Math.max(1e-3, size[0] * 0.5);
  const hy = Math.max(1e-3, size[1] * 0.5);
  const hz = Math.max(1e-3, size[2] * 0.5);
  const c = Math.max(0, Math.min(chamferM, hx * 0.45, hy * 0.45, hz * 0.45));

  if (c <= 1e-5) {
    const box = new THREE.BoxGeometry(size[0], size[1], size[2]);
    box.translate(center[0], center[1], center[2]);
    const welded = weldSharedManifold(box);
    box.dispose();
    return welded;
  }

  const zProfiles: readonly Vec3[] = [
    [-hz, hx - c, hy - c],
    [-hz + c, hx, hy],
    [hz - c, hx, hy],
    [hz, hx - c, hy - c],
  ];
  const sections: Vec3[][] = zProfiles.map(([z, sx, sy]) => {
    const b = Math.min(c, sx * 0.45, sy * 0.45);
    const loop2D: Vec2[] = [
      [-sx + b, -sy],
      [sx - b, -sy],
      [sx, -sy + b],
      [sx, sy - b],
      [sx - b, sy],
      [-sx + b, sy],
      [-sx, sy - b],
      [-sx, -sy + b],
    ];
    return loop2D.map(([x, y]) => [x + center[0], y + center[1], z + center[2]] as Vec3);
  });

  return makeLoftedPrism(sections);
}

/**
 * Lofts `M >= 2` ordered cross-section loops (each having `N >= 3` vertices in matching order)
 * with start and end caps into an exact watertight shared-vertex 2-manifold solid.
 */
export function makeLoftedPrism(sections: readonly (readonly Vec3[])[]): THREE.BufferGeometry {
  if (sections.length < 2) throw new Error("makeLoftedPrism requires at least 2 sections");
  const ringLen = sections[0]!.length;
  if (ringLen < 3) throw new Error("makeLoftedPrism requires at least 3 points per section");

  const positions: Vec3[] = [];
  for (const sec of sections) {
    if (sec.length !== ringLen) {
      throw new Error(`Section vertex count mismatch (${sec.length} !== ${ringLen})`);
    }
    for (const pt of sec) positions.push(pt);
  }

  const triangles: [number, number, number][] = [];
  for (let i = 1; i + 1 < ringLen; i++) {
    triangles.push([0, i + 1, i]);
  }
  for (let s = 0; s + 1 < sections.length; s++) {
    const aBase = s * ringLen;
    const bBase = (s + 1) * ringLen;
    for (let i = 0; i < ringLen; i++) {
      const next = (i + 1) % ringLen;
      triangles.push([aBase + i, aBase + next, bBase + next]);
      triangles.push([aBase + i, bBase + next, bBase + i]);
    }
  }
  const endBase = (sections.length - 1) * ringLen;
  for (let i = 1; i + 1 < ringLen; i++) {
    triangles.push([endBase, endBase + i, endBase + i + 1]);
  }

  return buildIndexedSolid(positions, triangles);
}

/**
 * Extrudes a 2D polygon on an arbitrary 3D plane (`origin`, `uAxis`, `vAxis`) by `thicknessM`
 * along `uAxis × vAxis` (centered when `centered = true`).
 */
export function extrudePolygon3D(
  contour: readonly Vec2[],
  origin: Vec3,
  uAxis: Vec3,
  vAxis: Vec3,
  thicknessM: number,
  centered = true,
): THREE.BufferGeometry {
  const u = new THREE.Vector3(uAxis[0], uAxis[1], uAxis[2]).normalize();
  const v = new THREE.Vector3(vAxis[0], vAxis[1], vAxis[2]).normalize();
  const w = new THREE.Vector3().crossVectors(u, v).normalize();
  const z0 = centered ? -thicknessM * 0.5 : 0;
  const z1 = centered ? thicknessM * 0.5 : thicknessM;

  let area2 = 0;
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i]!;
    const b = contour[(i + 1) % contour.length]!;
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  const ordered = area2 >= 0 ? contour : [...contour].reverse();

  const mapLoop = (offsetW: number): Vec3[] =>
    ordered.map(([px, py]) => [
      origin[0] + u.x * px + v.x * py + w.x * offsetW,
      origin[1] + u.y * px + v.y * py + w.y * offsetW,
      origin[2] + u.z * px + v.z * py + w.z * offsetW,
    ]);

  const capTris = THREE.ShapeUtils.triangulateShape(
    ordered.map(([x, y]) => new THREE.Vector2(x, y)),
    [],
  );

  const backLoop = mapLoop(z0);
  const frontLoop = mapLoop(z1);
  const n = ordered.length;
  const positions: Vec3[] = [...backLoop, ...frontLoop];
  const triangles: [number, number, number][] = [];

  for (const [a, b, c] of capTris) {
    triangles.push([a!, c!, b!]);
    triangles.push([n + a!, n + b!, n + c!]);
  }
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    triangles.push([i, next, n + next]);
    triangles.push([i, n + next, n + i]);
  }

  return buildIndexedSolid(positions, triangles);
}

/**
 * Thickens a ruled sheet-metal ribbon between two outer rails `railA` and `railB` (each of length `K >= 2`)
 * by `inwardOffset` into a closed, watertight, shared-vertex 2-manifold panel.
 */
export function makeSheetPanel(
  railA: readonly Vec3[],
  railB: readonly Vec3[],
  inwardOffset: Vec3,
): THREE.BufferGeometry {
  if (railA.length !== railB.length || railA.length < 2) {
    throw new Error("makeSheetPanel requires matching rail lengths >= 2");
  }
  const sections: Vec3[][] = [];
  for (let i = 0; i < railA.length; i++) {
    const a = railA[i]!;
    const b = railB[i]!;
    const aIn: Vec3 = [a[0] + inwardOffset[0], a[1] + inwardOffset[1], a[2] + inwardOffset[2]];
    const bIn: Vec3 = [b[0] + inwardOffset[0], b[1] + inwardOffset[1], b[2] + inwardOffset[2]];
    sections.push([a, b, bIn, aIn]);
  }
  return makeLoftedPrism(sections);
}

/**
 * Closed body of revolution around the X axis (wheel axle axis) with exact shared vertices at poles and seam.
 * `profileXR` is an ordered half-section polygon `[x, radius >= 0][]`.
 */
export function makeAxleLathe(profileXR: readonly Vec2[], segments = 16): THREE.BufferGeometry {
  const segs = Math.max(6, Math.round(segments));
  const positions: Vec3[] = [];
  const triangles: [number, number, number][] = [];

  const ringIndices: number[][] = [];
  for (const [x, rRaw] of profileXR) {
    const r = Math.max(0, rRaw);
    if (r <= 1e-5) {
      const poleIdx = positions.length;
      positions.push([x, 0, 0]);
      ringIndices.push(new Array<number>(segs).fill(poleIdx));
    } else {
      const ring: number[] = [];
      for (let s = 0; s < segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        ring.push(positions.length);
        positions.push([x, Math.cos(theta) * r, Math.sin(theta) * r]);
      }
      ringIndices.push(ring);
    }
  }

  const m = ringIndices.length;
  for (let i = 0; i < m; i++) {
    const cur = ringIndices[i]!;
    const nxt = ringIndices[(i + 1) % m]!;
    for (let s = 0; s < segs; s++) {
      const sNext = (s + 1) % segs;
      const a0 = cur[s]!;
      const a1 = cur[sNext]!;
      const b0 = nxt[s]!;
      const b1 = nxt[sNext]!;
      if (a0 !== a1 && b0 !== b1) {
        triangles.push([a0, b0, b1]);
        triangles.push([a0, b1, a1]);
      } else if (a0 === a1 && b0 !== b1) {
        triangles.push([a0, b0, b1]);
      } else if (b0 === b1 && a0 !== a1) {
        triangles.push([a0, b0, a1]);
      }
    }
  }

  return buildIndexedSolid(positions, triangles);
}

/**
 * Builds a watertight 2-piece wheel assembly (tire carcass ring + recessed alloy/steelie rim core)
 * centered at `[0, 0, 0]` with rotation axis along local `±X`.
 */
export function buildWheelPuck(spec: WheelPuckSpec = DEFAULT_WHEEL_PUCK, side: 1 | -1 = 1): THREE.Group {
  const r = spec.radius;
  const hw = spec.width * 0.5;
  const rRim = r * THREE.MathUtils.clamp(spec.rimRatio, 0.42, 0.78);
  const shoulder = Math.min(0.025, hw * 0.24);
  const segs = Math.max(8, spec.sides);

  const tireGeo = makeAxleLathe(
    [
      [-hw, rRim],
      [-hw, r - shoulder],
      [-hw + shoulder, r],
      [hw - shoulder, r],
      [hw, r - shoulder],
      [hw, rRim],
    ],
    segs,
  );

  const outS = side;
  const dishProfile: Vec2[] = [
    [-hw * 0.88 * outS, 0],
    [-hw * 0.88 * outS, rRim * 1.01],
    [hw * 0.92 * outS, rRim * 1.01],
    [hw * 0.92 * outS, rRim * 0.78],
    [hw * 0.66 * outS, rRim * 0.72],
    [hw * 0.66 * outS, rRim * 0.34],
    [hw * 0.86 * outS, rRim * 0.28],
    [hw * 0.86 * outS, 0],
  ];
  const rimGeo = makeAxleLathe(dishProfile, segs);

  const tireMat = new THREE.MeshStandardMaterial({
    name: "Mat_TireRubber",
    color: spec.tireColorHex,
    roughness: 0.86,
    metalness: 0.06,
    flatShading: true,
  });
  const rimMat = new THREE.MeshPhysicalMaterial({
    name: "Mat_WheelRim",
    color: spec.rimColorHex,
    roughness: 0.28,
    metalness: 0.72,
    clearcoat: 0.35,
    flatShading: true,
  });

  const tireMesh = new THREE.Mesh(tireGeo, tireMat);
  tireMesh.name = "tire";
  tireMesh.castShadow = true;
  tireMesh.receiveShadow = true;

  const rimMesh = new THREE.Mesh(rimGeo, rimMat);
  rimMesh.name = "rim";
  rimMesh.castShadow = true;
  rimMesh.receiveShadow = true;

  const group = new THREE.Group();
  group.name = side > 0 ? "Wheel_L" : "Wheel_R";
  group.add(tireMesh, rimMesh);
  return group;
}
