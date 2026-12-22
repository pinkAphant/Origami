export const CAR_ARCHETYPES = [
  "fastback",
  "coupe",
  "sedan",
  "hatchback",
  "wagon",
  "pickup",
  "van",
  "utility",
] as const;

export type CarArchetypeId = (typeof CAR_ARCHETYPES)[number];
export type DrivetrainId = "rwd" | "fwd" | "awd";

export interface PaintScheme {
  readonly id: string;
  readonly label: string;
  readonly primaryHex: number;
  readonly accentHex: number;
  readonly trimHex: number;
  readonly rimHex: number;
  readonly harlequin?: boolean;
}

export const PAINT_PALETTE: readonly PaintScheme[] = [
  { id: "brushed-steel", label: "Brushed Steel", primaryHex: 0xcbd5e1, accentHex: 0x334155, trimHex: 0x0f172a, rimHex: 0xe2e8f0 },
  { id: "signal-red", label: "Signal Red", primaryHex: 0xdc2626, accentHex: 0xe2e8f0, trimHex: 0x18181b, rimHex: 0xf8fafc },
  { id: "cobalt-blue", label: "Cobalt Blue", primaryHex: 0x2563eb, accentHex: 0x334155, trimHex: 0x0f172a, rimHex: 0xe2e8f0 },
  { id: "indigo-metallic", label: "Indigo Metallic", primaryHex: 0x4f46e5, accentHex: 0x312e81, trimHex: 0x1e1b4b, rimHex: 0xc7d2fe },
  { id: "alpine-white", label: "Alpine White", primaryHex: 0xf1f5f9, accentHex: 0x64748b, trimHex: 0x1e293b, rimHex: 0x94a3b8 },
  { id: "moss-green", label: "Olive Green", primaryHex: 0x65a30d, accentHex: 0x1e293b, trimHex: 0x09090b, rimHex: 0xd9f99d },
  { id: "burnt-orange", label: "Burnt Orange", primaryHex: 0xea580c, accentHex: 0x292524, trimHex: 0x1c1917, rimHex: 0xe7e5e4 },
  { id: "deep-violet", label: "Deep Violet", primaryHex: 0x6d28d9, accentHex: 0x334155, trimHex: 0x09090b, rimHex: 0xe2e8f0 },
  { id: "racing-green", label: "Racing Green", primaryHex: 0x047857, accentHex: 0x1e293b, trimHex: 0x064e3b, rimHex: 0xe2e8f0 },
  { id: "sand-ochre", label: "Sand Ochre", primaryHex: 0xd97706, accentHex: 0x44403c, trimHex: 0x1c1917, rimHex: 0xe7e5e4 },
  { id: "slate-teal", label: "Slate Teal", primaryHex: 0x0d9488, accentHex: 0x334155, trimHex: 0x134e4a, rimHex: 0xcbd5e1 },
  { id: "primer-grey", label: "Primer Grey", primaryHex: 0x475569, accentHex: 0x94a3b8, trimHex: 0x0f172a, rimHex: 0x64748b },
  { id: "burgundy", label: "Burgundy", primaryHex: 0x9f1239, accentHex: 0x334155, trimHex: 0x1f2937, rimHex: 0xe2e8f0 },
  { id: "ochre-yellow", label: "Ochre Yellow", primaryHex: 0xca8a04, accentHex: 0x18181b, trimHex: 0x09090b, rimHex: 0xe2e8f0 },
  { id: "oxide-red", label: "Oxide Red", primaryHex: 0xb91c1c, accentHex: 0x44403c, trimHex: 0x18181b, rimHex: 0xd6d3d1 },
  { id: "cad-harlequin", label: "CAD Panel Diagnostic", primaryHex: 0x3b82f6, accentHex: 0xef4444, trimHex: 0x18181b, rimHex: 0xe2e8f0, harlequin: true },
] as const;

export interface KolmogorovCarSpec {
  readonly archetype: CarArchetypeId;
  readonly lengthM: number;
  readonly widthM: number;
  readonly cabinHeightM: number;
  readonly noseRakeDeg: number;
  readonly wheelRadiusM: number;
  readonly rideLiftM: number;
  readonly drivetrain: DrivetrainId;
  readonly paintIndex: number;
  readonly spoiler: boolean;
  readonly fenderFlares: boolean;
  readonly roofRack: boolean;
}

const DRIVETRAINS: readonly DrivetrainId[] = ["rwd", "fwd", "awd", "awd"];

function quantize(val: number, min: number, max: number, steps: number): number {
  const norm = Math.max(0, Math.min(1, (val - min) / (max - min)));
  return Math.round(norm * (steps - 1));
}

function dequantize(q: number, min: number, max: number, steps: number): number {
  const clamped = Math.max(0, Math.min(steps - 1, q));
  return Number((min + (clamped / (steps - 1)) * (max - min)).toFixed(4));
}

/**
 * Packs a `KolmogorovCarSpec` into a single 32-bit unsigned integer (`0x00000000 .. 0xFFFFFFFF`).
 */
export function packCarGene(spec: KolmogorovCarSpec): number {
  const arch = Math.max(0, CAR_ARCHETYPES.indexOf(spec.archetype)) & 0x7;
  const lenQ = quantize(spec.lengthM, 3.3, 5.1, 16) & 0xf;
  const widQ = quantize(spec.widthM, 1.54, 2.08, 16) & 0xf;
  const cabQ = quantize(spec.cabinHeightM, 0.38, 0.78, 16) & 0xf;
  const rakeQ = quantize(spec.noseRakeDeg, 6, 27, 8) & 0x7;
  const wheelQ = quantize(spec.wheelRadiusM, 0.28, 0.44, 8) & 0x7;
  const liftQ = quantize(spec.rideLiftM, 0.0, 0.18, 4) & 0x3;
  const driveQ = spec.drivetrain === "fwd" ? 1 : spec.drivetrain === "awd" ? 2 : 0;
  const paintQ = ((spec.paintIndex % 16) + 16) % 16;

  let word = 0;
  word |= arch;
  word |= lenQ << 3;
  word |= widQ << 7;
  word |= cabQ << 11;
  word |= rakeQ << 15;
  word |= wheelQ << 18;
  word |= liftQ << 21;
  word |= driveQ << 23;
  word |= paintQ << 25;
  if (spec.spoiler) word |= 1 << 29;
  if (spec.fenderFlares) word |= 1 << 30;
  if (spec.roofRack) word |= 1 << 31;
  return word >>> 0;
}

/**
 * Unpacks any 32-bit unsigned Kolmogorov Car Gene into a deterministic `KolmogorovCarSpec`.
 */
export function unpackCarGene(gene: number): KolmogorovCarSpec {
  const g = gene >>> 0;
  const archetype = CAR_ARCHETYPES[g & 0x7]!;
  const lengthM = dequantize((g >>> 3) & 0xf, 3.3, 5.1, 16);
  const widthM = dequantize((g >>> 7) & 0xf, 1.54, 2.08, 16);
  const cabinHeightM = dequantize((g >>> 11) & 0xf, 0.38, 0.78, 16);
  const noseRakeDeg = dequantize((g >>> 15) & 0x7, 6, 27, 8);
  const wheelRadiusM = dequantize((g >>> 18) & 0x7, 0.28, 0.44, 8);
  const rideLiftM = dequantize((g >>> 21) & 0x3, 0.0, 0.18, 4);
  const drivetrain = DRIVETRAINS[(g >>> 23) & 0x3]!;
  const paintIndex = (g >>> 25) & 0xf;
  const spoiler = Boolean((g >>> 29) & 1);
  const fenderFlares = Boolean((g >>> 30) & 1);
  const roofRack = Boolean((g >>> 31) & 1);

  return {
    archetype,
    lengthM,
    widthM,
    cabinHeightM,
    noseRakeDeg,
    wheelRadiusM,
    rideLiftM,
    drivetrain,
    paintIndex,
    spoiler,
    fenderFlares,
    roofRack,
  };
}

export function formatCarGene(gene: number): string {
  return `0x${(gene >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

export function parseCarGene(text: string): number | null {
  const cleaned = text.trim().replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{1,8}$/.test(cleaned)) return null;
  return Number.parseInt(cleaned, 16) >>> 0;
}

/** Deterministic SplitMix32 gene generator. */
export function randomCarGene(seed: number): number {
  let z = (seed + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

export interface CarPreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly spec: KolmogorovCarSpec;
  readonly gene: number;
}

function definePreset(id: string, label: string, subtitle: string, spec: KolmogorovCarSpec): CarPreset {
  const gene = packCarGene(spec);
  return { id, label, subtitle, spec: unpackCarGene(gene), gene };
}

export const CAR_PRESETS: readonly CarPreset[] = [
  definePreset("fastback", "Fastback Coupe", "2-door folded wedge fastback", {
    archetype: "fastback",
    lengthM: 4.38,
    widthM: 1.9,
    cabinHeightM: 0.42,
    noseRakeDeg: 22,
    wheelRadiusM: 0.33,
    rideLiftM: 0.0,
    drivetrain: "rwd",
    paintIndex: 0,
    spoiler: true,
    fenderFlares: true,
    roofRack: false,
  }),
  definePreset("pickup", "Compact Pickup", "Cab-forward open-bed light truck", {
    archetype: "pickup",
    lengthM: 3.66,
    widthM: 1.62,
    cabinHeightM: 0.64,
    noseRakeDeg: 12,
    wheelRadiusM: 0.31,
    rideLiftM: 0.06,
    drivetrain: "awd",
    paintIndex: 4,
    spoiler: false,
    fenderFlares: false,
    roofRack: false,
  }),
  definePreset("sedan", "4-Door Sedan", "Three-box saloon", {
    archetype: "sedan",
    lengthM: 4.62,
    widthM: 1.82,
    cabinHeightM: 0.48,
    noseRakeDeg: 15,
    wheelRadiusM: 0.33,
    rideLiftM: 0.0,
    drivetrain: "rwd",
    paintIndex: 2,
    spoiler: false,
    fenderFlares: false,
    roofRack: false,
  }),
  definePreset("hatchback", "3-Door Hatchback", "Compact AWD hatchback", {
    archetype: "hatchback",
    lengthM: 3.98,
    widthM: 1.82,
    cabinHeightM: 0.52,
    noseRakeDeg: 18,
    wheelRadiusM: 0.33,
    rideLiftM: 0.06,
    drivetrain: "awd",
    paintIndex: 1,
    spoiler: true,
    fenderFlares: true,
    roofRack: false,
  }),
  definePreset("wagon", "5-Door Estate Wagon", "Long-roof touring wagon with roof rack", {
    archetype: "wagon",
    lengthM: 4.74,
    widthM: 1.84,
    cabinHeightM: 0.54,
    noseRakeDeg: 15,
    wheelRadiusM: 0.34,
    rideLiftM: 0.06,
    drivetrain: "awd",
    paintIndex: 8,
    spoiler: false,
    fenderFlares: false,
    roofRack: true,
  }),
  definePreset("coupe", "Notchback Coupe", "Long-hood 2-door coupe", {
    archetype: "coupe",
    lengthM: 4.5,
    widthM: 1.84,
    cabinHeightM: 0.44,
    noseRakeDeg: 16,
    wheelRadiusM: 0.33,
    rideLiftM: 0.0,
    drivetrain: "rwd",
    paintIndex: 11,
    spoiler: true,
    fenderFlares: true,
    roofRack: false,
  }),
  definePreset("van", "Panel Van", "One-box commercial van", {
    archetype: "van",
    lengthM: 4.74,
    widthM: 1.9,
    cabinHeightM: 0.74,
    noseRakeDeg: 20,
    wheelRadiusM: 0.35,
    rideLiftM: 0.06,
    drivetrain: "rwd",
    paintIndex: 10,
    spoiler: false,
    fenderFlares: false,
    roofRack: true,
  }),
  definePreset("utility", "Off-Road Utility", "High-clearance 4x4 utility", {
    archetype: "utility",
    lengthM: 4.26,
    widthM: 1.92,
    cabinHeightM: 0.58,
    noseRakeDeg: 14,
    wheelRadiusM: 0.4,
    rideLiftM: 0.12,
    drivetrain: "awd",
    paintIndex: 9,
    spoiler: false,
    fenderFlares: true,
    roofRack: true,
  }),
  definePreset("cad-diagnostic", "CAD Panel Diagnostic", "Color-coded KHR rigid-body panel layout", {
    archetype: "fastback",
    lengthM: 4.5,
    widthM: 1.86,
    cabinHeightM: 0.46,
    noseRakeDeg: 18,
    wheelRadiusM: 0.35,
    rideLiftM: 0.0,
    drivetrain: "rwd",
    paintIndex: 15,
    spoiler: true,
    fenderFlares: true,
    roofRack: false,
  }),
];
