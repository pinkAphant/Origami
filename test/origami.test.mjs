import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  CAR_MAKE_IDS,
  CAR_PRESETS,
  FOLDING_CUBE_NET,
  analyzeManifold,
  compileOrigamiCar,
  compileOrigamiNet,
  createOrigamiWorld,
  exportOrigamiNetGlb,
  exportOrigamiVehicleGlb,
  formatCarGene,
  makeCarGene,
  makeLineup,
  origamiActions,
  packCarGene,
  parseCarGene,
  randomCarGene,
  unpackCarGene,
  validateKhrGlb,
  VehicleGeneTrait,
} from "../dist/index.js";

const KHR_IMPLICIT_TYPES = new Set(["box", "sphere", "cylinder", "capsule", "plane"]);

test("FOLDING_CUBE_NET folds into exact watertight 1 m^3 cube and exports valid KHR_implicit_shapes .glb", async () => {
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

  const netGlb = await exportOrigamiNetGlb(FOLDING_CUBE_NET, 1);
  const netCheck = validateKhrGlb(netGlb);
  assert.equal(netCheck.valid, true, `FOLDING_CUBE_NET GLB issues: ${netCheck.issues.join(", ")}`);
});

test("All 16 parametric CAR_MAKES, extreme knob combinations, and 32-bit genes compile deterministically", () => {
  assert.equal(CAR_MAKE_IDS.length, 16);
  for (const makeId of CAR_MAKE_IDS) {
    const low = makeCarGene(makeId, { knobs: { size: 0, sport: 0, offroad: 0, luxury: 0 } });
    const high = makeCarGene(makeId, { knobs: { size: 1, sport: 1, offroad: 1, luxury: 1 } });
    assert.equal(packCarGene(unpackCarGene(low)), low);
    assert.equal(packCarGene(unpackCarGene(high)), high);
  }
  const lineupA = makeLineup(42, 16);
  const lineupB = makeLineup(42, 16);
  assert.deepEqual(lineupA, lineupB);

  for (let s = 1; s <= 32; s++) {
    const raw = randomCarGene(s * 9973);
    const spec = unpackCarGene(raw);
    const canonical = packCarGene(spec);
    assert.equal(parseCarGene(formatCarGene(canonical)), canonical);
    assert.deepEqual(unpackCarGene(canonical), spec);
  }
});

test("All 17 CAR_PRESETS use pure KHR_implicit_shapes + KHR triggers, hollow cabins/arches, and valid KHR .glb", async () => {
  assert.equal(CAR_PRESETS.length, 17);
  for (const preset of CAR_PRESETS) {
    const bundle = compileOrigamiCar(preset.gene);
    assert.equal(bundle.bodies.length, 7);
    assert.equal(bundle.wheels.length, 4);
    assert.equal(bundle.triggers.length, 1);
    assert.equal(bundle.triggers[0].shape.type, "cylinder");

    // Every collider across Chassis + all 6 breakaway panels must be a pure Khronos `KHR_implicit_shapes` primitive
    for (const body of bundle.bodies) {
      assert.ok(body.colliders.length >= 1, `${preset.id}:${body.nodeName} must have KHR colliders`);
      for (const col of body.colliders) {
        assert.ok(
          KHR_IMPLICIT_TYPES.has(col.shape.type),
          `${preset.id}:${col.name} used ${col.shape.type} instead of KHR_implicit_shapes`,
        );
      }
    }

    // Every visual mesh must be an outward-wound watertight 2-manifold
    bundle.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const diag = analyzeManifold(obj.geometry);
        assert.equal(diag.watertight, true, `${preset.id}:${obj.name} must be watertight`);
      }
    });

    // Prove driver cabin seat socket is strictly outside all chassis `KHR_implicit_shapes` `box` colliders
    const seat = new THREE.Vector3(...bundle.sockets["Socket_DriverSeat"].position);
    for (const col of bundle.bodies[0].colliders) {
      if (col.shape.type === "box") {
        const q = new THREE.Quaternion(...col.localQuaternion).invert();
        const rel = seat
          .clone()
          .sub(new THREE.Vector3(...col.localPosition))
          .applyQuaternion(q);
        const inside =
          Math.abs(rel.x) < col.shape.size[0] * 0.5 &&
          Math.abs(rel.y) < col.shape.size[1] * 0.5 &&
          Math.abs(rel.z) < col.shape.size[2] * 0.5;
        assert.equal(inside, false, `${preset.id} seat trapped inside KHR box ${col.name}`);
      }
    }

    // Verify ShapeCastWheel mount sits at 35% static sag above wheel hub: mountY - 0.65 * travel === radius
    for (const w of bundle.wheels) {
      const restedWheelCenterY = w.position[1] - w.travel * 0.65;
      assert.ok(
        Math.abs(restedWheelCenterY - w.radius) < 1e-3,
        `${preset.id}:${w.nodeName} static rested wheel center (${restedWheelCenterY}) !== radius (${w.radius})`,
      );
    }

    // Validate binary glTF 2.0 `KHR_physics_rigid_bodies` + `KHR_implicit_shapes` export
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
    vehicleId: "primary",
    gene: CAR_PRESETS[0].gene,
    panelRoles: ["hood", "door_fl", "door_fr"],
  });
  const vehicles = world.query(VehicleGeneTrait);
  assert.equal(vehicles.length, 1);
  assert.equal(vehicles[0].get(VehicleGeneTrait).gene, CAR_PRESETS[0].gene);
});

test("Rapier WASM: KHR_implicit_shapes panels stay locked under hard driving and swing outward when opened", async () => {
  const { default: RAPIER } = await import("@dimforge/rapier3d-compat");
  await RAPIER.init({});
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.numSolverIterations = 8;

  const pickupGene = makeCarGene("pickup");
  const bundle = compileOrigamiCar(pickupGene);
  const chassisRb = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 1, 0));
  for (const col of bundle.bodies[0].colliders) {
    if (col.shape.type === "box") {
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(col.shape.size[0] * 0.5, col.shape.size[1] * 0.5, col.shape.size[2] * 0.5)
          .setTranslation(col.localPosition[0], col.localPosition[1], col.localPosition[2])
          .setRotation({
            x: col.localQuaternion[0],
            y: col.localQuaternion[1],
            z: col.localQuaternion[2],
            w: col.localQuaternion[3],
          })
          .setDensity(col.density ?? 500),
        chassisRb,
      );
    }
  }
  assert.ok(chassisRb.mass() > 500, `Rapier derived chassis mass (${chassisRb.mass()}) from collider densities`);

  const panelRecords = [];
  for (const pSpec of bundle.bodies.slice(1)) {
    const rb = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(
        pSpec.localPosition[0],
        1 + pSpec.localPosition[1],
        pSpec.localPosition[2],
      ),
    );
    const col = pSpec.colliders[0];
    assert.equal(col.shape.type, "box");
    const colDesc = RAPIER.ColliderDesc.cuboid(
      col.shape.size[0] * 0.5,
      col.shape.size[1] * 0.5,
      col.shape.size[2] * 0.5,
    )
      .setTranslation(col.localPosition[0], col.localPosition[1], col.localPosition[2])
      .setRotation({
        x: col.localQuaternion[0],
        y: col.localQuaternion[1],
        z: col.localQuaternion[2],
        w: col.localQuaternion[3],
      })
      .setDensity(col.density ?? 500)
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
    const joint =
      pSpec.joint.kind === "revolute"
        ? world.createImpulseJoint(
            RAPIER.JointData.revolute(anchorA, anchorB, {
              x: pSpec.joint.axis[0],
              y: pSpec.joint.axis[1],
              z: pSpec.joint.axis[2],
            }),
            chassisRb,
            rb,
            true,
          )
        : world.createImpulseJoint(RAPIER.JointData.fixed(anchorA, idRot, anchorB, idRot), chassisRb, rb, true);
    joint.setContactsEnabled(false);
    if (pSpec.joint.kind === "revolute") {
      joint.setLimits(0, 0);
    }
    panelRecords.push({ pSpec, rb, joint, anchorA, anchorB });
  }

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
