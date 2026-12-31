// Issue #80: whether to spare the player extra camera motion (the kill cam is skipped). It follows
// the Reduced motion setting (issue #61: Auto / On / Off, resolved against the OS preference in
// ui/motion.ts), which marks <html> with `by-calm` while reduced motion is on.

export function reducedMotionPreferred(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('by-calm');
}
