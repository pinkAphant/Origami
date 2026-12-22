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
  const brokenRef = useRef(false);
  const unlatchedRef = useRef(false);

  const initialTransform = useMemo(() => {
    const localOffset = new THREE.Vector3(
      spec.localPosition[0],
      spec.localPosition[1],
      spec.localPosition[2],
    ).applyQuaternion(spawnQuat);
    const worldPos: Vec3 = [
      spawnPos[0] + localOffset.x,
      spawnPos[1] + localOffset.y,
      spawnPos[2] + localOffset.z,
    ];
    const localQ = new THREE.Quaternion(
      spec.localQuaternion[0],
      spec.localQuaternion[1],
      spec.localQuaternion[2],
      spec.localQuaternion[3],
    );
    const worldQ = spawnQuat.clone().multiply(localQ);
    return {
      position: worldPos,
      quaternion: [worldQ.x, worldQ.y, worldQ.z, worldQ.w] as [number, number, number, number],
    };
  }, [spawnPos, spawnQuat, spec.localPosition, spec.localQuaternion]);

  const visualClone = useMemo(() => {
    const cloned = spec.object.clone(true);
    cloned.position.set(0, 0, 0);
    cloned.quaternion.identity();
    return cloned;
  }, [spec.object]);

  const detachJoint = useCallback(() => {
    if (brokenRef.current) return;
    brokenRef.current = true;
    const j = jointRef.current;
    jointRef.current = null;
    if (j) {
      try {
        world.removeImpulseJoint(j, true);
      } catch {
        // Joint already removed during world reset
      }
    }
    onBreak(spec.nodeName);
  }, [onBreak, spec.nodeName, world]);

  useEffect(() => {
    brokenRef.current = false;
    unlatchedRef.current = false;
    const jSpec = spec.joint;
    const chassisBody = vehicleRef.current?.body ?? null;
    const childBody = panelBodyRef.current;
    if (!jSpec || !chassisBody || !childBody) return;

    const anchorA = { x: jSpec.anchorParent[0], y: jSpec.anchorParent[1], z: jSpec.anchorParent[2] };
    const anchorB = { x: jSpec.anchorChild[0], y: jSpec.anchorChild[1], z: jSpec.anchorChild[2] };
    const idRot = { x: 0, y: 0, z: 0, w: 1 };

    let jointData: RAPIER.JointData;
    if (jSpec.kind === "revolute") {
      const axisVec = new THREE.Vector3(jSpec.axis[0], jSpec.axis[1], jSpec.axis[2]).normalize();
      jointData = rapier.JointData.revolute(anchorA, anchorB, {
        x: axisVec.x,
        y: axisVec.y,
        z: axisVec.z,
      });
    } else {
      jointData = rapier.JointData.fixed(anchorA, idRot, anchorB, idRot);
    }

    const joint = world.createImpulseJoint(jointData, chassisBody, childBody, true);
    joint.setContactsEnabled(false);

    if (jSpec.kind === "revolute" && joint instanceof rapier.RevoluteImpulseJoint) {
      if (jSpec.limits) {
        joint.setLimits(jSpec.limits[0], jSpec.limits[1]);
      }
      const stiff = jSpec.drive?.stiffness ?? 180;
      const damp = jSpec.drive?.damping ?? 24;
      joint.configureMotorModel(rapier.MotorModel.AccelerationBased);
      joint.configureMotorPosition(0, stiff, damp);
    }

    jointRef.current = joint;
    return () => {
      const active = jointRef.current;
      jointRef.current = null;
      if (active) {
        try {
          world.removeImpulseJoint(active, true);
        } catch {
          // Ignore if world already disposed
        }
      }
    };
  }, [rapier, spec.joint, vehicleRef, world]);

  // Drive open/close targets for hood, doors, and rear gate
  useEffect(() => {
    const jSpec = spec.joint;
    const joint = jointRef.current;
    if (!jSpec || jSpec.kind !== "revolute" || !joint || brokenRef.current) return;
    if (!(joint instanceof rapier.RevoluteImpulseJoint)) return;

    if (unlatchedRef.current && !doorsOpen) {
      // Swing freely once unlatched by crash unless explicitly re-toggled
      joint.configureMotorPosition(0, 2.5, 1.2);
      return;
    }

    const limits = jSpec.limits ?? [0, 0];
    let targetAngle = 0;
    if (doorsOpen) {
      targetAngle = Math.abs(limits[0]) > Math.abs(limits[1]) ? limits[0] * 0.88 : limits[1] * 0.88;
    }
    joint.configureMotorPosition(
      targetAngle,
      jSpec.drive?.stiffness ?? 180,
      jSpec.drive?.damping ?? 24,
    );
    panelBodyRef.current?.wakeUp();
  }, [doorsOpen, rapier, spec.joint]);

  const handleContactForce = useCallback(
    (payload: ContactForcePayload) => {
      if (paused || brokenRef.current || !spec.joint) return;
      const impulseNs = payload.totalForceMagnitude * Math.max(world.timestep, 1 / 120);
      if (impulseNs >= spec.joint.breakImpulseNs) {
        detachJoint();
      } else if (
        spec.joint.latchImpulseNs !== undefined &&
        impulseNs >= spec.joint.latchImpulseNs &&
        !unlatchedRef.current
      ) {
        unlatchedRef.current = true;
        const joint = jointRef.current;
        if (joint && joint instanceof rapier.RevoluteImpulseJoint) {
          joint.configureMotorPosition(0, 1.5, 0.8);
        }
      }
    },
    [detachJoint, paused, rapier, spec.joint, world],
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
      angularDamping={0.22}
      userData={{ ecctrl: { excludeVehicleRay: true } }}
    >
      <primitive object={visualClone} />
      {hullCollider && hullCollider.shape.type === "convexHull" && (
        <ConvexHullCollider
          args={[hullCollider.shape.vertices]}
          mass={spec.massKg}
          friction={hullCollider.friction}
          restitution={hullCollider.restitution}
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
