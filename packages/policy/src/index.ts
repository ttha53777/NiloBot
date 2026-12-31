// @nilobot/policy: what the AI may do: the spending cap, the gate for approved actions,
// reading connected apps, and the switch that pauses everything.
// Autonomy levels come later. See docs/architecture.md (§5).
export * from "./budget.js";
export * from "./expiry.js";
export * from "./gate.js";
export { createPauseSwitch, PausedError, type PauseSwitch } from "./pause.js";
export * from "./reads.js";
