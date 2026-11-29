// Every constant of the toy physics model. Meaning, reasons and limits: docs/physics.md.
// Demo values: they do not describe a real satellite or a published atmosphere model.

/** Simulated seconds per emulated second. */
export const TIME_WARP = 90;
/** Integration step, simulated seconds. */
export const STEP_S = 1;

/** Earth's gravitational parameter, m³/s². */
export const MU = 3.986004418e14;
export const EARTH_RADIUS_M = 6_371_000;

export const START_ALTITUDE_M = 200_000;
/** The model stops here. */
export const REENTRY_ALTITUDE_M = 120_000;

// Atmosphere (§3)
export const REF_ALTITUDE_M = 200_000;
/** kg/m³ at REF_ALTITUDE_M, averaged over day and night. */
export const REF_DENSITY = 2e-10;
export const SCALE_HEIGHT_M = 40_000;
export const DIURNAL_AMPLITUDE = 0.3;
/** Orbit angle of the density maximum, under the Sun. */
export const DIURNAL_PEAK_RAD = 0;

// Solar storm (§3.1)
/** Density multiplier at full storm. */
export const STORM_DENSITY_FACTOR = 2;
/** Simulated seconds. */
export const STORM_TIME_CONSTANT_S = 600;

// Satellite (§4)
export const MASS_KG = 20;
export const AREA_M2 = 0.2;
export const DRAG_COEFF = 2.2;

// Intake and thruster (§9)
export const INTAKE_EFFICIENCY = 0.4;
export const INTAKE_AREA_M2 = 0.16;
export const EXHAUST_SPEED_M_S = 40_000;
