// Button names in menu prompts (issue #65), as plain text. One small hook so the glyph prompts
// (#64) name the buttons the way the pad in use prints them (prompts.ts menuButtonLabel: ✕ for A
// on a PlayStation pad, B for the bottom button on a Nintendo pad), or as the Settings choice says.

import { menuButtonLabel, type MenuButton } from '../../prompts';
import { prompts } from '../../promptHub';

export type { MenuButton };

/** The name of a pad button as menu hints print it. */
export function padButtonLabel(b: MenuButton): string {
  const ctx = prompts.context;
  return menuButtonLabel(b, ctx.family, ctx.padId);
}
