import * as THREE from "three";
import React, { useMemo } from "react";
import {
  BallCollider,
  CapsuleCollider,
  ConeCollider,
  ConvexHullCollider,
  CuboidCollider,
  CylinderCollider,
  RoundConeCollider,
  TrimeshCollider,
  useRapier,
  type ContactForcePayload,
  type IntersectionEnterPayload,
  type IntersectionExitPayload,
} from "@react-three/rapier";
import {
  decomposeTaperedCapsule,
  roundHull,
  roundHullMassProperties,
  type KhrColliderGeometry,
  type KhrCollisionFilter,
} from "@khr3/core";
import { resolveCollisionGroups } from "@khr3/r3f";
import type { Quat, Vec3 } from "../cad/index.ts";

export interface KhrShapeColliderProps {
  readonly name: string;
  readonly shape: KhrColliderGeometry;
  readonly localPosition?: Vec3;
  readonly localQuaternion?: Quat;
  readonly sensor?: boolean;
  readonly mass?: number;
  readonly density?: number;
  readonly friction?: number;
  readonly restitution?: number;
  readonly collisionFilter?: KhrCollisionFilter;
  readonly collisionGroupsOverride?: number;
  readonly onContactForce?: (payload: ContactForcePayload) => void;
  readonly onIntersectionEnter?: (payload: IntersectionEnterPayload) => void;
  readonly onIntersectionExit?: (payload: IntersectionExitPayload) => void;
}

const UNIT_SCALE = new THREE.Vector3(1, 1, 1);

/**
 * Renders every Khronos `KHR_implicit_shapes` (`box`, `sphere`, `cylinder` / `cone` / frustum,
 * `capsule` / analytical `decomposeTaperedCapsule`, `plane`) and `KHR_physics_rigid_bodies`
 * (`convexHull`, `trimesh`, `trigger`, `collisionFilters`) shape into `@react-three/rapier`.
 */
export function KhrShapeCollider({
  name,
  shape,
  localPosition = [0, 0, 0],
  localQuaternion = [0, 0, 0, 1],
  sensor = false,
  mass,
  density,
  friction = 0.65,
  restitution = 0.08,
  collisionFilter,
  collisionGroupsOverride,
  onContactForce,
  onIntersectionEnter,
  onIntersectionExit,
}: KhrShapeColliderProps): React.JSX.Element | null {
  const { world } = useRapier();

  const resolvedGroups = useMemo(() => {
    if (collisionGroupsOverride !== undefined) return collisionGroupsOverride;
    if (!collisionFilter) return undefined;
    const g = resolveCollisionGroups(
      world as unknown as Parameters<typeof resolveCollisionGroups>[0],
      collisionFilter,
    );
    return g ?? undefined;
  }, [collisionFilter, collisionGroupsOverride, world]);

  const pos: [number, number, number] = [localPosition[0], localPosition[1], localPosition[2]];
  const quat: [number, number, number, number] = [
    localQuaternion[0],
    localQuaternion[1],
    localQuaternion[2],
    localQuaternion[3],
  ];

  const massProps = sensor
    ? { density: 0 }
    : mass !== undefined
      ? { mass }
      : density !== undefined
        ? { density }
        : {};

  const baseProps = {
    name,
    position: pos,
    quaternion: quat,
    sensor,
    ...massProps,
    ...(!sensor ? { friction, restitution } : {}),
    ...(resolvedGroups !== undefined ? { collisionGroups: resolvedGroups } : {}),
    ...(sensor
      ? {
          ...(onIntersectionEnter ? { onIntersectionEnter } : {}),
          ...(onIntersectionExit ? { onIntersectionExit } : {}),
        }
      : {
          ...(onContactForce ? { onContactForce } : {}),
        }),
  };

  if (shape.type === "box") {
    return (
      <CuboidCollider
        {...baseProps}
        args={[shape.size[0] * 0.5, shape.size[1] * 0.5, shape.size[2] * 0.5]}
      />
    );
  }

  if (shape.type === "sphere") {
    return <BallCollider {...baseProps} args={[shape.radius]} />;
  }

  if (shape.type === "plane") {
    return (
      <CuboidCollider
        {...baseProps}
        args={[Math.max(0.01, shape.sizeX * 0.5), 0.01, Math.max(0.01, shape.sizeZ * 0.5)]}
      />
    );
  }

  if (shape.type === "capsule") {
    const { height, radiusTop, radiusBottom } = shape;
    if (Math.abs(radiusTop - radiusBottom) <= 1e-6) {
      return <CapsuleCollider {...baseProps} args={[height * 0.5, radiusTop]} />;
    }
    const tapered = decomposeTaperedCapsule(height, radiusBottom, radiusTop);
    const qThree = new THREE.Quaternion(quat[0], quat[1], quat[2], quat[3]);
    const pThree = new THREE.Vector3(pos[0], pos[1], pos[2]);
    const offsetPos = (dy: number): [number, number, number] => {
      const v = pThree.clone().add(new THREE.Vector3(0, dy, 0).applyQuaternion(qThree));
      return [v.x, v.y, v.z];
    };

    if (tapered.kind === "ball") {
      return <BallCollider {...baseProps} position={offsetPos(tapered.y)} args={[tapered.radius]} />;
    }
    if (tapered.kind === "capsule") {
      return <CapsuleCollider {...baseProps} args={[tapered.halfHeight, tapered.radius]} />;
    }

    const coneQuat: [number, number, number, number] = tapered.cone.flipX
      ? (qThree.clone().multiply(new THREE.Quaternion(1, 0, 0, 0)).toArray() as [
          number,
          number,
          number,
          number,
        ])
      : quat;

    return (
      <>
        <BallCollider
          {...baseProps}
          position={offsetPos(tapered.ball.y)}
          args={[tapered.ball.radius]}
        />
        {tapered.cone.borderRadius > 0 ? (
          <RoundConeCollider
            {...baseProps}
            density={0}
            position={offsetPos(tapered.cone.y)}
            quaternion={coneQuat}
            args={[tapered.cone.halfHeight, tapered.cone.baseRadius, tapered.cone.borderRadius]}
          />
        ) : (
          <ConeCollider
            {...baseProps}
            density={0}
            position={offsetPos(tapered.cone.y)}
            quaternion={coneQuat}
            args={[tapered.cone.halfHeight, tapered.cone.baseRadius]}
          />
        )}
      </>
    );
  }

  if (shape.type === "cylinder") {
    const { height, radiusTop, radiusBottom } = shape;
    const half = height * 0.5;
    if (radiusTop === 0 && radiusBottom > 0) {
      return <ConeCollider {...baseProps} args={[half, radiusBottom]} />;
    }
    if (radiusBottom === 0 && radiusTop > 0) {
      const flipped = new THREE.Quaternion(quat[0], quat[1], quat[2], quat[3]).multiply(
        new THREE.Quaternion(1, 0, 0, 0),
      );
      return (
        <ConeCollider
          {...baseProps}
          quaternion={[flipped.x, flipped.y, flipped.z, flipped.w]}
          args={[half, radiusTop]}
        />
      );
    }
    if (Math.abs(radiusTop - radiusBottom) <= 1e-6) {
      return <CylinderCollider {...baseProps} args={[half, radiusTop]} />;
    }
    const pts = roundHull(
      { type: "cylinder", height, radiusTop, radiusBottom },
      UNIT_SCALE as unknown as Parameters<typeof roundHull>[1],
    );
    const mp = roundHullMassProperties({ type: "cylinder", height, radiusTop, radiusBottom }, 1, 1, 1);
    return (
      <ConvexHullCollider
        {...baseProps}
        {...(!sensor && mass === undefined
          ? {
              massProperties: {
                mass: mp.volume,
                centerOfMass: { x: 0, y: mp.centerY, z: 0 },
                principalAngularInertia: { x: mp.ixx, y: mp.iyy, z: mp.izz },
                angularInertiaLocalFrame: { x: 0, y: 0, z: 0, w: 1 },
              },
            }
          : {})}
        args={[pts]}
      />
    );
  }

  if (shape.type === "convexHull") {
    return <ConvexHullCollider {...baseProps} args={[shape.vertices]} />;
  }

  if (shape.type === "trimesh") {
    return <TrimeshCollider {...baseProps} args={[shape.vertices, shape.indices]} />;
  }

  return null;
}
