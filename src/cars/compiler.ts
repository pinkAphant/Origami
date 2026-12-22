import * as THREE from "three";
import type { KhrCollisionFilter } from "@khr3/core";
import {
  buildWheelPuck,
  extrudePolygon3D,
  makeAxleLathe,
  makeBoxColliderPart,
  makeChamferBox,
  makeCylinderColliderPart,
  makeSegmentCapsuleColliderPart,
  makeSheetBoxColliderPart,
  makeSheetPanel,
  makeTriggerPart,
  type OrigamiColliderPart,
  type OrigamiRigidBodySpec,
  type OrigamiSocket,
  type OrigamiTriggerSpec,
  type OrigamiVehicleBundle,
  type OrigamiWheelAnchor,
  type Quat,
  type Vec2,
  type Vec3,
} from "../cad/index.ts";
import {
  PAINT_PALETTE,
  formatCarGene,
  packCarGene,
  unpackCarGene,
  type CarArchetypeId,
  type KolmogorovCarSpec,
} from "./gene.ts";

export interface CompileCarOptions {
  readonly foldProgress?: number;
  readonly horsepowerOverride?: number;
  readonly label?: string;
}

const ID_QUAT: Quat = [0, 0, 0, 1];
const GRAVITY_MPS2 = 9.81;

/**
 * `KHR_physics_rigid_bodies` collisionFilter preventing adjacent 0 mm breakaway sheet-metal panels
 * on the same vehicle from colliding across panel seams while colliding normally with the world.
 */
export const VEHICLE_PANEL_KHR_FILTER: KhrCollisionFilter = {
  collisionSystems: ["vehicle_panel"],
  notCollideWithSystems: ["vehicle_panel"],
};

const HARLEQUIN_COLORS: Record<string, number> = {
  floor: 0x334155,
  sill_l: 0x0ea5e9,
  sill_r: 0x06b6d4,
  bed_l: 0x10b981,
  bed_r: 0x14b8a6,
  fender_l: 0x6366f1,
  fender_r: 0x8b5cf6,
  roof: 0xf59e0b,
  hood: 0xef4444,
  door_fl: 0x3b82f6,
  door_fr: 0xec4899,
  rear_gate: 0xa855f7,
  bumper: 0x18181b,
  spoiler: 0xeab308,
};

interface ArchetypeProportions {
  readonly hoodFrac: number;
  readonly cabFrac: number;
  readonly rearFrac: number;
  readonly beltAboveFloorM: number;
  readonly isPickupBed: boolean;
  readonly isThreeBoxTrunk: boolean;
  readonly isFastback: boolean;
  readonly baseMassKg: number;
  readonly baseHp: number;
}

function getProportions(arch: CarArchetypeId): ArchetypeProportions {
  switch (arch) {
    case "fastback":
      return { hoodFrac: 0.31, cabFrac: 0.44, rearFrac: 0.25, beltAboveFloorM: 0.44, isPickupBed: false, isThreeBoxTrunk: false, isFastback: true, baseMassKg: 1320, baseHp: 420 };
    case "coupe":
      return { hoodFrac: 0.34, cabFrac: 0.38, rearFrac: 0.28, beltAboveFloorM: 0.45, isPickupBed: false, isThreeBoxTrunk: true, isFastback: false, baseMassKg: 1290, baseHp: 395 };
    case "sedan":
      return { hoodFrac: 0.29, cabFrac: 0.45, rearFrac: 0.26, beltAboveFloorM: 0.48, isPickupBed: false, isThreeBoxTrunk: true, isFastback: false, baseMassKg: 1420, baseHp: 350 };
    case "hatchback":
      return { hoodFrac: 0.27, cabFrac: 0.56, rearFrac: 0.17, beltAboveFloorM: 0.48, isPickupBed: false, isThreeBoxTrunk: false, isFastback: false, baseMassKg: 1180, baseHp: 330 };
    case "wagon":
      return { hoodFrac: 0.27, cabFrac: 0.63, rearFrac: 0.1, beltAboveFloorM: 0.49, isPickupBed: false, isThreeBoxTrunk: false, isFastback: false, baseMassKg: 1490, baseHp: 360 };
    case "pickup":
      return { hoodFrac: 0.17, cabFrac: 0.35, rearFrac: 0.48, beltAboveFloorM: 0.52, isPickupBed: true, isThreeBoxTrunk: false, isFastback: false, baseMassKg: 1080, baseHp: 280 };
    case "van":
      return { hoodFrac: 0.14, cabFrac: 0.78, rearFrac: 0.08, beltAboveFloorM: 0.56, isPickupBed: false, isThreeBoxTrunk: false, isFastback: false, baseMassKg: 1740, baseHp: 340 };
    case "utility":
      return { hoodFrac: 0.26, cabFrac: 0.42, rearFrac: 0.32, beltAboveFloorM: 0.52, isPickupBed: true, isThreeBoxTrunk: false, isFastback: false, baseMassKg: 1560, baseHp: 380 };
  }
}

function rotatePointAroundAxis(point: Vec3, origin: Vec3, axis: Vec3, angleRad: number): Vec3 {
  if (Math.abs(angleRad) <= 1e-6) return point;
  const v = new THREE.Vector3(point[0] - origin[0], point[1] - origin[1], point[2] - origin[2]);
  const u = new THREE.Vector3(axis[0], axis[1], axis[2]).normalize();
  v.applyAxisAngle(u, angleRad);
  return [origin[0] + v.x, origin[1] + v.y, origin[2] + v.z];
}

function rotateGeometryAroundAxis(
  geo: THREE.BufferGeometry,
  origin: Vec3,
  axis: Vec3,
  angleRad: number,
): THREE.BufferGeometry {
  if (Math.abs(angleRad) <= 1e-6) return geo;
  geo.translate(-origin[0], -origin[1], -origin[2]);
  const m = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(axis[0], axis[1], axis[2]).normalize(), angleRad);
  geo.applyMatrix4(m);
  geo.translate(origin[0], origin[1], origin[2]);
  return geo;
}

/**
 * Stamps a side body panel in the ZY plane with a trapezoidal wheel-arch cutout over `axleZ`
 * AND returns analytical `KHR_implicit_shapes` `box` colliders framing the arch opening
 * (keeping the wheel well 100% physically hollow instead of bridging across it with a convex hull).
 */
function buildWheelArchSidePanelAndKhrBoxes(params: {
  namePrefix: string;
  side: 1 | -1;
  xOuter: number;
  wallT: number;
  zRearEdge: number;
  zFrontEdge: number;
  yBottom: number;
  yTopRear: number;
  yTopFront: number;
  axleZ: number;
  archRadius: number;
  archTopY: number;
  foldPt: (pt: Vec3) => Vec3;
  inwardOffset: Vec3;
}): { geometry: THREE.BufferGeometry; colliders: OrigamiColliderPart[] } {
  const {
    namePrefix,
    side,
    xOuter,
    wallT,
    zRearEdge,
    zFrontEdge,
    yBottom,
    yTopRear,
    yTopFront,
    axleZ,
    archRadius,
    archTopY,
    foldPt,
    inwardOffset,
  } = params;

  const z0 = Math.min(zRearEdge, zFrontEdge);
  const z1 = Math.max(zRearEdge, zFrontEdge);
  const yAtZ0 = zRearEdge <= zFrontEdge ? yTopRear : yTopFront;
  const yAtZ1 = zRearEdge <= zFrontEdge ? yTopFront : yTopRear;
  const yAt = (z: number) => {
    const u = (z - z0) / Math.max(1e-5, z1 - z0);
    return yAtZ0 + (yAtZ1 - yAtZ0) * u;
  };

  const archHalfBase = Math.min((z1 - z0) * 0.42, archRadius * 1.12);
  const archHalfTop = archHalfBase * 0.62;
  const aStart = Math.max(z0 + 0.05, axleZ - archHalfBase);
  const aFlat0 = Math.max(aStart + 0.03, axleZ - archHalfTop);
  const aFlat1 = Math.min(z1 - 0.05 - 0.03, axleZ + archHalfTop);
  const aEnd = Math.min(z1 - 0.05, axleZ + archHalfBase);

  const safeArchTop = Math.min(
    Math.min(yAtZ0, yAtZ1) - 0.045,
    Math.max(yBottom + 0.08, archTopY),
  );
  const hasArch = safeArchTop > yBottom + 0.04 && aEnd - aStart > 0.16;

  const contourZY: Vec2[] = hasArch
    ? [
        [z0, yBottom],
        [aStart, yBottom],
        [aFlat0, safeArchTop],
        [aFlat1, safeArchTop],
        [aEnd, yBottom],
        [z1, yBottom],
        [z1, yAtZ1],
        [z0, yAtZ0],
      ]
    : [
        [z0, yBottom],
        [z1, yBottom],
        [z1, yAtZ1],
        [z0, yAtZ0],
      ];

  const xMid = side * (xOuter - wallT * 0.5);
  const geometry = extrudePolygon3D(contourZY, [xMid, 0, 0], [0, 0, 1], [0, 1, 0], wallT, true);

  const xPlane = side * xOuter;
  const colliders: OrigamiColliderPart[] = [];
  if (!hasArch) {
    colliders.push(
      makeSheetBoxColliderPart(
        `${namePrefix}_full_box`,
        [foldPt([xPlane, yBottom, z0]), foldPt([xPlane, yBottom, z1])],
        [foldPt([xPlane, yAtZ0, z0]), foldPt([xPlane, yAtZ1, z1])],
        inwardOffset,
      ),
    );
  } else {
    // 1. Rearward leg box [z0 .. aStart]
    if (aStart - z0 > 0.035) {
      colliders.push(
        makeSheetBoxColliderPart(
          `${namePrefix}_rear_leg_box`,
          [foldPt([xPlane, yBottom, z0]), foldPt([xPlane, yBottom, aStart])],
          [foldPt([xPlane, yAt(z0), z0]), foldPt([xPlane, yAt(aStart), aStart])],
          inwardOffset,
        ),
      );
    }
    // 2. Over-arch upper bridge box [aStart .. aEnd, safeArchTop .. yTop]
    colliders.push(
      makeSheetBoxColliderPart(
        `${namePrefix}_arch_bridge_box`,
        [foldPt([xPlane, safeArchTop, aStart]), foldPt([xPlane, safeArchTop, aEnd])],
        [foldPt([xPlane, yAt(aStart), aStart]), foldPt([xPlane, yAt(aEnd), aEnd])],
        inwardOffset,
      ),
    );
    // 3. Forward leg box [aEnd .. z1]
    if (z1 - aEnd > 0.035) {
      colliders.push(
        makeSheetBoxColliderPart(
          `${namePrefix}_front_leg_box`,
          [foldPt([xPlane, yBottom, aEnd]), foldPt([xPlane, yBottom, z1])],
          [foldPt([xPlane, yAt(aEnd), aEnd]), foldPt([xPlane, yAt(z1), z1])],
          inwardOffset,
        ),
      );
    }
  }

  return { geometry, colliders };
}

export function compileOrigamiCar(
  geneOrSpec: number | KolmogorovCarSpec,
  options: CompileCarOptions = {},
): OrigamiVehicleBundle {
  const spec = typeof geneOrSpec === "number" ? unpackCarGene(geneOrSpec) : unpackCarGene(packCarGene(geneOrSpec));
  const gene = packCarGene(spec);
  const geneHex = formatCarGene(gene);
  const fold = THREE.MathUtils.clamp(options.foldProgress ?? 1, 0, 1);
  const unfold = 1 - fold;

  const prop = getProportions(spec.archetype);
  const paint = PAINT_PALETTE[spec.paintIndex] ?? PAINT_PALETTE[0]!;

  const materials: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];

  const makeMat = (
    slot: string,
    hex: number,
    opts?: { roughness?: number; metalness?: number; transparent?: boolean; opacity?: number; emissive?: number },
  ) => {
    const resolvedHex = paint.harlequin ? (HARLEQUIN_COLORS[slot] ?? hex) : hex;
    const m = new THREE.MeshPhysicalMaterial({
      name: `Mat_${slot}`,
      color: resolvedHex,
      roughness: opts?.roughness ?? 0.32,
      metalness: opts?.metalness ?? 0.2,
      clearcoat: opts?.transparent ? 0.15 : 0.45,
      transparent: opts?.transparent ?? false,
      opacity: opts?.opacity ?? 1,
      ...(opts?.emissive ? { emissive: opts.emissive, emissiveIntensity: 0.75 } : {}),
      flatShading: !opts?.transparent,
    });
    materials.push(m);
    return m;
  };

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  // Vehicle SI dimensions (+Z = forward, +Y = up, +X = left)
  const L = spec.lengthM;
  const W = spec.widthM + (spec.fenderFlares ? 0.06 : 0);
  const halfL = L * 0.5;
  const halfW = W * 0.5;
  const wallT = 0.028;
  const floorT = 0.065;

  const wheelR = spec.wheelRadiusM;
  const wheelW = Number((wheelR * 0.66).toFixed(3));
  const travel = Number((0.18 + spec.rideLiftM * 0.65).toFixed(3));

  const floorY = Number((Math.max(0.2, wheelR * 0.66) + spec.rideLiftM).toFixed(3));
  const beltY = Number((floorY + prop.beltAboveFloorM).toFixed(3));
  const roofY = Number((beltY + spec.cabinHeightM).toFixed(3));

  const zFront = halfL;
  const zRear = -halfL;
  const zCowl = Number((zFront - L * prop.hoodFrac).toFixed(3));
  const zCabRear = Number((zCowl - L * prop.cabFrac).toFixed(3));

  const noseDrop = Math.min(
    prop.beltAboveFloorM * 0.58,
    (zFront - zCowl) * Math.tan(THREE.MathUtils.degToRad(spec.noseRakeDeg)),
  );
  const yNose = Number(Math.max(floorY + wheelR * 0.92, beltY - noseDrop).toFixed(3));
  const yTail = prop.isFastback
    ? Number((beltY + 0.05).toFixed(3))
    : prop.isThreeBoxTrunk
      ? Number((beltY - 0.03).toFixed(3))
      : beltY;

  const tumbleIn = Math.min(halfW * 0.22, spec.cabinHeightM * 0.26);
  const xRoof = Number((halfW - tumbleIn).toFixed(3));

  const wsRun = Math.min((zCowl - zCabRear) * 0.4, Math.max(0.22, spec.cabinHeightM * 0.82));
  const blRun = prop.isPickupBed
    ? 0.06
    : prop.isFastback
      ? Math.max(0.34, (zCowl - zCabRear) * 0.38)
      : prop.isThreeBoxTrunk
        ? Math.max(0.24, spec.cabinHeightM * 0.58)
        : Math.max(0.14, spec.cabinHeightM * 0.32);
  const zRoofFront = Number((zCowl - wsRun).toFixed(3));
  const zRoofRear = Number(Math.min(zRoofFront - 0.32, zCabRear + blRun).toFixed(3));

  const zDoorFront = zCowl;
  const zDoorRear = Number(
    Math.max(zCabRear + 0.06, zDoorFront - Math.min(1.18, (zCowl - zCabRear) * 0.84)).toFixed(3),
  );

  const zFrontAxle = Number(
    THREE.MathUtils.clamp(
      zFront - Math.max(wheelR * 1.48, L * 0.18),
      zCowl + wheelR * 1.15,
      zFront - wheelR * 1.18,
    ).toFixed(3),
  );
  const zRearAxle = Number(
    THREE.MathUtils.clamp(
      zRear + Math.max(wheelR * 1.52, L * 0.2),
      zRear + wheelR * 1.18,
      zDoorRear - wheelR * 1.12,
    ).toFixed(3),
  );

  const archClearTopY = Number((wheelR * 2.0 + travel * 0.32).toFixed(3));

  const scene = new THREE.Group();
  scene.name = options.label ?? `OrigamiCar_${geneHex}`;

  const chassis = new THREE.Group();
  chassis.name = "Chassis";
  scene.add(chassis);

  const chassisColliders: OrigamiColliderPart[] = [];

  const bodyMat = (slot: string) => makeMat(slot, paint.primaryHex);
  const accentMat = (slot: string) => makeMat(slot, paint.accentHex, { roughness: 0.44 });
  const trimMat = makeMat("trim", paint.trimHex, { roughness: 0.72, metalness: 0.12 });
  const glassMat = makeMat("glass", 0xdbeafe, { roughness: 0.08, metalness: 0.08, transparent: true, opacity: 0.36 });
  const headlightMat = makeMat("headlight", 0xfefce8, { roughness: 0.15, emissive: 0xfef08a });
  const taillightMat = makeMat("taillight", 0xef4444, { roughness: 0.2, emissive: 0xdc2626 });

  const addChassisMesh = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh => {
    trackGeo(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.castShadow = mat !== glassMat;
    mesh.receiveShadow = true;
    chassis.add(mesh);
    return mesh;
  };

  // 1. Central Floor Pan Slab -> KHR_implicit_shapes `box`
  const floorSpanZ = L - 0.12;
  const floorCenterZ = (zFront + zRear) * 0.5;
  const floorWidth = (halfW - wallT) * 2;
  addChassisMesh(
    "chassis_floor",
    makeChamferBox([floorWidth, floorT, floorSpanZ], 0.012, [0, floorY + floorT * 0.5, floorCenterZ]),
    accentMat("floor"),
  );
  chassisColliders.push(
    makeBoxColliderPart(
      "chassis_floor_box",
      [floorWidth, floorT, floorSpanZ],
      [0, floorY + floorT * 0.5, floorCenterZ],
    ),
  );

  // 2. Cowl Firewall Bulkhead + Front Grille Fascia + Rear Valance -> KHR_implicit_shapes `box`
  const cowlFoldAngle = -unfold * (Math.PI * 0.48);
  const cowlRailA: [Vec3, Vec3] = [
    [-halfW + wallT, floorY + floorT, zCowl],
    [halfW - wallT, floorY + floorT, zCowl],
  ];
  const cowlRailB: [Vec3, Vec3] = [
    rotatePointAroundAxis([-halfW + wallT, beltY, zCowl], [0, floorY + floorT, zCowl], [1, 0, 0], cowlFoldAngle),
    rotatePointAroundAxis([halfW - wallT, beltY, zCowl], [0, floorY + floorT, zCowl], [1, 0, 0], cowlFoldAngle),
  ];
  addChassisMesh("cowl_firewall", makeSheetPanel(cowlRailA, cowlRailB, [0, 0, -wallT]), accentMat("floor"));
  if (fold > 0.95) {
    chassisColliders.push(makeSheetBoxColliderPart("cowl_firewall_box", cowlRailA, cowlRailB, [0, 0, -wallT]));
  }

  if (fold > 0.92) {
    const fasciaA: [Vec3, Vec3] = [
      [-halfW + wallT, floorY + 0.04, zFront],
      [halfW - wallT, floorY + 0.04, zFront],
    ];
    const fasciaB: [Vec3, Vec3] = [
      [-halfW + wallT, yNose, zFront],
      [halfW - wallT, yNose, zFront],
    ];
    addChassisMesh("front_fascia", makeSheetPanel(fasciaA, fasciaB, [0, 0, -wallT]), trimMat);
    chassisColliders.push(makeSheetBoxColliderPart("front_fascia_box", fasciaA, fasciaB, [0, 0, -wallT]));

    const valanceTop = prop.isPickupBed ? floorY + 0.09 : Math.min(yTail, floorY + 0.24);
    if (valanceTop > floorY + 0.05) {
      const valA: [Vec3, Vec3] = [
        [-halfW + wallT, floorY + 0.04, zRear],
        [halfW - wallT, floorY + 0.04, zRear],
      ];
      const valB: [Vec3, Vec3] = [
        [-halfW + wallT, valanceTop, zRear],
        [halfW - wallT, valanceTop, zRear],
      ];
      addChassisMesh("rear_valance", makeSheetPanel(valA, valB, [0, 0, wallT]), trimMat);
      chassisColliders.push(makeSheetBoxColliderPart("rear_valance_box", valA, valB, [0, 0, wallT]));
    }
  }

  // 3. Rocker Sills, Hollow-Arch Fenders (`box` triads), Quarter/Bed Walls (`box` triads), and Tapered `capsule` Pillars
  const sillTopY = floorY + 0.13;
  for (const side of [1, -1] as const) {
    const tag = side > 0 ? "l" : "r";
    const sideFoldAngle = side * unfold * (Math.PI * 0.5);
    const sideHingeOrigin: Vec3 = [side * (halfW - wallT), floorY, 0];
    const foldSidePt = (pt: Vec3): Vec3 =>
      rotatePointAroundAxis(pt, sideHingeOrigin, [0, 0, 1], sideFoldAngle);
    const sideInward = rotatePointAroundAxis([-side * wallT, 0, 0], [0, 0, 0], [0, 0, 1], sideFoldAngle);

    const rockerA: [Vec3, Vec3] = [
      foldSidePt([side * halfW, floorY, zDoorRear]),
      foldSidePt([side * halfW, floorY, zDoorFront]),
    ];
    const rockerB: [Vec3, Vec3] = [
      foldSidePt([side * halfW, sillTopY, zDoorRear]),
      foldSidePt([side * halfW, sillTopY, zDoorFront]),
    ];
    addChassisMesh(`rocker_${tag}`, makeSheetPanel(rockerA, rockerB, sideInward), accentMat(`sill_${tag}`));
    chassisColliders.push(makeSheetBoxColliderPart(`rocker_${tag}_box`, rockerA, rockerB, sideInward));

    const frontFender = buildWheelArchSidePanelAndKhrBoxes({
      namePrefix: `fender_${tag}`,
      side,
      xOuter: halfW,
      wallT,
      zRearEdge: zCowl,
      zFrontEdge: zFront,
      yBottom: floorY,
      yTopRear: beltY,
      yTopFront: yNose,
      axleZ: zFrontAxle,
      archRadius: wheelR,
      archTopY: archClearTopY,
      foldPt: foldSidePt,
      inwardOffset: sideInward,
    });
    addChassisMesh(
      `fender_${tag}`,
      rotateGeometryAroundAxis(frontFender.geometry, sideHingeOrigin, [0, 0, 1], sideFoldAngle),
      bodyMat(`fender_${tag}`),
    );
    chassisColliders.push(...frontFender.colliders);

    const rearQuarter = buildWheelArchSidePanelAndKhrBoxes({
      namePrefix: `rear_wall_${tag}`,
      side,
      xOuter: halfW,
      wallT,
      zRearEdge: zRear,
      zFrontEdge: zDoorRear,
      yBottom: floorY,
      yTopRear: yTail,
      yTopFront: beltY,
      axleZ: zRearAxle,
      archRadius: wheelR,
      archTopY: archClearTopY,
      foldPt: foldSidePt,
      inwardOffset: sideInward,
    });
    addChassisMesh(
      `rear_wall_${tag}`,
      rotateGeometryAroundAxis(rearQuarter.geometry, sideHingeOrigin, [0, 0, 1], sideFoldAngle),
      bodyMat(`bed_${tag}`),
    );
    chassisColliders.push(...rearQuarter.colliders);

    if (spec.fenderFlares) {
      const browY = Math.min(beltY - 0.04, archClearTopY + 0.015);
      for (const [fIdx, az] of [zFrontAxle, zRearAxle].entries()) {
        addChassisMesh(
          `arch_lip_${tag}_${fIdx}`,
          makeChamferBox(
            [0.036, 0.038, wheelR * 1.32],
            0.008,
            foldSidePt([side * (halfW + 0.014), browY, az]),
          ),
          trimMat,
        );
      }
    }

    // A-pillar -> KHR_implicit_shapes tapered `capsule` (`radiusBottom = 0.032 -> radiusTop = 0.024`)
    const aBase = foldSidePt([side * (halfW - 0.02), beltY, zCowl - 0.035]);
    const aTop = foldSidePt([side * (xRoof - 0.02), roofY, zRoofFront - 0.035]);
    addChassisMesh(
      `pillar_a_${tag}`,
      makeSheetPanel(
        [foldSidePt([side * (halfW - 0.03), beltY, zCowl]), foldSidePt([side * halfW, beltY, zCowl - 0.07])],
        [foldSidePt([side * (xRoof - 0.03), roofY, zRoofFront]), foldSidePt([side * xRoof, roofY, zRoofFront - 0.07])],
        [-side * wallT, -wallT * 0.4, 0],
      ),
      bodyMat("roof"),
    );
    chassisColliders.push(makeSegmentCapsuleColliderPart(`pillar_a_${tag}_cap`, aBase, aTop, 0.032, 0.024));

    // C-pillar -> KHR_implicit_shapes tapered `capsule`
    const cBase = foldSidePt([side * (halfW - 0.02), beltY, (zDoorRear + zCabRear) * 0.5]);
    const cTop = foldSidePt([side * (xRoof - 0.02), roofY, zRoofRear + 0.04]);
    addChassisMesh(
      `pillar_c_${tag}`,
      makeSheetPanel(
        [foldSidePt([side * halfW, beltY, zDoorRear]), foldSidePt([side * (halfW - 0.03), beltY, zCabRear])],
        [foldSidePt([side * xRoof, roofY, zRoofRear + 0.08]), foldSidePt([side * (xRoof - 0.03), roofY, zRoofRear])],
        [-side * wallT, -wallT * 0.4, 0],
      ),
      bodyMat("roof"),
    );
    chassisColliders.push(makeSegmentCapsuleColliderPart(`pillar_c_${tag}_cap`, cBase, cTop, 0.034, 0.025));

    addChassisMesh(
      `headlight_${tag}`,
      makeChamferBox([0.24, 0.075, 0.04], 0.008, [side * (halfW - 0.22), yNose - 0.075, zFront + 0.008]),
      headlightMat,
    );
    addChassisMesh(
      `taillight_${tag}`,
      makeChamferBox([0.26, 0.075, 0.04], 0.008, [side * (halfW - 0.22), yTail - 0.085, zRear - 0.008]),
      taillightMat,
    );
  }

  // 4. Roof Panel (`box`) + Windshield & Backlight Glass
  const roofFoldAngle = unfold * (Math.PI * 0.62);
  const foldRoofPt = (pt: Vec3): Vec3 => rotatePointAroundAxis(pt, [0, beltY, zCowl], [1, 0, 0], roofFoldAngle);
  const roofInward = rotatePointAroundAxis([0, -wallT, 0], [0, 0, 0], [1, 0, 0], roofFoldAngle);

  const roofA: [Vec3, Vec3] = [
    foldRoofPt([-xRoof, roofY, zRoofRear]),
    foldRoofPt([xRoof, roofY, zRoofRear]),
  ];
  const roofB: [Vec3, Vec3] = [
    foldRoofPt([-xRoof, roofY, zRoofFront]),
    foldRoofPt([xRoof, roofY, zRoofFront]),
  ];
  addChassisMesh("roof_panel", makeSheetPanel(roofA, roofB, roofInward), bodyMat("roof"));
  chassisColliders.push(makeSheetBoxColliderPart("roof_panel_box", roofA, roofB, roofInward));

  addChassisMesh(
    "windshield_glass",
    makeSheetPanel(
      [
        foldRoofPt([-halfW + 0.06, beltY + 0.01, zCowl - 0.02]),
        foldRoofPt([halfW - 0.06, beltY + 0.01, zCowl - 0.02]),
      ],
      [
        foldRoofPt([-xRoof + 0.05, roofY - 0.02, zRoofFront + 0.02]),
        foldRoofPt([xRoof - 0.05, roofY - 0.02, zRoofFront + 0.02]),
      ],
      [0, -0.012, -0.012],
    ),
    glassMat,
  );

  if (prop.isPickupBed) {
    const bwA: [Vec3, Vec3] = [
      [-halfW + wallT, floorY + floorT, zCabRear],
      [halfW - wallT, floorY + floorT, zCabRear],
    ];
    const bwB: [Vec3, Vec3] = [
      [-halfW + wallT, beltY, zCabRear],
      [halfW - wallT, beltY, zCabRear],
    ];
    addChassisMesh("cab_backwall", makeSheetPanel(bwA, bwB, [0, 0, wallT]), accentMat("floor"));
    chassisColliders.push(makeSheetBoxColliderPart("cab_backwall_box", bwA, bwB, [0, 0, wallT]));

    addChassisMesh(
      "backlight_glass",
      makeSheetPanel(
        [foldRoofPt([-xRoof + 0.06, beltY + 0.02, zCabRear]), foldRoofPt([xRoof - 0.06, beltY + 0.02, zCabRear])],
        [foldRoofPt([-xRoof + 0.06, roofY - 0.02, zRoofRear]), foldRoofPt([xRoof - 0.06, roofY - 0.02, zRoofRear])],
        [0, 0, 0.012],
      ),
      glassMat,
    );
  } else if (prop.isThreeBoxTrunk) {
    addChassisMesh(
      "backlight_glass",
      makeSheetPanel(
        [foldRoofPt([-halfW + 0.07, beltY + 0.01, zCabRear]), foldRoofPt([halfW - 0.07, beltY + 0.01, zCabRear])],
        [foldRoofPt([-xRoof + 0.06, roofY - 0.02, zRoofRear]), foldRoofPt([xRoof - 0.06, roofY - 0.02, zRoofRear])],
        [0, -0.012, 0.012],
      ),
      glassMat,
    );
  }

  // Optional Roof Crossbars (Bit 31) -> KHR_implicit_shapes `cylinder` oriented along ±X
  if (spec.roofRack && fold > 0.95) {
    const barZFront = zRoofFront - (zRoofFront - zRoofRear) * 0.24;
    const barZRear = zRoofRear + (zRoofFront - zRoofRear) * 0.24;
    const rotZ90 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
    const barQuat: Quat = [rotZ90.x, rotZ90.y, rotZ90.z, rotZ90.w];
    for (const [idx, bz] of [barZFront, barZRear].entries()) {
      addChassisMesh(
        `roof_crossbar_${idx}`,
        makeChamferBox([xRoof * 1.9, 0.028, 0.055], 0.008, [0, roofY + 0.04, bz]),
        trimMat,
      );
      chassisColliders.push(
        makeCylinderColliderPart(
          `roof_crossbar_${idx}_cyl`,
          xRoof * 1.9,
          0.02,
          0.02,
          [0, roofY + 0.04, bz],
          barQuat,
        ),
      );
    }
  }

  if (spec.spoiler) {
    const wingY = prop.isPickupBed ? roofY + 0.13 : yTail + 0.15;
    const wingZ = prop.isPickupBed ? zRoofRear + 0.05 : zRear + 0.14;
    addChassisMesh(
      "spoiler_blade",
      makeChamferBox([halfW * 1.72, 0.03, 0.22], 0.008, [0, wingY, wingZ]),
      accentMat("spoiler"),
    );
    for (const sx of [-1, 1] as const) {
      addChassisMesh(
        `spoiler_pylon_${sx > 0 ? "l" : "r"}`,
        makeChamferBox([0.028, 0.14, 0.15], 0.006, [sx * halfW * 0.58, wingY - 0.08, wingZ]),
        trimMat,
      );
    }
  }

  // 5. Interior Bucket Seats & Circular Lathe Steering Wheel inside Hollow Cabin
  const seatZ = Number(((zDoorFront + zDoorRear) * 0.5 - 0.06).toFixed(3));
  const driverX = Number(Math.min(0.42, halfW * 0.44).toFixed(3));
  for (const [sLabel, sx] of [
    ["driver", driverX],
    ["passenger", -driverX],
  ] as const) {
    addChassisMesh(
      `seat_cushion_${sLabel}`,
      makeChamferBox([0.44, 0.09, 0.46], 0.02, [sx, floorY + floorT + 0.08, seatZ]),
      trimMat,
    );
    addChassisMesh(
      `seat_back_${sLabel}`,
      makeChamferBox([0.42, 0.5, 0.08], 0.02, [sx, floorY + floorT + 0.35, seatZ - 0.19]),
      trimMat,
    );
  }
  const steerWheelGeo = makeAxleLathe(
    [
      [-0.018, 0.135],
      [-0.018, 0.17],
      [0.018, 0.17],
      [0.018, 0.135],
    ],
    16,
  );
  steerWheelGeo.rotateY(Math.PI / 2);
  steerWheelGeo.rotateX(0.38);
  steerWheelGeo.translate(driverX, beltY - 0.02, zCowl - 0.25);
  addChassisMesh("steering_wheel", steerWheelGeo, trimMat);

  // Canonical vehicle sockets
  const sockets: Record<string, OrigamiSocket> = {};
  const addSocket = (name: string, position: Vec3): void => {
    const node = new THREE.Object3D();
    node.name = name;
    node.position.set(position[0], position[1], position[2]);
    chassis.add(node);
    sockets[name] = { name, position, quaternion: ID_QUAT };
  };
  addSocket("Socket_DriverSeat", [driverX, floorY + floorT + 0.22, seatZ]);
  addSocket("Socket_DriverExit", [halfW + 0.78, floorY + 0.75, seatZ]);
  addSocket("Socket_Headlight_L", [halfW - 0.22, yNose - 0.075, zFront + 0.04]);
  addSocket("Socket_Headlight_R", [-(halfW - 0.22), yNose - 0.075, zFront + 0.04]);

  // Spec-native `KHR_physics_rigid_bodies` `trigger` using `KHR_implicit_shapes` `cylinder`
  const triggers: OrigamiTriggerSpec[] = [
    makeTriggerPart(
      "Trigger_DriverAccess",
      "Chassis",
      {
        type: "cylinder",
        height: 1.9,
        radiusTop: 2.1,
        radiusBottom: 2.1,
      },
      [0, 0.95, 0],
    ),
  ];

  const chassisMassKg = Math.round(prop.baseMassKg * (L / 4.2) * (W / 1.8) * 0.78);
  const bodies: OrigamiRigidBodySpec[] = [
    {
      nodeName: "Chassis",
      role: "chassis",
      massKg: chassisMassKg,
      localPosition: [0, 0, 0],
      localQuaternion: ID_QUAT,
      object: chassis,
      colliders: chassisColliders,
      joint: null,
    },
  ];

  const addArticulatedPanel = (cfg: {
    nodeName: string;
    role: string;
    massKg: number;
    pivot: Vec3;
    unfoldQuat?: THREE.Quaternion;
    meshGeo: THREE.BufferGeometry;
    mat: THREE.Material;
    extraChild?: THREE.Mesh;
    colliders: readonly OrigamiColliderPart[];
    jointKind: "revolute" | "fixed";
    axis: Vec3;
    limits: readonly [number, number] | null;
    stiffness?: number;
    damping?: number;
    breakImpulseNs: number;
    latchImpulseNs?: number;
  }): void => {
    trackGeo(cfg.meshGeo);
    const group = new THREE.Group();
    group.name = cfg.nodeName;
    group.position.set(cfg.pivot[0], cfg.pivot[1], cfg.pivot[2]);
    if (cfg.unfoldQuat) {
      group.quaternion.copy(cfg.unfoldQuat);
    }

    const mesh = new THREE.Mesh(cfg.meshGeo, cfg.mat);
    mesh.name = `${cfg.nodeName}_mesh`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    if (cfg.extraChild) {
      trackGeo(cfg.extraChild.geometry);
      group.add(cfg.extraChild);
    }
    scene.add(group);

    const q: Quat = [group.quaternion.x, group.quaternion.y, group.quaternion.z, group.quaternion.w];
    const primaryAxis: 0 | 1 | 2 =
      Math.abs(cfg.axis[0]) >= Math.abs(cfg.axis[1]) && Math.abs(cfg.axis[0]) >= Math.abs(cfg.axis[2])
        ? 0
        : Math.abs(cfg.axis[1]) >= Math.abs(cfg.axis[2])
          ? 1
          : 2;

    bodies.push({
      nodeName: cfg.nodeName,
      role: cfg.role,
      massKg: cfg.massKg,
      localPosition: cfg.pivot,
      localQuaternion: q,
      object: group,
      colliders: cfg.colliders,
      joint: {
        kind: cfg.jointKind,
        connectedNodeName: "Chassis",
        axis: cfg.axis,
        anchorParent: cfg.pivot,
        anchorChild: [0, 0, 0],
        limits: cfg.jointKind === "fixed" ? null : cfg.limits,
        drive:
          cfg.jointKind === "fixed"
            ? null
            : {
                type: "angular",
                mode: "acceleration",
                axis: primaryAxis,
                positionTarget: 0,
                velocityTarget: 0,
                stiffness: cfg.stiffness ?? 620,
                damping: cfg.damping ?? 62,
              },
        breakImpulseNs: cfg.breakImpulseNs,
        ...(cfg.latchImpulseNs !== undefined ? { latchImpulseNs: cfg.latchImpulseNs } : {}),
      },
    });
  };

  // 6a. Articulated Hood -> KHR_implicit_shapes `box`
  const hoodPivot: Vec3 = [0, beltY, zCowl];
  const hoodA: [Vec3, Vec3] = [
    [-(halfW - wallT), 0, 0],
    [halfW - wallT, 0, 0],
  ];
  const hoodB: [Vec3, Vec3] = [
    [-(halfW - wallT), yNose - beltY, zFront - zCowl],
    [halfW - wallT, yNose - beltY, zFront - zCowl],
  ];
  const hoodGeo = makeSheetPanel(hoodA, hoodB, [0, -wallT, 0]);
  const hoodQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -unfold * 0.92);
  addArticulatedPanel({
    nodeName: "hood",
    role: "hood",
    massKg: 24,
    pivot: hoodPivot,
    unfoldQuat: hoodQuat,
    meshGeo: hoodGeo,
    mat: bodyMat("hood"),
    colliders: [
      makeSheetBoxColliderPart("hood_box", hoodA, hoodB, [0, -wallT, 0], 0.6, 0.08, VEHICLE_PANEL_KHR_FILTER),
    ],
    jointKind: "revolute",
    axis: [1, 0, 0],
    limits: [-0.95, 0],
    stiffness: 620,
    damping: 62,
    breakImpulseNs: 7200,
    latchImpulseNs: 3500,
  });

  // 6b. Articulated Flush Doors -> KHR_implicit_shapes `box`
  for (const side of [1, -1] as const) {
    const nodeName = side > 0 ? "door_fl" : "door_fr";
    const doorPivot: Vec3 = [side * halfW, sillTopY, zDoorFront];
    const doorLen = zDoorFront - zDoorRear;
    const doorH = beltY - sillTopY;
    const doorA: [Vec3, Vec3] = [
      [0, 0, -doorLen],
      [0, 0, 0],
    ];
    const doorB: [Vec3, Vec3] = [
      [0, doorH, -doorLen],
      [0, doorH, 0],
    ];
    const doorGeo = makeSheetPanel(doorA, doorB, [-side * wallT, 0, 0]);
    const doorQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -side * unfold * 1.48);
    addArticulatedPanel({
      nodeName,
      role: nodeName,
      massKg: 28,
      pivot: doorPivot,
      unfoldQuat: doorQuat,
      meshGeo: doorGeo,
      mat: bodyMat(nodeName),
      colliders: [
        makeSheetBoxColliderPart(
          `${nodeName}_box`,
          doorA,
          doorB,
          [-side * wallT, 0, 0],
          0.6,
          0.08,
          VEHICLE_PANEL_KHR_FILTER,
        ),
      ],
      jointKind: "revolute",
      axis: [0, 1, 0],
      limits: side > 0 ? [-1.18, 0] : [0, 1.18],
      stiffness: 620,
      damping: 62,
      breakImpulseNs: 7600,
      latchImpulseNs: 3600,
    });
  }

  // 6c. Articulated Rear Gate -> KHR_implicit_shapes `box`
  if (prop.isPickupBed) {
    const tgPivot: Vec3 = [0, floorY + 0.08, zRear];
    const tgH = yTail - (floorY + 0.08);
    const tgA: [Vec3, Vec3] = [
      [-(halfW - wallT), 0, 0],
      [halfW - wallT, 0, 0],
    ];
    const tgB: [Vec3, Vec3] = [
      [-(halfW - wallT), tgH, 0],
      [halfW - wallT, tgH, 0],
    ];
    const tgGeo = makeSheetPanel(tgA, tgB, [0, 0, wallT]);
    const tgQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -unfold * (Math.PI * 0.5));
    addArticulatedPanel({
      nodeName: "rear_gate",
      role: "rear_gate",
      massKg: 20,
      pivot: tgPivot,
      unfoldQuat: tgQuat,
      meshGeo: tgGeo,
      mat: bodyMat("rear_gate"),
      colliders: [
        makeSheetBoxColliderPart("rear_gate_box", tgA, tgB, [0, 0, wallT], 0.6, 0.08, VEHICLE_PANEL_KHR_FILTER),
      ],
      jointKind: "revolute",
      axis: [1, 0, 0],
      limits: [-1.57, 0],
      stiffness: 620,
      damping: 62,
      breakImpulseNs: 6800,
      latchImpulseNs: 3400,
    });
  } else if (prop.isThreeBoxTrunk) {
    const trunkPivot: Vec3 = [0, beltY, zCabRear];
    const trA: [Vec3, Vec3] = [
      [-(halfW - wallT), 0, 0],
      [halfW - wallT, 0, 0],
    ];
    const trB: [Vec3, Vec3] = [
      [-(halfW - wallT), yTail - beltY, zRear - zCabRear],
      [halfW - wallT, yTail - beltY, zRear - zCabRear],
    ];
    const trunkGeo = makeSheetPanel(trA, trB, [0, -wallT, 0]);
    const trunkQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), unfold * 1.02);
    addArticulatedPanel({
      nodeName: "rear_gate",
      role: "rear_gate",
      massKg: 22,
      pivot: trunkPivot,
      unfoldQuat: trunkQuat,
      meshGeo: trunkGeo,
      mat: bodyMat("rear_gate"),
      colliders: [
        makeSheetBoxColliderPart("rear_gate_box", trA, trB, [0, -wallT, 0], 0.6, 0.08, VEHICLE_PANEL_KHR_FILTER),
      ],
      jointKind: "revolute",
      axis: [1, 0, 0],
      limits: [0, 1.05],
      stiffness: 620,
      damping: 62,
      breakImpulseNs: 7000,
      latchImpulseNs: 3400,
    });
  } else {
    const hatchPivot: Vec3 = [0, roofY, zRoofRear];
    const dy = yTail - roofY;
    const dz = zRear - zRoofRear;
    const splitT = 0.58;
    const hmA: [Vec3, Vec3] = [
      [-(halfW - wallT), dy * splitT, dz * splitT],
      [halfW - wallT, dy * splitT, dz * splitT],
    ];
    const hmB: [Vec3, Vec3] = [
      [-(halfW - wallT), dy, dz],
      [halfW - wallT, dy, dz],
    ];
    const hgA: [Vec3, Vec3] = [
      [-(xRoof - 0.05), -0.01, -0.01],
      [xRoof - 0.05, -0.01, -0.01],
    ];
    const hgB: [Vec3, Vec3] = [
      [-(halfW - 0.06), dy * splitT, dz * splitT],
      [halfW - 0.06, dy * splitT, dz * splitT],
    ];
    const hatchMetalGeo = makeSheetPanel(hmA, hmB, [0, -wallT, 0]);
    const hatchGlassGeo = makeSheetPanel(hgA, hgB, [0, -0.012, 0]);
    const hatchGlassMesh = new THREE.Mesh(hatchGlassGeo, glassMat);
    hatchGlassMesh.name = "rear_gate_glass";
    const hatchQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), unfold * 1.05);
    addArticulatedPanel({
      nodeName: "rear_gate",
      role: "rear_gate",
      massKg: 26,
      pivot: hatchPivot,
      unfoldQuat: hatchQuat,
      meshGeo: hatchMetalGeo,
      mat: bodyMat("rear_gate"),
      extraChild: hatchGlassMesh,
      colliders: [
        makeSheetBoxColliderPart("rear_gate_lower_box", hmA, hmB, [0, -wallT, 0], 0.6, 0.08, VEHICLE_PANEL_KHR_FILTER),
        makeSheetBoxColliderPart("rear_gate_upper_box", hgA, hgB, [0, -wallT, 0], 0.6, 0.08, VEHICLE_PANEL_KHR_FILTER),
      ],
      jointKind: "revolute",
      axis: [1, 0, 0],
      limits: [0, 1.08],
      stiffness: 620,
      damping: 62,
      breakImpulseNs: 7200,
      latchImpulseNs: 3500,
    });
  }

  // 6d. Breakaway Front & Rear Bumpers -> KHR_implicit_shapes `box`
  const bumperSize: Vec3 = [halfW * 2.02, 0.14, 0.11];
  addArticulatedPanel({
    nodeName: "bumper_front",
    role: "bumper_front",
    massKg: 18,
    pivot: [0, floorY + 0.06, zFront + 0.055],
    meshGeo: makeChamferBox(bumperSize, 0.024),
    mat: trimMat,
    colliders: [
      makeBoxColliderPart(
        "bumper_front_box",
        bumperSize,
        [0, 0, 0],
        ID_QUAT,
        0.65,
        0.12,
        VEHICLE_PANEL_KHR_FILTER,
      ),
    ],
    jointKind: "fixed",
    axis: [1, 0, 0],
    limits: null,
    breakImpulseNs: 6800,
  });
  addArticulatedPanel({
    nodeName: "bumper_rear",
    role: "bumper_rear",
    massKg: 18,
    pivot: [0, floorY + 0.06, zRear - 0.055],
    meshGeo: makeChamferBox(bumperSize, 0.024),
    mat: trimMat,
    colliders: [
      makeBoxColliderPart(
        "bumper_rear_box",
        bumperSize,
        [0, 0, 0],
        ID_QUAT,
        0.65,
        0.12,
        VEHICLE_PANEL_KHR_FILTER,
      ),
    ],
    jointKind: "fixed",
    axis: [1, 0, 0],
    limits: null,
    breakImpulseNs: 6800,
  });

  // 7. Composite Mass, Center of Mass, and Static-Equilibrium ShapeCastWheel Mounts
  let totalMassKg = 0;
  let comX = 0, comY = 0, comZ = 0;
  for (const b of bodies) {
    totalMassKg += b.massKg;
    comX += b.localPosition[0] * b.massKg;
    comY += (b.localPosition[1] || floorY + 0.28) * b.massKg;
    comZ += b.localPosition[2] * b.massKg;
  }
  const centerOfMass: Vec3 = [
    Number((comX / totalMassKg).toFixed(4)),
    Number((comY / totalMassKg).toFixed(4)),
    Number((comZ / totalMassKg).toFixed(4)),
  ];

  const wb = Math.max(0.5, zFrontAxle - zRearAxle);
  const frontMassRatio = THREE.MathUtils.clamp((centerOfMass[2] - zRearAxle) / wb, 0.35, 0.65);
  const frontCornerMass = totalMassKg * frontMassRatio * 0.5;
  const rearCornerMass = totalMassKg * (1 - frontMassRatio) * 0.5;

  const frontDriveW = spec.drivetrain === "fwd" ? 1.0 : spec.drivetrain === "rwd" ? 0.0 : 0.45;
  const rearDriveW = spec.drivetrain === "rwd" ? 1.0 : spec.drivetrain === "fwd" ? 0.0 : 0.55;
  const trackHalfX = Number((halfW - wheelW * 0.52).toFixed(3));

  const wheelDefs: { name: string; side: 1 | -1; z: number; isFront: boolean }[] = [
    { name: "Wheel_FL", side: 1, z: zFrontAxle, isFront: true },
    { name: "Wheel_FR", side: -1, z: zFrontAxle, isFront: true },
    { name: "Wheel_RL", side: 1, z: zRearAxle, isFront: false },
    { name: "Wheel_RR", side: -1, z: zRearAxle, isFront: false },
  ];

  const omegaN = 2 * Math.PI * 2.15;
  const zeta = 0.44;
  const wheels: OrigamiWheelAnchor[] = wheelDefs.map((wd) => {
    const cMass = wd.isFront ? frontCornerMass : rearCornerMass;
    const springK = Math.round(cMass * omegaN * omegaN);
    const dampingC = Math.round(2 * zeta * Math.sqrt(springK * cMass));
    const driveW = wd.isFront ? frontDriveW : rearDriveW;

    const staticSag = Math.min(travel * 0.7, (cMass * GRAVITY_MPS2) / Math.max(1, springK));
    const mountY = Number((wheelR + travel - staticSag).toFixed(4));

    const visual = buildWheelPuck(
      {
        radius: wheelR,
        width: wheelW,
        rimRatio: 0.62,
        sides: 20,
        tireColorHex: 0x1e222a,
        rimColorHex: paint.rimHex,
      },
      wd.side,
    );
    visual.name = `${wd.name}_Visual`;
    visual.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        geometries.push(obj.geometry);
        if (Array.isArray(obj.material)) materials.push(...obj.material);
        else materials.push(obj.material);
      }
    });

    const anchorNode = new THREE.Group();
    anchorNode.name = wd.name;
    anchorNode.position.set(wd.side * trackHalfX, wheelR, wd.z);
    anchorNode.add(visual.clone());
    chassis.add(anchorNode);

    return {
      nodeName: wd.name,
      position: [wd.side * trackHalfX, mountY, wd.z],
      radius: wheelR,
      width: wheelW,
      travel,
      steer: wd.isFront,
      drive: driveW > 0,
      brake: true,
      driveTorqueWeight: driveW,
      springK,
      dampingC,
      maxBrakeTorque: Math.round(cMass * GRAVITY_MPS2 * wheelR * (wd.isFront ? 1.55 : 1.05)),
      tireGripFactor: spec.archetype === "utility" || spec.archetype === "hatchback" ? 1.32 : 1.25,
      visual,
    };
  });

  const hp = options.horsepowerOverride ?? Math.max(prop.baseHp, Math.round((totalMassKg / 1000) * 265));
  const carConfig = {
    engineHorsepower: hp,
    engineMaxRPM: 6800,
    shiftUpRPM: 5900,
    shiftDownRPM: 2500,
    shiftCooldown: 0.35,
    gearRatios: [3.48, 2.22, 1.56, 1.18, 0.94],
    finalDriveRatio: 3.72,
    transmissionMode: "auto" as const,
    maxSteerAngle: 0.58,
    steerRate: 5.4,
    reverseTorqueScale: 0.95,
    reverseRPMScale: 0.42,
    engineTorqueCurveData: {
      points: [
        { x: 0, y: 0.72, r_out: 0.6 },
        { x: 0.52, y: 1.0, r_in: 0, r_out: 0 },
        { x: 0.88, y: 0.84, r_in: -0.3, r_out: -0.8 },
        { x: 1.0, y: 0.28, r_in: -1.2 },
      ],
      samples: 64,
    },
    steerAngleCurveData: {
      points: [
        { x: 0, y: 1.0, r_out: 0 },
        { x: 0.22, y: 1.0, r_in: 0, r_out: 0 },
        { x: 1.0, y: 0.42, r_in: 0 },
      ],
      samples: 50,
    },
  };

  scene.updateMatrixWorld(true);

  return {
    name: scene.name,
    gene,
    geneHex,
    archetype: spec.archetype,
    foldProgress: fold,
    scene,
    bodies,
    triggers,
    wheels,
    thrusters: [],
    sockets,
    totalMassKg,
    centerOfMass,
    carConfig,
    dispose: () => {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
