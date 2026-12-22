import * as THREE from "three";
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { useFrame } from "@react-three/fiber";
import {
  ConvexHullCollider,
  CuboidCollider,
  CylinderCollider,
  RigidBody,
  interactionGroups,
  useRapier,
  type ContactForcePayload,
  type RapierRigidBody,
} from "@react-three/rapier";
import type RAPIER from "@dimforge/rapier3d-compat";
import {
  EcctrlVehicle,
  ShapeCastWheel,
  type EcctrlVehicleHandle,
  type VehicleInput,
} from "@pinkaphant/ecctrl/vehicle";
import type { OrigamiRigidBodySpec, OrigamiVehicleBundle, Vec3 } from "../cad/index.ts";
import { compileOrigamiCar } from "../cars/index.ts";

export interface OrigamiVehicleTelemetrySnapshot {
  readonly vehicleId: string;
  readonly speedKmh: number;
  readonly engineRpm: number;
  readonly gear: number;
  readonly groundedWheels: number;
  readonly doorsOpen: boolean;
  readonly intactPanels: number;
  readonly detachedPanels: number;
}

export interface OrigamiCarRigHandle {
  readonly vehicle: EcctrlVehicleHandle | null;
  readonly bundle: OrigamiVehicleBundle;
  readonly doorsOpen: boolean;
  toggleOpenables: () => void;
  repairPanels: () => void;
  respawn: (position?: Vec3, yawRad?: number) => void;
  setControlInput: (input: VehicleInput) => void;
}

export interface OrigamiCarRigProps {
  readonly vehicleId: string;
  readonly gene: number;
  readonly foldProgress?: number;
  readonly position?: Vec3;
  readonly rotationY?: number;
  readonly active?: boolean;
  readonly paused?: boolean;
  readonly debugWheels?: boolean;
  readonly doorsOpen?: boolean;
  readonly repairNonce?: number;
  readonly onAccessSensorChange?: (vehicleId: string, label: string, canEnter: boolean) => void;
  readonly onTelemetry?: (telemetry: OrigamiVehicleTelemetrySnapshot) => void;
}

/**
 * Attached panels belong to collision group 1 and filter against group 0 only:
 * - Default world colliders (terrain, roads, ramps, crates, character, other cars) are in all groups (0..15),
 *   so attached panels collide normally with the entire environment.
 * - Sibling attached panels on the vehicle are only in group 1, so adjacent 0mm sheet-metal seams
 *   never rub, buzz, or self-unlatch against one another.
 */
const ATTACHED_PANEL_COLLISION_GROUPS = interactionGroups([1], [0]);
const DETACHED_PANEL_COLLISION_GROUPS = interactionGroups([0, 1], [0, 1]);

type PanelHingeMode = "locked" | "opening" | "open_locked" | "closing" | "unlatched" | "broken";

function alignChildBodyToChassisPose(
  chassisBody: RapierRigidBody,
  childBody: RapierRigidBody,
  localPos: Vec3,
  localQuat: THREE.Quaternion,
): void {
  const cPos = chassisBody.translation();
  const cRot = chassisBody.rotation();
  const cLin = chassisBody.linvel();
  const cAng = chassisBody.angvel();

  const cQuat = new THREE.Quaternion(cRot.x, cRot.y, cRot.z, cRot.w);
  const worldOffset = new THREE.Vector3(localPos[0], localPos[1], localPos[2]).applyQuaternion(cQuat);
  const worldQuat = cQuat.clone().multiply(localQuat);
  const angVelVec = new THREE.Vector3(cAng.x, cAng.y, cAng.z);
  const rotLinVel = angVelVec.clone().cross(worldOffset);

  childBody.setTranslation(
    { x: cPos.x + worldOffset.x, y: cPos.y + worldOffset.y, z: cPos.z + worldOffset.z },
    true,
  );
  childBody.setRotation(
    { x: worldQuat.x, y: worldQuat.y, z: worldQuat.z, w: worldQuat.w },
    true,
  );
  childBody.setLinvel(
    { x: cLin.x + rotLinVel.x, y: cLin.y + rotLinVel.y, z: cLin.z + rotLinVel.z },
    true,
  );
  childBody.setAngvel({ x: cAng.x, y: cAng.y, z: cAng.z }, true);
}

interface BreakawayPanelProps {
  readonly spec: OrigamiRigidBodySpec;
  readonly vehicleRef: React.RefObject<EcctrlVehicleHandle | null>;
  readonly spawnPos: Vec3;
  readonly spawnQuat: THREE.Quaternion;
  readonly doorsOpen: boolean;
  readonly paused: boolean;
  readonly onBreak: (nodeName: string) => void;
}

function BreakawayPanelBody({
  spec,
  vehicleRef,
  spawnPos,
  spawnQuat,
  doorsOpen,
  paused,
  onBreak,
}: BreakawayPanelProps) {
  const { rapier, world } = useRapier();
  const panelBodyRef = useRef<RapierRigidBody | null>(null);
  const jointRef = useRef<RAPIER.ImpulseJoint | null>(null);
  const modeRef = useRef<PanelHingeMode>("locked");
  const [isBroken, setIsBroken] = useState(false);

  const closedLocalQuat = useMemo(
    () =>
      new THREE.Quaternion(
        spec.localQuaternion[0],
        spec.localQuaternion[1],
        spec.localQuaternion[2],
        spec.localQuaternion[3],
      ),
    [spec.localQuaternion],
  );

  const axisUnit = useMemo(() => {
    const a = spec.joint?.axis ?? [1, 0, 0];
    return new THREE.Vector3(a[0], a[1], a[2]).normalize();
  }, [spec.joint?.axis]);

  const openTargetAngle = useMemo(() => {
    const lim = spec.joint?.limits;
    if (!lim) return 0;
    return Math.abs(lim[0]) > Math.abs(lim[1]) ? lim[0] * 0.9 : lim[1] * 0.9;
  }, [spec.joint?.limits]);

  // Compute initial spawn transform from LIVE chassis pose if available so frame-0 error is 0.000m
  const initialTransform = useMemo(() => {
    const liveChassis = vehicleRef.current?.body ?? null;
    const basePos = liveChassis
      ? ([liveChassis.translation().x, liveChassis.translation().y, liveChassis.translation().z] as Vec3)
      : spawnPos;
    const baseQuat = liveChassis
      ? new THREE.Quaternion(
          liveChassis.rotation().x,
          liveChassis.rotation().y,
          liveChassis.rotation().z,
          liveChassis.rotation().w,
        )
      : spawnQuat;

    const localOffset = new THREE.Vector3(
      spec.localPosition[0],
      spec.localPosition[1],
      spec.localPosition[2],
    ).applyQuaternion(baseQuat);
    const worldPos: Vec3 = [
      basePos[0] + localOffset.x,
      basePos[1] + localOffset.y,
      basePos[2] + localOffset.z,
    ];
    const worldQ = baseQuat.clone().multiply(closedLocalQuat);
    return {
      position: worldPos,
      quaternion: [worldQ.x, worldQ.y, worldQ.z, worldQ.w] as [number, number, number, number],
    };
  }, [closedLocalQuat, spawnPos, spawnQuat, spec.localPosition, vehicleRef]);

  const visualClone = useMemo(() => {
    const cloned = spec.object.clone(true);
    cloned.position.set(0, 0, 0);
    cloned.quaternion.identity();
    return cloned;
  }, [spec.object]);

  const removeActiveJoint = useCallback(() => {
    const active = jointRef.current;
    jointRef.current = null;
    if (active) {
      try {
        if (active.isValid()) {
          world.removeImpulseJoint(active, true);
        }
      } catch {
        // Ignore if world was already disposed
      }
    }
  }, [world]);

  const mountLockedFixedJoint = useCallback(
    (chassisBody: RapierRigidBody, childBody: RapierRigidBody) => {
      const jSpec = spec.joint;
      if (!jSpec) return;
      removeActiveJoint();
      alignChildBodyToChassisPose(chassisBody, childBody, spec.localPosition, closedLocalQuat);

      const anchorA = { x: jSpec.anchorParent[0], y: jSpec.anchorParent[1], z: jSpec.anchorParent[2] };
      const anchorB = { x: jSpec.anchorChild[0], y: jSpec.anchorChild[1], z: jSpec.anchorChild[2] };
      const frameA = {
        x: closedLocalQuat.x,
        y: closedLocalQuat.y,
        z: closedLocalQuat.z,
        w: closedLocalQuat.w,
      };
      const idRot = { x: 0, y: 0, z: 0, w: 1 };

      const jointData = rapier.JointData.fixed(anchorA, frameA, anchorB, idRot);
      const joint = world.createImpulseJoint(jointData, chassisBody, childBody, true);
      joint.setContactsEnabled(false);
      jointRef.current = joint;
      modeRef.current = "locked";
    },
    [closedLocalQuat, rapier, removeActiveJoint, spec.joint, spec.localPosition, world],
  );

  const ensureRevoluteJoint = useCallback(
    (chassisBody: RapierRigidBody, childBody: RapierRigidBody): RAPIER.RevoluteImpulseJoint | null => {
      const jSpec = spec.joint;
      if (!jSpec || jSpec.kind !== "revolute") return null;

      if (
        jointRef.current &&
        jointRef.current.isValid() &&
        jointRef.current instanceof rapier.RevoluteImpulseJoint
      ) {
        return jointRef.current;
      }

      removeActiveJoint();
      const anchorA = { x: jSpec.anchorParent[0], y: jSpec.anchorParent[1], z: jSpec.anchorParent[2] };
      const anchorB = { x: jSpec.anchorChild[0], y: jSpec.anchorChild[1], z: jSpec.anchorChild[2] };
      const jointData = rapier.JointData.revolute(anchorA, anchorB, {
        x: axisUnit.x,
        y: axisUnit.y,
        z: axisUnit.z,
      });
      const joint = world.createImpulseJoint(jointData, chassisBody, childBody, true);
      joint.setContactsEnabled(false);
      if (joint instanceof rapier.RevoluteImpulseJoint) {
        joint.configureMotorModel(rapier.MotorModel.AccelerationBased);
        jointRef.current = joint;
        return joint;
      }
      jointRef.current = joint;
      return null;
    },
    [axisUnit, rapier, removeActiveJoint, spec.joint, world],
  );

  const detachJoint = useCallback(() => {
    if (modeRef.current === "broken") return;
    modeRef.current = "broken";
    removeActiveJoint();
    setIsBroken(true);
    onBreak(spec.nodeName);
  }, [onBreak, removeActiveJoint, spec.nodeName]);

  // Mount initial locked joint (or open revolute joint if spawned with doorsOpen=true)
  useEffect(() => {
    setIsBroken(false);
    const jSpec = spec.joint;
    const chassisBody = vehicleRef.current?.body ?? null;
    const childBody = panelBodyRef.current;
    if (!jSpec || !chassisBody || !childBody) return;

    if (jSpec.kind === "revolute" && doorsOpen) {
      alignChildBodyToChassisPose(chassisBody, childBody, spec.localPosition, closedLocalQuat);
      const rev = ensureRevoluteJoint(chassisBody, childBody);
      if (rev) {
        const limits = jSpec.limits ?? [0, 0];
        rev.setLimits(limits[0], limits[1]);
        rev.configureMotorPosition(
          openTargetAngle,
          jSpec.drive?.stiffness ?? 620,
          jSpec.drive?.damping ?? 62,
        );
        modeRef.current = "opening";
      }
    } else {
      // Hard-lock all 6 DOFs when closed so hinges have zero wobble during driving
      mountLockedFixedJoint(chassisBody, childBody);
    }

    return () => {
      removeActiveJoint();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    closedLocalQuat,
    ensureRevoluteJoint,
    mountLockedFixedJoint,
    openTargetAngle,
    removeActiveJoint,
    spec.joint,
    spec.localPosition,
    vehicleRef,
  ]);

  // Transition between locked-closed and revolute-open when `doorsOpen` toggles
  useEffect(() => {
    const jSpec = spec.joint;
    if (!jSpec || jSpec.kind !== "revolute" || modeRef.current === "broken") return;
    const chassisBody = vehicleRef.current?.body ?? null;
    const childBody = panelBodyRef.current;
    if (!chassisBody || !childBody) return;

    const limits = jSpec.limits ?? [0, 0];
    const stiff = jSpec.drive?.stiffness ?? 620;
    const damp = jSpec.drive?.damping ?? 62;

    if (doorsOpen) {
      const rev = ensureRevoluteJoint(chassisBody, childBody);
      if (rev) {
        rev.setLimits(limits[0], limits[1]);
        rev.configureMotorPosition(openTargetAngle, stiff, damp);
        modeRef.current = "opening";
        childBody.wakeUp();
        chassisBody.wakeUp();
      }
    } else if (modeRef.current !== "locked") {
      const rev = ensureRevoluteJoint(chassisBody, childBody);
      if (rev) {
        rev.setLimits(limits[0], limits[1]);
        rev.configureMotorPosition(0, stiff * 1.15, damp * 1.1);
        modeRef.current = "closing";
        childBody.wakeUp();
        chassisBody.wakeUp();
      }
    }
  }, [doorsOpen, ensureRevoluteJoint, openTargetAngle, spec.joint, vehicleRef]);

  // Latch hinges shut on arrival at 0 rad, and lock open prop-rod/check-strap detent on arrival at openTargetAngle
  const tmpChassisQ = useMemo(() => new THREE.Quaternion(), []);
  const tmpChildQ = useMemo(() => new THREE.Quaternion(), []);
  const tmpRelQ = useMemo(() => new THREE.Quaternion(), []);

  useFrame(() => {
    if (paused) return;
    const mode = modeRef.current;
    if (mode !== "opening" && mode !== "closing") return;

    const chassisBody = vehicleRef.current?.body ?? null;
    const childBody = panelBodyRef.current;
    if (!chassisBody || !childBody) return;

    const cRot = chassisBody.rotation();
    const pRot = childBody.rotation();
    tmpChassisQ.set(cRot.x, cRot.y, cRot.z, cRot.w).multiply(closedLocalQuat);
    tmpChildQ.set(pRot.x, pRot.y, pRot.z, pRot.w);
    tmpRelQ.copy(tmpChassisQ).invert().multiply(tmpChildQ);
    if (tmpRelQ.w < 0) {
      tmpRelQ.set(-tmpRelQ.x, -tmpRelQ.y, -tmpRelQ.z, -tmpRelQ.w);
    }

    const sinHalf =
      tmpRelQ.x * axisUnit.x + tmpRelQ.y * axisUnit.y + tmpRelQ.z * axisUnit.z;
    const currAngle = 2 * Math.atan2(sinHalf, tmpRelQ.w);

    if (mode === "opening" && Math.abs(currAngle - openTargetAngle) < 0.025) {
      const joint = jointRef.current;
      if (joint && joint.isValid() && joint instanceof rapier.RevoluteImpulseJoint) {
        // Lock open prop-rod / door-check detent so open panels hold steady without flapping
        joint.setLimits(openTargetAngle - 0.004, openTargetAngle + 0.004);
        joint.configureMotorPosition(openTargetAngle, 0, 0);
        modeRef.current = "open_locked";
      }
    } else if (mode === "closing" && Math.abs(currAngle) < 0.03) {
      // Striker latch engages: snap flush and swap back to 6-DOF FixedImpulseJoint
      mountLockedFixedJoint(chassisBody, childBody);
    }
  });

  const handleContactForce = useCallback(
    (payload: ContactForcePayload) => {
      if (paused || modeRef.current === "broken" || !spec.joint) return;
      const impulseNs = payload.totalForceMagnitude * Math.max(world.timestep, 1 / 120);
      if (impulseNs >= spec.joint.breakImpulseNs) {
        detachJoint();
      } else if (
        spec.joint.kind === "revolute" &&
        spec.joint.latchImpulseNs !== undefined &&
        impulseNs >= spec.joint.latchImpulseNs &&
        modeRef.current === "locked"
      ) {
        // High-energy crash popped the striker latch: unlock revolute hinge with pure friction damping
        const chassisBody = vehicleRef.current?.body ?? null;
        const childBody = panelBodyRef.current;
        if (chassisBody && childBody) {
          const rev = ensureRevoluteJoint(chassisBody, childBody);
          if (rev) {
            const limits = spec.joint.limits ?? [0, 0];
            rev.setLimits(limits[0], limits[1]);
            rev.configureMotorPosition(0, 0, 2.5);
            modeRef.current = "unlatched";
          }
        }
      }
    },
    [detachJoint, ensureRevoluteJoint, paused, spec.joint, vehicleRef, world],
  );

  const hullCollider = spec.colliders[0];

  return (
    <RigidBody
      ref={panelBodyRef}
      name={spec.nodeName}
      type="dynamic"
      colliders={false}
      position={initialTransform.position}
      quaternion={initialTransform.quaternion}
      linearDamping={0.12}
      angularDamping={0.25}
      userData={{ ecctrl: { excludeVehicleRay: true } }}
    >
      <primitive object={visualClone} />
      {hullCollider && hullCollider.shape.type === "convexHull" && (
        <ConvexHullCollider
          args={[hullCollider.shape.vertices]}
          mass={spec.massKg}
          friction={hullCollider.friction}
          restitution={hullCollider.restitution}
          collisionGroups={
            isBroken ? DETACHED_PANEL_COLLISION_GROUPS : ATTACHED_PANEL_COLLISION_GROUPS
          }
          onContactForce={handleContactForce}
        />
      )}
    </RigidBody>
  );
}

export const OrigamiCarRig = forwardRef<OrigamiCarRigHandle, OrigamiCarRigProps>(
  function OrigamiCarRig(
    {
      vehicleId,
      gene,
      foldProgress = 1,
      position = [0, 0.45, 0],
      rotationY = 0,
      active = false,
      paused = false,
      debugWheels = false,
      doorsOpen: externalDoorsOpen,
      repairNonce = 0,
      onAccessSensorChange,
      onTelemetry,
    },
    ref,
  ) {
    const { world } = useRapier();
    const vehicleRef = useRef<EcctrlVehicleHandle | null>(null);
    const [internalDoorsOpen, setInternalDoorsOpen] = useState(false);
    const [panelEpoch, setPanelEpoch] = useState(0);
    const [detachedSet, setDetachedSet] = useState<ReadonlySet<string>>(() => new Set());
    const [chassisMounted, setChassisMounted] = useState(false);
    const telemetryTick = useRef(0);

    const doorsOpen = externalDoorsOpen ?? internalDoorsOpen;
    const isFoldedPhysics = foldProgress >= 0.98;

    const bundle = useMemo(
      () => compileOrigamiCar(gene, { foldProgress, label: `OrigamiCar_${vehicleId}` }),
      [foldProgress, gene, vehicleId],
    );

    useEffect(() => {
      return () => bundle.dispose();
    }, [bundle]);

    const spawnQuat = useMemo(
      () => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotationY),
      [rotationY],
    );

    const spawnEuler = useMemo(
      () => [0, rotationY, 0] as [number, number, number],
      [rotationY],
    );

    // Build chassis visual subtree without static Wheel_* export nodes (ShapeCastWheel animates live wheels)
    const chassisVisual = useMemo(() => {
      const root = new THREE.Group();
      root.name = "ChassisVisualLive";
      const chassisObj = bundle.bodies[0]?.object;
      if (chassisObj) {
        for (const child of chassisObj.children) {
          if (child.name.startsWith("Wheel_")) continue;
          root.add(child.clone(true));
        }
      }
      // When unfolding in CAD preview mode (foldProgress < 0.98), display unfolded panels directly on chassis
      if (!isFoldedPhysics) {
        for (let i = 1; i < bundle.bodies.length; i++) {
          const panel = bundle.bodies[i]!;
          root.add(panel.object.clone(true));
        }
      }
      return root;
    }, [bundle, isFoldedPhysics]);

    const wheelVisuals = useMemo(
      () => bundle.wheels.map((w) => w.visual.clone(true)),
      [bundle],
    );

    const chassisBodySpec = bundle.bodies[0]!;
    const articulatedSpecs = useMemo(
      () => bundle.bodies.slice(1),
      [bundle],
    );

    // Detect when EcctrlVehicle's RapierRigidBody is ready so child breakaway joints attach deterministically
    useEffect(() => {
      setDetachedSet(new Set());
      setChassisMounted(Boolean(vehicleRef.current?.body));
    }, [bundle, panelEpoch, repairNonce]);

    const handlePanelBreak = useCallback((nodeName: string) => {
      setDetachedSet((prev) => {
        if (prev.has(nodeName)) return prev;
        const next = new Set(prev);
        next.add(nodeName);
        return next;
      });
    }, []);

    const repairPanels = useCallback(() => {
      setDetachedSet(new Set());
      setInternalDoorsOpen(false);
      setPanelEpoch((e) => e + 1);
    }, []);

    const respawn = useCallback(
      (nextPos: Vec3 = position, yawRad: number = rotationY) => {
        const body = vehicleRef.current?.body;
        if (!body) return;
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
        body.setTranslation({ x: nextPos[0], y: nextPos[1], z: nextPos[2] }, true);
        body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
        body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        vehicleRef.current?.resetMovement();
        repairPanels();
      },
      [position, repairPanels, rotationY],
    );

    const toggleOpenables = useCallback(() => {
      setInternalDoorsOpen((prev) => !prev);
    }, []);

    const setControlInput = useCallback((input: VehicleInput) => {
      vehicleRef.current?.setMovement(input);
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        get vehicle() {
          return vehicleRef.current;
        },
        bundle,
        doorsOpen,
        toggleOpenables,
        repairPanels,
        respawn,
        setControlInput,
      }),
      [bundle, doorsOpen, repairPanels, respawn, setControlInput, toggleOpenables],
    );

    useEffect(() => {
      if (!active) {
        vehicleRef.current?.resetMovement();
      }
    }, [active]);

    useFrame((_, delta) => {
      const handle = vehicleRef.current;
      const body = handle?.body ?? null;
      if (!body) return;
      if (!chassisMounted) setChassisMounted(true);

      telemetryTick.current += delta;
      if (onTelemetry && handle && telemetryTick.current >= 0.05) {
        telemetryTick.current = 0;
        let grounded = 0;
        handle.wheelsInfo.forEach((w) => {
          if (w.current.rayHit) grounded++;
        });
        const speedMps = handle.currLinVel.length();
        const totalPanels = articulatedSpecs.length;
        const detached = detachedSet.size;
        onTelemetry({
          vehicleId,
          speedKmh: Math.round(speedMps * 3.6),
          engineRpm: Math.round(handle.engineRPM),
          gear: handle.gearIndex + 1,
          groundedWheels: grounded,
          doorsOpen,
          intactPanels: Math.max(0, totalPanels - detached),
          detachedPanels: detached,
        });
      }
    });

    return (
      <>
        <EcctrlVehicle
          ref={vehicleRef}
          name={`Vehicle_${vehicleId}`}
          position={[position[0], position[1], position[2]]}
          rotation={spawnEuler}
          carConfig={bundle.carConfig}
          enable={!paused}
          canSleep
          linearDamping={0.08}
          angularDamping={0.18}
        >
          <primitive object={chassisVisual} />

          {/* Compound hollow-cabin & hollow-bed chassis colliders */}
          {chassisBodySpec.colliders.map((col) => {
            if (col.shape.type === "box") {
              return (
                <CuboidCollider
                  key={col.name}
                  args={[
                    col.shape.size[0] * 0.5,
                    col.shape.size[1] * 0.5,
                    col.shape.size[2] * 0.5,
                  ]}
                  position={[col.localPosition[0], col.localPosition[1], col.localPosition[2]]}
                  quaternion={[
                    col.localQuaternion[0],
                    col.localQuaternion[1],
                    col.localQuaternion[2],
                    col.localQuaternion[3],
                  ]}
                  mass={chassisBodySpec.massKg}
                  friction={col.friction}
                  restitution={col.restitution}
                />
              );
            }
            if (col.shape.type === "convexHull") {
              return (
                <ConvexHullCollider
                  key={col.name}
                  args={[col.shape.vertices]}
                  position={[col.localPosition[0], col.localPosition[1], col.localPosition[2]]}
                  quaternion={[
                    col.localQuaternion[0],
                    col.localQuaternion[1],
                    col.localQuaternion[2],
                    col.localQuaternion[3],
                  ]}
                  density={0}
                  friction={col.friction}
                  restitution={col.restitution}
                />
              );
            }
            return null;
          })}

          {/* 4 Exact Static-Equilibrium ShapeCastWheels */}
          {bundle.wheels.map((w, idx) => (
            <ShapeCastWheel
              key={w.nodeName}
              name={w.nodeName}
              enable={!paused}
              debug={debugWheels}
              debuggerArrowScale={0.014}
              groundDetection="shapeCast"
              position={[w.position[0], w.position[1], w.position[2]]}
              rayShapeR={w.radius}
              rayShapeH={w.width * 0.5}
              rayLength={w.travel}
              wheelModelRadius={w.radius}
              wheelModelDensity={200}
              springK={w.springK}
              dampingC={w.dampingC}
              steerWheel={w.steer}
              driveWheel={w.drive}
              brakeWheel={w.brake}
              driveTorqueWeight={w.driveTorqueWeight}
              maxBrakeTorque={w.maxBrakeTorque}
              tireGripFactor={w.tireGripFactor}
            >
              <primitive object={wheelVisuals[idx]!} />
            </ShapeCastWheel>
          ))}

          {/* Interactive Ecctrl character enter/exit proximity sensor */}
          <CylinderCollider
            sensor
            args={[0.95, 2.1]}
            position={[0, 0.95, 0]}
            mass={0}
            onIntersectionEnter={(e) => {
              if (e.colliderObject?.name === "character-capsule-collider") {
                onAccessSensorChange?.(vehicleId, `${bundle.archetype} (${bundle.geneHex})`, true);
              }
            }}
            onIntersectionExit={(e) => {
              if (e.colliderObject?.name === "character-capsule-collider") {
                onAccessSensorChange?.(vehicleId, `${bundle.archetype} (${bundle.geneHex})`, false);
              }
            }}
          />
        </EcctrlVehicle>

        {/* 6 Articulated KHR_physics_rigid_bodies breakaway panels */}
        {isFoldedPhysics &&
          chassisMounted &&
          articulatedSpecs.map((panelSpec) => (
            <BreakawayPanelBody
              key={`${vehicleId}_${panelSpec.nodeName}_${gene}_${panelEpoch}_${repairNonce}`}
              spec={panelSpec}
              vehicleRef={vehicleRef}
              spawnPos={position}
              spawnQuat={spawnQuat}
              doorsOpen={doorsOpen}
              paused={paused}
              onBreak={handlePanelBreak}
            />
          ))}
      </>
    );
  },
);
