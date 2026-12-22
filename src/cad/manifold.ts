import * as THREE from "three";
import type { ManifoldDiagnostics, Vec3 } from "./types.ts";

/** Snap a scalar in meters to a 0.1 mm integer lattice to eliminate floating-point seam drift. */
export function qMm(meters: number, stepM = 1e-4): number {
  const snapped = Math.round(meters / stepM) * stepM;
  return Object.is(snapped, -0) ? 0 : Number(snapped.toFixed(6));
}

export function qVec3(v: Vec3, stepM = 1e-4): [number, number, number] {
  return [qMm(v[0], stepM), qMm(v[1], stepM), qMm(v[2], stepM)];
}

/** Computes signed volume of an indexed or non-indexed triangle mesh in cubic meters. */
export function computeSignedVolume(geometry: THREE.BufferGeometry): number {
  const pos = geometry.getAttribute("position");
  if (!pos || pos.count < 3) return 0;
  const idx = geometry.index;
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
  let vol6 = 0;
  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const x0 = pos.getX(i0), y0 = pos.getY(i0), z0 = pos.getZ(i0);
    const x1 = pos.getX(i1), y1 = pos.getY(i1), z1 = pos.getZ(i1);
    const x2 = pos.getX(i2), y2 = pos.getY(i2), z2 = pos.getZ(i2);
    vol6 += x0 * (y1 * z2 - z1 * y2) - y0 * (x1 * z2 - z1 * x2) + z0 * (x1 * y2 - y1 * x2);
  }
  return vol6 / 6;
}

/** Applies deterministic triplanar box UVs so every procedural manifold exports clean glTF UVs. */
export function applyBoxUVs(geometry: THREE.BufferGeometry, tileM = 0.5): THREE.BufferGeometry {
  const pos = geometry.getAttribute("position");
  if (!pos) return geometry;
  let norm = geometry.getAttribute("normal");
  if (!norm) {
    geometry.computeVertexNormals();
    norm = geometry.getAttribute("normal");
  }
  const uvs = new Float32Array(pos.count * 2);
  const inv = 1 / Math.max(1e-3, tileM);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = Math.abs(norm ? norm.getX(i) : 0);
    const ny = Math.abs(norm ? norm.getY(i) : 1);
    const nz = Math.abs(norm ? norm.getZ(i) : 0);
    if (ny >= nx && ny >= nz) {
      uvs[i * 2] = x * inv;
      uvs[i * 2 + 1] = z * inv;
    } else if (nx >= ny && nx >= nz) {
      uvs[i * 2] = z * inv;
      uvs[i * 2 + 1] = y * inv;
    } else {
      uvs[i * 2] = x * inv;
      uvs[i * 2 + 1] = y * inv;
    }
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  return geometry;
}

/**
 * Welds coincident vertices on a quantized tolerance grid into a single shared-vertex indexed
 * `BufferGeometry`, drops degenerate zero-area triangles, and ensures outward positive volume winding.
 */
export function weldSharedManifold(
  input: THREE.BufferGeometry,
  options: { toleranceM?: number; enforceOutward?: boolean; uvTileM?: number } = {},
): THREE.BufferGeometry {
  const tol = options.toleranceM ?? 1e-4;
  const invTol = 1 / tol;
  const pos = input.getAttribute("position");
  if (!pos || pos.count < 3) return new THREE.BufferGeometry();

  const srcIdx = input.index;
  const rawVertCount = srcIdx ? srcIdx.count : pos.count;
  const vertMap = new Map<string, number>();
  const uniqueXYZ: number[] = [];
  const remapped: number[] = [];

  const getOrAdd = (srcVertex: number): number => {
    const x = qMm(pos.getX(srcVertex), tol);
    const y = qMm(pos.getY(srcVertex), tol);
    const z = qMm(pos.getZ(srcVertex), tol);
    const key = `${Math.round(x * invTol)},${Math.round(y * invTol)},${Math.round(z * invTol)}`;
    let id = vertMap.get(key);
    if (id === undefined) {
      id = uniqueXYZ.length / 3;
      vertMap.set(key, id);
      uniqueXYZ.push(x, y, z);
    }
    return id;
  };

  for (let i = 0; i + 2 < rawVertCount; i += 3) {
    const a = getOrAdd(srcIdx ? srcIdx.getX(i) : i);
    const b = getOrAdd(srcIdx ? srcIdx.getX(i + 1) : i + 1);
    const c = getOrAdd(srcIdx ? srcIdx.getX(i + 2) : i + 2);
    if (a === b || b === c || c === a) continue;
    const ax = uniqueXYZ[a * 3]!, ay = uniqueXYZ[a * 3 + 1]!, az = uniqueXYZ[a * 3 + 2]!;
    const bx = uniqueXYZ[b * 3]! - ax, by = uniqueXYZ[b * 3 + 1]! - ay, bz = uniqueXYZ[b * 3 + 2]! - az;
    const cx = uniqueXYZ[c * 3]! - ax, cy = uniqueXYZ[c * 3 + 1]! - ay, cz = uniqueXYZ[c * 3 + 2]! - az;
    const nx = by * cz - bz * cy;
    const ny = bz * cx - bx * cz;
    const nz = bx * cy - by * cx;
    if (nx * nx + ny * ny + nz * nz <= 1e-16) continue;
    remapped.push(a, b, c);
  }

  const out = new THREE.BufferGeometry();
  const vertCount = uniqueXYZ.length / 3;
  out.setAttribute("position", new THREE.BufferAttribute(new Float32Array(uniqueXYZ), 3));
  const indexBuf = vertCount <= 65535 ? new Uint16Array(remapped) : new Uint32Array(remapped);
  out.setIndex(new THREE.BufferAttribute(indexBuf, 1));

  if ((options.enforceOutward ?? true) && remapped.length >= 12) {
    const vol = computeSignedVolume(out);
    if (vol < -1e-10) {
      const idxAttr = out.index!;
      for (let t = 0; t < idxAttr.count; t += 3) {
        const b = idxAttr.getX(t + 1);
        const c = idxAttr.getX(t + 2);
        idxAttr.setX(t + 1, c);
        idxAttr.setX(t + 2, b);
      }
      idxAttr.needsUpdate = true;
    }
  }

  out.computeVertexNormals();
  applyBoxUVs(out, options.uvTileM ?? 0.5);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  out.userData = { ...input.userData, origamiManifold: true };
  return out;
}

/**
 * Builds an indexed, welded `BufferGeometry` straight from raw vertex tuples and triangle index triples.
 */
export function buildIndexedSolid(
  positions: readonly Vec3[],
  triangles: readonly (readonly [number, number, number])[],
  options: { toleranceM?: number; enforceOutward?: boolean } = {},
): THREE.BufferGeometry {
  const raw = new THREE.BufferGeometry();
  const posBuf = new Float32Array(positions.length * 3);
  for (let i = 0; i < positions.length; i++) {
    posBuf[i * 3] = positions[i]![0];
    posBuf[i * 3 + 1] = positions[i]![1];
    posBuf[i * 3 + 2] = positions[i]![2];
  }
  const idxBuf = new Uint32Array(triangles.length * 3);
  for (let t = 0; t < triangles.length; t++) {
    idxBuf[t * 3] = triangles[t]![0];
    idxBuf[t * 3 + 1] = triangles[t]![1];
    idxBuf[t * 3 + 2] = triangles[t]![2];
  }
  raw.setAttribute("position", new THREE.BufferAttribute(posBuf, 3));
  raw.setIndex(new THREE.BufferAttribute(idxBuf, 1));
  const welded = weldSharedManifold(raw, options);
  raw.dispose();
  return welded;
}

/**
 * Inspects topological 2-manifold health: vertex sharing, directed half-edge pairing,
 * boundary edges, non-manifold edges, Euler characteristic, and positive outward signed volume.
 */
export function analyzeManifold(geometry: THREE.BufferGeometry): ManifoldDiagnostics {
  const pos = geometry.getAttribute("position");
  const idx = geometry.index;
  if (!pos || pos.count < 3) {
    return {
      vertexCount: 0,
      triangleCount: 0,
      indexed: Boolean(idx),
      finite: true,
      degenerateTriangleCount: 0,
      boundaryEdgeCount: 0,
      nonManifoldEdgeCount: 0,
      inconsistentWindingCount: 0,
      eulerCharacteristic: 0,
      signedVolume: 0,
      watertight: false,
    };
  }

  let finite = true;
  for (let i = 0; i < pos.count; i++) {
    if (!Number.isFinite(pos.getX(i)) || !Number.isFinite(pos.getY(i)) || !Number.isFinite(pos.getZ(i))) {
      finite = false;
      break;
    }
  }

  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
  let degenerateTriangleCount = 0;
  const edges = new Map<string, number[]>();

  for (let t = 0; t < triCount; t++) {
    const a = idx ? idx.getX(t * 3) : t * 3;
    const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    if (a === b || b === c || c === a) {
      degenerateTriangleCount++;
      continue;
    }
    const pairs: [number, number][] = [
      [a, b],
      [b, c],
      [c, a],
    ];
    for (const [u, v] of pairs) {
      const lo = Math.min(u, v);
      const hi = Math.max(u, v);
      const dir = u < v ? 1 : -1;
      const key = `${lo}:${hi}`;
      const list = edges.get(key);
      if (list) list.push(dir);
      else edges.set(key, [dir]);
    }
  }

  let boundaryEdgeCount = 0;
  let nonManifoldEdgeCount = 0;
  let inconsistentWindingCount = 0;
  for (const dirs of edges.values()) {
    if (dirs.length === 1) {
      boundaryEdgeCount++;
    } else if (dirs.length !== 2) {
      nonManifoldEdgeCount++;
    } else if (dirs[0]! + dirs[1]! !== 0) {
      inconsistentWindingCount++;
    }
  }

  const signedVolume = computeSignedVolume(geometry);
  const eulerCharacteristic = pos.count - edges.size + triCount;
  const watertight =
    Boolean(idx) &&
    finite &&
    triCount >= 4 &&
    degenerateTriangleCount === 0 &&
    boundaryEdgeCount === 0 &&
    nonManifoldEdgeCount === 0 &&
    inconsistentWindingCount === 0 &&
    signedVolume > 1e-9;

  return {
    vertexCount: pos.count,
    triangleCount: triCount,
    indexed: Boolean(idx),
    finite,
    degenerateTriangleCount,
    boundaryEdgeCount,
    nonManifoldEdgeCount,
    inconsistentWindingCount,
    eulerCharacteristic,
    signedVolume,
    watertight,
  };
}

/**
 * Checks whether a 3D point lies strictly inside the convex hull of a closed convex solid.
 * Used in tests to prove hollow cabins & cargo beds.
 */
export function isPointInsideConvexSolid(geometry: THREE.BufferGeometry, point: Vec3, epsilon = 1e-4): boolean {
  const pos = geometry.getAttribute("position");
  const idx = geometry.index;
  if (!pos) return false;
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
  if (triCount < 4) return false;

  const px = point[0], py = point[1], pz = point[2];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    n.crossVectors(ab, ac);
    const len = n.length();
    if (len <= 1e-10) continue;
    n.divideScalar(len);
    const signedDist = (px - a.x) * n.x + (py - a.y) * n.y + (pz - a.z) * n.z;
    if (signedDist > -epsilon) return false;
  }
  return true;
}
