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
  { id: "stainless-silver", label: "Brushed Silver", primaryHex: 0xcbd5e1, accentHex: 0x334155, trimHex: 0x0f172a, rimHex: 0xe2e8f0 },
  { id: "motorsport-crimson", label: "Motorsport Red", primaryHex: 0xdc2626, accentHex: 0xf8fafc, trimHex: 0x18181b, rimHex: 0xf8fafc },
  { id: "alpine-cobalt", label: "Alpine Cobalt", primaryHex: 0x2563eb, accentHex: 0x38bdf8, trimHex: 0x0f172a, rimHex: 0xe2e8f0 },
  { id: "slate-indigo", label: "Slate Indigo", primaryHex: 0x4f46e5, accentHex: 0x94a3b8, trimHex: 0x1e1b4b, rimHex: 0xc7d2fe },
  { id: "ceramic-ivory", label: "Ceramic White", primaryHex: 0xf8fafc, accentHex: 0x64748b, trimHex: 0x1e293b, rimHex: 0x94a3b8 },
  { id: "signal-yellow", label: "Rally Yellow", primaryHex: 0xeab308, accentHex: 0x1e293b, trimHex: 0x09090b, rimHex: 0xf8fafc },
  { id: "desert-copper", label: "Trophy Orange", primaryHex: 0xea580c, accentHex: 0xfbbf24, trimHex: 0x1c1917, rimHex: 0xfde68a },
  { id: "deep-aubergine", label: "Midnight Plum", primaryHex: 0x581c87, accentHex: 0xc084fc, trimHex: 0x09090b, rimHex: 0xe9d5ff },
  { id: "british-green", label: "Racing Green", primaryHex: 0x065f46, accentHex: 0xd1fae5, trimHex: 0x064e3b, rimHex: 0xe2e8f0 },
  { id: "sand-ochre", label: "Rock Olive", primaryHex: 0x4d5d53, accentHex: 0x292524, trimHex: 0x1c1917, rimHex: 0xd6d3d1 },
  { id: "graphite-obsidian", label: "Obsidian Black", primaryHex: 0x1f2937, accentHex: 0x475569, trimHex: 0x09090b, rimHex: 0xcbd5e1 },
  { id: "glacier-cyan", label: "Drift Cyan", primaryHex: 0x0284c7, accentHex: 0x0f172a, trimHex: 0x0f172a, rimHex: 0xf0f9ff },
  { id: "champagne-bronze", label: "Champagne Bronze", primaryHex: 0xa16207, accentHex: 0xfef3c7, trimHex: 0x1c1917, rimHex: 0xfde68a },
  { id: "coral-magenta", label: "Supercar Rose", primaryHex: 0xe11d48, accentHex: 0x18181b, trimHex: 0x09090b, rimHex: 0xfce7f3 },
  { id: "nordic-teal", label: "Nordic Teal", primaryHex: 0x0f766e, accentHex: 0x99f6e4, trimHex: 0x042f2e, rimHex: 0xccfbf1 },
  { id: "cad-harlequin", label: "CAD Panel Harlequin", primaryHex: 0x3b82f6, accentHex: 0xf59e0b, trimHex: 0x18181b, rimHex: 0xf8fafc, harlequin: true },
];

/**
 * Kolmogorov 32-bit Vehicle Gene (`0x00000000 .. 0xFFFFFFFF`):
 * - Bits  0..2  (3b): `archetype` (`0..7`)
 * - Bits  3..7  (5b): `lengthM` (`3.20 m .. 5.68 m`, step `0.08 m`)
 * - Bits  8..11 (4b): `widthM` (`1.48 m .. 2.23 m`, step `0.05 m`)
 * - Bits 12..15 (4b): `cabinHeightM` (`0.38 m .. 0.83 m`, step `0.03 m`)
 * - Bits 16..18 (3b): `noseRakeDeg` (`6 deg .. 27 deg`, step `3 deg`)
 * - Bits 19..21 (3b): `wheelRadiusM` (`0.28 m .. 0.49 m`, step `0.03 m`)
 * - Bits 22..23 (2b): `rideLiftM` (`0.00 m .. 0.18 m`, step `0.06 m`)
 * - Bits 24..25 (2b): `drivetrain` (`0=rwd, 1=fwd, 2=awd, 3=awd`)
 * - Bits 26..29 (4b): `paintIndex` (`0..15`)
 * - Bit  30     (1b): `spoiler` (`boolean`)
 * - Bit  31     (1b): `roofRack` (`boolean`)
 */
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

function clampInt(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

export function packCarGene(spec: KolmogorovCarSpec): number {
  const archIdx = Math.max(0, CAR_ARCHETYPES.indexOf(spec.archetype));
  const lenQ = clampInt((spec.lengthM - 3.2) / 0.08, 0, 31);
  const widQ = clampInt((spec.widthM - 1.48) / 0.05, 0, 15);
  const cabQ = clampInt((spec.cabinHeightM - 0.38) / 0.03, 0, 15);
  const rakeQ = clampInt((spec.noseRakeDeg - 6) / 3, 0, 7);
  const wheelQ = clampInt((spec.wheelRadiusM - 0.28) / 0.03, 0, 7);
  const liftQ = clampInt(spec.rideLiftM / 0.06, 0, 3);
  const driveQ = spec.drivetrain === "rwd" ? 0 : spec.drivetrain === "fwd" ? 1 : spec.fenderFlares ? 3 : 2;
  const paintQ = clampInt(spec.paintIndex, 0, 15);
  const spoilerBit = spec.spoiler ? 1 : 0;
  const rackBit = spec.roofRack ? 1 : 0;

  let word = 0;
  word |= archIdx & 0x7;
  word |= (lenQ & 0x1f) << 3;
  word |= (widQ & 0xf) << 8;
  word |= (cabQ & 0xf) << 12;
  word |= (rakeQ & 0x7) << 16;
  word |= (wheelQ & 0x7) << 19;
  word |= (liftQ & 0x3) << 22;
  word |= (driveQ & 0x3) << 24;
  word |= (paintQ & 0xf) << 26;
  word |= (spoilerBit & 0x1) << 30;
  word |= (rackBit & 0x1) << 31;
  return word >>> 0;
}

export function unpackCarGene(gene: number): KolmogorovCarSpec {
  const u = gene >>> 0;
  const archIdx = u & 0x7;
  const lenQ = (u >>> 3) & 0x1f;
  const widQ = (u >>> 8) & 0xf;
  const cabQ = (u >>> 12) & 0xf;
  const rakeQ = (u >>> 16) & 0x7;
  const wheelQ = (u >>> 19) & 0x7;
  const liftQ = (u >>> 22) & 0x3;
  const driveQ = (u >>> 24) & 0x3;
  const paintQ = (u >>> 26) & 0xf;
  const spoiler = ((u >>> 30) & 0x1) === 1;
  const roofRack = ((u >>> 31) & 0x1) === 1;

  const archetype = CAR_ARCHETYPES[archIdx] ?? "fastback";
  const drivetrain: DrivetrainId = driveQ === 0 ? "rwd" : driveQ === 1 ? "fwd" : "awd";
  const fenderFlares = driveQ === 3 || liftQ >= 2 || widQ >= 10;

  return {
    archetype,
    lengthM: Number((3.2 + lenQ * 0.08).toFixed(2)),
    widthM: Number((1.48 + widQ * 0.05).toFixed(2)),
    cabinHeightM: Number((0.38 + cabQ * 0.03).toFixed(2)),
    noseRakeDeg: 6 + rakeQ * 3,
    wheelRadiusM: Number((0.28 + wheelQ * 0.03).toFixed(2)),
    rideLiftM: Number((liftQ * 0.06).toFixed(2)),
    drivetrain,
    paintIndex: paintQ,
    spoiler,
    fenderFlares,
    roofRack,
  };
}

export function formatCarGene(gene: number): string {
  return `0x${(gene >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

export function parseCarGene(text: string): number | null {
  const clean = text.trim().replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{1,8}$/.test(clean)) return null;
  return Number.parseInt(clean, 16) >>> 0;
}

export function randomCarGene(seed: number): number {
  let x = (seed >>> 0) || 0x9e3779b9;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return x >>> 0;
}

export interface CarPreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly gene: number;
  readonly spec: KolmogorovCarSpec;
}

export function defineCarPreset(
  id: string,
  label: string,
  subtitle: string,
  spec: KolmogorovCarSpec,
): CarPreset {
  const gene = packCarGene(spec);
  return { id, label, subtitle, gene, spec: unpackCarGene(gene) };
}
