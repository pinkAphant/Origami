import * as THREE from "three";
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useFrame } from "@react-three/fiber";
import {
  RigidBody,
  useImpulseJoint,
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
import type { OrigamiJointSpec, OrigamiRigidBodySpec, OrigamiVehicleBundle, Quat, Vec3 } from "../cad/index.ts";
import { compileOrigamiCar } from "../cars/index.ts";
import { KhrShapeCollider } from "./KhrShapeCollider.tsx";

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

const HEADLIGHT_AIM_QUAT = (() => {
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3(0, -0.04, 1).normalize(),
  );
  return [q.x, q.y, q.z, q.w] as [number, number, number, number];
})();

/** Declarative `@react-three/rapier` joint mount (`useImpulseJoint`), unmounted cleanly on breakaway. */
function DeclarativePanelJoint({
  chassisBodyRef,
  panelBodyRef,
  jointSpec,
  localQuaternion,
  doorsOpen,
  unlatched,
}: {
  readonly chassisBodyRef: RefObject<RapierRigidBody>;
  readonly panelBodyRef: RefObject<RapierRigidBody>;
  readonly jointSpec: OrigamiJointSpec;
  readonly localQuaternion: Quat;
  readonly doorsOpen: boolean;
  readonly unlatched: boolean;
}) {
  const { rapier } = useRapier();
  const closingRef = useRef(false);

  const descriptor = useMemo(() => {
    const a = {
      x: jointSpec.anchorParent[0],
      y: jointSpec.anchorParent[1],
      z: jointSpec.anchorParent[2],
    };
    const b = {
      x: jointSpec.anchorChild[0],
      y: jointSpec.anchorChild[1],
      z: jointSpec.anchorChild[2],
    };
    if (jointSpec.kind === "revolute") {
      const u = new THREE.Vector3(jointSpec.axis[0], jointSpec.axis[1], jointSpec.axis[2]).normalize();
      return rapier.JointData.revolute(a, b, { x: u.x, y: u.y, z: u.z });
    }
    return rapier.JointData.fixed(
      a,
      { x: localQuaternion[0], y: localQuaternion[1], z: localQuaternion[2], w: localQuaternion[3] },
      b,
      { x: 0, y: 0, z: 0, w: 1 },
    );
  }, [jointSpec, localQuaternion, rapier]);

  const jointRef = useImpulseJoint(chassisBodyRef, panelBodyRef, descriptor);

  useEffect(() => {
    const joint = jointRef.current;
    if (!joint) return;
    joint.setContactsEnabled(false);

    if (joint instanceof rapier.RevoluteImpulseJoint) {
      const lim = jointSpec.limits ?? [0, 0];
      const stiff = jointSpec.drive?.stiffness ?? 620;
      const damp = jointSpec.drive?.damping ?? 62;
      joint.configureMotorModel(rapier.MotorModel.AccelerationBased);

      if (doorsOpen) {
        closingRef.current = false;
        const target = Math.abs(lim[0]) > Math.abs(lim[1]) ? lim[0] * 0.9 : lim[1] * 0.9;
        joint.setLimits(lim[0], lim[1]);
        joint.configureMotorPosition(target, stiff, damp);
        panelBodyRef.current?.wakeUp();
        chassisBodyRef.current?.wakeUp();
      } else if (unlatched) {
        closingRef.current = false;
        joint.setLimits(lim[0], lim[1]);
        joint.configureMotorPosition(0, 0, 2.5);
      } else {
        const cBody = chassisBodyRef.current;
        const pBody = panelBodyRef.current;
        let isAlreadyShut = true;
        if (cBody && pBody) {
          const cQ = new THREE.Quaternion().copy(cBody.rotation() as unknown as THREE.Quaternion);
          const pQ = new THREE.Quaternion().copy(pBody.rotation() as unknown as THREE.Quaternion);
          isAlreadyShut = cQ.angleTo(pQ) < 0.03;
        }
        if (isAlreadyShut) {
          closingRef.current = false;
          joint.setLimits(0, 0);
          joint.configureMotorPosition(0, 0, 0);
        } else {
          closingRef.current = true;
          joint.setLimits(lim[0], lim[1]);
          joint.configureMotorPosition(0, stiff, damp);
          panelBodyRef.current?.wakeUp();
          chassisBodyRef.current?.wakeUp();
        }
      }
    }
  }, [chassisBodyRef, doorsOpen, jointRef, jointSpec, panelBodyRef, rapier, unlatched]);

  useFrame(() => {
    if (!closingRef.current) return;
    const joint = jointRef.current;
    const cBody = chassisBodyRef.current;
    const pBody = panelBodyRef.current;
    if (!joint || !cBody || !pBody) return;
    if (!(joint instanceof rapier.RevoluteImpulseJoint)) return;

    const cRot = cBody.rotation();
    const pRot = pBody.rotation();
    const dot = Math.min(
      1,
      Math.abs(cRot.x * pRot.x + cRot.y * pRot.y + cRot.z * pRot.z + cRot.w * pRot.w),
    );
    if (2 * Math.acos(dot) < 0.025) {
      closingRef.current = false;
      joint.setLimits(0, 0);
      joint.configureMotorPosition(0, 0, 0);
    }
  });

  return null;
}

function BreakawayPanelBody({
  spec,
  chassisBodyRef,
  spawnPos,
  spawnQuat,
  doorsOpen,
  paused,
  onBreak,
}: {
  readonly spec: OrigamiRigidBodySpec;
  readonly chassisBodyRef: RefObject<RapierRigidBody>;
  readonly spawnPos: Vec3;
  readonly spawnQuat: THREE.Quaternion;
  readonly doorsOpen: boolean;
  readonly paused: boolean;
  readonly onBreak: (nodeName: string) => void;
}) {
  const { world } = useRapier();
  const panelBodyRef = useRef<RapierRigidBody>(null!);
  const [isBroken, setIsBroken] = useState(false);
  const [unlatched, setUnlatched] = useState(false);

  useEffect(() => {
    if (doorsOpen) setUnlatched(false);
  }, [doorsOpen]);

  const initialTransform = useMemo(() => {
    const liveChassis = chassisBodyRef.current;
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
    const localQ = new THREE.Quaternion(
      spec.localQuaternion[0],
      spec.localQuaternion[1],
      spec.localQuaternion[2],
      spec.localQuaternion[3],
    );
    const worldQ = baseQuat.clone().multiply(localQ);
    return {
      position: [basePos[0] + localOffset.x, basePos[1] + localOffset.y, basePos[2] + localOffset.z] as Vec3,
      quaternion: [worldQ.x, worldQ.y, worldQ.z, worldQ.w] as [number, number, number, number],
    };
  }, [chassisBodyRef, spawnPos, spawnQuat, spec.localPosition, spec.localQuaternion]);

  const visualClone = useMemo(() => {
    const cloned = spec.object.clone(true);
    cloned.position.set(0, 0, 0);
    cloned.quaternion.identity();
    return cloned;
  }, [spec.object]);

  const handleContactForce = useCallback(
    (payload: ContactForcePayload) => {
      if (paused || isBroken || !spec.joint) return;
      const impulseNs = payload.totalForceMagnitude * Math.max(world.timestep, 1 / 120);
      if (impulseNs >= spec.joint.breakImpulseNs) {
        setIsBroken(true);
        onBreak(spec.nodeName);
      } else if (
        spec.joint.kind === "revolute" &&
        spec.joint.latchImpulseNs !== undefined &&
        impulseNs >= spec.joint.latchImpulseNs &&
        !doorsOpen
      ) {
        setUnlatched(true);
      }
    },
    [doorsOpen, isBroken, onBreak, paused, spec.joint, spec.nodeName, world],
  );

  return (
    <>
      <RigidBody
        ref={panelBodyRef}
        name={spec.nodeName}
        type="dynamic"
        colliders={false}
        position={initialTransform.position}
        quaternion={initialTransform.quaternion}
        linearDamping={0.1}
        angularDamping={0.2}
        userData={{ ecctrl: { excludeVehicleRay: true } }}
      >
        <primitive object={visualClone} />
        {spec.colliders.map((col) => (
          <KhrShapeCollider
            key={col.name}
            name={col.name}
            shape={col.shape}
            localPosition={col.localPosition}
            localQuaternion={col.localQuaternion}
            density={col.density ?? 500}
            friction={col.friction}
            restitution={col.restitution}
            {...(!isBroken && col.collisionFilter ? { collisionFilter: col.collisionFilter } : {})}
            onContactForce={handleContactForce}
          />
        ))}
      </RigidBody>
      {!isBroken && spec.joint && (
        <DeclarativePanelJoint
          chassisBodyRef={chassisBodyRef}
          panelBodyRef={panelBodyRef}
          jointSpec={spec.joint}
          localQuaternion={spec.localQuaternion}
          doorsOpen={doorsOpen}
          unlatched={unlatched}
        />
      )}
    </>
  );
}

export const OrigamiCarRig = forwardRef<OrigamiCarRigHandle, OrigamiCarRigProps>(
  function OrigamiCarRig(
    {
      vehicleId,
      gene,
      foldProgress = 1,
      position = [0, 0.55, 0],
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
    const vehicleRef = useRef<EcctrlVehicleHandle | null>(null);
    const chassisBodyRef = useMemo<RefObject<RapierRigidBody>>(
      () => ({
        get current() {
          return vehicleRef.current?.body as RapierRigidBody;
        },
      }),
      [],
    );
    const [internalDoorsOpen, setInternalDoorsOpen] = useState(false);
    const [panelEpoch, setPanelEpoch] = useState(0);
    const [detachedSet, setDetachedSet] = useState<ReadonlySet<string>>(() => new Set());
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
    const articulatedSpecs = useMemo(() => bundle.bodies.slice(1), [bundle]);
    const driverSeatPos = bundle.sockets["Socket_DriverSeat"]?.position ?? [0.35, 0.55, 0];
    const headlightSockets = useMemo(() => {
      const list: { name: string; pos: [number, number, number] }[] = [];
      for (const key of ["Socket_Headlight_L", "Socket_Headlight_R"] as const) {
        const s = bundle.sockets[key];
        if (s) list.push({ name: key, pos: [s.position[0], s.position[1], s.position[2]] });
      }
      return list;
    }, [bundle]);

    useEffect(() => {
      setDetachedSet(new Set());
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
      if (!handle?.body) return;

      telemetryTick.current += delta;
      if (onTelemetry && telemetryTick.current >= 0.05) {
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

    const attachSpotTarget = useCallback((parent: THREE.SpotLight, self: THREE.Object3D) => {
      parent.target = self;
      parent.add(self);
      return () => parent.remove(self);
    }, []);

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
        >
          <primitive object={chassisVisual} />

          {active && (
            <group position={[driverSeatPos[0], driverSeatPos[1] + 0.14, driverSeatPos[2]]}>
              <mesh castShadow>
                <capsuleGeometry args={[0.15, 0.28, 6, 10]} />
                <meshPhysicalMaterial color={0x38bdf8} roughness={0.35} metalness={0.18} flatShading />
              </mesh>
              <mesh castShadow position={[0, 0.28, 0.03]}>
                <sphereGeometry args={[0.12, 12, 10]} />
                <meshStandardMaterial color={0x0f172a} roughness={0.22} metalness={0.55} />
              </mesh>
            </group>
          )}

          {active &&
            headlightSockets.map((hl) => (
              <spotLight
                key={hl.name}
                name={hl.name}
                color={0xfff6e5}
                intensity={14}
                distance={42}
                angle={0.34}
                penumbra={0.65}
                decay={1.6}
                position={hl.pos}
                quaternion={HEADLIGHT_AIM_QUAT}
              >
                <object3D name={`${hl.name}_Target`} position={[0, 0, -1]} attach={attachSpotTarget} />
              </spotLight>
            ))}

          {/* Solid `KHR_implicit_shapes` colliders with physical `density` — Rapier derives mass, CoM, and inertia */}
          {chassisBodySpec.colliders.map((col) => (
            <KhrShapeCollider
              key={col.name}
              name={col.name}
              shape={col.shape}
              localPosition={col.localPosition}
              localQuaternion={col.localQuaternion}
              density={col.density ?? 500}
              friction={col.friction}
              restitution={col.restitution}
              {...(col.collisionFilter ? { collisionFilter: col.collisionFilter } : {})}
            />
          ))}

          {bundle.wheels.map((w, idx) => (
            <ShapeCastWheel
              key={w.nodeName}
              name={w.nodeName}
              enable={!paused}
              debug={debugWheels}
              debuggerArrowScale={0.02}
              groundDetection="shapeCast"
              position={[w.position[0], w.position[1], w.position[2]]}
              rayShapeR={w.radius}
              rayShapeH={w.width * 0.5}
              rayLength={w.travel}
              wheelModelRadius={w.radius}
              wheelModelDensity={150}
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

          {bundle.triggers.map((trig) => (
            <KhrShapeCollider
              key={trig.name}
              name={trig.name}
              shape={trig.shape}
              localPosition={trig.localPosition}
              localQuaternion={trig.localQuaternion}
              sensor
              {...(trig.collisionFilter ? { collisionFilter: trig.collisionFilter } : {})}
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
          ))}
        </EcctrlVehicle>

        {isFoldedPhysics &&
          articulatedSpecs.map((panelSpec) => (
            <BreakawayPanelBody
              key={`${vehicleId}_${panelSpec.nodeName}_${gene}_${panelEpoch}_${repairNonce}`}
              spec={panelSpec}
              chassisBodyRef={chassisBodyRef}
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
