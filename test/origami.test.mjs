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

test("Rapier WASM: locked hinges exhibit zero wobble under hard driving and open outward when unlatched", async () => {
  const { default: RAPIER } = await import("@dimforge/rapier3d-compat");
  await RAPIER.init({});
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.numSolverIterations = 8;

  // Test pickup preset so drop-down tailgate (-X) + outward doors + hood are all verified
  const bundle = compileOrigamiCar(CAR_PRESETS[1].gene);
  const chassisSpec = bundle.bodies[0];
  const chassisRb = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 1, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(0.8, 0.2, 2.0).setMass(chassisSpec.massKg), chassisRb);

  const panelRecords = [];
  for (const pSpec of bundle.bodies.slice(1)) {
    const rb = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(
        pSpec.localPosition[0],
        1 + pSpec.localPosition[1],
        pSpec.localPosition[2],
      ),
    );
    const colShape = pSpec.colliders[0].shape;
    assert.equal(colShape.type, "convexHull");
    const colDesc = RAPIER.ColliderDesc.convexHull(colShape.vertices)
      .setMass(pSpec.massKg)
      .setCollisionGroups((0x0002 << 16) | 0x0001);
    world.createCollider(colDesc, rb);

    const anchorA = {
      x: pSpec.joint.anchorParent[0],
      y: pSpec.joint.anchorParent[1],
      z: pSpec.joint.anchorParent[2],
    };
    const anchorB = {
      x: pSpec.joint.anchorChild[0],
      y: pSpec.joint.anchorChild[1],
      z: pSpec.joint.anchorChild[2],
    };
    const idRot = { x: 0, y: 0, z: 0, w: 1 };
    const fixedJoint = world.createImpulseJoint(
      RAPIER.JointData.fixed(anchorA, idRot, anchorB, idRot),
      chassisRb,
      rb,
      true,
    );
    fixedJoint.setContactsEnabled(false);
    panelRecords.push({ pSpec, rb, joint: fixedJoint, anchorA, anchorB });
  }

  // Apply aggressive acceleration + lateral turn + yaw impulses across 90 frames while hinges are locked
  for (let step = 0; step < 90; step++) {
    chassisRb.applyImpulse({ x: 180, y: 170, z: 420 }, true);
    chassisRb.applyTorqueImpulse({ x: 15, y: 95, z: -20 }, true);
    world.step();
  }

  const cRot = chassisRb.rotation();
  const cQuat = new THREE.Quaternion(cRot.x, cRot.y, cRot.z, cRot.w);
  for (const rec of panelRecords) {
    const pRot = rec.rb.rotation();
    const pQuat = new THREE.Quaternion(pRot.x, pRot.y, pRot.z, pRot.w);
    const angleErr = 2 * Math.acos(Math.min(1, Math.abs(cQuat.dot(pQuat))));
    assert.ok(
      angleErr < 0.002,
      `Locked panel ${rec.pSpec.nodeName} wobbled by ${angleErr.toFixed(5)} rad`,
    );
  }

  // Unlock revolute hinges and verify anatomically outward/upward opening directions
  chassisRb.setLinvel({ x: 0, y: 0, z: 0 }, true);
  chassisRb.setAngvel({ x: 0, y: 0, z: 0 }, true);
  chassisRb.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
  chassisRb.setBodyType(RAPIER.RigidBodyType.Fixed, true);

  for (const rec of panelRecords) {
    const jSpec = rec.pSpec.joint;
    if (jSpec.kind !== "revolute") continue;
    rec.rb.setTranslation(
      {
        x: chassisRb.translation().x + rec.pSpec.localPosition[0],
        y: chassisRb.translation().y + rec.pSpec.localPosition[1],
        z: chassisRb.translation().z + rec.pSpec.localPosition[2],
      },
      true,
    );
    rec.rb.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    rec.rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
    rec.rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
    world.removeImpulseJoint(rec.joint, true);

    const rev = world.createImpulseJoint(
      RAPIER.JointData.revolute(rec.anchorA, rec.anchorB, {
        x: jSpec.axis[0],
        y: jSpec.axis[1],
        z: jSpec.axis[2],
      }),
      chassisRb,
      rec.rb,
      true,
    );
    rev.setContactsEnabled(false);
    rev.setLimits(jSpec.limits[0], jSpec.limits[1]);
    const target =
      Math.abs(jSpec.limits[0]) > Math.abs(jSpec.limits[1])
        ? jSpec.limits[0] * 0.9
        : jSpec.limits[1] * 0.9;
    rev.configureMotorModel(RAPIER.MotorModel.AccelerationBased);
    rev.configureMotorPosition(target, 620, 62);
    rec.joint = rev;
  }

  for (let step = 0; step < 60; step++) world.step();

  for (const rec of panelRecords) {
    const r = rec.rb.rotation();
    const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    if (rec.pSpec.nodeName === "hood") {
      const tip = new THREE.Vector3(0, 0, 0.8).applyQuaternion(q);
      assert.ok(tip.y > 0.35, `Hood nose should lift upward (+Y), got y=${tip.y}`);
    } else if (rec.pSpec.nodeName === "door_fl") {
      const rearEdge = new THREE.Vector3(0, 0, -0.8).applyQuaternion(q);
      assert.ok(rearEdge.x > 0.4, `Left door (+X) must swing outward toward +X, got x=${rearEdge.x}`);
    } else if (rec.pSpec.nodeName === "door_fr") {
      const rearEdge = new THREE.Vector3(0, 0, -0.8).applyQuaternion(q);
      assert.ok(rearEdge.x < -0.4, `Right door (-X) must swing outward toward -X, got x=${rearEdge.x}`);
    } else if (rec.pSpec.nodeName === "rear_gate") {
      const topEdge = new THREE.Vector3(0, 0.4, 0).applyQuaternion(q);
      assert.ok(topEdge.z < -0.25, `Pickup tailgate must drop rearward toward -Z, got z=${topEdge.z}`);
    }
  }

  bundle.dispose();
  world.free();
});
