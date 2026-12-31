// Minimal ambient declarations so pure sim/shared code can log without pulling in
// the DOM lib or @types/node (see tsconfig.sim.json). Both browser and Node provide these.
declare const console: {
  log(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
};
