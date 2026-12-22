import * as THREE from "three";
import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  ConvexHullCollider,
  HeightfieldCollider,
  RigidBody,
  TrimeshCollider,
  useRapier,
} from "@react-three/rapier";
import { KhrGlb } from "@khr3/r3f";
import {
  applyBlueprint,
  buildHouseBlueprint,
  c12ToMeters,
  createPlacementIndex,
  latticePose,
  resolveConditionalPieces,
  structuralInstanceBatches,
  yawToFloat,
  type RenderPieceKind,
} from "@khr3/c12";
import { connectRoad, extrudeRoadWall, type Point } from "@khr3/roads";
import {
  carveRiverBed,
  gradeTerrainAlongRoad,
  gradeTerrainUnderFootprint,
  makeTerrain,
  riverFromPoints,
  sampleRapierHeightfield,
  terrainMesh,
} from "@khr3/world";
import {
  FOLDING_CUBE_NET,
  exportKhrGlb,
  exportOrigamiNetGlb,
  makeAxleLathe,
  makeChamferBox,
  type KhrExportNodeSpec,
} from "../cad/index.ts";
import { KhrShapeCollider } from "./KhrShapeCollider.tsx";

export interface OrigamiProvingGroundProps {
  readonly cubeFoldProgress?: number;
}

/**
 * Builds a binary glTF 2.0 `.glb` containing dynamic obstacles using ALL Khronos `KHR_implicit_shapes`:
 * - `capsule` (tapered traffic cones decomposed analytically into `Ball + RoundCone` by `@khr3/r3f`)
 * - `cylinder` (steel drums)
 * - `sphere` (rolling granite spheres)
 * - `box` (cargo crates in the pickup bed and paddock)
 */
async function buildKhrImplicitPropsGlb(): Promise<ArrayBuffer> {
  const scene = new THREE.Group();
  scene.name = "KhrImplicitPropsPack";
  const specs: KhrExportNodeSpec[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const makeMat = (name: string, color: number, roughness = 0.48, metalness = 0.16) => {
    const m = new THREE.MeshStandardMaterial({ name, color, roughness, metalness, flatShading: true });
    materials.push(m);
    return m;
  };

  try {
    // 1. Box Cargo Crates (`KHR_implicit_shapes` `box`)
    const crateGeo = trackGeo(makeChamferBox([0.48, 0.48, 0.48], 0.024));
    const crateMat = makeMat("Mat_KhrCrate", 0x6366f1);
    const cratePositions: readonly [number, number, number][] = [
      [-6.3, 1.45, -2.9],
      [-6.1, 2.02, -2.7],
      [6.8, 0.35, 10.5],
      [7.35, 0.35, 10.5],
      [7.08, 0.86, 10.5],
    ];
    cratePositions.forEach((pos, idx) => {
      const node = new THREE.Mesh(crateGeo, crateMat);
      node.name = `KhrBoxCrate_${idx}`;
      node.position.set(pos[0], pos[1], pos[2]);
      node.castShadow = true;
      node.receiveShadow = true;
      scene.add(node);
      specs.push({
        nodeName: node.name,
        motion: { isKinematic: false, mass: 14 },
        collider: {
          shape: { type: "box", size: [0.48, 0.48, 0.48] },
          friction: 0.75,
          restitution: 0.1,
        },
      });
    });

    // 2. Tapered-Capsule Slalom Cones (`KHR_implicit_shapes` tapered `capsule`)
    const coneVisualGeo = trackGeo(
      makeAxleLathe(
        [
          [-0.36, 0],
          [-0.36, 0.2],
          [0.36, 0.06],
          [0.36, 0],
        ],
        14,
      ),
    );
    coneVisualGeo.rotateZ(Math.PI / 2);
    const coneMat = makeMat("Mat_KhrTaperedCone", 0xf97316, 0.4, 0.08);
    const slalomPositions: readonly [number, number, number][] = [
      [-2.4, 0.45, 9],
      [2.4, 0.45, 14],
      [-2.4, 0.45, 25],
      [2.4, 0.45, 30],
    ];
    slalomPositions.forEach((pos, idx) => {
      const node = new THREE.Mesh(coneVisualGeo, coneMat);
      node.name = `KhrTaperedCapsuleCone_${idx}`;
      node.position.set(pos[0], pos[1], pos[2]);
      node.castShadow = true;
      scene.add(node);
      specs.push({
        nodeName: node.name,
        motion: { isKinematic: false, mass: 4.5 },
        collider: {
          shape: { type: "capsule", height: 0.52, radiusBottom: 0.2, radiusTop: 0.06 },
          friction: 0.72,
          restitution: 0.15,
        },
      });
    });

    // 3. Cylindrical Drums (`KHR_implicit_shapes` `cylinder`)
    const drumGeo = trackGeo(
      makeAxleLathe(
        [
          [-0.44, 0],
          [-0.44, 0.29],
          [0.44, 0.29],
          [0.44, 0],
        ],
        16,
      ),
    );
    drumGeo.rotateZ(Math.PI / 2);
    const drumMat = makeMat("Mat_KhrCylinderDrum", 0x0ea5e9, 0.36, 0.45);
    const drumPositions: readonly [number, number, number][] = [
      [8.4, 0.5, 14.5],
      [9.1, 0.5, 14.5],
    ];
    drumPositions.forEach((pos, idx) => {
      const node = new THREE.Mesh(drumGeo, drumMat);
      node.name = `KhrCylinderDrum_${idx}`;
      node.position.set(pos[0], pos[1], pos[2]);
      node.castShadow = true;
      scene.add(node);
      specs.push({
        nodeName: node.name,
        motion: { isKinematic: false, mass: 22 },
        collider: {
          shape: { type: "cylinder", height: 0.88, radiusTop: 0.29, radiusBottom: 0.29 },
          friction: 0.7,
          restitution: 0.12,
        },
      });
    });

    // 4. Spherical Boulders (`KHR_implicit_shapes` `sphere`)
    const sphereGeo = trackGeo(new THREE.IcosahedronGeometry(0.42, 2));
    const sphereMat = makeMat("Mat_KhrSphere", 0x64748b, 0.65, 0.1);
    const spherePositions: readonly [number, number, number][] = [
      [9.8, 0.5, 11.2],
      [-9.2, 0.5, 14.0],
    ];
    spherePositions.forEach((pos, idx) => {
      const node = new THREE.Mesh(sphereGeo, sphereMat);
      node.name = `KhrSphereBoulder_${idx}`;
      node.position.set(pos[0], pos[1], pos[2]);
      node.castShadow = true;
      scene.add(node);
      specs.push({
        nodeName: node.name,
        motion: { isKinematic: false, mass: 28 },
        collider: {
          shape: { type: "sphere", radius: 0.42 },
          friction: 0.65,
          restitution: 0.22,
        },
      });
    });

    // 5. Fixed Suspension Ramp (`KHR_implicit_shapes` `box`, static body)
    const rampGeo = trackGeo(makeChamferBox([5.2, 0.32, 7.2], 0.03));
    const rampMat = makeMat("Mat_KhrRamp", 0x94a3b8, 0.55, 0.15);
    const rampMesh = new THREE.Mesh(rampGeo, rampMat);
    rampMesh.name = "KhrFixedRamp";
    rampMesh.position.set(0, 0.58, 19);
    rampMesh.rotation.set(-0.19, 0, 0);
    rampMesh.castShadow = true;
    rampMesh.receiveShadow = true;
    scene.add(rampMesh);
    specs.push({
      nodeName: rampMesh.name,
      collider: {
        shape: { type: "box", size: [5.2, 0.32, 7.2] },
        friction: 0.9,
        restitution: 0.04,
      },
    });

    scene.updateMatrixWorld(true);
    return await exportKhrGlb(scene as unknown as Parameters<typeof exportKhrGlb>[0], specs);
  } finally {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  }
}

function c12GeometryForKind(kind: RenderPieceKind): {
  geometry: THREE.BufferGeometry;
  colliderBox: [number, number, number];
  colliderOffset: [number, number, number];
  color: number;
} {
  switch (kind) {
    case "FoundationSquare":
      return {
        geometry: makeChamferBox([3.0, 0.24, 3.0], 0.02, [0, -0.12, 0]),
        colliderBox: [3.0, 0.24, 3.0],
        colliderOffset: [0, -0.12, 0],
        color: 0x94a3b8,
      };
    case "Floor":
    case "Roof":
      return {
        geometry: makeChamferBox([3.0, 0.18, 3.0], 0.015, [0, 0.09, 0]),
        colliderBox: [3.0, 0.18, 3.0],
        colliderOffset: [0, 0.09, 0],
        color: kind === "Roof" ? 0x475569 : 0xcbd5e1,
      };
    case "RoofSlope": {
      const slopeLen = Math.hypot(3.0, 3.0);
      const g = makeChamferBox([3.0, 0.18, slopeLen], 0.015);
      g.rotateX(-Math.PI / 4);
      g.translate(0, 1.5, 0);
      return {
        geometry: g,
        colliderBox: [3.0, 0.2, 3.0],
        colliderOffset: [0, 1.5, 0],
        color: 0x475569,
      };
    }
    case "Stairs": {
      const sLen = Math.hypot(3.0, 3.0);
      const g = makeChamferBox([1.4, 0.18, sLen], 0.015);
      g.rotateX(-Math.PI / 4);
      g.translate(0, 1.5, 0);
      return {
        geometry: g,
        colliderBox: [1.4, 0.22, 3.0],
        colliderOffset: [0, 1.5, 0],
        color: 0x64748b,
      };
    }
    case "Doorway":
      return {
        geometry: makeChamferBox([3.0, 0.65, 0.22], 0.015, [0, 2.675, 0]),
        colliderBox: [3.0, 0.65, 0.22],
        colliderOffset: [0, 2.675, 0],
        color: 0xe2e8f0,
      };
    case "WindowWall":
      return {
        geometry: makeChamferBox([3.0, 1.1, 0.22], 0.015, [0, 0.55, 0]),
        colliderBox: [3.0, 1.1, 0.22],
        colliderOffset: [0, 0.55, 0],
        color: 0xe2e8f0,
      };
    default:
      return {
        geometry: makeChamferBox([3.0, 3.0, 0.22], 0.015, [0, 1.5, 0]),
        colliderBox: [3.0, 3.0, 0.22],
        colliderOffset: [0, 1.5, 0],
        color: 0xf1f5f9,
      };
  }
}

function C12InstancedBatch({
  geometry,
  matrices,
  count,
  color,
}: {
  readonly geometry: THREE.BufferGeometry;
  readonly matrices: Float32Array;
  readonly count: number;
  readonly color: number;
}) {
  const meshRef = useRef<THREE.InstancedMesh | null>(null);
  useEffect(() => {
    const im = meshRef.current;
    if (!im) return;
    im.instanceMatrix.array.set(matrices);
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
  }, [count, matrices]);

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, count]} castShadow receiveShadow>
      <primitive object={geometry} attach="geometry" />
      <meshStandardMaterial color={color} roughness={0.62} metalness={0.08} flatShading />
    </instancedMesh>
  );
}

export function OrigamiProvingGround({ cubeFoldProgress = 1 }: OrigamiProvingGroundProps) {
  const { rapier } = useRapier();

  // 1. `@khr3/world` Terrain + Carved River + `@khr3/roads` Banked Road & Extruded Barriers + `@khr3/c12` Modular Hall
  const worldAssets = useMemo(() => {
    const hf = makeTerrain(42, {
      columns: 73,
      rows: 73,
      originX: -144,
      originZ: -144,
      spacing: 4,
      amplitude: 4.8,
      wavelength: 72,
    });

    // Outer valley river carved via `@khr3/world`
    const river = riverFromPoints(
      hf,
      [
        [62, -120],
        [54, -40],
        [60, 42],
        [48, 120],
      ],
      { halfWidth: 5.5, bedDepth: 1.8, step: 4 },
    );
    carveRiverBed(hf, river, { bankWidth: 10 });

    gradeTerrainUnderFootprint(
      hf,
      [
        [-38, -48],
        [38, -48],
        [38, 48],
        [-38, 48],
      ],
      0,
      { shoulderWidth: 18 },
    );

    const road = connectRoad(
      [
        [-4.5, 0.02, 34],
        [4.5, 0.02, 34],
      ],
      [
        [-58, 3.2, 108],
        [-49, 3.2, 108],
      ],
      {
        step: 2,
        maxGrade: 0.08,
        bank: (t: number) => Math.sin(t * Math.PI) * 0.09,
      },
    );

    gradeTerrainAlongRoad(hf, road, { shoulderWidth: 6 });

    const rapierHeights = sampleRapierHeightfield(hf);
    const sizeX = (hf.columns - 1) * hf.spacing;
    const sizeZ = (hf.rows - 1) * hf.spacing;

    const tMesh = terrainMesh(hf);
    const terrainGeo = new THREE.BufferGeometry();
    terrainGeo.setAttribute("position", new THREE.BufferAttribute(tMesh.positions, 3));
    terrainGeo.setIndex(new THREE.BufferAttribute(tMesh.indices, 1));
    terrainGeo.computeVertexNormals();

    const riverGeo = new THREE.BufferGeometry();
    riverGeo.setAttribute("position", new THREE.BufferAttribute(river.mesh.positions, 3));
    riverGeo.setIndex(new THREE.BufferAttribute(river.mesh.indices, 1));
    riverGeo.computeVertexNormals();

    const dist3 = (u: Point, v: Point) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]);
    const splitQuadAC = (a: Point, b: Point, c: Point, d: Point): boolean => {
      const ac = dist3(a, c);
      const bd = dist3(b, d);
      return Math.abs(ac - bd) > 1e-9 ? ac < bd : a[1] + c[1] >= b[1] + d[1];
    };

    const samples = road.samples;
    const roadPos = new Float32Array(samples.length * 2 * 3);
    const roadIndices: number[] = [];
    for (let i = 0; i < samples.length; i++) {
      const [leftPt, rightPt] = samples[i]!.edges;
      roadPos[i * 6] = leftPt[0];
      roadPos[i * 6 + 1] = leftPt[1] + 0.03;
      roadPos[i * 6 + 2] = leftPt[2];
      roadPos[i * 6 + 3] = rightPt[0];
      roadPos[i * 6 + 4] = rightPt[1] + 0.03;
      roadPos[i * 6 + 5] = rightPt[2];
      if (i + 1 < samples.length) {
        const [aPt, bPt] = samples[i]!.edges;
        const [dPt, cPt] = samples[i + 1]!.edges;
        const a = i * 2;
        const b = i * 2 + 1;
        const d = (i + 1) * 2;
        const c = (i + 1) * 2 + 1;
        if (splitQuadAC(aPt, bPt, cPt, dPt)) {
          roadIndices.push(a, d, c, a, c, b);
        } else {
          roadIndices.push(a, d, b, b, d, c);
        }
      }
    }
    const roadIdxArr = new Uint32Array(roadIndices);
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute("position", new THREE.BufferAttribute(roadPos, 3));
    roadGeo.setIndex(new THREE.BufferAttribute(roadIdxArr, 1));
    roadGeo.computeVertexNormals();

    // Extruded Jersey safety barriers along the banked climb via `@khr3/roads` `extrudeRoadWall`
    const barrierWall = extrudeRoadWall(road, {
      profile: [
        [0.0, 0.0],
        [0.36, 0.0],
        [0.24, 0.78],
        [0.06, 0.78],
      ],
      profileClosed: true,
      side: "both",
      outward: 0.05,
      step: 4,
      hulls: true,
    });
    const barrierGeo = new THREE.BufferGeometry();
    barrierGeo.setAttribute("position", new THREE.BufferAttribute(barrierWall.positions, 3));
    barrierGeo.setAttribute("normal", new THREE.BufferAttribute(barrierWall.normals, 3));
    barrierGeo.setIndex(new THREE.BufferAttribute(barrierWall.indices, 1));

    // `@khr3/c12` exact cyclotomic 2x3x2 gabled workshop hall at (-18m, 0, -9m) -> (-72 steps, -36 steps)
    const placementIndex = createPlacementIndex();
    const workshop = buildHouseBlueprint("workshop_hall", latticePose(-72, -36, 3, 1), 2, 3, {
      stories: 2,
      roof: "flat",
      windows: true,
      partitionRooms: false,
      populateApertures: false,
    });
    applyBlueprint(placementIndex, workshop.pieces);
    const allPieces = [
      ...placementIndex.pieces,
      ...resolveConditionalPieces(placementIndex.pieces),
    ];
    const batches = structuralInstanceBatches(allPieces);
    const c12Batches = batches.map((batch) => {
      const spec = c12GeometryForKind(batch.kind);
      return { ...batch, ...spec };
    });

    const c12Colliders = allPieces.map((piece) => {
      const spec = c12GeometryForKind(piece.kind);
      const posM = c12ToMeters(piece.pose.pos);
      const yawRad = yawToFloat(piece.pose.yaw);
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
      const off = new THREE.Vector3(
        spec.colliderOffset[0],
        spec.colliderOffset[1],
        spec.colliderOffset[2],
      ).applyQuaternion(q);
      return {
        id: piece.id,
        size: spec.colliderBox,
        position: [posM[0] + off.x, posM[1] + off.y, posM[2] + off.z] as [number, number, number],
        quaternion: [q.x, q.y, q.z, q.w] as [number, number, number, number],
      };
    });

    return {
      hf,
      rapierHeights,
      sizeX,
      sizeZ,
      terrainGeo,
      riverGeo,
      roadGeo,
      roadPositions: roadPos,
      roadIndices: roadIdxArr,
      barrierGeo,
      barrierHulls: barrierWall.hulls,
      c12Batches,
      c12Colliders,
    };
  }, []);

  useEffect(() => {
    return () => {
      worldAssets.terrainGeo.dispose();
      worldAssets.riverGeo.dispose();
      worldAssets.roadGeo.dispose();
      worldAssets.barrierGeo.dispose();
      for (const b of worldAssets.c12Batches) b.geometry.dispose();
    };
  }, [worldAssets]);

  // 2. Live `@khr3/r3f` `<KhrGlb />` Implicit-Shape Obstacle Course `.glb`
  const [propsGlbUrl, setPropsGlbUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    void buildKhrImplicitPropsGlb().then((glb) => {
      if (cancelled) return;
      url = URL.createObjectURL(new Blob([glb], { type: "model/gltf-binary" }));
      setPropsGlbUrl(url);
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, []);

  // 3. Live Physicalized `FOLDING_CUBE_NET` exported via `exportOrigamiNetGlb` and mounted via `<KhrGlb />`
  const quantizedCubeFold = Math.round(cubeFoldProgress * 50) / 50;
  const [cubeGlbUrl, setCubeGlbUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let activeUrl: string | null = null;
    void exportOrigamiNetGlb(FOLDING_CUBE_NET, quantizedCubeFold).then((glb) => {
      if (cancelled) return;
      activeUrl = URL.createObjectURL(new Blob([glb], { type: "model/gltf-binary" }));
      setCubeGlbUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return activeUrl;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [quantizedCubeFold]);

  const heightfieldArgs = useMemo(
    () =>
      [
        worldAssets.hf.rows - 1,
        worldAssets.hf.columns - 1,
        worldAssets.rapierHeights as unknown as number[],
        { x: worldAssets.sizeX, y: 1, z: worldAssets.sizeZ },
        rapier.HeightFieldFlags.FIX_INTERNAL_EDGES,
      ] as unknown as [number, number, number[], { x: number; y: number; z: number }],
    [rapier, worldAssets],
  );

  return (
    <group name="TestMapGroup">
      {/* `@khr3/world` terrain with exact Rapier `<HeightfieldCollider>` cell-diagonal parity */}
      <RigidBody type="fixed" colliders={false} name="ProvingGroundTerrain">
        <mesh receiveShadow>
          <primitive object={worldAssets.terrainGeo} attach="geometry" />
          <meshStandardMaterial color={0xd4dce8} roughness={0.88} metalness={0.04} flatShading />
        </mesh>
        <HeightfieldCollider args={heightfieldArgs} friction={0.88} restitution={0.04} />
      </RigidBody>

      {/* `@khr3/world` carved river water surface */}
      <mesh receiveShadow>
        <primitive object={worldAssets.riverGeo} attach="geometry" />
        <meshPhysicalMaterial
          color={0x38bdf8}
          roughness={0.14}
          metalness={0.08}
          transparent
          opacity={0.74}
        />
      </mesh>

      {/* Proving paddock (`KHR_implicit_shapes` `box`) + `@khr3/roads` banked road & extruded Jersey barriers */}
      <RigidBody type="fixed" colliders={false} name="PaddockAsphalt">
        <mesh receiveShadow position={[0, -0.04, 0]}>
          <boxGeometry args={[64, 0.1, 80]} />
          <meshStandardMaterial color={0xc4cddb} roughness={0.82} metalness={0.05} />
        </mesh>
        <KhrShapeCollider
          name="PaddockSlab_KhrBox"
          shape={{ type: "box", size: [64, 0.1, 80] }}
          localPosition={[0, -0.04, 0]}
          friction={0.95}
          restitution={0.04}
        />

        <mesh receiveShadow castShadow>
          <primitive object={worldAssets.roadGeo} attach="geometry" />
          <meshStandardMaterial color={0x64748b} roughness={0.78} metalness={0.08} />
        </mesh>
        <TrimeshCollider
          args={[worldAssets.roadPositions, worldAssets.roadIndices]}
          friction={0.95}
          restitution={0.04}
        />

        <mesh receiveShadow castShadow>
          <primitive object={worldAssets.barrierGeo} attach="geometry" />
          <meshStandardMaterial color={0xe2e8f0} roughness={0.62} metalness={0.08} flatShading />
        </mesh>
        {worldAssets.barrierHulls.map((hull, idx) => (
          <ConvexHullCollider
            key={`road_wall_${hull.side}_${idx}`}
            args={[hull.points]}
            friction={0.55}
            restitution={0.12}
          />
        ))}
      </RigidBody>

      {/* `@khr3/c12` 2-story modular cyclotomic workshop hall with KHR `box` colliders */}
      <RigidBody type="fixed" colliders={false} name="C12WorkshopHall">
        {worldAssets.c12Batches.map((b) => (
          <C12InstancedBatch
            key={b.kind}
            geometry={b.geometry}
            matrices={b.matrices}
            count={b.count}
            color={b.color}
          />
        ))}
        {worldAssets.c12Colliders.map((col) => (
          <KhrShapeCollider
            key={col.id}
            name={col.id}
            shape={{ type: "box", size: col.size }}
            localPosition={col.position}
            localQuaternion={col.quaternion}
            friction={0.8}
            restitution={0.05}
          />
        ))}
      </RigidBody>

      {/* `@khr3/r3f` `<KhrGlb />` mounting live `KHR_implicit_shapes` obstacles (`box`, `sphere`, `cylinder`, tapered `capsule`) */}
      {propsGlbUrl && (
        <Suspense fallback={null}>
          <KhrGlb src={propsGlbUrl} />
        </Suspense>
      )}

      {/* Physicalized `FOLDING_CUBE_NET` mounted via `@khr3/r3f` `<KhrGlb />` with 6 KHR `box` panel colliders */}
      {cubeGlbUrl && (
        <Suspense fallback={null}>
          <KhrGlb key={cubeGlbUrl} src={cubeGlbUrl} position={[-10.5, 0.02, 4]} />
        </Suspense>
      )}
    </group>
  );
}
