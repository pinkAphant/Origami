import * as THREE from "three";
import {
  buildWheelPuck,
  makeAxleLathe,
  makeBoxColliderPart,
  makeChamferBox,
  makeSegmentCapsuleColliderPart,
  makeSheetBoxColliderPart,
  makeSheetPanel,
  makeTriggerPart,
  type OrigamiColliderPart,
  type OrigamiSocket,
  type OrigamiThrusterAnchor,
  type OrigamiTriggerSpec,
  type OrigamiVehicleBundle,
  type OrigamiWheelAnchor,
  type Quat,
  type Vec3,
} from "../cad/index.ts";

export const CRAFT_IDS = ["bush-plane", "scout-heli", "quad-drone", "river-skiff"] as const;
export type OrigamiCraftId = (typeof CRAFT_IDS)[number];

export interface CraftPreset {
  readonly id: OrigamiCraftId;
  readonly label: string;
  readonly domain: "flight" | "heli" | "drone" | "water";
  readonly gene: number;
}

export const CRAFT_PRESETS: readonly CraftPreset[] = [
  { id: "bush-plane", label: "Bush Plane", domain: "flight", gene: 0xa11cf001 },
  { id: "scout-heli", label: "Scout Helicopter", domain: "heli", gene: 0xa11cf002 },
  { id: "quad-drone", label: "Quadcopter", domain: "drone", gene: 0xa11cf003 },
  { id: "river-skiff", label: "River Skiff", domain: "water", gene: 0xa11cf004 },
];

const ID_QUAT: Quat = [0, 0, 0, 1];

function buildRotorAssembly(
  bladeCount: number,
  radiusM: number,
  chordM: number,
  bladeColor: number,
  hubColor: number,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  trackMat: <T extends THREE.Material>(m: T) => T,
): THREE.Group {
  const group = new THREE.Group();
  group.name = "RotorVisual";
  const hubGeo = trackGeo(
    makeAxleLathe(
      [
        [-0.06, 0],
        [-0.06, chordM * 0.65],
        [0.06, chordM * 0.45],
        [0.06, 0],
      ],
      12,
    ),
  );
  hubGeo.rotateZ(Math.PI / 2);
  const hubMat = trackMat(
    new THREE.MeshPhysicalMaterial({ color: hubColor, roughness: 0.3, metalness: 0.6, flatShading: true }),
  );
  const bladeMat = trackMat(
    new THREE.MeshPhysicalMaterial({ color: bladeColor, roughness: 0.38, metalness: 0.25, flatShading: true }),
  );
  const hub = new THREE.Mesh(hubGeo, hubMat);
  hub.name = "rotor_hub";
  hub.castShadow = true;
  group.add(hub);

  const bladeLen = Math.max(0.16, radiusM - chordM * 0.35);
  const bladeGeo = trackGeo(
    makeChamferBox([bladeLen, 0.016, chordM], 0.004, [chordM * 0.25 + bladeLen * 0.5, 0, 0]),
  );
  for (let i = 0; i < bladeCount; i++) {
    const holder = new THREE.Group();
    holder.rotation.y = (i / bladeCount) * Math.PI * 2;
    const mesh = new THREE.Mesh(bladeGeo, bladeMat);
    mesh.name = `rotor_blade_${i}`;
    mesh.castShadow = true;
    holder.add(mesh);
    group.add(holder);
  }
  return group;
}

/**
 * Compiles watertight origami sheet-metal non-car craft (`bush-plane`, `scout-heli`, `quad-drone`, `river-skiff`)
 * with 100% analytical `KHR_implicit_shapes` colliders (`box`, `capsule`, `cylinder`), native Rapier `density`,
 * `KHR_physics_rigid_bodies` `Trigger_DriverAccess`, and stock `@pinkaphant/ecctrl/vehicle` controllers.
 */
export function compileOrigamiCraft(craftId: OrigamiCraftId): OrigamiVehicleBundle {
  const preset = CRAFT_PRESETS.find((c) => c.id === craftId) ?? CRAFT_PRESETS[0]!;
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };
  const makeMat = (
    name: string,
    color: number,
    opts?: { roughness?: number; metalness?: number; transparent?: boolean; opacity?: number },
  ) =>
    trackMat(
      new THREE.MeshPhysicalMaterial({
        name,
        color,
        roughness: opts?.roughness ?? 0.32,
        metalness: opts?.metalness ?? 0.18,
        clearcoat: opts?.transparent ? 0.15 : 0.4,
        transparent: opts?.transparent ?? false,
        opacity: opts?.opacity ?? 1,
        flatShading: !opts?.transparent,
      }),
    );

  const scene = new THREE.Group();
  scene.name = `OrigamiCraft_${craftId}`;
  const chassis = new THREE.Group();
  chassis.name = "Chassis";
  scene.add(chassis);

  const colliders: OrigamiColliderPart[] = [];
  const wheels: OrigamiWheelAnchor[] = [];
  const thrusters: OrigamiThrusterAnchor[] = [];
  const sockets: Record<string, OrigamiSocket> = {};

  const addMesh = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material) => {
    trackGeo(geo);
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.castShadow = !(mat as THREE.MeshPhysicalMaterial).transparent;
    m.receiveShadow = true;
    chassis.add(m);
    return m;
  };

  const addSocket = (name: string, position: Vec3) => {
    const node = new THREE.Object3D();
    node.name = name;
    node.position.set(position[0], position[1], position[2]);
    chassis.add(node);
    sockets[name] = { name, position, quaternion: ID_QUAT };
  };

  const addThruster = (spec: {
    name: string;
    position: Vec3;
    quaternion: Quat;
    maxThrust: number;
    boostMultiplier?: number;
    torqueRatio?: number;
    invertTorque?: boolean;
    visual: THREE.Object3D;
  }) => {
    const anchor = new THREE.Group();
    anchor.name = spec.name;
    anchor.position.set(spec.position[0], spec.position[1], spec.position[2]);
    anchor.quaternion.set(spec.quaternion[0], spec.quaternion[1], spec.quaternion[2], spec.quaternion[3]);
    anchor.add(spec.visual.clone(true));
    chassis.add(anchor);
    thrusters.push({
      nodeName: spec.name,
      position: spec.position,
      quaternion: spec.quaternion,
      maxThrust: spec.maxThrust,
      boostMultiplier: spec.boostMultiplier ?? 1.25,
      ...(spec.torqueRatio !== undefined ? { torqueRatio: spec.torqueRatio } : {}),
      ...(spec.invertTorque !== undefined ? { invertTorque: spec.invertTorque } : {}),
      visual: spec.visual,
    });
  };

  const glassMat = makeMat("Mat_Glass", 0xdbeafe, { roughness: 0.08, metalness: 0.08, transparent: true, opacity: 0.38 });
  const trimMat = makeMat("Mat_Trim", 0x1e293b, { roughness: 0.65, metalness: 0.22 });

  if (craftId === "bush-plane") {
    // High-wing STOL Bush Plane (+Z forward, +Y up, +X left), aluminum density ~ 85 kg/m^3 -> ~420 kg
    const airframeDensity = 85;
    const primaryMat = makeMat("Mat_PlaneBody", 0xf8fafc);
    const accentMat = makeMat("Mat_PlaneStripe", 0xdc2626);

    // Forward cabin + nose fuselage (`box`)
    addMesh("fuselage_cabin", makeChamferBox([1.08, 1.05, 2.7], 0.05, [0, 0.72, 0.55]), primaryMat);
    colliders.push(
      makeBoxColliderPart("fuselage_cabin_box", [1.08, 1.05, 2.7], [0, 0.72, 0.55], ID_QUAT, 0.5, 0.08, undefined, airframeDensity * 2.2),
    );

    // Tapered aft tailcone (`box`)
    addMesh("fuselage_tail", makeChamferBox([0.58, 0.62, 2.8], 0.04, [0, 0.78, -2.1]), primaryMat);
    colliders.push(
      makeBoxColliderPart("fuselage_tail_box", [0.58, 0.62, 2.8], [0, 0.78, -2.1], ID_QUAT, 0.5, 0.08, undefined, airframeDensity),
    );

    // Sloped windshield glass
    addMesh(
      "cockpit_windshield",
      makeSheetPanel(
        [
          [-0.48, 0.92, 1.45],
          [0.48, 0.92, 1.45],
        ],
        [
          [-0.46, 1.26, 0.85],
          [0.46, 1.26, 0.85],
        ],
        [0, -0.02, -0.02],
      ),
      glassMat,
    );

    // Dihedral high main wings (`makeSheetPanel` + KHR `box`)
    for (const side of [1, -1] as const) {
      const tag = side > 0 ? "l" : "r";
      const rootA: [Vec3, Vec3] = [
        [side * 0.5, 1.24, -0.35],
        [side * 0.5, 1.26, 0.95],
      ];
      const tipB: [Vec3, Vec3] = [
        [side * 4.6, 1.44, -0.45],
        [side * 4.6, 1.46, 0.72],
      ];
      addMesh(`wing_${tag}`, makeSheetPanel(rootA, tipB, [0, -0.08, 0]), accentMat);
      colliders.push(
        makeSheetBoxColliderPart(`wing_${tag}_box`, rootA, tipB, [0, -0.08, 0], 0.5, 0.08, undefined, airframeDensity * 0.7),
      );
      // Wing lift strut (`KHR_implicit_shapes` `capsule`)
      const s0: Vec3 = [side * 0.54, 0.35, 0.3];
      const s1: Vec3 = [side * 2.5, 1.32, 0.3];
      addMesh(
        `wing_strut_${tag}`,
        makeSheetPanel(
          [s0, [s0[0], s0[1], s0[2] + 0.06]],
          [s1, [s1[0], s1[1], s1[2] + 0.06]],
          [-side * 0.03, 0, 0],
        ),
        trimMat,
      );
      colliders.push(makeSegmentCapsuleColliderPart(`wing_strut_${tag}_cap`, s0, s1, 0.025, 0.025));
    }

    // Horizontal stabilizer & vertical fin (`KHR_implicit_shapes` `box`)
    addMesh("h_stab", makeChamferBox([2.8, 0.06, 0.78], 0.015, [0, 0.98, -3.25]), accentMat);
    colliders.push(
      makeBoxColliderPart("h_stab_box", [2.8, 0.06, 0.78], [0, 0.98, -3.25], ID_QUAT, 0.5, 0.08, undefined, airframeDensity * 0.6),
    );
    addMesh("v_fin", makeChamferBox([0.07, 1.05, 0.92], 0.015, [0, 1.5, -3.2]), accentMat);
    colliders.push(
      makeBoxColliderPart("v_fin_box", [0.07, 1.05, 0.92], [0, 1.5, -3.2], ID_QUAT, 0.5, 0.08, undefined, airframeDensity * 0.6),
    );

    // Forward nose propeller (+90 deg around X maps local +Y thrust -> +Z forward)
    const qFwd = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    const propVis = buildRotorAssembly(2, 0.88, 0.13, 0x1e293b, 0xdc2626, trackGeo, trackMat);
    addThruster({
      name: "NoseProp",
      position: [0, 0.74, 1.98],
      quaternion: [qFwd.x, qFwd.y, qFwd.z, qFwd.w],
      maxThrust: 6400,
      boostMultiplier: 1.35,
      torqueRatio: 0.03,
      visual: propVis,
    });

    // Tricycle landing gear (`ShapeCastWheel`, free-rolling undriven wheels with steered nosegear)
    const gearSpecs: { name: string; x: number; z: number; r: number; steer: boolean; side: 1 | -1 }[] = [
      { name: "Wheel_Nose", x: 0, z: 1.55, r: 0.24, steer: true, side: 1 },
      { name: "Wheel_ML", x: 0.96, z: -0.05, r: 0.3, steer: false, side: 1 },
      { name: "Wheel_MR", x: -0.96, z: -0.05, r: 0.3, steer: false, side: -1 },
    ];
    for (const gs of gearSpecs) {
      const travel = 0.32;
      const mountY = Number((gs.r + travel * 0.65).toFixed(4));
      const vis = buildWheelPuck(
        { radius: gs.r, width: 0.18, rimRatio: 0.5, sides: 16, tireColorHex: 0x1e222a, rimColorHex: 0xe2e8f0 },
        gs.side,
      );
      vis.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          geometries.push(o.geometry);
          if (Array.isArray(o.material)) materials.push(...o.material);
          else materials.push(o.material);
        }
      });
      wheels.push({
        nodeName: gs.name,
        position: [gs.x, mountY, gs.z],
        radius: gs.r,
        width: 0.18,
        travel,
        steer: gs.steer,
        drive: false,
        brake: true,
        driveTorqueWeight: 0,
        springK: 14000,
        dampingC: 1800,
        maxBrakeTorque: 1200,
        tireGripFactor: 1.2,
        visual: vis,
      });
    }

    addSocket("Socket_DriverSeat", [0, 0.68, 0.45]);
    addSocket("Socket_DriverExit", [1.35, 0.85, 0.45]);

    const triggers: OrigamiTriggerSpec[] = [
      makeTriggerPart("Trigger_DriverAccess", "Chassis", { type: "cylinder", height: 2.0, radiusTop: 2.6, radiusBottom: 2.6 }, [0, 1.0, 0.2]),
    ];

    scene.updateMatrixWorld(true);
    return {
      name: scene.name,
      gene: preset.gene,
      geneHex: `0x${preset.gene.toString(16).toUpperCase()}`,
      archetype: preset.id,
      foldProgress: 1,
      scene,
      bodies: [{ nodeName: "Chassis", role: "chassis", localPosition: [0, 0, 0], localQuaternion: ID_QUAT, object: chassis, colliders, joint: null }],
      triggers,
      wheels,
      thrusters,
      sockets,
      carConfig: { maxSteerAngle: 0.45, steerRate: 4.5 },
      flightConfig: {
        wingArea: 14.8,
        wingSpan: 9.2,
        wingChord: 1.35,
        liftZeroAoA: 0.32,
        liftSlope: 5.2,
        controlRefSpeed: 14,
        propwashAuthority: 0.28,
        throttleSlewRate: 0.9,
      },
      dispose: () => {
        for (const g of geometries) g.dispose();
        for (const m of materials) m.dispose();
      },
    };
  }

  if (craftId === "scout-heli") {
    const heliDensity = 125;
    const bodyMat = makeMat("Mat_HeliBody", 0x0f766e);
    const accentMat = makeMat("Mat_HeliAccent", 0xfacc15);

    // Faceted helicopter cabin + glass nose canopy (`box`)
    addMesh("heli_cabin", makeChamferBox([1.28, 1.18, 2.25], 0.14, [0, 0.96, 0.35]), bodyMat);
    colliders.push(
      makeBoxColliderPart("heli_cabin_box", [1.28, 1.18, 2.25], [0, 0.96, 0.35], ID_QUAT, 0.6, 0.06, undefined, heliDensity * 1.8),
    );
    addMesh("heli_canopy", makeChamferBox([1.18, 0.72, 0.92], 0.12, [0, 1.02, 1.15]), glassMat);

    // Tail boom & vertical fin (`box`)
    addMesh("heli_boom", makeChamferBox([0.32, 0.34, 2.9], 0.04, [0, 1.14, -2.15]), bodyMat);
    colliders.push(
      makeBoxColliderPart("heli_boom_box", [0.32, 0.34, 2.9], [0, 1.14, -2.15], ID_QUAT, 0.5, 0.06, undefined, heliDensity),
    );
    addMesh("heli_fin", makeChamferBox([0.06, 0.92, 0.58], 0.015, [0, 1.42, -3.45]), accentMat);
    addMesh("heli_mast", makeChamferBox([0.22, 0.44, 0.28], 0.03, [0, 1.74, 0.15]), trimMat);

    // Twin tubular landing skids (`KHR_implicit_shapes` `capsule`)
    for (const side of [1, -1] as const) {
      const tag = side > 0 ? "l" : "r";
      const xSkid = side * 0.82;
      addMesh(`skid_runner_${tag}`, makeChamferBox([0.08, 0.08, 2.5], 0.025, [xSkid, 0.06, 0.35]), trimMat);
      colliders.push(
        makeSegmentCapsuleColliderPart(`skid_runner_${tag}_cap`, [xSkid, 0.06, -0.85], [xSkid, 0.06, 1.55], 0.055, 0.055, 0.85, 0.04),
      );
      for (const [sIdx, sz] of [0.95, -0.25].entries()) {
        const p0: Vec3 = [xSkid, 0.08, sz];
        const p1: Vec3 = [side * 0.54, 0.46, sz];
        addMesh(
          `skid_strut_${tag}_${sIdx}`,
          makeSheetPanel(
            [p0, [p0[0], p0[1], p0[2] + 0.05]],
            [p1, [p1[0], p1[1], p1[2] + 0.05]],
            [-side * 0.04, 0, 0],
          ),
          trimMat,
        );
        colliders.push(makeSegmentCapsuleColliderPart(`skid_strut_${tag}_${sIdx}_cap`, p0, p1, 0.03, 0.03));
      }
    }

    // Main Rotor (+Y collective lift) & Anti-Torque Tail Rotor (+X lateral yaw)
    const mainRotorVis = buildRotorAssembly(4, 2.85, 0.18, 0x1e293b, 0x94a3b8, trackGeo, trackMat);
    addThruster({
      name: "MainRotor",
      position: [0, 1.98, 0.15],
      quaternion: ID_QUAT,
      maxThrust: 13500,
      boostMultiplier: 1.3,
      torqueRatio: 0.18,
      visual: mainRotorVis,
    });

    const qTail = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2);
    const tailRotorVis = buildRotorAssembly(2, 0.55, 0.09, 0xfacc15, 0x1e293b, trackGeo, trackMat);
    addThruster({
      name: "TailRotor",
      position: [0.14, 1.48, -3.48],
      quaternion: [qTail.x, qTail.y, qTail.z, qTail.w],
      maxThrust: 3200,
      boostMultiplier: 1.2,
      torqueRatio: 0,
      visual: tailRotorVis,
    });

    addSocket("Socket_DriverSeat", [0, 0.85, 0.55]);
    addSocket("Socket_DriverExit", [1.45, 0.85, 0.55]);

    const triggers: OrigamiTriggerSpec[] = [
      makeTriggerPart("Trigger_DriverAccess", "Chassis", { type: "cylinder", height: 2.1, radiusTop: 2.4, radiusBottom: 2.4 }, [0, 1.0, 0.2]),
    ];

    scene.updateMatrixWorld(true);
    return {
      name: scene.name,
      gene: preset.gene,
      geneHex: `0x${preset.gene.toString(16).toUpperCase()}`,
      archetype: preset.id,
      foldProgress: 1,
      scene,
      bodies: [{ nodeName: "Chassis", role: "chassis", localPosition: [0, 0, 0], localQuaternion: ID_QUAT, object: chassis, colliders, joint: null }],
      triggers,
      wheels,
      thrusters,
      sockets,
      carConfig: {},
      heliConfig: {
        maxYawRate: 2.4,
        maxHorizSpeed: 28,
        maxVertSpeed: 10,
        rotorRoles: { MainRotor: "main", TailRotor: "tail" },
      },
      dispose: () => {
        for (const g of geometries) g.dispose();
        for (const m of materials) m.dispose();
      },
    };
  }

  if (craftId === "quad-drone") {
    const droneDensity = 180;
    const coreMat = makeMat("Mat_DroneCore", 0x2563eb);

    // Central fuselage pod (`KHR_implicit_shapes` `box`)
    addMesh("drone_core", makeChamferBox([0.62, 0.24, 1.15], 0.04, [0, 0.34, 0]), coreMat);
    colliders.push(
      makeBoxColliderPart("drone_core_box", [0.62, 0.24, 1.15], [0, 0.34, 0], ID_QUAT, 0.7, 0.08, undefined, droneDensity * 1.6),
    );
    addMesh("drone_visor", makeChamferBox([0.46, 0.14, 0.32], 0.03, [0, 0.38, 0.48]), glassMat);

    const rotorVis = buildRotorAssembly(3, 0.46, 0.08, 0x0f172a, 0x38bdf8, trackGeo, trackMat);
    const corners: { name: string; sx: 1 | -1; sz: 1 | -1; invertTorque: boolean }[] = [
      { name: "Rotor_FL", sx: 1, sz: 1, invertTorque: true },
      { name: "Rotor_FR", sx: -1, sz: 1, invertTorque: false },
      { name: "Rotor_RL", sx: 1, sz: -1, invertTorque: false },
      { name: "Rotor_RR", sx: -1, sz: -1, invertTorque: true },
    ];
    for (const c of corners) {
      const tip: Vec3 = [c.sx * 0.85, 0.38, c.sz * 0.85];
      const root: Vec3 = [c.sx * 0.24, 0.34, c.sz * 0.32];
      addMesh(
        `arm_${c.name}`,
        makeSheetPanel(
          [root, [root[0], root[1], root[2] + 0.05]],
          [tip, [tip[0], tip[1], tip[2] + 0.05]],
          [0, -0.04, 0],
        ),
        trimMat,
      );
      colliders.push(makeSegmentCapsuleColliderPart(`arm_${c.name}_cap`, root, tip, 0.035, 0.03));
      // Vertical landing leg (`capsule`)
      addMesh(`leg_${c.name}`, makeChamferBox([0.06, 0.32, 0.06], 0.015, [tip[0], 0.18, tip[2]]), trimMat);
      colliders.push(makeSegmentCapsuleColliderPart(`leg_${c.name}_cap`, [tip[0], 0.04, tip[2]], [tip[0], 0.34, tip[2]], 0.035, 0.035, 0.85, 0.05));

      addThruster({
        name: c.name,
        position: [tip[0], 0.44, tip[2]],
        quaternion: ID_QUAT,
        maxThrust: 1200,
        boostMultiplier: 1.4,
        torqueRatio: 0.45,
        invertTorque: c.invertTorque,
        visual: rotorVis,
      });
    }

    addSocket("Socket_DriverSeat", [0, 0.46, 0]);
    addSocket("Socket_DriverExit", [1.45, 0.75, 0]);

    const triggers: OrigamiTriggerSpec[] = [
      makeTriggerPart("Trigger_DriverAccess", "Chassis", { type: "cylinder", height: 1.8, radiusTop: 2.0, radiusBottom: 2.0 }, [0, 0.8, 0]),
    ];

    scene.updateMatrixWorld(true);
    return {
      name: scene.name,
      gene: preset.gene,
      geneHex: `0x${preset.gene.toString(16).toUpperCase()}`,
      archetype: preset.id,
      foldProgress: 1,
      scene,
      bodies: [{ nodeName: "Chassis", role: "chassis", localPosition: [0, 0, 0], localQuaternion: ID_QUAT, object: chassis, colliders, joint: null }],
      triggers,
      wheels,
      thrusters,
      sockets,
      carConfig: {},
      droneConfig: {
        controlMode: "VELOCITY",
        maxHorizSpeed: 24,
        maxVertSpeed: 9,
        maxYawRate: 2.2,
      },
      dispose: () => {
        for (const g of geometries) g.dispose();
        for (const m of materials) m.dispose();
      },
    };
  }

  // `river-skiff`: Folded Origami V-Hull Boat (`waterConfig` + submerged `OutboardProp`)
  const boatDensity = 240;
  const hullMat = makeMat("Mat_SkiffHull", 0xe2e8f0);
  const gunwaleMat = makeMat("Mat_SkiffDeck", 0x0284c7);

  // Flat keel sole & port/starboard flared origami chines (`makeSheetPanel` + KHR `box`)
  addMesh("skiff_sole", makeChamferBox([1.36, 0.1, 3.8], 0.02, [0, 0.12, -0.15]), hullMat);
  colliders.push(
    makeBoxColliderPart("skiff_sole_box", [1.36, 0.1, 3.8], [0, 0.12, -0.15], ID_QUAT, 0.18, 0.05, undefined, boatDensity * 1.8),
  );

  for (const side of [1, -1] as const) {
    const tag = side > 0 ? "l" : "r";
    const chineA: [Vec3, Vec3] = [
      [side * 0.68, 0.14, -2.05],
      [side * 0.68, 0.14, 1.45],
    ];
    const gunwaleB: [Vec3, Vec3] = [
      [side * 0.92, 0.64, -2.05],
      [side * 0.86, 0.68, 1.55],
    ];
    addMesh(`skiff_side_${tag}`, makeSheetPanel(chineA, gunwaleB, [-side * 0.05, 0, 0]), gunwaleMat);
    colliders.push(
      makeSheetBoxColliderPart(`skiff_side_${tag}_box`, chineA, gunwaleB, [-side * 0.05, 0, 0], 0.2, 0.05, undefined, boatDensity),
    );
  }

  // Tapered origami bow deck & stern transom (`box`)
  const bowA: [Vec3, Vec3] = [
    [-0.86, 0.68, 1.55],
    [0.86, 0.68, 1.55],
  ];
  const bowB: [Vec3, Vec3] = [
    [-0.22, 0.74, 2.35],
    [0.22, 0.74, 2.35],
  ];
  addMesh("skiff_bow_deck", makeSheetPanel(bowA, bowB, [0, -0.06, 0]), gunwaleMat);
  colliders.push(makeSheetBoxColliderPart("skiff_bow_box", bowA, bowB, [0, -0.06, 0], 0.2, 0.05, undefined, boatDensity));

  const transomA: [Vec3, Vec3] = [
    [-0.78, 0.14, -2.05],
    [0.78, 0.14, -2.05],
  ];
  const transomB: [Vec3, Vec3] = [
    [-0.9, 0.64, -2.05],
    [0.9, 0.64, -2.05],
  ];
  addMesh("skiff_transom", makeSheetPanel(transomA, transomB, [0, 0, 0.06]), hullMat);
  colliders.push(makeSheetBoxColliderPart("skiff_transom_box", transomA, transomB, [0, 0, 0.06], 0.2, 0.05, undefined, boatDensity));

  // Center helm console + bench + outboard cowling
  addMesh("skiff_console", makeChamferBox([0.56, 0.62, 0.42], 0.025, [0, 0.48, 0.25]), hullMat);
  addMesh("skiff_windscreen", makeChamferBox([0.52, 0.28, 0.03], 0.008, [0, 0.92, 0.42]), glassMat);
  addMesh("skiff_bench", makeChamferBox([1.15, 0.12, 0.42], 0.02, [0, 0.38, -0.48]), trimMat);
  addMesh("outboard_cowl", makeChamferBox([0.32, 0.46, 0.44], 0.04, [0, 0.68, -2.24]), trimMat);

  // Submerged marine screw (+90 deg around X -> thrusts forward along +Z)
  const qScrew = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const screwVis = buildRotorAssembly(3, 0.22, 0.07, 0xfacc15, 0x1e293b, trackGeo, trackMat);
  addThruster({
    name: "OutboardProp",
    position: [0, 0.04, -2.32],
    quaternion: [qScrew.x, qScrew.y, qScrew.z, qScrew.w],
    maxThrust: 5800,
    boostMultiplier: 1.35,
    torqueRatio: 0,
    visual: screwVis,
  });

  addSocket("Socket_DriverSeat", [0, 0.52, -0.45]);
  addSocket("Socket_DriverExit", [1.55, 0.95, -0.2]);

  const triggers: OrigamiTriggerSpec[] = [
    makeTriggerPart("Trigger_DriverAccess", "Chassis", { type: "cylinder", height: 2.2, radiusTop: 2.6, radiusBottom: 2.6 }, [0, 0.9, 0]),
  ];

  scene.updateMatrixWorld(true);
  return {
    name: scene.name,
    gene: preset.gene,
    geneHex: `0x${preset.gene.toString(16).toUpperCase()}`,
    archetype: preset.id,
    foldProgress: 1,
    scene,
    bodies: [{ nodeName: "Chassis", role: "chassis", localPosition: [0, 0, 0], localQuaternion: ID_QUAT, object: chassis, colliders, joint: null }],
    triggers,
    wheels,
    thrusters,
    sockets,
    carConfig: {},
    waterConfig: {
      minSubmersion: 0.02,
      fullSubmersion: 0.22,
      airThrustScale: 0.05,
      reverseThrustScale: 0.45,
      maxYawRate: 1.6,
      lateralDragFactor: 3.4,
      brakeDragFactor: 0.85,
    },
    dispose: () => {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
