import type * as THREE from "three";
import type {
  CarConfigType,
  DroneConfigType,
  FlightConfigType,
  HeliConfigType,
  WaterConfigType,
} from "@pinkaphant/ecctrl/vehicle";
import type {
  KhrColliderGeometry,
  KhrCollisionFilter,
  KhrCombineMode,
  KhrImplicitShape,
  KhrJointDriveSpec,
} from "@khr3/core";

export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];

export interface ManifoldDiagnostics {
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly indexed: boolean;
  readonly finite: boolean;
  readonly degenerateTriangleCount: number;
  readonly boundaryEdgeCount: number;
  readonly nonManifoldEdgeCount: number;
  readonly inconsistentWindingCount: number;
  readonly eulerCharacteristic: number;
  readonly signedVolume: number;
  readonly watertight: boolean;
}

/**
 * A single polygon panel in an unrolled 2D origami / sheet-metal net.
 * Local `polygon` coordinates lie in the panel's own XY plane (Z = 0 before folding).
 * For child panels, edge `[0 -> 1]` of `polygon` aligns with `parentEdge` `[vA, vB]` on `parentId`
 * and rotates by `foldAngleRad * foldProgress` around that shared hinge axis.
 */
export interface OrigamiFaceSpec {
  readonly id: string;
  readonly label?: string;
  readonly colorHex: number;
  /** Counter-clockwise 2D polygon vertices in panel-local meters. */
  readonly polygon: readonly Vec2[];
  /** Parent face id (`null` for the root face anchored on the ground/chassis datum). */
  readonly parentId: string | null;
  /** Vertex indices `[startIdx, endIdx]` on the parent polygon forming the shared hinge crease. */
  readonly parentEdge?: readonly [number, number];
  /** Target dihedral fold angle in radians at `foldProgress = 1` (positive folds toward +Z / up). */
  readonly foldAngleRad?: number;
  /** Optional physical panel role (`chassis`, `hood`, `door_fl`, `door_fr`, `rear_gate`, `roof`, etc.). */
  readonly role?: string;
}

export interface OrigamiNetSpec {
  readonly id: string;
  readonly name: string;
  readonly thicknessM: number;
  readonly rootPosition?: Vec3;
  readonly rootRotationEuler?: Vec3;
  readonly faces: readonly OrigamiFaceSpec[];
}

export interface CompiledOrigamiPanel {
  readonly id: string;
  readonly role: string;
  readonly colorHex: number;
  readonly worldVertices: readonly Vec3[];
  readonly hingeOrigin: Vec3;
  readonly hingeAxis: Vec3;
  readonly geometry: THREE.BufferGeometry;
  readonly mesh: THREE.Mesh;
}

export interface WheelPuckSpec {
  readonly radius: number;
  readonly width: number;
  readonly rimRatio: number;
  readonly sides: number;
  readonly tireColorHex: number;
  readonly rimColorHex: number;
}

export interface OrigamiColliderPart {
  readonly name: string;
  readonly shape: KhrColliderGeometry;
  readonly localPosition: Vec3;
  readonly localQuaternion: Quat;
  /** Solid collider density in kg/m^3; Rapier integrates mass, CoM, and inertia natively. */
  readonly density?: number;
  readonly friction: number;
  readonly restitution: number;
  readonly frictionCombine?: KhrCombineMode;
  readonly restitutionCombine?: KhrCombineMode;
  readonly collisionFilter?: KhrCollisionFilter;
}

export interface OrigamiTriggerSpec {
  readonly name: string;
  readonly ownerNodeName: string;
  readonly shape: KhrImplicitShape;
  readonly localPosition: Vec3;
  readonly localQuaternion: Quat;
  readonly collisionFilter?: KhrCollisionFilter;
}

export interface OrigamiJointSpec {
  readonly kind: "fixed" | "revolute" | "prismatic";
  readonly connectedNodeName: string;
  readonly axis: Vec3;
  readonly anchorParent: Vec3;
  readonly anchorChild: Vec3;
  readonly limits: readonly [number, number] | null;
  readonly drive: KhrJointDriveSpec | null;
  readonly breakImpulseNs: number;
  readonly latchImpulseNs?: number;
}

export interface OrigamiRigidBodySpec {
  readonly nodeName: string;
  readonly role: string;
  readonly localPosition: Vec3;
  readonly localQuaternion: Quat;
  readonly object: THREE.Object3D;
  readonly colliders: readonly OrigamiColliderPart[];
  readonly joint: OrigamiJointSpec | null;
}

export interface OrigamiWheelAnchor {
  readonly nodeName: string;
  readonly position: Vec3;
  readonly radius: number;
  readonly width: number;
  readonly travel: number;
  readonly steer: boolean;
  readonly drive: boolean;
  readonly brake: boolean;
  readonly driveTorqueWeight: number;
  readonly springK: number;
  readonly dampingC: number;
  readonly maxBrakeTorque: number;
  readonly tireGripFactor: number;
  readonly visual: THREE.Group;
}

export interface OrigamiThrusterAnchor {
  readonly nodeName: string;
  readonly position: Vec3;
  readonly quaternion: Quat;
  readonly maxThrust: number;
  readonly boostMultiplier: number;
  readonly torqueRatio?: number;
  readonly invertThrust?: boolean;
  readonly invertTorque?: boolean;
  readonly visual: THREE.Object3D;
}

export interface OrigamiSocket {
  readonly name: string;
  readonly position: Vec3;
  readonly quaternion: Quat;
}

export interface OrigamiVehicleBundle {
  readonly name: string;
  readonly gene: number;
  readonly geneHex: string;
  readonly archetype: string;
  readonly foldProgress: number;
  readonly scene: THREE.Group;
  readonly bodies: readonly OrigamiRigidBodySpec[];
  readonly triggers: readonly OrigamiTriggerSpec[];
  readonly wheels: readonly OrigamiWheelAnchor[];
  readonly thrusters: readonly OrigamiThrusterAnchor[];
  readonly sockets: Readonly<Record<string, OrigamiSocket>>;
  readonly carConfig: Partial<CarConfigType>;
  readonly droneConfig?: Partial<DroneConfigType>;
  readonly flightConfig?: Partial<FlightConfigType>;
  readonly heliConfig?: Partial<HeliConfigType>;
  readonly waterConfig?: Partial<WaterConfigType>;
  dispose: () => void;
}
