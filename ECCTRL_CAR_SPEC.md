# `@pinkaphant/ecctrl` + `@react-three/rapier` Mathematical Vehicle Specification

Canonical engineering invariants for building 3D Rapier rigid-body vehicles on `@pinkaphant/ecctrl` (`EcctrlVehicle` + `ShapeCastWheel`) with articulated `KHR_physics_rigid_bodies` breakaway panels.

## 1. Chassis Coordinate Frame & Mass Properties
- **Local Axes** (`EcctrlVehicle.tsx`): `+Z` forward, `+Y` up, `+X` left ($\hat{\mathbf{y}} \times \hat{\mathbf{z}} = \hat{\mathbf{x}}$).
  - `FL` wheel sits at `[+W/2, yMount, +zF]`, `FR` at `[-W/2, yMount, +zF]`.
- **Explicit Compound Colliders**: `<EcctrlVehicle>` mounts `<RigidBody colliders={false}>`.
  - Mount the chassis floor `<CuboidCollider mass={chassisMassKg}>` so total rigid-body mass equals solved sprung mass $M$ and CoM remains low near floor height.
  - Mount hollow cabin walls, sills, pillars, roof, firewall, and pickup bed walls as `<ConvexHullCollider density={0}>` so interior cabins and truck beds remain physically hollow without inflating mass or raising CoM.
  - Lowest chassis collider face must satisfy $y_{\min} \ge (L_{\text{ray}} - \Delta_{\text{sag}}) + 0.02\text{ m}$ so the hull never grounds out before full suspension jounce ($\text{toi} = 0$).

## 2. `ShapeCastWheel` Cylinder Geometry & Static Equilibrium
- `ShapeCastWheel.tsx` casts `rapier.Cylinder(rayShapeH, rayShapeR)` rotated $+90^\circ$ around $Z$ (`rotZ90`, axle along `±X`) from `position = [x, yMount, z]` along `-Y` for `maxToi = rayLength`:
  - `rayShapeR = R` (tire outer radius in meters)
  - `rayShapeH = w / 2` (tire **half-width**, never full width)
  - `wheelModelRadius = R`, `wheelModelDensity = 200`
  - Visual wheel mesh child inside `<ShapeCastWheel>` must be centered at `[0, 0, 0]` with `wheelModelReversRotation={false}` (`+X` rotation rolls `+Y -> +Z`).
- **Exact Ride-Height Mount Equation**:
  Given corner sprung mass $m_i$, ride frequency $\omega_n = 2\pi f_n$ ($f_n \approx 2.15\text{ Hz}$), and damping ratio $\zeta \approx 0.44$:
  $$k_i = m_i \omega_n^2, \qquad c_i = 2\zeta\sqrt{k_i m_i}, \qquad \Delta_{\text{sag}} = \frac{m_i g}{k_i} = \frac{g}{\omega_n^2}$$
  For rested wheel center height $y_{\text{wheel,eq}} = y_{\text{mount}} - \text{toi}_{\text{eq}} = R$ (contact patch at $y = 0$):
  $$y_{\text{mount}} = R + L_{\text{ray}} - \Delta_{\text{sag}}$$

## 3. Non-Starving Engine Torque Curve
- `EcctrlVehicle.tsx` computes $\tau_{\text{engine}} = 7022 \cdot \text{HP} / \text{RPM}_{\max}$ and scales wheel torque by `engineTorqueCurveData`.
- Never rely on the default linear `(0, 1) -> (1, 0)` curve, which starves torque near `shiftUpRPM` (`~0.87 * engineMaxRPM`). Use `KOLMO_ENGINE_TORQUE_CURVE` (`0.72` at `0.0`, `1.0` at `0.52`, `0.84` at `0.88`, `0.28` at `1.0`).

## 4. Breakaway `KHR_physics_rigid_bodies` Panels & Propulsion Guards
- **Self-Raycast Exclusion**: `ShapeCastWheel` only auto-excludes the root `Chassis` `RapierRigidBody`. Every jointed child `RigidBody` (`hood`, `door_fl`, `door_fr`, `rear_gate`, `bumper_front`, `bumper_rear`) **must** set `userData={{ ecctrl: { excludeVehicleRay: true } }}`.
- **Never Mount `<ThrustPropeller>` on Ground Cars Without Flight/Water Mode**: Any `propellersInfo.size > 0` without `flightConfig`/`heliConfig`/`waterConfig` invokes `applyDroneControl`, dividing $Mg$ by vertical lift `sumWorldLY` (`0` for horizontal thrusters) and applying quadcopter hover torque.
