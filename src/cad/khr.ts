import * as THREE from "three";
import {
  exportKhrGlb,
  extractMeshColliderShape,
  loadKhrGlb,
  validateKhrGlb,
  type KhrExportNodeSpec,
  type KhrGlbValidationResult,
  type KhrLoadedBundle,
} from "@khr3/core";
import type { OrigamiColliderPart, OrigamiVehicleBundle, Quat, Vec3 } from "./types.ts";

export { loadKhrGlb, validateKhrGlb, type KhrGlbValidationResult, type KhrLoadedBundle };

/** Creates a `KHR_implicit_shapes` box collider spec relative to a rigid body. */
export function makeBoxColliderPart(
  name: string,
  size: Vec3,
  localPosition: Vec3 = [0, 0, 0],
  localQuaternion: Quat = [0, 0, 0, 1],
  friction = 0.65,
  restitution = 0.08,
): OrigamiColliderPart {
  return {
    name,
    shape: {
      type: "box",
      size: [Math.max(0.01, size[0]), Math.max(0.01, size[1]), Math.max(0.01, size[2])],
    },
    localPosition,
    localQuaternion,
    friction,
    restitution,
  };
}

/** Creates a `KHR_physics_rigid_bodies` convex-hull collider backed by an indexed watertight mesh node. */
export function makeConvexMeshColliderPart(
  mesh: THREE.Mesh,
  localPosition: Vec3 = [0, 0, 0],
  localQuaternion: Quat = [0, 0, 0, 1],
  friction = 0.6,
  restitution = 0.08,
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
  };
}

/**
 * Exports any `OrigamiVehicleBundle` into a standard binary glTF 2.0 `.glb` carrying
 * `KHR_physics_rigid_bodies`, `KHR_implicit_shapes`, breakaway joints, and `@pinkaphant/ecctrl` wheel/thruster metadata.
 */
export async function exportOrigamiVehicleGlb(bundle: OrigamiVehicleBundle): Promise<ArrayBuffer> {
  const tempNodes: THREE.Object3D[] = [];
  const specs: KhrExportNodeSpec[] = [];

  try {
    bundle.scene.updateMatrixWorld(true);

    for (const body of bundle.bodies) {
      body.colliders.forEach((col, idx) => {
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
            },
          });
        } else {
          const helper = new THREE.Object3D();
          helper.name = `${body.nodeName}_ImplicitCol_${idx}`;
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
            },
          });
        }
      });

      specs.push({
        nodeName: body.nodeName,
        motion: {
          isKinematic: false,
          mass: body.massKg,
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
          totalMassKg: bundle.totalMassKg,
          centerOfMass: bundle.centerOfMass,
        },
        ecctrl: {
          chassisNode: "Chassis",
          tune: bundle.carConfig,
          ...(bundle.droneConfig ? { droneTune: bundle.droneConfig } : {}),
        },
      },
    );
  } finally {
    for (const n of tempNodes) {
      n.parent?.remove(n);
    }
  }
}
