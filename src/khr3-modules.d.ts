declare module "@khr3/roads" {
  export type Point = readonly [x: number, y: number, z: number];
  export type Span = readonly [a: Point, b: Point];
  export type XZ = readonly [x: number, z: number];
  export type BarrierSide = "left" | "right";

  export interface RouteOptions {
    sampleHeight?: (x: number, z: number) => number;
    seed?: number;
    wander?: number;
    controlSpacing?: number;
    step?: number;
    minRadius?: number;
    maxGrade?: number;
    bank?: (t: number) => number;
    width?: (t: number) => number;
  }

  export interface Section {
    s: number;
    pos: Point;
    tangent: Point;
    left: Point;
    grade: number;
    bank: number;
    halfWidth: number;
    edges: Span;
  }

  export interface Road {
    readonly maxGrade?: number;
    readonly halfWidth?: number;
    readonly length: number;
    readonly samples: readonly Section[];
    at(s: number): Section;
    closestPoint(x: number, z: number): Section;
    contains(x: number, z: number): boolean;
    distanceToEdge(x: number, z: number): number;
    intersects(polygon: readonly XZ[], setback?: number): boolean;
  }

  export interface RoadWallHull {
    readonly side: BarrierSide;
    readonly s0: number;
    readonly s1: number;
    readonly vertices: Uint32Array;
    readonly points: Float32Array;
  }

  export interface RoadWallGeometry {
    readonly positions: Float32Array;
    readonly normals: Float32Array;
    readonly uvs: Float32Array;
    readonly indices: Uint32Array;
    readonly hulls: readonly RoadWallHull[];
  }

  export interface ExtrudeRoadWallOptions {
    readonly profile: readonly (readonly [number, number])[];
    readonly side?: BarrierSide | "both";
    readonly profileClosed?: boolean;
    readonly outward?: number;
    readonly step?: number;
    readonly uvScale?: number;
    readonly hulls?: boolean;
    readonly caps?: boolean;
  }

  export function connectRoad(start: Span, end: Span, options?: RouteOptions): Road;
  export function extrudeRoadWall(road: Road, options: ExtrudeRoadWallOptions): RoadWallGeometry;
}

declare module "@khr3/world" {
  export interface Grid {
    columns: number;
    rows: number;
    originX: number;
    originZ: number;
    spacing: number;
  }

  export interface Heightfield extends Grid {
    heights: Float32Array;
  }

  export interface RoadSectionLike {
    readonly pos: readonly [number, number, number];
    readonly tangent: readonly [number, number, number];
    readonly left: readonly [number, number, number];
    readonly halfWidth: number;
    readonly bank?: number;
  }

  export interface RoadLike {
    closestPoint(x: number, z: number): RoadSectionLike;
  }

  export interface RoadGradeOptions {
    shoulderWidth?: number;
    clearance?: number;
    maxEmbankmentSlope?: number;
    padCellDiagonal?: boolean;
  }

  export interface FootprintGradeOptions {
    shoulderWidth?: number;
    maxEmbankmentSlope?: number;
    apronMargin?: number;
  }

  export interface RiverMesh {
    readonly positions: Float32Array;
    readonly indices: Uint32Array;
    readonly uvs: Float32Array;
    readonly flow: Float32Array;
  }

  export interface RiverSection {
    readonly s: number;
    readonly pos: readonly [number, number, number];
    readonly tangent: readonly [number, number, number];
    readonly left: readonly [number, number, number];
    readonly halfWidth: number;
    readonly bedDepth: number;
  }

  export interface RiverWaterSample {
    readonly waterY: number;
    readonly bedY: number;
    readonly depth: number;
    readonly flow: readonly [number, number, number];
  }

  export interface River {
    readonly length: number;
    readonly samples: readonly RiverSection[];
    readonly mesh: RiverMesh;
    at(s: number): RiverSection;
    closestPoint(x: number, z: number): RoadSectionLike;
    waterAt(x: number, z: number): RiverWaterSample | null;
    submersionAt(x: number, y: number, z: number): number;
  }

  export interface RiverProfileOptions {
    step?: number;
    halfWidth?: number;
    bedDepth?: number;
  }

  export interface RiverCarveOptions {
    bankWidth?: number;
  }

  export function makeTerrain(
    seed: number,
    options: Grid & { amplitude?: number; wavelength?: number },
  ): Heightfield;

  export function terrainMesh(m: Heightfield): {
    positions: Float32Array;
    faceNormals: Float32Array;
    indices: Uint32Array;
  };

  export function sampleRapierHeightfield(m: Heightfield): Float32Array;

  export function gradeTerrainAlongRoad(
    m: Heightfield,
    road: RoadLike,
    options?: RoadGradeOptions,
  ): number;

  export function gradeTerrainUnderFootprint(
    m: Heightfield,
    footprint: readonly (readonly [number, number])[],
    padY: number,
    options?: FootprintGradeOptions,
  ): number;

  export function riverFromPoints(
    terrain: Heightfield,
    controlPoints: readonly (readonly [number, number] | readonly [number, number, number])[],
    options?: RiverProfileOptions,
  ): River;

  export function carveRiverBed(
    terrain: Heightfield,
    river: River,
    options?: RiverCarveOptions,
  ): number;
}

declare module "@khr3/c12" {
  export type Yaw = number;
  export type RenderPieceKind =
    | "FoundationSquare"
    | "FoundationTriangle"
    | "Floor"
    | "FloorTriangle"
    | "Wall"
    | "Doorway"
    | "WindowWall"
    | "HalfWall"
    | "QuarterWall"
    | "Stairs"
    | "Roof"
    | "RoofTriangle"
    | "RoofSlope"
    | "Street"
    | "DoorLeaf"
    | "WindowLeaf"
    | "RoofSideLeft"
    | "RoofSideRight"
    | "RoofPeak";

  export interface ExactVec3 {
    readonly x: unknown;
    readonly y: unknown;
    readonly z: unknown;
  }

  export interface PiecePose {
    readonly pos: ExactVec3;
    readonly yaw: Yaw;
  }

  export interface PlacedPiece {
    readonly id: string;
    readonly kind: RenderPieceKind;
    readonly pose: PiecePose;
  }

  export interface PlacedAperture {
    readonly id: string;
    readonly kind: "DoorLeaf" | "WindowLeaf";
    readonly framePieceId: string;
    readonly pose: PiecePose;
  }

  export interface Building {
    readonly id: string;
    readonly pose: PiecePose;
    readonly width: number;
    readonly depth: number;
    readonly stories: number;
    readonly pieces: PlacedPiece[];
    readonly apertures: PlacedAperture[];
  }

  export interface HouseBlueprintOptions {
    readonly stories?: number;
    readonly roof?: "flat" | "gable";
    readonly windows?: boolean;
    readonly partitionRooms?: boolean;
    readonly populateApertures?: boolean;
  }

  export interface PlacementIndex {
    readonly pieces: PlacedPiece[];
  }

  export type BlueprintResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly id: string; readonly reason: string };

  export interface InstanceBatch {
    readonly kind: RenderPieceKind;
    readonly count: number;
    readonly matrices: Float32Array;
  }

  export function latticePose(xSteps: number, zSteps: number, yaw?: Yaw, ySteps?: number): PiecePose;
  export function createPlacementIndex(): PlacementIndex;
  export function buildHouseBlueprint(
    id: string,
    pose: PiecePose,
    w: number,
    d: number,
    options?: HouseBlueprintOptions,
  ): Building;
  export function applyBlueprint(index: PlacementIndex, pieces: readonly PlacedPiece[]): BlueprintResult;
  export function resolveConditionalPieces(index: PlacementIndex): PlacedPiece[];
  export function structuralInstanceBatches(pieces: readonly PlacedPiece[]): InstanceBatch[];
  export function c12ToMeters(v: ExactVec3): [number, number, number];
  export function yawToFloat(yaw: number): number;
}
