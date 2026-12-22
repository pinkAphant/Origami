export interface EcctrlCurvePoint {
  readonly x: number;
  readonly y: number;
  readonly r_in?: number;
  readonly r_out?: number;
}

export interface EcctrlSolvedWheelSpec {
  readonly id: "FL" | "FR" | "RL" | "RR";
  /** Mount position `[x, yMount, z]` inside `<EcctrlVehicle>` (`+X` left, `+Y` up, `+Z` forward). */
  readonly position: [number, number, number];
  /** Cylinder radius `R` (m) -> `rayShapeR` & `wheelModelRadius`. */
  readonly rayShapeR: number;
  /** Cylinder HALF-width `w / 2` (m) -> `rayShapeH`. */
  readonly rayShapeH: number;
  /** Shapecast `maxToi = L_ray` (m) along local `-Y`. */
  readonly rayLength: number;
  readonly springConstant: number;
  readonly springDamping: number;
  readonly isSteered: boolean;
  readonly isDriven: boolean;
  readonly driveTorqueWeight: number;
  readonly staticCornerMassKg: number;
  readonly staticSagM: number;
}

export interface CompiledEcctrlCar {
  readonly chassisMassKg: number;
  /** Minimum legal Y for lowest chassis collider face so hull clears pavement even at full jounce (`toi = 0`). */
  readonly minChassisHullY: number;
  readonly engineTorqueCurveData: readonly EcctrlCurvePoint[];
  readonly wheels: readonly [
    EcctrlSolvedWheelSpec,
    EcctrlSolvedWheelSpec,
    EcctrlSolvedWheelSpec,
    EcctrlSolvedWheelSpec,
  ];
  /** Required on every jointed breakaway child `RigidBody` (doors, hood, bumpers, tailgate). */
  readonly breakawayPanelUserData: { readonly ecctrl: { readonly excludeVehicleRay: true } };
}

export interface CarBuildInputs {
  readonly chassisMassKg: number;
  readonly zFrontAxle: number;
  readonly zRearAxle: number;
  readonly trackWidthM: number;
  readonly wheelRadiusM: number;
  readonly wheelWidthM: number;
  readonly suspensionTravelM: number;
  readonly rideFreqHz?: number;
  readonly dampingRatio?: number;
  readonly drivetrain?: "RWD" | "FWD" | "AWD";
  readonly awdRearBias?: number;
}

const G = 9.81;

/**
 * Non-starving engine torque curve for `EcctrlVehicle.tsx`:
 * Avoids `DEFAULT_CAR_CONFIG` linear drop (`1 -> 0`) that starves `shiftUpRPM` (`~0.87 * engineMaxRPM`).
 */
export const KOLMO_ENGINE_TORQUE_CURVE: readonly EcctrlCurvePoint[] = [
  { x: 0.0, y: 0.72, r_out: 0.6 },
  { x: 0.52, y: 1.0, r_in: 0, r_out: 0 },
  { x: 0.88, y: 0.84, r_in: -0.3, r_out: -0.8 },
  { x: 1.0, y: 0.28, r_in: -1.2 },
];

export function compileEcctrlCar(input: CarBuildInputs): CompiledEcctrlCar {
  const {
    chassisMassKg: M,
    zFrontAxle: zF,
    zRearAxle: zR,
    trackWidthM: W,
    wheelRadiusM: R,
    wheelWidthM: w,
    suspensionTravelM: Lray,
    rideFreqHz = 2.15,
    dampingRatio = 0.44,
    drivetrain = "RWD",
    awdRearBias = 0.55,
  } = input;

  const wheelbase = zF - zR;
  if (wheelbase <= 0.1) {
    throw new Error(`Invalid axle Z coordinates: zFrontAxle (${zF}) must be > zRearAxle (${zR})`);
  }

  const frontAxleFraction = Math.abs(zR) / wheelbase;
  const rearAxleFraction = Math.abs(zF) / wheelbase;
  const mFrontCorner = 0.5 * M * frontAxleFraction;
  const mRearCorner = 0.5 * M * rearAxleFraction;

  const omegaN = 2 * Math.PI * rideFreqHz;
  const staticSag = G / (omegaN * omegaN);
  if (staticSag >= Lray * 0.85) {
    throw new Error(
      `Suspension travel L_ray (${Lray.toFixed(3)}m) too short for ${rideFreqHz}Hz sag (${staticSag.toFixed(3)}m)`,
    );
  }

  // Rested wheel center at y = R (tire patch at y = 0): yMount = R + L_ray - staticSag
  const yMount = Number((R + Lray - staticSag).toFixed(4));
  const kFront = Math.round(mFrontCorner * omegaN * omegaN);
  const cFront = Math.round(2 * dampingRatio * Math.sqrt(kFront * mFrontCorner));
  const kRear = Math.round(mRearCorner * omegaN * omegaN);
  const cRear = Math.round(2 * dampingRatio * Math.sqrt(kRear * mRearCorner));

  const halfTrack = W * 0.5;
  const rayShapeH = Number((w * 0.5).toFixed(4));

  const frontDriveW = drivetrain === "FWD" ? 0.5 : drivetrain === "AWD" ? 0.5 * (1 - awdRearBias) : 0;
  const rearDriveW = drivetrain === "RWD" ? 0.5 : drivetrain === "AWD" ? 0.5 * awdRearBias : 0;

  // At full bottom-out (toi = 0), wheel center sits at yMount and ground plane is at yMount - R = L_ray - staticSag
  const groundYAtFullBottomOut = yMount - R;

  const makeWheel = (
    id: EcctrlSolvedWheelSpec["id"],
    x: number,
    z: number,
    isFront: boolean,
  ): EcctrlSolvedWheelSpec => ({
    id,
    position: [Number(x.toFixed(4)), yMount, Number(z.toFixed(4))],
    rayShapeR: R,
    rayShapeH,
    rayLength: Lray,
    springConstant: isFront ? kFront : kRear,
    springDamping: isFront ? cFront : cRear,
    isSteered: isFront,
    isDriven: isFront ? frontDriveW > 0 : rearDriveW > 0,
    driveTorqueWeight: isFront ? frontDriveW : rearDriveW,
    staticCornerMassKg: Number((isFront ? mFrontCorner : mRearCorner).toFixed(3)),
    staticSagM: Number(staticSag.toFixed(4)),
  });

  const wheels: [
    EcctrlSolvedWheelSpec,
    EcctrlSolvedWheelSpec,
    EcctrlSolvedWheelSpec,
    EcctrlSolvedWheelSpec,
  ] = [
    makeWheel("FL", +halfTrack, zF, true),
    makeWheel("FR", -halfTrack, zF, true),
    makeWheel("RL", +halfTrack, zR, false),
    makeWheel("RR", -halfTrack, zR, false),
  ];

  return {
    chassisMassKg: M,
    minChassisHullY: Number((groundYAtFullBottomOut + 0.02).toFixed(4)),
    engineTorqueCurveData: KOLMO_ENGINE_TORQUE_CURVE,
    wheels,
    breakawayPanelUserData: { ecctrl: { excludeVehicleRay: true } },
  };
}
