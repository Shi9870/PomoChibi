// Shared app-level types. Modules import these with `import type`, so they add
// nothing at runtime and stay importable from the Node tests.
export type Mode = "focus" | "rest" | "away";
export type DesktopMode = Exclude<Mode, "away">;
export type ReminderId = "water" | "movement";
