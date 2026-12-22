import * as THREE from "three";
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Grid, KeyboardControls, useKeyboardControls } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { Physics, useRapier } from "@react-three/rapier";
import { Ecctrl, type EcctrlHandle } from "@pinkaphant/ecctrl";
import type { EcctrlCameraControlsHandle } from "@pinkaphant/ecctrl/camera";
import { TimeControl } from "@pinkaphant/ecctrl/time";
import type { World } from "koota";
import { CAR_MAKES, packCarGene } from "../cars/index.ts";
import {
  OrigamiCarRig,
  type OrigamiCarRigHandle,
  type OrigamiVehicleTelemetrySnapshot,
} from "./OrigamiCarRig.tsx";
import { OrigamiProvingGround } from "./OrigamiProvingGround.tsx";
import { origamiActions } from "./traits.ts";

export type ControllerTargetId = "character" | "primary" | "pickup";

// Loaded on demand because ecctrl/camera imports CameraControlsImpl from drei, which Node ESM cannot resolve.
const EcctrlCameraControls = lazy(async () => ({
  default: (await import("@pinkaphant/ecctrl/camera")).EcctrlCameraControls,
}));

export const ORIGAMI_KEYBOARD_MAP = [
  { name: "W", keys: ["KeyW", "ArrowUp"] },
  { name: "S", keys: ["KeyS", "ArrowDown"] },
  { name: "A", keys: ["KeyA", "ArrowLeft"] },
  { name: "D", keys: ["KeyD", "ArrowRight"] },
  { name: "Space", keys: ["Space"] },
  { name: "Shift", keys: ["ShiftLeft", "ShiftRight"] },
  { name: "F", keys: ["KeyF"] },
  { name: "O", keys: ["KeyO"] },
  { name: "R", keys: ["KeyR"] },
];

export interface OrigamiEngineExperienceProps {
  readonly ecsWorld: World;
  readonly primaryGene: number;
  readonly primaryFoldProgress: number;
  readonly cubeFoldProgress: number;
  readonly activeController: ControllerTargetId;
  readonly onActiveControllerChange: (next: ControllerTargetId) => void;
  readonly onNearVehicleChange?: (vehicleId: ControllerTargetId | null, label: string) => void;
  readonly onTelemetry?: (telemetry: OrigamiVehicleTelemetrySnapshot) => void;
  readonly doorsOpen: boolean;
  readonly onToggleDoors: () => void;
  readonly repairNonce: number;
  readonly onRequestRepair: () => void;
  readonly physicsDebug?: boolean;
  readonly wheelDebug?: boolean;
}

interface InnerControllerLoopProps extends OrigamiEngineExperienceProps {}

function InnerControllerLoop({
  ecsWorld,
  primaryGene,
  primaryFoldProgress,
  cubeFoldProgress,
  activeController,
  onActiveControllerChange,
  onNearVehicleChange,
  onTelemetry,
  doorsOpen,
  onToggleDoors,
  repairNonce,
  onRequestRepair,
  wheelDebug = false,
}: InnerControllerLoopProps) {
  const actions = useMemo(() => origamiActions(ecsWorld), [ecsWorld]);
  const [subscribeKeys, getKeys] = useKeyboardControls();

  const cameraControlsRef = useRef<EcctrlCameraControlsHandle | null>(null);
  const characterRef = useRef<EcctrlHandle | null>(null);
  const primaryCarRef = useRef<OrigamiCarRigHandle | null>(null);
  const pickupCarRef = useRef<OrigamiCarRigHandle | null>(null);

  const [charSpawnPos, setCharSpawnPos] = useState<[number, number, number]>([-3.2, 1.4, 0]);
  const [charSpawnRot, setCharSpawnRot] = useState<[number, number, number]>([0, 0, 0]);
  const nearVehiclesRef = useRef<Map<ControllerTargetId, string>>(new Map());

  const pickupGene = useMemo(() => packCarGene(CAR_MAKES["trophy-truck"]!.base), []);

  useEffect(() => {
    actions.spawnVehicle({
      vehicleId: "primary",
      gene: primaryGene,
      foldProgress: primaryFoldProgress,
      position: [0, 0.55, 0],
      panelRoles: ["hood", "door_fl", "door_fr", "rear_gate", "bumper_front", "bumper_rear"],
    });
    actions.spawnVehicle({
      vehicleId: "pickup",
      gene: pickupGene,
      foldProgress: 1,
      position: [-6.3, 0.55, -2.2],
      panelRoles: ["hood", "door_fl", "door_fr", "rear_gate", "bumper_front", "bumper_rear"],
    });
  }, [actions, pickupGene, primaryFoldProgress, primaryGene]);

  const getRigForController = useCallback((id: ControllerTargetId): OrigamiCarRigHandle | null => {
    if (id === "primary") return primaryCarRef.current;
    if (id === "pickup") return pickupCarRef.current;
    return null;
  }, []);

  const syncNearPrompt = useCallback(() => {
    if (activeController !== "character") {
      onNearVehicleChange?.(null, "");
      actions.setNearVehicle("", "");
      return;
    }
    const first = nearVehiclesRef.current.entries().next();
    if (!first.done) {
      const [vid, label] = first.value;
      onNearVehicleChange?.(vid, label);
      actions.setNearVehicle(vid, label);
    } else {
      onNearVehicleChange?.(null, "");
      actions.setNearVehicle("", "");
    }
  }, [actions, activeController, onNearVehicleChange]);

  const handleAccessSensor = useCallback(
    (vehicleId: string, label: string, canEnter: boolean) => {
      const cid = vehicleId as ControllerTargetId;
      if (canEnter) nearVehiclesRef.current.set(cid, label);
      else nearVehiclesRef.current.delete(cid);
      syncNearPrompt();
    },
    [syncNearPrompt],
  );

  // Enter or exit vehicle on F
  const handleToggleEnterExit = useCallback(() => {
    if (activeController === "character") {
      const first = nearVehiclesRef.current.entries().next();
      const targetId: ControllerTargetId = !first.done ? first.value[0] : "primary";
      nearVehiclesRef.current.clear();
      onNearVehicleChange?.(null, "");
      actions.setActiveController(targetId);
      onActiveControllerChange(targetId);
      return;
    }

    const rig = getRigForController(activeController);
    const handle = rig?.vehicle;
    if (handle && rig) {
      const exitSocket = rig.bundle.sockets["Socket_DriverExit"];
      const localExit = exitSocket
        ? new THREE.Vector3(exitSocket.position[0], exitSocket.position[1], exitSocket.position[2])
        : new THREE.Vector3(1.6, 1.1, 0);
      const hQuat = new THREE.Quaternion(
        handle.currQuat.x,
        handle.currQuat.y,
        handle.currQuat.z,
        handle.currQuat.w,
      );
      const hPos = new THREE.Vector3(handle.currPos.x, handle.currPos.y, handle.currPos.z);
      const worldExit = localExit.applyQuaternion(hQuat).add(hPos);
      worldExit.y = Math.max(worldExit.y, 1.25);

      const up = new THREE.Vector3(handle.upAxis.x, handle.upAxis.y, handle.upAxis.z);
      const fwd = new THREE.Vector3(handle.bodyZAxis.x, handle.bodyZAxis.y, handle.bodyZAxis.z)
        .projectOnPlane(up)
        .normalize();
      const left = new THREE.Vector3().crossVectors(up, fwd);
      const basis = new THREE.Matrix4().makeBasis(left, up, fwd);
      const exitEuler = new THREE.Euler().setFromRotationMatrix(basis, "YXZ");

      rig.setControlInput({
        forward: false,
        backward: false,
        steerLeft: false,
        steerRight: false,
        brake: true,
        boost: false,
      });

      setCharSpawnPos([worldExit.x, worldExit.y, worldExit.z]);
      setCharSpawnRot([exitEuler.x, exitEuler.y, exitEuler.z]);
    }
    actions.setActiveController("character");
    onActiveControllerChange("character");
  }, [
    actions,
    activeController,
    getRigForController,
    onActiveControllerChange,
    onNearVehicleChange,
  ]);

  useEffect(() => {
    const unsubF = subscribeKeys(
      (s) => s.F,
      (pressed) => {
        if (pressed) handleToggleEnterExit();
      },
    );
    const unsubO = subscribeKeys(
      (s) => s.O,
      (pressed) => {
        if (pressed) onToggleDoors();
      },
    );
    const unsubR = subscribeKeys(
      (s) => s.R,
      (pressed) => {
        if (pressed) {
          const rig = getRigForController(activeController === "character" ? "primary" : activeController);
          rig?.respawn();
          onRequestRepair();
        }
      },
    );
    return () => {
      unsubF();
      unsubO();
      unsubR();
    };
  }, [activeController, getRigForController, handleToggleEnterExit, onRequestRepair, onToggleDoors, subscribeKeys]);

  const cameraTarget = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const cameraUp = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const cameraCurrDir = useMemo(() => new THREE.Vector3(), []);
  const cameraFinalDir = useMemo(() => new THREE.Vector3(), []);
  const cameraCross = useMemo(() => new THREE.Vector3(), []);

  const handleTelemetry = useCallback(
    (snap: OrigamiVehicleTelemetrySnapshot) => {
      actions.updateVehicleTelemetry(snap.vehicleId, snap);
      if (snap.vehicleId === activeController || (activeController === "character" && snap.vehicleId === "primary")) {
        onTelemetry?.(snap);
      }
    },
    [actions, activeController, onTelemetry],
  );

  useFrame((state, delta) => {
    const keys = getKeys();

    if (activeController === "character") {
      const char = characterRef.current;
      if (char?.body) {
        if (char.currPos.lengthSq() > 0) {
          cameraTarget
            .set(char.currPos.x, char.currPos.y, char.currPos.z)
            .addScaledVector(
              cameraUp.set(char.bodyYAxis.x, char.bodyYAxis.y, char.bodyYAxis.z),
              0.55,
            );
          cameraUp.set(char.upAxis.x, char.upAxis.y, char.upAxis.z);
        }
        char.setMovement({
          forward: Boolean(keys.W),
          backward: Boolean(keys.S),
          leftward: Boolean(keys.A),
          rightward: Boolean(keys.D),
          run: Boolean(keys.Shift),
          jump: Boolean(keys.Space),
        });
      }
    } else {
      const activeRig = getRigForController(activeController);
      const vh = activeRig?.vehicle;
      if (vh?.body) {
        cameraTarget
          .set(vh.currPos.x, vh.currPos.y, vh.currPos.z)
          .addScaledVector(
            cameraUp.set(vh.bodyYAxis.x, vh.bodyYAxis.y, vh.bodyYAxis.z),
            0.85,
          );
        cameraUp.set(vh.upAxis.x, vh.upAxis.y, vh.upAxis.z);
        vh.setMovement({
          forward: Boolean(keys.W),
          backward: Boolean(keys.S),
          steerLeft: Boolean(keys.A),
          steerRight: Boolean(keys.D),
          brake: Boolean(keys.Space),
          boost: Boolean(keys.Shift),
        });

        // Gentle chase-camera alignment when moving & user is not dragging orbit
        const camCtrl = cameraControlsRef.current;
        if (camCtrl && camCtrl.currentAction === 0 && vh.currLinVel.lengthSq() > 1.2) {
          state.camera.getWorldDirection(cameraCurrDir as unknown as Parameters<typeof state.camera.getWorldDirection>[0]);
          cameraCurrDir.projectOnPlane(cameraUp).normalize();
          const reverseSign = vh.currLinVel.dot(vh.bodyZAxis) < -1.5 ? -1 : 1;
          cameraFinalDir
            .set(vh.bodyZAxis.x, vh.bodyZAxis.y, vh.bodyZAxis.z)
            .multiplyScalar(reverseSign)
            .projectOnPlane(cameraUp)
            .normalize();
          cameraCross.crossVectors(cameraCurrDir, cameraFinalDir);
          const dot = THREE.MathUtils.clamp(cameraCurrDir.dot(cameraFinalDir), -1, 1);
          const angle = Math.atan2(cameraCross.dot(cameraUp), Math.abs(dot) < 1e-10 ? 0 : dot);
          camCtrl.rotate(angle * 2.8 * Math.min(delta, 0.05), 0, true);
        }
      }
    }

    if (cameraControlsRef.current) {
      void cameraControlsRef.current.moveTo(cameraTarget.x, cameraTarget.y, cameraTarget.z, true);
      const camUp = state.camera.up;
      camUp.set(
        THREE.MathUtils.lerp(camUp.x, cameraUp.x, 0.12),
        THREE.MathUtils.lerp(camUp.y, cameraUp.y, 0.12),
        THREE.MathUtils.lerp(camUp.z, cameraUp.z, 0.12),
      );
      cameraControlsRef.current.setUp(camUp);
    }
  });

  return (
    <>
      <Suspense fallback={null}>
        <EcctrlCameraControls
          ref={cameraControlsRef}
          makeDefault
          minPolarAngle={0.15}
          maxPolarAngle={Math.PI * 0.49}
          minDistance={2.4}
          maxDistance={22}
          smoothTime={0.12}
        />
      </Suspense>

      {/* Walking Ecctrl Driver Character when on foot */}
      {activeController === "character" && (
        <Ecctrl
          ref={characterRef}
          position={charSpawnPos}
          rotation={charSpawnRot}
          capsuleHalfHeight={0.35}
          capsuleRadius={0.3}
          floatHeight={0.3}
          maxWalkVel={2.4}
          maxRunVel={6.2}
          userData={{ ecctrl: { excludeVehicleRay: true } }}
        >
          <group position={[0, -0.05, 0]}>
            <mesh castShadow>
              <capsuleGeometry args={[0.26, 0.58, 6, 12]} />
              <meshPhysicalMaterial color={0x38bdf8} roughness={0.35} metalness={0.2} flatShading />
            </mesh>
            <mesh castShadow position={[0, 0.34, 0.18]}>
              <boxGeometry args={[0.34, 0.16, 0.18]} />
              <meshStandardMaterial color={0x0f172a} roughness={0.2} metalness={0.6} />
            </mesh>
          </group>
        </Ecctrl>
      )}

      <OrigamiCarRig
        ref={primaryCarRef}
        vehicleId="primary"
        gene={primaryGene}
        foldProgress={primaryFoldProgress}
        position={[0, 0.52, 0]}
        rotationY={0}
        active={activeController === "primary"}
        doorsOpen={doorsOpen}
        repairNonce={repairNonce}
        debugWheels={wheelDebug}
        onAccessSensorChange={handleAccessSensor}
        onTelemetry={handleTelemetry}
      />

      <OrigamiCarRig
        ref={pickupCarRef}
        vehicleId="pickup"
        gene={pickupGene}
        foldProgress={1}
        position={[-6.3, 0.52, -2.2]}
        rotationY={0.28}
        active={activeController === "pickup"}
        repairNonce={repairNonce}
        debugWheels={wheelDebug}
        onAccessSensorChange={handleAccessSensor}
        onTelemetry={handleTelemetry}
      />

      <OrigamiProvingGround cubeFoldProgress={cubeFoldProgress} />
    </>
  );
}

function RapierSolverTuning() {
  const { world } = useRapier();
  useEffect(() => {
    world.numSolverIterations = 8;
  }, [world]);
  return null;
}

export function OrigamiEngineExperience(props: OrigamiEngineExperienceProps) {
  return (
    <>
      <hemisphereLight args={[0xffffff, 0x8b9bb4, 1.05]} />
      <directionalLight
        position={[20, 32, 18]}
        intensity={1.65}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-left={-36}
        shadow-camera-right={36}
        shadow-camera-top={36}
        shadow-camera-bottom={-36}
        shadow-bias={-0.0004}
      />
      <directionalLight position={[-18, 14, -16]} intensity={0.55} color={0xe0e7ff} />

      <Grid
        position={[0, 0.012, 0]}
        infiniteGrid
        cellSize={1}
        sectionSize={5}
        fadeDistance={56}
        cellColor="#aeb9ca"
        sectionColor="#8695ab"
      />

      <Physics paused timeStep="vary" debug={props.physicsDebug ?? false} gravity={[0, -9.81, 0]}>
        <RapierSolverTuning />
        <KeyboardControls map={ORIGAMI_KEYBOARD_MAP}>
          <InnerControllerLoop {...props} />
        </KeyboardControls>
        <TimeControl maxDelta={1 / 30} />
      </Physics>
    </>
  );
}
