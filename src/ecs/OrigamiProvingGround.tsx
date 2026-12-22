import * as THREE from "three";
import React, { useEffect, useMemo } from "react";
import { CuboidCollider, RigidBody, TrimeshCollider } from "@react-three/rapier";
import { connectRoad } from "@khr3/roads";
import {
  gradeTerrainAlongRoad,
  gradeTerrainUnderFootprint,
  makeTerrain,
  terrainMesh,
} from "@khr3/world";
import { FOLDING_CUBE_NET, compileOrigamiNet, makeChamferBox } from "../cad/index.ts";

export interface OrigamiProvingGroundProps {
  readonly cubeFoldProgress?: number;
}

export function OrigamiProvingGround({ cubeFoldProgress = 1 }: OrigamiProvingGroundProps) {
  const worldAssets = useMemo(() => {
    const hf = makeTerrain(42, {
      columns: 73,
      rows: 73,
      originX: -144,
      originZ: -144,
      spacing: 4,
      amplitude: 4.5,
      wavelength: 72,
    });

    gradeTerrainUnderFootprint(
      hf,
      [
        [-38, -48],
        [38, -48],
        [38, 48],
        [-38, 48],
      ],
      0,
      { shoulderWidth: 20 },
    );

    const road = connectRoad(
      [
        [-4.5, 0.02, 34],
        [4.5, 0.02, 34],
      ],
      [
        [-58, 2.8, 108],
        [-49, 2.8, 108],
      ],
      {
        step: 2,
        maxGrade: 0.08,
        bank: (t: number) => Math.sin(t * Math.PI) * 0.08,
      },
    );

    gradeTerrainAlongRoad(hf, road, { shoulderWidth: 6 });

    const tMesh = terrainMesh(hf);
    const terrainGeo = new THREE.BufferGeometry();
    terrainGeo.setAttribute("position", new THREE.BufferAttribute(tMesh.positions, 3));
    terrainGeo.setIndex(new THREE.BufferAttribute(tMesh.indices, 1));
    terrainGeo.computeVertexNormals();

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
        const a = i * 2;
        const b = i * 2 + 1;
        const c = (i + 1) * 2;
        const d = (i + 1) * 2 + 1;
        roadIndices.push(a, c, b, b, c, d);
      }
    }
    const roadIdxArr = new Uint32Array(roadIndices);
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute("position", new THREE.BufferAttribute(roadPos, 3));
    roadGeo.setIndex(new THREE.BufferAttribute(roadIdxArr, 1));
    roadGeo.computeVertexNormals();

    const rampGeo = makeChamferBox([5.2, 0.32, 7.2], 0.03);
    const crateGeo = makeChamferBox([0.48, 0.48, 0.48], 0.025);
    const bollardGeo = makeChamferBox([0.4, 1.2, 0.4], 0.03);

    return {
      terrainGeo,
      terrainPositions: tMesh.positions,
      terrainIndices: tMesh.indices,
      roadGeo,
      roadPositions: roadPos,
      roadIndices: roadIdxArr,
      rampGeo,
      crateGeo,
      bollardGeo,
    };
  }, []);

  useEffect(() => {
    return () => {
      worldAssets.terrainGeo.dispose();
      worldAssets.roadGeo.dispose();
      worldAssets.rampGeo.dispose();
      worldAssets.crateGeo.dispose();
      worldAssets.bollardGeo.dispose();
    };
  }, [worldAssets]);

  const foldingCube = useMemo(
    () => compileOrigamiNet(FOLDING_CUBE_NET, cubeFoldProgress),
    [cubeFoldProgress],
  );

  useEffect(() => {
    return () => {
      foldingCube.weldedShell.dispose();
      for (const p of foldingCube.panels) {
        p.geometry.dispose();
        const m = p.mesh.material;
        if (Array.isArray(m)) m.forEach((mat) => mat.dispose());
        else m.dispose();
      }
    };
  }, [foldingCube]);

  const crateSpawns: readonly [number, number, number][] = [
    [-6.4, 1.4, -3.1],
    [-6.1, 2.0, -2.9],
    [7.5, 0.4, 12.0],
    [8.1, 0.4, 12.0],
    [7.8, 0.92, 12.0],
  ];

  const crashBollards: readonly [number, number, number][] = [
    [-10, 0.6, 18],
    [10, 0.6, 18],
  ];

  return (
    <group name="TestMapGroup">
      {/* Light architectural studio/proving-ground terrain */}
      <RigidBody type="fixed" colliders={false} name="ProvingGroundTerrain">
        <mesh receiveShadow>
          <primitive object={worldAssets.terrainGeo} attach="geometry" />
          <meshStandardMaterial color={0xd4dce8} roughness={0.88} metalness={0.04} flatShading />
        </mesh>
        <TrimeshCollider
          args={[worldAssets.terrainPositions, worldAssets.terrainIndices]}
          friction={0.85}
          restitution={0.05}
        />
      </RigidBody>

      {/* Clean PMNDRS light-slate proving pad + @khr3/roads asphalt spur */}
      <RigidBody type="fixed" colliders={false} name="PaddockAsphalt">
        <mesh receiveShadow position={[0, -0.04, 0]}>
          <boxGeometry args={[64, 0.1, 80]} />
          <meshStandardMaterial color={0xc4cddb} roughness={0.82} metalness={0.05} />
        </mesh>
        <CuboidCollider args={[32, 0.05, 40]} position={[0, -0.04, 0]} friction={0.95} restitution={0.04} />

        <mesh receiveShadow castShadow>
          <primitive object={worldAssets.roadGeo} attach="geometry" />
          <meshStandardMaterial color={0x64748b} roughness={0.78} metalness={0.08} />
        </mesh>
        <TrimeshCollider
          args={[worldAssets.roadPositions, worldAssets.roadIndices]}
          friction={0.95}
          restitution={0.04}
        />
      </RigidBody>

      {/* Suspension Test Ramp */}
      <RigidBody
        type="fixed"
        colliders={false}
        position={[0, 0.58, 19]}
        rotation={[-0.19, 0, 0]}
        name="LaunchRamp"
      >
        <mesh castShadow receiveShadow>
          <primitive object={worldAssets.rampGeo} attach="geometry" />
          <meshStandardMaterial color={0x94a3b8} roughness={0.55} metalness={0.15} flatShading />
        </mesh>
        <CuboidCollider args={[2.6, 0.16, 3.6]} friction={0.9} />
      </RigidBody>

      {crashBollards.map((pos, idx) => (
        <RigidBody key={`bollard_${idx}`} type="fixed" colliders={false} position={pos}>
          <mesh castShadow receiveShadow>
            <primitive object={worldAssets.bollardGeo} attach="geometry" />
            <meshStandardMaterial color={0x475569} roughness={0.45} metalness={0.25} />
          </mesh>
          <CuboidCollider args={[0.2, 0.6, 0.2]} friction={0.7} restitution={0.15} />
        </RigidBody>
      ))}

      {crateSpawns.map((pos, idx) => (
        <RigidBody
          key={`crate_${idx}`}
          type="dynamic"
          colliders={false}
          position={pos}
          userData={{ ecctrl: { excludeVehicleRay: true } }}
        >
          <mesh castShadow receiveShadow>
            <primitive object={worldAssets.crateGeo} attach="geometry" />
            <meshStandardMaterial color={idx < 2 ? 0x6366f1 : 0x64748b} roughness={0.45} metalness={0.12} />
          </mesh>
          <CuboidCollider args={[0.24, 0.24, 0.24]} mass={14} friction={0.75} restitution={0.12} />
        </RigidBody>
      ))}

      <group position={[-10.5, 0.02, 4]}>
        <primitive object={foldingCube.group} />
      </group>
    </group>
  );
}
