import {
  createActions,
  createWorld,
  relation,
  trait,
  type Entity,
  type World,
} from "koota";

export const TransformTrait = trait({
  px: 0,
  py: 0,
  pz: 0,
  qx: 0,
  qy: 0,
  qz: 0,
  qw: 1,
});

export const VehicleGeneTrait = trait({
  vehicleId: "",
  gene: 0,
  foldProgress: 1,
});

export const VehicleTelemetryTrait = trait({
  speedKmh: 0,
  engineRpm: 0,
  gear: 1,
  groundedWheels: 0,
  boosting: false,
  doorsOpen: false,
  intactPanels: 6,
  detachedPanels: 0,
});

export const PanelJointStateTrait = trait({
  role: "",
  latched: true,
  detached: false,
  peakImpulseNs: 0,
});

export const DriverSessionTrait = trait({
  activeController: "character" as string,
  nearVehicleId: "" as string,
  nearVehicleLabel: "" as string,
});

export const PartOfVehicle = relation({ autoDestroy: "orphan" });

export interface SpawnVehicleParams {
  readonly vehicleId: string;
  readonly gene: number;
  readonly foldProgress?: number;
  readonly position?: readonly [number, number, number];
  readonly panelRoles?: readonly string[];
}

export const origamiActions = createActions((world: World) => ({
  spawnVehicle(params: SpawnVehicleParams): Entity {
    const pos = params.position ?? [0, 0, 0];
    const vehicle = world.spawn(
      TransformTrait({ px: pos[0], py: pos[1], pz: pos[2], qx: 0, qy: 0, qz: 0, qw: 1 }),
      VehicleGeneTrait({
        vehicleId: params.vehicleId,
        gene: params.gene >>> 0,
        foldProgress: params.foldProgress ?? 1,
      }),
      VehicleTelemetryTrait({
        intactPanels: params.panelRoles?.length ?? 6,
        detachedPanels: 0,
      }),
    );

    for (const role of params.panelRoles ?? []) {
      world.spawn(
        PanelJointStateTrait({ role, latched: true, detached: false, peakImpulseNs: 0 }),
        PartOfVehicle(vehicle),
      );
    }
    return vehicle;
  },

  updateVehicleTelemetry(
    vehicleId: string,
    patch: Partial<{
      speedKmh: number;
      engineRpm: number;
      gear: number;
      groundedWheels: number;
      boosting: boolean;
      doorsOpen: boolean;
      intactPanels: number;
      detachedPanels: number;
    }>,
  ): void {
    for (const entity of world.query(VehicleGeneTrait, VehicleTelemetryTrait)) {
      const vg = entity.get(VehicleGeneTrait);
      if (vg?.vehicleId === vehicleId) {
        const prev = entity.get(VehicleTelemetryTrait)!;
        entity.set(VehicleTelemetryTrait, { ...prev, ...patch });
      }
    }
  },

  setNearVehicle(vehicleId: string, label: string): void {
    if (!world.has(DriverSessionTrait)) {
      world.add(DriverSessionTrait({ activeController: "character", nearVehicleId: vehicleId, nearVehicleLabel: label }));
      return;
    }
    const cur = world.get(DriverSessionTrait)!;
    world.set(DriverSessionTrait, { ...cur, nearVehicleId: vehicleId, nearVehicleLabel: label });
  },

  setActiveController(controllerId: string): void {
    if (!world.has(DriverSessionTrait)) {
      world.add(DriverSessionTrait({ activeController: controllerId, nearVehicleId: "", nearVehicleLabel: "" }));
      return;
    }
    const cur = world.get(DriverSessionTrait)!;
    world.set(DriverSessionTrait, { ...cur, activeController: controllerId });
  },
}));

export function createOrigamiWorld(): World {
  const world = createWorld(DriverSessionTrait);
  return world;
}
