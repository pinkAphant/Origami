/**
 * All 16 parametric car makes (`Kei Car`, `Hot Hatch`, `Family Sedan`, `Sport Sedan`, `Coupe`,
 * `Muscle Car`, `Supercar`, `Drift Coupe`, `Rally Car`, `Pickup`, `Crew Cab`, `Kei Truck`,
 * `Trophy Truck`, `Rock Crawler`, `SUV`, `Minivan`), each parameterized by 4 `[0, 1]` knobs:
 * `size`, `sport`, `offroad`, and `luxury` (`0.5` = neutral base make).
 */
import {
  defineCarPreset,
  packCarGene,
  unpackCarGene,
  type CarPreset,
  type KolmogorovCarSpec,
} from "./gene.ts";

export type MakeKnob = "size" | "sport" | "offroad" | "luxury";
export type MakeKnobs = Readonly<Record<MakeKnob, number>>;

export type MakeNumericField =
  | "lengthM"
  | "widthM"
  | "cabinHeightM"
  | "noseRakeDeg"
  | "wheelRadiusM"
  | "rideLiftM";

export type KnobSpan = Partial<Record<MakeNumericField, number>>;

export interface CarMake {
  readonly id: string;
  readonly label: string;
  readonly blurb: string;
  readonly base: KolmogorovCarSpec;
  readonly spans: Partial<Record<MakeKnob, KnobSpan>>;
}

export const NEUTRAL_KNOBS: MakeKnobs = Object.freeze({
  size: 0.5,
  sport: 0.5,
  offroad: 0.5,
  luxury: 0.5,
});

const FIELD_BOUNDS: Record<MakeNumericField, readonly [number, number]> = {
  lengthM: [3.2, 5.68],
  widthM: [1.48, 2.23],
  cabinHeightM: [0.38, 0.83],
  noseRakeDeg: [6, 27],
  wheelRadiusM: [0.28, 0.49],
  rideLiftM: [0.0, 0.18],
};

function clamp01(v: number | undefined): number {
  if (v === undefined || !Number.isFinite(v)) return 0.5;
  return Math.min(1, Math.max(0, v));
}

export const CAR_MAKES_LIST: readonly CarMake[] = [
  {
    id: "kei-car",
    label: "Kei Car",
    blurb: "Compact city hatch with tall upright cabin.",
    base: {
      archetype: "hatchback",
      lengthM: 3.44,
      widthM: 1.48,
      cabinHeightM: 0.62,
      noseRakeDeg: 12,
      wheelRadiusM: 0.28,
      rideLiftM: 0.0,
      drivetrain: "fwd",
      paintIndex: 4,
      spoiler: false,
      fenderFlares: false,
      roofRack: false,
    },
    spans: {
      size: { lengthM: 0.32, cabinHeightM: 0.09 },
      sport: { noseRakeDeg: 6, cabinHeightM: -0.06, widthM: 0.05 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.06 },
      luxury: { lengthM: 0.16, widthM: 0.05 },
    },
  },
  {
    id: "hot-hatch",
    label: "Hot Hatch",
    blurb: "Short wheelbase, wide track, front-drive hatchback.",
    base: {
      archetype: "hatchback",
      lengthM: 4.0,
      widthM: 1.78,
      cabinHeightM: 0.5,
      noseRakeDeg: 15,
      wheelRadiusM: 0.31,
      rideLiftM: 0.0,
      drivetrain: "fwd",
      paintIndex: 1,
      spoiler: true,
      fenderFlares: false,
      roofRack: false,
    },
    spans: {
      size: { lengthM: 0.32, widthM: 0.08 },
      sport: { widthM: 0.1, cabinHeightM: -0.06, noseRakeDeg: 6 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.06 },
      luxury: { lengthM: 0.16 },
    },
  },
  {
    id: "family-sedan",
    label: "Family Sedan",
    blurb: "Four-door three-box sedan with balanced proportions.",
    base: {
      archetype: "sedan",
      lengthM: 4.8,
      widthM: 1.83,
      cabinHeightM: 0.5,
      noseRakeDeg: 12,
      wheelRadiusM: 0.34,
      rideLiftM: 0.0,
      drivetrain: "fwd",
      paintIndex: 0,
      spoiler: false,
      fenderFlares: false,
      roofRack: false,
    },
    spans: {
      size: { lengthM: 0.48, widthM: 0.1 },
      sport: { cabinHeightM: -0.06, noseRakeDeg: 6, widthM: 0.06 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.06 },
      luxury: { lengthM: 0.24, widthM: 0.06 },
    },
  },
  {
    id: "sport-sedan",
    label: "Sport Sedan",
    blurb: "Rear-drive performance saloon with flared track.",
    base: {
      archetype: "sedan",
      lengthM: 4.72,
      widthM: 1.88,
      cabinHeightM: 0.47,
      noseRakeDeg: 15,
      wheelRadiusM: 0.34,
      rideLiftM: 0.0,
      drivetrain: "rwd",
      paintIndex: 2,
      spoiler: true,
      fenderFlares: true,
      roofRack: false,
    },
    spans: {
      size: { lengthM: 0.4, widthM: 0.08 },
      sport: { widthM: 0.1, cabinHeightM: -0.06, noseRakeDeg: 6 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.06 },
      luxury: { lengthM: 0.2 },
    },
  },
  {
    id: "coupe",
    label: "Coupe",
    blurb: "Two-door long-hood coupe with raked backlight.",
    base: {
      archetype: "coupe",
      lengthM: 4.48,
      widthM: 1.83,
      cabinHeightM: 0.44,
      noseRakeDeg: 15,
      wheelRadiusM: 0.34,
      rideLiftM: 0.0,
      drivetrain: "rwd",
      paintIndex: 10,
      spoiler: false,
      fenderFlares: false,
      roofRack: false,
    },
    spans: {
      size: { lengthM: 0.4, widthM: 0.08 },
      sport: { cabinHeightM: -0.06, noseRakeDeg: 6, widthM: 0.08 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.06 },
      luxury: { lengthM: 0.18 },
    },
  },
  {
    id: "muscle",
    label: "Muscle Car",
    blurb: "Long hood, wide rear haunches, rear-wheel drive.",
    base: {
      archetype: "coupe",
      lengthM: 4.96,
      widthM: 1.93,
      cabinHeightM: 0.44,
      noseRakeDeg: 9,
      wheelRadiusM: 0.34,
      rideLiftM: 0.0,
      drivetrain: "rwd",
      paintIndex: 6,
      spoiler: true,
      fenderFlares: true,
      roofRack: false,
    },
    spans: {
      size: { lengthM: 0.4, widthM: 0.08 },
      sport: { widthM: 0.1, cabinHeightM: -0.06 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.06 },
      luxury: { lengthM: 0.16 },
    },
  },
  {
    id: "supercar",
    label: "Supercar",
    blurb: "Low wedge fastback with steep windshield rake.",
    base: {
      archetype: "fastback",
      lengthM: 4.56,
      widthM: 1.98,
      cabinHeightM: 0.38,
      noseRakeDeg: 24,
      wheelRadiusM: 0.34,
      rideLiftM: 0.0,
      drivetrain: "awd",
      paintIndex: 13,
      spoiler: true,
      fenderFlares: true,
      roofRack: false,
    },
    spans: {
      size: { lengthM: 0.32, widthM: 0.08 },
      sport: { noseRakeDeg: 6, widthM: 0.1 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.06 },
      luxury: { lengthM: 0.16 },
    },
  },
  {
    id: "drift",
    label: "Drift Coupe",
    blurb: "Lightweight rear-drive fastback with wide steering lock.",
    base: {
      archetype: "fastback",
      lengthM: 4.4,
      widthM: 1.88,
      cabinHeightM: 0.41,
      noseRakeDeg: 18,
      wheelRadiusM: 0.31,
      rideLiftM: 0.0,
      drivetrain: "rwd",
      paintIndex: 11,
      spoiler: true,
      fenderFlares: true,
      roofRack: false,
    },
    spans: {
      size: { lengthM: 0.32, widthM: 0.08 },
      sport: { widthM: 0.1, noseRakeDeg: 6 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.06 },
      luxury: { lengthM: 0.16 },
    },
  },
  {
    id: "rally",
    label: "Rally Car",
    blurb: "All-wheel-drive gravel homologation hatchback.",
    base: {
      archetype: "hatchback",
      lengthM: 4.08,
      widthM: 1.88,
      cabinHeightM: 0.5,
      noseRakeDeg: 18,
      wheelRadiusM: 0.34,
      rideLiftM: 0.06,
      drivetrain: "awd",
      paintIndex: 5,
      spoiler: true,
      fenderFlares: true,
      roofRack: false,
    },
    spans: {
      size: { lengthM: 0.32, widthM: 0.08 },
      sport: { widthM: 0.1, noseRakeDeg: 6 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.06 },
      luxury: { lengthM: 0.16 },
    },
  },
  {
    id: "pickup",
    label: "Pickup",
    blurb: "Standard cab pickup with open cargo bed and drop tailgate.",
    base: {
      archetype: "pickup",
      lengthM: 4.64,
      widthM: 1.83,
      cabinHeightM: 0.56,
      noseRakeDeg: 9,
      wheelRadiusM: 0.37,
      rideLiftM: 0.06,
      drivetrain: "rwd",
      paintIndex: 1,
      spoiler: false,
      fenderFlares: false,
      roofRack: false,
    },
    spans: {
      size: { lengthM: 0.72, widthM: 0.15 },
      sport: { rideLiftM: -0.06, noseRakeDeg: 6 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.09 },
      luxury: { lengthM: 0.24, widthM: 0.08 },
    },
  },
  {
    id: "crew-cab",
    label: "Crew Cab",
    blurb: "Full-length AWD utility pickup with roof crossbars.",
    base: {
      archetype: "utility",
      lengthM: 5.36,
      widthM: 1.98,
      cabinHeightM: 0.59,
      noseRakeDeg: 9,
      wheelRadiusM: 0.4,
      rideLiftM: 0.12,
      drivetrain: "awd",
      paintIndex: 10,
      spoiler: false,
      fenderFlares: true,
      roofRack: true,
    },
    spans: {
      size: { lengthM: 0.64, widthM: 0.15 },
      sport: { rideLiftM: -0.06, widthM: 0.08 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.09 },
      luxury: { lengthM: 0.24 },
    },
  },
  {
    id: "kei-truck",
    label: "Kei Truck",
    blurb: "Cab-over micro pickup with drop-side cargo bed.",
    base: {
      archetype: "pickup",
      lengthM: 3.44,
      widthM: 1.48,
      cabinHeightM: 0.62,
      noseRakeDeg: 18,
      wheelRadiusM: 0.28,
      rideLiftM: 0.06,
      drivetrain: "awd",
      paintIndex: 4,
      spoiler: false,
      fenderFlares: false,
      roofRack: false,
    },
    spans: {
      size: { lengthM: 0.32, widthM: 0.08 },
      sport: { rideLiftM: -0.06 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.06 },
      luxury: { cabinHeightM: 0.06 },
    },
  },
  {
    id: "trophy-truck",
    label: "Trophy Truck",
    blurb: "Long-travel desert race pickup with wide flared fenders.",
    base: {
      archetype: "utility",
      lengthM: 4.88,
      widthM: 2.13,
      cabinHeightM: 0.53,
      noseRakeDeg: 12,
      wheelRadiusM: 0.43,
      rideLiftM: 0.18,
      drivetrain: "awd",
      paintIndex: 6,
      spoiler: false,
      fenderFlares: true,
      roofRack: true,
    },
    spans: {
      size: { lengthM: 0.48, widthM: 0.1 },
      sport: { noseRakeDeg: 6, widthM: 0.08 },
      offroad: { wheelRadiusM: 0.09, rideLiftM: 0.06 },
      luxury: { cabinHeightM: 0.06 },
    },
  },
  {
    id: "crawler",
    label: "Rock Crawler",
    blurb: "High-clearance 4x4 rig on 0.46 m off-road tires.",
    base: {
      archetype: "utility",
      lengthM: 4.24,
      widthM: 1.98,
      cabinHeightM: 0.56,
      noseRakeDeg: 9,
      wheelRadiusM: 0.46,
      rideLiftM: 0.18,
      drivetrain: "awd",
      paintIndex: 9,
      spoiler: false,
      fenderFlares: true,
      roofRack: true,
    },
    spans: {
      size: { lengthM: 0.48, widthM: 0.1 },
      sport: { noseRakeDeg: 6 },
      offroad: { wheelRadiusM: 0.06, rideLiftM: 0.06 },
      luxury: { lengthM: 0.24 },
    },
  },
  {
    id: "suv",
    label: "SUV",
    blurb: "Full-size AWD sport-utility wagon with roof crossbars.",
    base: {
      archetype: "wagon",
      lengthM: 4.88,
      widthM: 1.93,
      cabinHeightM: 0.62,
      noseRakeDeg: 12,
      wheelRadiusM: 0.4,
      rideLiftM: 0.12,
      drivetrain: "awd",
      paintIndex: 8,
      spoiler: false,
      fenderFlares: true,
      roofRack: true,
    },
    spans: {
      size: { lengthM: 0.64, widthM: 0.12, cabinHeightM: 0.09 },
      sport: { rideLiftM: -0.06, cabinHeightM: -0.06 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.09 },
      luxury: { lengthM: 0.24, widthM: 0.08 },
    },
  },
  {
    id: "minivan",
    label: "Minivan",
    blurb: "One-box people mover with flat floor and full liftgate.",
    base: {
      archetype: "van",
      lengthM: 4.96,
      widthM: 1.93,
      cabinHeightM: 0.71,
      noseRakeDeg: 18,
      wheelRadiusM: 0.34,
      rideLiftM: 0.0,
      drivetrain: "fwd",
      paintIndex: 0,
      spoiler: false,
      fenderFlares: false,
      roofRack: true,
    },
    spans: {
      size: { lengthM: 0.56, widthM: 0.1, cabinHeightM: 0.09 },
      sport: { cabinHeightM: -0.06, noseRakeDeg: 6 },
      offroad: { rideLiftM: 0.12, wheelRadiusM: 0.06 },
      luxury: { lengthM: 0.24 },
    },
  },
];

export const CAR_MAKES: Readonly<Record<string, CarMake>> = Object.freeze(
  Object.fromEntries(CAR_MAKES_LIST.map((m) => [m.id, m])),
);

export const CAR_MAKE_IDS: readonly string[] = Object.freeze(CAR_MAKES_LIST.map((m) => m.id));

export interface MakeCarOptions {
  readonly knobs?: Partial<MakeKnobs>;
  readonly paintIndex?: number;
}

/** Resolves one of the 16 car makes + 4 `[0..1]` knobs (`size`, `sport`, `offroad`, `luxury`) into a canonical `KolmogorovCarSpec`. */
export function makeCarSpec(makeId: string, options: MakeCarOptions = {}): KolmogorovCarSpec {
  const make = CAR_MAKES[makeId];
  if (!make) {
    throw new Error(`Unknown car make "${makeId}". Known makes: ${CAR_MAKE_IDS.join(", ")}`);
  }
  const knobs: MakeKnobs = {
    size: clamp01(options.knobs?.size),
    sport: clamp01(options.knobs?.sport),
    offroad: clamp01(options.knobs?.offroad),
    luxury: clamp01(options.knobs?.luxury),
  };

  const next: Record<string, unknown> = { ...make.base };
  for (const field of Object.keys(FIELD_BOUNDS) as MakeNumericField[]) {
    let val = make.base[field];
    for (const knob of ["size", "sport", "offroad", "luxury"] as const) {
      const span = make.spans[knob]?.[field];
      if (span !== undefined) {
        val += span * (knobs[knob] - 0.5);
      }
    }
    const [lo, hi] = FIELD_BOUNDS[field];
    next[field] = Math.min(hi, Math.max(lo, val));
  }

  if (knobs.sport > 0.72) next.spoiler = true;
  if (knobs.offroad > 0.68) {
    next.fenderFlares = true;
    next.drivetrain = "awd";
  }
  if (knobs.luxury > 0.72 && (make.base.archetype === "wagon" || make.base.archetype === "van")) {
    next.roofRack = true;
  }
  if (options.paintIndex !== undefined) {
    next.paintIndex = ((Math.round(options.paintIndex) % 16) + 16) % 16;
  }

  return unpackCarGene(packCarGene(next as unknown as KolmogorovCarSpec));
}

export function makeCarGene(makeId: string, options: MakeCarOptions = {}): number {
  return packCarGene(makeCarSpec(makeId, options));
}

export interface LineupEntry {
  readonly makeId: string;
  readonly label: string;
  readonly knobs: MakeKnobs;
  readonly gene: number;
  readonly spec: KolmogorovCarSpec;
}

/** Deterministic seeded lineup across all 16 makes. */
export function makeLineup(seed: number, count = 16): LineupEntry[] {
  let state = (seed >>> 0) || 0x9e3779b9;
  const nextUnit = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0xffffffff;
  };
  const out: LineupEntry[] = [];
  for (let i = 0; i < count; i++) {
    const make = CAR_MAKES_LIST[i % CAR_MAKES_LIST.length]!;
    const knobs: MakeKnobs = {
      size: Number(nextUnit().toFixed(2)),
      sport: Number(nextUnit().toFixed(2)),
      offroad: Number(nextUnit().toFixed(2)),
      luxury: Number(nextUnit().toFixed(2)),
    };
    const paintIndex = Math.floor(nextUnit() * 15);
    const spec = makeCarSpec(make.id, { knobs, paintIndex });
    out.push({
      makeId: make.id,
      label: make.label,
      knobs,
      gene: packCarGene(spec),
      spec,
    });
  }
  return out;
}

/** All 16 car makes + Harlequin CAD inspector as canonical 32-bit presets. */
export const CAR_PRESETS: readonly CarPreset[] = [
  ...CAR_MAKES_LIST.map((m) => defineCarPreset(m.id, m.label, m.blurb, m.base)),
  defineCarPreset("harlequin-cad", "Harlequin CAD Rig", "Color-coded KHR panel & implicit-shape inspector.", {
    ...CAR_MAKES["rally"]!.base,
    paintIndex: 15,
  }),
];
