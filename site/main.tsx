import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { Canvas } from "@react-three/fiber";
import { exportOrigamiVehicleGlb, validateKhrGlb } from "@pinkaphant/origami/cad";
import {
  CAR_PRESETS,
  compileOrigamiCar,
  formatCarGene,
  parseCarGene,
  randomCarGene,
} from "@pinkaphant/origami/cars";
import {
  OrigamiEngineExperience,
  createOrigamiWorld,
  type ControllerTargetId,
  type OrigamiVehicleTelemetrySnapshot,
} from "@pinkaphant/origami/ecs";
import "./pmndrs.css";

function KeycapHints() {
  const [pressed, setPressed] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "SELECT")) return;
      setPressed((cur) => {
        const next = new Set(cur);
        next.add(e.code);
        return next;
      });
    };
    const up = (e: KeyboardEvent) => {
      setPressed((cur) => {
        if (!cur.has(e.code)) return cur;
        const next = new Set(cur);
        next.delete(e.code);
        return next;
      });
    };
    const clear = () => setPressed(new Set());
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
    };
  }, []);

  const k = (label: string, codes: string[], wide = false, gridPos?: React.CSSProperties) => (
    <span
      key={label}
      style={gridPos}
      className={[
        "ecctrl-key",
        wide ? "is-wide" : "",
        codes.some((c) => pressed.has(c)) ? "is-active" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {label}
    </span>
  );

  return (
    <div className="ecctrl-hints">
      <div className="ecctrl-keygroup">
        <div className="ecctrl-wasd">
          {k("W", ["KeyW", "ArrowUp"], false, { gridColumn: 2, gridRow: 1 })}
          {k("A", ["KeyA", "ArrowLeft"], false, { gridColumn: 1, gridRow: 2 })}
          {k("S", ["KeyS", "ArrowDown"], false, { gridColumn: 2, gridRow: 2 })}
          {k("D", ["KeyD", "ArrowRight"], false, { gridColumn: 3, gridRow: 2 })}
        </div>
        <span className="ecctrl-keylabel">Drive / Move</span>
      </div>
      <div className="ecctrl-keygroup">
        {k("Space", ["Space"], true)}
        <span className="ecctrl-keylabel">Brake</span>
      </div>
      <div className="ecctrl-keygroup">
        {k("F", ["KeyF"])}
        <span className="ecctrl-keylabel">Enter / Exit</span>
      </div>
      <div className="ecctrl-keygroup">
        {k("O", ["KeyO"])}
        <span className="ecctrl-keylabel">Panels</span>
      </div>
      <div className="ecctrl-keygroup">
        {k("R", ["KeyR"])}
        <span className="ecctrl-keylabel">Reset</span>
      </div>
    </div>
  );
}

function App() {
  const ecsWorld = useMemo(() => createOrigamiWorld(), []);

  // Collapsed by default so narrow sidebars show 100% unobstructed 3D viewport like Leva
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);
  const [primaryGene, setPrimaryGene] = useState<number>(CAR_PRESETS[0]!.gene);
  const [geneText, setGeneText] = useState<string>(formatCarGene(CAR_PRESETS[0]!.gene));
  const [chassisFold, setChassisFold] = useState<number>(1);
  const [cubeFold, setCubeFold] = useState<number>(1);
  const [seed, setSeed] = useState<number>(1);

  const [activeController, setActiveController] = useState<ControllerTargetId>("primary");
  const [nearVehicle, setNearVehicle] = useState<{ id: ControllerTargetId; label: string } | null>(null);
  const [doorsOpen, setDoorsOpen] = useState<boolean>(false);
  const [repairNonce, setRepairNonce] = useState<number>(0);
  const [wheelDebug, setWheelDebug] = useState<boolean>(false);
  const [physicsDebug, setPhysicsDebug] = useState<boolean>(false);

  const [telemetry, setTelemetry] = useState<OrigamiVehicleTelemetrySnapshot>({
    vehicleId: "primary",
    speedKmh: 0,
    engineRpm: 0,
    gear: 1,
    groundedWheels: 4,
    doorsOpen: false,
    intactPanels: 6,
    detachedPanels: 0,
  });

  const activeGene = activeController === "pickup" ? CAR_PRESETS[1]!.gene : primaryGene;

  const selectGene = useCallback((nextGene: number) => {
    const u = nextGene >>> 0;
    setPrimaryGene(u);
    setGeneText(formatCarGene(u));
  }, []);

  const handleExportGlb = useCallback(async () => {
    const bundle = compileOrigamiCar(activeGene, { foldProgress: 1 });
    try {
      const glb = await exportOrigamiVehicleGlb(bundle);
      const check = validateKhrGlb(glb);
      if (!check.valid) return;
      const blob = new Blob([glb], { type: "model/gltf-binary" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `origami_${bundle.archetype}_${bundle.geneHex}.glb`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      bundle.dispose();
    }
  }, [activeGene]);

  return (
    <>
      <Canvas
        shadows
        gl={{ alpha: true, antialias: true }}
        camera={{ position: [4.2, 2.2, -5.6], fov: 45, near: 0.1, far: 300 }}
      >
        <OrigamiEngineExperience
          ecsWorld={ecsWorld}
          primaryGene={primaryGene}
          primaryFoldProgress={chassisFold}
          cubeFoldProgress={cubeFold}
          activeController={activeController}
          onActiveControllerChange={setActiveController}
          onNearVehicleChange={(vid, label) => setNearVehicle(vid ? { id: vid, label } : null)}
          onTelemetry={setTelemetry}
          doorsOpen={doorsOpen}
          onToggleDoors={() => setDoorsOpen((d) => !d)}
          repairNonce={repairNonce}
          onRequestRepair={() => setRepairNonce((n) => n + 1)}
          physicsDebug={physicsDebug}
          wheelDebug={wheelDebug}
        />
      </Canvas>

      {/* Collapsed-by-default Leva-style inspector drawer (#181c20) */}
      <div className="pmndrs-leva">
        <div className="pmndrs-leva-header" onClick={() => setInspectorOpen((o) => !o)}>
          <span>{inspectorOpen ? "▾" : "▸"} Vehicle Settings</span>
          <span style={{ color: "#8c92a4" }}>{formatCarGene(activeGene)}</span>
        </div>

        {inspectorOpen && (
          <div className="pmndrs-leva-body">
            <div className="pmndrs-row">
              <span>controller</span>
              <select
                className="pmndrs-select"
                value={activeController}
                onChange={(e) => setActiveController(e.target.value as ControllerTargetId)}
              >
                <option value="primary">Vehicle 1</option>
                <option value="pickup">Pickup</option>
                <option value="character">Character</option>
              </select>
            </div>

            <div className="pmndrs-row">
              <span>preset</span>
              <select
                className="pmndrs-select"
                value={CAR_PRESETS.some((p) => p.gene === primaryGene) ? String(primaryGene) : "custom"}
                onChange={(e) => {
                  if (e.target.value !== "custom") {
                    selectGene(Number(e.target.value));
                    setActiveController("primary");
                  }
                }}
              >
                {CAR_PRESETS.map((p) => (
                  <option key={p.id} value={String(p.gene)}>
                    {p.label}
                  </option>
                ))}
                {!CAR_PRESETS.some((p) => p.gene === primaryGene) && (
                  <option value="custom">Custom</option>
                )}
              </select>
            </div>

            <div className="pmndrs-row">
              <span>gene</span>
              <div style={{ display: "flex", gap: 4 }}>
                <input
                  className="pmndrs-input"
                  style={{ width: "100%" }}
                  value={geneText}
                  onChange={(e) => {
                    setGeneText(e.target.value);
                    const parsed = parseCarGene(e.target.value);
                    if (parsed !== null) setPrimaryGene(parsed);
                  }}
                />
                <button
                  className="pmndrs-btn"
                  title="Next deterministic gene"
                  onClick={() => {
                    const next = seed + 1;
                    setSeed(next);
                    selectGene(randomCarGene(next * 2654435761));
                  }}
                >
                  ↻
                </button>
              </div>
            </div>

            <div className="pmndrs-row">
              <span>fold</span>
              <input
                className="pmndrs-range"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={chassisFold}
                onChange={(e) => setChassisFold(Number(e.target.value))}
              />
            </div>

            <div className="pmndrs-row">
              <span>cubeNet</span>
              <input
                className="pmndrs-range"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={cubeFold}
                onChange={(e) => setCubeFold(Number(e.target.value))}
              />
            </div>

            <div className="pmndrs-row">
              <span>debug</span>
              <div style={{ display: "flex", gap: 8, color: "#e5e7eb" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                  <input type="checkbox" checked={wheelDebug} onChange={(e) => setWheelDebug(e.target.checked)} />
                  wheels
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                  <input type="checkbox" checked={physicsDebug} onChange={(e) => setPhysicsDebug(e.target.checked)} />
                  rapier
                </label>
              </div>
            </div>

            <button className="pmndrs-btn" onClick={handleExportGlb}>
              Export KHR .glb
            </button>
          </div>
        )}
      </div>

      {activeController === "character" && nearVehicle && (
        <div className="ecctrl-prompt">Enter {nearVehicle.label}</div>
      )}

      <KeycapHints />

      <div className="pmndrs-telemetry">
        {activeController === "character"
          ? "Ecctrl"
          : `${telemetry.speedKmh} km/h · G${telemetry.gear} · ${telemetry.engineRpm} rpm · panels ${telemetry.intactPanels}/6`}
      </div>
    </>
  );
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(<App />);
}
