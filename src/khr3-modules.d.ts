declare module "@khr3/roads" {
  export type Point = readonly [x: number, y: number, z: number];
  export type Span = readonly [a: Point, b: Point];
  export type XZ = readonly [x: number, z: number];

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
    readonly length: number;
    readonly samples: readonly Section[];
    at(s: number): Section;
    closestPoint(x: number, z: number): Section;
    contains(x: number, z: number): boolean;
    distanceToEdge(x: number, z: number): number;
    intersects(polygon: readonly XZ[], setback?: number): boolean;
  }

  export function connectRoad(start: Span, end: Span, options?: RouteOptions): Road;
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

  export function makeTerrain(
    seed: number,
    options: Grid & { amplitude?: number; wavelength?: number },
  ): Heightfield;

  export function terrainMesh(m: Heightfield): {
    positions: Float32Array;
    faceNormals: Float32Array;
    indices: Uint32Array;
  };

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
}
