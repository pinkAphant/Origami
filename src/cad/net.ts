import * as THREE from "three";
import { buildIndexedSolid, weldSharedManifold } from "./manifold.ts";
import type { CompiledOrigamiPanel, OrigamiFaceSpec, OrigamiNetSpec, Vec2, Vec3 } from "./types.ts";

/**
 * The iconic 6-panel Unrolled Origami Cube Net (1.0 m × 1.0 m × 1.0 m).
 * - At `foldProgress = 0`: lies completely flat on the ground as a cross-shaped 2D net of 6 unit squares.
 * - At `foldProgress = 1`: folds along 5 shared 90° hinge creases into an exact closed 1 m³ cube.
 */
export const FOLDING_CUBE_NET: OrigamiNetSpec = {
  id: "origami-cube-1m",
  name: "Unrolling Origami Cube (1 m)",
  thicknessM: 0.024,
  rootPosition: [0, 0.012, 0],
  rootRotationEuler: [-Math.PI / 2, 0, 0],
  faces: [
    {
      id: "bottom",
      label: "Base",
      colorHex: 0x6366f1,
      role: "chassis",
      parentId: null,
      polygon: [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
      ],
    },
    {
      id: "front",
      label: "Front Face",
      colorHex: 0xec4899,
      role: "hood",
      parentId: "bottom",
      parentEdge: [0, 1],
      foldAngleRad: Math.PI / 2,
      polygon: [
        [-0.5, 0],
        [0.5, 0],
        [0.5, 1.0],
        [-0.5, 1.0],
      ],
    },
    {
      id: "right",
      label: "Right Face",
      colorHex: 0x14b8a6,
      role: "door_fr",
      parentId: "bottom",
      parentEdge: [1, 2],
      foldAngleRad: Math.PI / 2,
      polygon: [
        [-0.5, 0],
        [0.5, 0],
        [0.5, 1.0],
        [-0.5, 1.0],
      ],
    },
    {
      id: "back",
      label: "Rear Face",
      colorHex: 0xf59e0b,
      role: "rear_gate",
      parentId: "bottom",
      parentEdge: [2, 3],
      foldAngleRad: Math.PI / 2,
      polygon: [
        [-0.5, 0],
        [0.5, 0],
        [0.5, 1.0],
        [-0.5, 1.0],
      ],
    },
    {
      id: "left",
      label: "Left Face",
      colorHex: 0x3b82f6,
      role: "door_fl",
      parentId: "bottom",
      parentEdge: [3, 0],
      foldAngleRad: Math.PI / 2,
      polygon: [
        [-0.5, 0],
        [0.5, 0],
        [0.5, 1.0],
        [-0.5, 1.0],
      ],
    },
    {
      id: "top",
      label: "Lid / Roof",
      colorHex: 0xa855f7,
      role: "roof",
      parentId: "back",
      parentEdge: [2, 3],
      foldAngleRad: Math.PI / 2,
      polygon: [
        [-0.5, 0],
        [0.5, 0],
        [0.5, 1.0],
        [-0.5, 1.0],
      ],
    },
  ],
};

function buildChildPanelMatrix(
  parentPoly: readonly Vec2[],
  parentEdge: readonly [number, number],
  childPoly: readonly Vec2[],
  angleRad: number,
): { matrix: THREE.Matrix4; localHingeOrigin: THREE.Vector3; localHingeAxis: THREE.Vector3 } {
  const pA = parentPoly[parentEdge[0]]!;
  const pB = parentPoly[parentEdge[1]]!;
  const c0 = childPoly[0]!;
  const c1 = childPoly[1]!;

  const ex = pB[0] - pA[0];
  const ey = pB[1] - pA[1];
  const eLen = Math.hypot(ex, ey) || 1;
  const ux = ex / eLen;
  const uy = ey / eLen;
  const ox = uy;
  const oy = -ux;

  const midPx = 0.5 * (pA[0] + pB[0]);
  const midPy = 0.5 * (pA[1] + pB[1]);
  const midCx = 0.5 * (c0[0] + c1[0]);
  const midCy = 0.5 * (c0[1] + c1[1]);

  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);

  const xAxis = new THREE.Vector3(-ux, -uy, 0);
  const yAxis = new THREE.Vector3(cosA * ox, cosA * oy, sinA);
  const zAxis = new THREE.Vector3(-sinA * ox, -sinA * oy, cosA);

  const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  const toOrigin = new THREE.Matrix4().makeTranslation(-midCx, -midCy, 0);
  const toHinge = new THREE.Matrix4().makeTranslation(midPx, midPy, 0);
  const matrix = toHinge.multiply(basis).multiply(toOrigin);

  return {
    matrix,
    localHingeOrigin: new THREE.Vector3(midPx, midPy, 0),
    localHingeAxis: xAxis,
  };
}

function triangulateEar2D(poly: readonly Vec2[]): [number, number, number][] {
  const pts = poly.map(([x, y]) => new THREE.Vector2(x, y));
  const tris = THREE.ShapeUtils.triangulateShape(pts, []);
  return tris.map((t) => [t[0]!, t[1]!, t[2]!]);
}

function buildThickPanelGeometry(
  localPoly: readonly Vec2[],
  worldPolyOuter: readonly Vec3[],
  inwardNormal: Vec3,
  thicknessM: number,
): THREE.BufferGeometry {
  const n = worldPolyOuter.length;
  const tris2D = triangulateEar2D(localPoly);

  const positions: Vec3[] = [];
  for (const p of worldPolyOuter) {
    positions.push([p[0], p[1], p[2]]);
  }
  for (const p of worldPolyOuter) {
    positions.push([
      p[0] + inwardNormal[0] * thicknessM,
      p[1] + inwardNormal[1] * thicknessM,
      p[2] + inwardNormal[2] * thicknessM,
    ]);
  }

  const triangles: [number, number, number][] = [];
  for (const [a, b, c] of tris2D) {
    triangles.push([a, c, b]);
    triangles.push([n + a, n + b, n + c]);
  }
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    triangles.push([i, next, n + next]);
    triangles.push([i, n + next, n + i]);
  }
  return buildIndexedSolid(positions, triangles);
}

/**
 * Evaluates an `OrigamiNetSpec` at any `foldProgress ∈ [0, 1]` (`0` = flat unrolled 2D sheet,
 * `1` = fully folded 3D structure), returning per-panel articulated watertight meshes AND a
 * welded closed outer shell when `foldProgress === 1`.
 */
export function compileOrigamiNet(
  spec: OrigamiNetSpec,
  foldProgress = 1,
  options: { flatShading?: boolean } = {},
): {
  readonly group: THREE.Group;
  readonly panels: readonly CompiledOrigamiPanel[];
  readonly weldedShell: THREE.BufferGeometry;
} {
  const t = THREE.MathUtils.clamp(foldProgress, 0, 1);
  const faceMap = new Map<string, OrigamiFaceSpec>();
  for (const f of spec.faces) faceMap.set(f.id, f);

  const worldMatrices = new Map<string, THREE.Matrix4>();
  const hingeData = new Map<string, { origin: Vec3; axis: Vec3 }>();

  const rootEuler = new THREE.Euler(
    spec.rootRotationEuler?.[0] ?? 0,
    spec.rootRotationEuler?.[1] ?? 0,
    spec.rootRotationEuler?.[2] ?? 0,
  );
  const rootMat = new THREE.Matrix4()
    .makeRotationFromEuler(rootEuler)
    .setPosition(spec.rootPosition?.[0] ?? 0, spec.rootPosition?.[1] ?? 0, spec.rootPosition?.[2] ?? 0);

  const resolveMatrix = (face: OrigamiFaceSpec): THREE.Matrix4 => {
    const existing = worldMatrices.get(face.id);
    if (existing) return existing;
    if (!face.parentId || !face.parentEdge) {
      worldMatrices.set(face.id, rootMat);
      hingeData.set(face.id, {
        origin: [spec.rootPosition?.[0] ?? 0, spec.rootPosition?.[1] ?? 0, spec.rootPosition?.[2] ?? 0],
        axis: [1, 0, 0],
      });
      return rootMat;
    }
    const parent = faceMap.get(face.parentId);
    if (!parent) throw new Error(`Unknown parent face "${face.parentId}" in net "${spec.id}"`);
    const parentWorld = resolveMatrix(parent);
    const childLocal = buildChildPanelMatrix(
      parent.polygon,
      face.parentEdge,
      face.polygon,
      (face.foldAngleRad ?? 0) * t,
    );
    const world = new THREE.Matrix4().multiplyMatrices(parentWorld, childLocal.matrix);
    worldMatrices.set(face.id, world);

    const wOrigin = childLocal.localHingeOrigin.clone().applyMatrix4(parentWorld);
    const wAxis = childLocal.localHingeAxis.clone().transformDirection(parentWorld).normalize();
    hingeData.set(face.id, {
      origin: [wOrigin.x, wOrigin.y, wOrigin.z],
      axis: [wAxis.x, wAxis.y, wAxis.z],
    });
    return world;
  };

  const group = new THREE.Group();
  group.name = spec.id;

  const panels: CompiledOrigamiPanel[] = [];
  const shellPositions: Vec3[] = [];
  const shellTriangles: [number, number, number][] = [];

  for (const face of spec.faces) {
    const mat4 = resolveMatrix(face);
    const worldVerts: Vec3[] = face.polygon.map(([px, py]) => {
      const v = new THREE.Vector3(px, py, 0).applyMatrix4(mat4);
      return [v.x, v.y, v.z];
    });
    const inward = new THREE.Vector3(0, 0, 1).transformDirection(mat4).normalize();
    const geometry = buildThickPanelGeometry(
      face.polygon,
      worldVerts,
      [inward.x, inward.y, inward.z],
      spec.thicknessM,
    );

    const material = new THREE.MeshPhysicalMaterial({
      name: `Mat_${face.id}`,
      color: face.colorHex,
      roughness: 0.36,
      metalness: 0.18,
      clearcoat: 0.35,
      flatShading: options.flatShading ?? true,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = face.id;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    const base = shellPositions.length;
    for (const v of worldVerts) shellPositions.push(v);
    const faceTris = triangulateEar2D(face.polygon);
    for (const [a, b, c] of faceTris) {
      shellTriangles.push([base + a, base + c, base + b]);
    }

    const hinge = hingeData.get(face.id)!;
    panels.push({
      id: face.id,
      role: face.role ?? face.id,
      colorHex: face.colorHex,
      worldVertices: worldVerts,
      hingeOrigin: hinge.origin,
      hingeAxis: hinge.axis,
      geometry,
      mesh,
    });
  }

  const rawShell = buildIndexedSolid(shellPositions, shellTriangles, {
    toleranceM: 1e-3,
    enforceOutward: t > 0.99,
  });
  const weldedShell = weldSharedManifold(rawShell, {
    toleranceM: 1e-3,
    enforceOutward: t > 0.99,
  });
  if (weldedShell !== rawShell) rawShell.dispose();

  return { group, panels, weldedShell };
}
