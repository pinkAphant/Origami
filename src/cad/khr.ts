import * as THREE from "three";
import {
  exportKhrGlb,
  extractMeshColliderShape,
  loadKhrGlb,
  validateKhrGlb,
  type KhrCollisionFilter,
  type KhrExportNodeSpec,
  type KhrGlbValidationResult,
  type KhrImplicitShape,
  type KhrLoadedBundle,
} from "@khr3/core";
import { compileOrigamiNet } from "./net.ts";
import type {
  OrigamiColliderPart,
  OrigamiNetSpec,
  OrigamiTriggerSpec,
  OrigamiVehicleBundle,
  Quat,
  Vec3,
} from "./types.ts";

export {
  exportKhrGlb,
  loadKhrGlb,
  validateKhrGlb,
  type KhrCollisionFilter,
  type KhrExportNodeSpec,
  type KhrGlbValidationResult,
  type KhrImplicitShape,
  type KhrLoadedBundle,
};

/** Creates a `KHR_implicit_shapes` box collider spec relative to a rigid body. */
export function makeBoxColliderPart(
  name: string,
  size: Vec3,
  localPosition: Vec3 = [0, 0, 0],
  localQuaternion: Quat = [0, 0, 0, 1],
  friction = 0.65,
  restitution = 0.08,
  collisionFilter?: KhrCollisionFilter,
  density = 500,
): OrigamiColliderPart {
  return {
    name,
    shape: {
      type: "box",
      size: [Math.max(0.008, size[0]), Math.max(0.008, size[1]), Math.max(0.008, size[2])],
    },
    localPosition,
    localQuaternion,
    density,
    friction,
    restitution,
    ...(collisionFilter ? { collisionFilter } : {}),
  };
}

/** Creates a `KHR_implicit_shapes` sphere collider spec relative to a rigid body. */
export function makeSphereColliderPart(
  name: string,
  radius: number,
  localPosition: Vec3 = [0, 0, 0],
  friction = 0.6,
  restitution = 0.14,
  collisionFilter?: KhrCollisionFilter,
): OrigamiColliderPart {
  return {
    name,
    shape: {
      type: "sphere",
      radius: Math.max(0.008, radius),
    },
    localPosition,
    localQuaternion: [0, 0, 0, 1],
    friction,
    restitution,
    ...(collisionFilter ? { collisionFilter } : {}),
  };
}

/**
 * Creates a `KHR_implicit_shapes` cylinder (or cone when `radiusTop = 0` or `radiusBottom = 0`,
 * or tapered frustum when `radiusTop !== radiusBottom`) collider spec. Local cylinder axis is `+Y`.
 */
export function makeCylinderColliderPart(
  name: string,
  height: number,
  radiusTop: number,
  radiusBottom: number = radiusTop,
  localPosition: Vec3 = [0, 0, 0],
  localQuaternion: Quat = [0, 0, 0, 1],
  friction = 0.65,
  restitution = 0.08,
  collisionFilter?: KhrCollisionFilter,
): OrigamiColliderPart {
  return {
    name,
    shape: {
      type: "cylinder",
      height: Math.max(0.008, height),
      radiusTop: Math.max(0, radiusTop),
      radiusBottom: Math.max(0, radiusBottom),
    },
    localPosition,
    localQuaternion,
    friction,
    restitution,
    ...(collisionFilter ? { collisionFilter } : {}),
  };
}

/**
 * Creates a `KHR_implicit_shapes` capsule (uniform or tapered `radiusTop !== radiusBottom`,
 * decomposed analytically via `@khr3/core`'s `decomposeTaperedCapsule`) collider spec. Local axis is `+Y`.
 */
export function makeCapsuleColliderPart(
  name: string,
  height: number,
  radiusTop: number,
  radiusBottom: number = radiusTop,
  localPosition: Vec3 = [0, 0, 0],
  localQuaternion: Quat = [0, 0, 0, 1],
  friction = 0.6,
  restitution = 0.08,
  collisionFilter?: KhrCollisionFilter,
): OrigamiColliderPart {
  return {
    name,
    shape: {
      type: "capsule",
      height: Math.max(0.008, height),
      radiusTop: Math.max(0.004, radiusTop),
      radiusBottom: Math.max(0.004, radiusBottom),
    },
    localPosition,
    localQuaternion,
    friction,
    restitution,
    ...(collisionFilter ? { collisionFilter } : {}),
  };
}

/**
 * Computes an exact analytical oriented `KHR_implicit_shapes` `box` matching a ruled rectangular
 * sheet-metal panel (`railA = [a0, a1]`, `railB = [b0, b1]`, thickened by `inwardOffset`).
 */
export function makeSheetBoxColliderPart(
  name: string,
  railA: readonly [Vec3, Vec3],
  railB: readonly [Vec3, Vec3],
  inwardOffset: Vec3,
  friction = 0.6,
  restitution = 0.08,
  collisionFilter?: KhrCollisionFilter,
  density = 500,
): OrigamiColliderPart {
  const a0 = new THREE.Vector3(railA[0][0], railA[0][1], railA[0][2]);
  const a1 = new THREE.Vector3(railA[1][0], railA[1][1], railA[1][2]);
  const b0 = new THREE.Vector3(railB[0][0], railB[0][1], railB[0][2]);
  const b1 = new THREE.Vector3(railB[1][0], railB[1][1], railB[1][2]);
  const off = new THREE.Vector3(inwardOffset[0], inwardOffset[1], inwardOffset[2]);

  const uVec = new THREE.Vector3().subVectors(a1, a0).add(new THREE.Vector3().subVectors(b1, b0)).multiplyScalar(0.5);
  const vVec = new THREE.Vector3().subVectors(b0, a0).add(new THREE.Vector3().subVectors(b1, a1)).multiplyScalar(0.5);

  const width = Math.max(0.012, uVec.length());
  const height = Math.max(0.012, vVec.length());
  const xAxis = uVec.lengthSq() > 1e-10 ? uVec.clone().normalize() : new THREE.Vector3(1, 0, 0);
  let zAxis = new THREE.Vector3().crossVectors(xAxis, vVec);
  if (zAxis.lengthSq() <= 1e-10) {
    zAxis = off.lengthSq() > 1e-10 ? off.clone().normalize() : new THREE.Vector3(0, 0, 1);
  } else {
    zAxis.normalize();
  }
  const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
  const thickness = Math.max(0.012, Math.abs(off.dot(zAxis)) || off.length());

  const outerMid = new THREE.Vector3().addVectors(a0, a1).add(b0).add(b1).multiplyScalar(0.25);
  const center = outerMid.addScaledVector(off, 0.5);

  const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  const q = new THREE.Quaternion().setFromRotationMatrix(basis);

  return makeBoxColliderPart(
    name,
    [width, height, thickness],
    [Number(center.x.toFixed(5)), Number(center.y.toFixed(5)), Number(center.z.toFixed(5))],
    [Number(q.x.toFixed(6)), Number(q.y.toFixed(6)), Number(q.z.toFixed(6)), Number(q.w.toFixed(6))],
    friction,
    restitution,
    collisionFilter,
    density,
  );
}

/**
 * Computes an exact analytical oriented `KHR_implicit_shapes` `capsule` (uniform or tapered)
 * spanning from `start` to `end` in local body coordinates.
 */
export function makeSegmentCapsuleColliderPart(
  name: string,
  start: Vec3,
  end: Vec3,
  radiusBottom: number,
  radiusTop: number = radiusBottom,
  friction = 0.6,
  restitution = 0.08,
  collisionFilter?: KhrCollisionFilter,
): OrigamiColliderPart {
  const p0 = new THREE.Vector3(start[0], start[1], start[2]);
  const p1 = new THREE.Vector3(end[0], end[1], end[2]);
  const seg = new THREE.Vector3().subVectors(p1, p0);
  const segLen = Math.max(0.02, seg.length());
  const dir = seg.lengthSq() > 1e-10 ? seg.clone().normalize() : new THREE.Vector3(0, 1, 0);
  const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

  return makeCapsuleColliderPart(
    name,
    Number(segLen.toFixed(5)),
    radiusTop,
    radiusBottom,
    [Number(mid.x.toFixed(5)), Number(mid.y.toFixed(5)), Number(mid.z.toFixed(5))],
    [Number(q.x.toFixed(6)), Number(q.y.toFixed(6)), Number(q.z.toFixed(6)), Number(q.w.toFixed(6))],
    friction,
    restitution,
    collisionFilter,
  );
}

/** Creates a `KHR_physics_rigid_bodies` `trigger` volume backed by a `KHR_implicit_shapes` primitive. */
export function makeTriggerPart(
  name: string,
  ownerNodeName: string,
  shape: KhrImplicitShape,
  localPosition: Vec3 = [0, 0, 0],
  localQuaternion: Quat = [0, 0, 0, 1],
  collisionFilter?: KhrCollisionFilter,
): OrigamiTriggerSpec {
  return {
    name,
    ownerNodeName,
    shape,
    localPosition,
    localQuaternion,
    ...(collisionFilter ? { collisionFilter } : {}),
  };
}

/** Creates a `KHR_physics_rigid_bodies` convex-hull collider backed by an indexed watertight mesh node. */
export function makeConvexMeshColliderPart(
  mesh: THREE.Mesh,
  localPosition: Vec3 = [0, 0, 0],
  localQuaternion: Quat = [0, 0, 0, 1],
  friction = 0.6,
  restitution = 0.08,
  collisionFilter?: KhrCollisionFilter,
): OrigamiColliderPart {
  if (!mesh.name) {
    throw new Error("makeConvexMeshColliderPart requires a named THREE.Mesh");
  }
  const shape = extractMeshColliderShape(
    mesh as unknown as Parameters<typeof extractMeshColliderShape>[0],
    mesh.name,
    true,
  );
  return {
    name: `${mesh.name}_col`,
    shape,
    localPosition,
    localQuaternion,
    friction,
    restitution,
    ...(collisionFilter ? { collisionFilter } : {}),
  };
}

/**
 * Exports any `OrigamiVehicleBundle` into a standard binary glTF 2.0 `.glb` carrying
 * `KHR_physics_rigid_bodies`, `KHR_implicit_shapes` (`box`, `sphere`, `cylinder`, `capsule`),
 * `triggers`, `collisionFilters`, breakaway joints, and `@pinkaphant/ecctrl` wheel/thruster metadata.
 */
export async function exportOrigamiVehicleGlb(bundle: OrigamiVehicleBundle): Promise<ArrayBuffer> {
  const tempNodes: THREE.Object3D[] = [];
  const specs: KhrExportNodeSpec[] = [];

  try {
    bundle.scene.updateMatrixWorld(true);

    const bodyByName = new Map(bundle.bodies.map((b) => [b.nodeName, b]));

    for (const body of bundle.bodies) {
      body.colliders.forEach((col, idx) => {
        const filterFields = col.collisionFilter
          ? {
              ...(col.collisionFilter.collisionSystems
                ? { collisionSystems: col.collisionFilter.collisionSystems }
                : {}),
              ...(col.collisionFilter.collideWithSystems
                ? { collideWithSystems: col.collisionFilter.collideWithSystems }
                : {}),
              ...(col.collisionFilter.notCollideWithSystems
                ? { notCollideWithSystems: col.collisionFilter.notCollideWithSystems }
                : {}),
            }
          : {};

        if (col.shape.type === "convexHull" || col.shape.type === "trimesh") {
          specs.push({
            nodeName: col.shape.meshNodeName,
            collider: {
              meshNodeName: col.shape.meshNodeName,
              convexHull: col.shape.type === "convexHull",
              friction: col.friction,
              staticFriction: col.friction,
              dynamicFriction: col.friction,
              restitution: col.restitution,
              ...filterFields,
            },
          });
        } else {
          const helper = new THREE.Object3D();
          helper.name = `${body.nodeName}_KhrShape_${idx}`;
          helper.position.set(col.localPosition[0], col.localPosition[1], col.localPosition[2]);
          helper.quaternion.set(
            col.localQuaternion[0],
            col.localQuaternion[1],
            col.localQuaternion[2],
            col.localQuaternion[3],
          );
          body.object.add(helper);
          tempNodes.push(helper);
          specs.push({
            nodeName: helper.name,
            collider: {
              shape: col.shape,
              friction: col.friction,
              staticFriction: col.friction,
              dynamicFriction: col.friction,
              restitution: col.restitution,
              ...filterFields,
            },
          });
        }
      });

      specs.push({
        nodeName: body.nodeName,
        motion: {
          isKinematic: false,
        },
        ...(body.joint
          ? {
              joint: {
                connectedNodeName: body.joint.connectedNodeName,
                kind: body.joint.kind,
                axis: [body.joint.axis[0], body.joint.axis[1], body.joint.axis[2]],
                frame: {
                  translation: [
                    body.joint.anchorChild[0],
                    body.joint.anchorChild[1],
                    body.joint.anchorChild[2],
                  ],
                },
                connectedFrame: {
                  translation: [
                    body.joint.anchorParent[0],
                    body.joint.anchorParent[1],
                    body.joint.anchorParent[2],
                  ],
                },
                ...(body.joint.kind !== "fixed" && body.joint.limits
                  ? { limits: [body.joint.limits[0], body.joint.limits[1]] as [number, number] }
                  : {}),
                enableCollision: false,
                ...(body.joint.kind !== "fixed" && body.joint.drive ? { drive: body.joint.drive } : {}),
              },
            }
          : {}),
        extras: {
          role: body.role,
          ...(body.joint
            ? {
                breakaway: {
                  breakImpulseNs: body.joint.breakImpulseNs,
                  ...(body.joint.latchImpulseNs !== undefined
                    ? { latchImpulseNs: body.joint.latchImpulseNs }
                    : {}),
                },
              }
            : {}),
        },
      });
    }

    for (const trig of bundle.triggers) {
      const owner = bodyByName.get(trig.ownerNodeName)?.object ?? bundle.scene;
      const trigNode = new THREE.Object3D();
      trigNode.name = trig.name;
      trigNode.position.set(trig.localPosition[0], trig.localPosition[1], trig.localPosition[2]);
      trigNode.quaternion.set(
        trig.localQuaternion[0],
        trig.localQuaternion[1],
        trig.localQuaternion[2],
        trig.localQuaternion[3],
      );
      owner.add(trigNode);
      tempNodes.push(trigNode);
      specs.push({
        nodeName: trigNode.name,
        trigger: {
          shape: trig.shape,
          ...(trig.collisionFilter?.collisionSystems
            ? { collisionSystems: trig.collisionFilter.collisionSystems }
            : {}),
          ...(trig.collisionFilter?.collideWithSystems
            ? { collideWithSystems: trig.collisionFilter.collideWithSystems }
            : {}),
          ...(trig.collisionFilter?.notCollideWithSystems
            ? { notCollideWithSystems: trig.collisionFilter.notCollideWithSystems }
            : {}),
        },
      });
    }

    for (const w of bundle.wheels) {
      specs.push({
        nodeName: w.nodeName,
        extras: {
          ecctrl: {
            id: w.nodeName,
            radius: w.radius,
            width: w.width,
            travel: w.travel,
            steerWheel: w.steer,
            driveWheel: w.drive,
            brakeWheel: w.brake,
            driveTorqueWeight: w.driveTorqueWeight,
            springK: w.springK,
            dampingC: w.dampingC,
            maxBrakeTorque: w.maxBrakeTorque,
            tireGripFactor: w.tireGripFactor,
          },
        },
      });
    }

    for (const t of bundle.thrusters) {
      specs.push({
        nodeName: t.nodeName,
        extras: {
          ecctrl: {
            id: t.nodeName,
            maxThrust: t.maxThrust,
            boostMultiplier: t.boostMultiplier,
            ...(t.torqueRatio !== undefined ? { torqueRatio: t.torqueRatio } : {}),
            ...(t.invertThrust !== undefined ? { invertThrust: t.invertThrust } : {}),
            ...(t.invertTorque !== undefined ? { invertTorque: t.invertTorque } : {}),
          },
        },
      });
    }

    for (const s of Object.values(bundle.sockets)) {
      specs.push({
        nodeName: s.name,
        extras: {
          origamiSocket: s.name,
        },
      });
    }

    bundle.scene.updateMatrixWorld(true);

    return await exportKhrGlb(
      bundle.scene as unknown as Parameters<typeof exportKhrGlb>[0],
      specs,
      {
        origami: {
          gene: bundle.gene,
          geneHex: bundle.geneHex,
          archetype: bundle.archetype,
        },
        ecctrl: {
          chassisNode: "Chassis",
          tune: bundle.carConfig,
          ...(bundle.droneConfig ? { droneTune: bundle.droneConfig } : {}),
          ...(bundle.flightConfig ? { flightTune: bundle.flightConfig } : {}),
          ...(bundle.heliConfig ? { heliTune: bundle.heliConfig } : {}),
          ...(bundle.waterConfig ? { water: bundle.waterConfig } : {}),
        },
      },
    );
  } finally {
    for (const n of tempNodes) {
      n.parent?.remove(n);
    }
  }
}

/**
 * Compiles any `OrigamiNetSpec` (e.g. `FOLDING_CUBE_NET`) at `foldProgress` and exports a spec-valid
 * `KHR_physics_rigid_bodies` + `KHR_implicit_shapes` binary `.glb` where each folded sheet-metal face
 * carries an analytical `KHR_implicit_shapes` `box` collider ready to mount via `<KhrGlb />`.
 */
export async function exportOrigamiNetGlb(
  netSpec: OrigamiNetSpec,
  foldProgress: number,
  options?: { readonly dynamicMassKg?: number },
): Promise<ArrayBuffer> {
  const compiled = compileOrigamiNet(netSpec, foldProgress);
  const specs: KhrExportNodeSpec[] = [];

  try {
    if (options?.dynamicMassKg !== undefined && options.dynamicMassKg > 0) {
      specs.push({
        nodeName: compiled.group.name,
        motion: {
          isKinematic: false,
          mass: options.dynamicMassKg,
        },
      });
    }

    compiled.panels.forEach((panel, idx) => {
      const verts = panel.worldVertices;
      if (verts.length === 4) {
        const v0 = verts[0]!;
        const v1 = verts[1]!;
        const v2 = verts[2]!;
        const v3 = verts[3]!;
        const e01 = new THREE.Vector3(v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]);
        const e03 = new THREE.Vector3(v3[0] - v0[0], v3[1] - v0[1], v3[2] - v0[2]);
        const n = new THREE.Vector3().crossVectors(e01, e03).normalize();
        // Outward normal is -Z_local, inward offset is +Z_local = +e01 x e03
        const col = makeSheetBoxColliderPart(
          `${panel.id}_box`,
          [v0, v1],
          [v3, v2],
          [n.x * netSpec.thicknessM, n.y * netSpec.thicknessM, n.z * netSpec.thicknessM],
          0.75,
          0.08,
        );
        const shapeNode = new THREE.Object3D();
        shapeNode.name = `${panel.id}_KhrBox_${idx}`;
        shapeNode.position.set(col.localPosition[0], col.localPosition[1], col.localPosition[2]);
        shapeNode.quaternion.set(
          col.localQuaternion[0],
          col.localQuaternion[1],
          col.localQuaternion[2],
          col.localQuaternion[3],
        );
        compiled.group.add(shapeNode);
        specs.push({
          nodeName: shapeNode.name,
          collider: {
            shape: col.shape as KhrImplicitShape,
            friction: col.friction,
            staticFriction: col.friction,
            dynamicFriction: col.friction,
            restitution: col.restitution,
          },
        });
      } else {
        specs.push({
          nodeName: panel.mesh.name,
          collider: {
            meshNodeName: panel.mesh.name,
            convexHull: true,
            friction: 0.75,
            staticFriction: 0.75,
            dynamicFriction: 0.75,
            restitution: 0.08,
          },
        });
      }
    });

    compiled.group.updateMatrixWorld(true);
    return await exportKhrGlb(
      compiled.group as unknown as Parameters<typeof exportKhrGlb>[0],
      specs,
      {
        origamiNet: {
          id: netSpec.id,
          foldProgress,
        },
      },
    );
  } finally {
    compiled.weldedShell.dispose();
    for (const p of compiled.panels) {
      p.geometry.dispose();
      const mat = p.mesh.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat.dispose();
    }
  }
}
