import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  CAR_PRESETS,
  FOLDING_CUBE_NET,
  analyzeManifold,
  compileOrigamiCar,
  compileOrigamiNet,
  createOrigamiWorld,
  exportOrigamiVehicleGlb,
  formatCarGene,
  isPointInsideConvexSolid,
  origamiActions,
  packCarGene,
  parseCarGene,
  randomCarGene,
  unpackCarGene,
  validateKhrGlb,
  VehicleGeneTrait,
} from "../dist/index.js";

test("FOLDING_CUBE_NET folds from flat 2D cross into exact watertight 1 m^3 cube", () => {
  const flat = compileOrigamiNet(FOLDING_CUBE_NET, 0);
  const flatDiag = analyzeManifold(flat.weldedShell);
  assert.equal(flatDiag.watertight, false);
  assert.ok(flatDiag.boundaryEdgeCount > 0);
  for (const p of flat.panels) {
    assert.equal(analyzeManifold(p.geometry).watertight, true);
    p.geometry.dispose();
  }
  flat.weldedShell.dispose();

  const folded = compileOrigamiNet(FOLDING_CUBE_NET, 1);
  const diag = analyzeManifold(folded.weldedShell);
  assert.equal(diag.watertight, true);
  assert.equal(diag.vertexCount, 8);
  assert.equal(diag.triangleCount, 12);
  assert.equal(diag.boundaryEdgeCount, 0);
  assert.equal(diag.nonManifoldEdgeCount, 0);
  assert.equal(diag.eulerCharacteristic, 2);
  assert.ok(Math.abs(diag.signedVolume - 1.0) < 1e-4);
  for (const p of folded.panels) p.geometry.dispose();
  folded.weldedShell.dispose();
});

test("32-bit Kolmogorov Car Gene packs and unpacks deterministically", () => {
  for (const preset of CAR_PRESETS) {
    const unpacked = unpackCarGene(preset.gene);
    const repacked = packCarGene(unpacked);
    assert.equal(repacked, preset.gene);
    assert.equal(parseCarGene(formatCarGene(preset.gene)), preset.gene);
  }
  for (let s = 1; s <= 32; s++) {
    const raw = randomCarGene(s * 9973);
    const spec = unpackCarGene(raw);
    const canonical = packCarGene(spec);
    assert.deepEqual(unpackCarGene(canonical), spec);
    assert.equal(packCarGene(unpackCarGene(canonical)), canonical);
  }
});

test("All CAR_PRESETS compile watertight 2-manifolds, hollow cabins, exact ShapeCastWheel equilibrium, and valid KHR .glb", async () => {
  for (const preset of CAR_PRESETS) {
    const bundle = compileOrigamiCar(preset.gene);
    assert.equal(bundle.bodies.length, 7);
    assert.equal(bundle.wheels.length, 4);

    // Every mesh in the compiled vehicle must be an outward-wound watertight 2-manifold
    bundle.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const diag = analyzeManifold(obj.geometry);
        assert.equal(diag.watertight, true, `${preset.id}:${obj.name} must be watertight`);
      }
    });

    // Prove driver cabin seat socket is strictly hollow (not trapped inside any chassis collider hull)
    const seatPos = bundle.sockets["Socket_DriverSeat"].position;
    const chassisMeshes = new Map();
    bundle.bodies[0].object.traverse((obj) => {
      if (obj instanceof THREE.Mesh) chassisMeshes.set(obj.name, obj.geometry);
    });
    for (const col of bundle.bodies[0].colliders) {
      if (col.shape.type === "convexHull") {
        const geo = chassisMeshes.get(col.shape.meshNodeName);
        if (geo) {
          assert.equal(
            isPointInsideConvexSolid(geo, seatPos),
            false,
            `${preset.id} cabin seat must not be inside ${col.name}`,
          );
        }
      }
    }

    // Verify ShapeCastWheel static equilibrium: mountY - (travel - sag) === radius
    for (const w of bundle.wheels) {
      const omegaN = 2 * Math.PI * 2.15;
      const approxCornerMass = w.springK / (omegaN * omegaN);
      const sag = Math.min(w.travel * 0.7, (approxCornerMass * 9.81) / w.springK);
      const restedWheelCenterY = w.position[1] - (w.travel - sag);
      assert.ok(
        Math.abs(restedWheelCenterY - w.radius) < 1e-3,
        `${preset.id}:${w.nodeName} static rested wheel center (${restedWheelCenterY}) !== radius (${w.radius})`,
      );
    }

    // Validate binary glTF 2.0 KHR_physics_rigid_bodies export
    const glb = await exportOrigamiVehicleGlb(bundle);
    const validation = validateKhrGlb(glb);
    assert.equal(validation.valid, true, `${preset.id} KHR GLB issues: ${validation.issues.join(", ")}`);

    bundle.dispose();
  }
});

test("Koota ECS world spawns vehicle and panel entities cleanly", () => {
  const world = createOrigamiWorld();
  const actions = origamiActions(world);
  actions.spawnVehicle({
    vehicleId: "hero",
    gene: CAR_PRESETS[0].gene,
    panelRoles: ["hood", "door_fl", "door_fr"],
  });
  const vehicles = world.query(VehicleGeneTrait);
  assert.equal(vehicles.length, 1);
  assert.equal(vehicles[0].get(VehicleGeneTrait).gene, CAR_PRESETS[0].gene);
});
