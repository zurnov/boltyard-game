// Importing this module registers every built-in part mesh builder (one per catalogue id).
import './frames';
import './engines';
import './shells';
import './heads';
import './insets';
import './mechanisms';
import './barrels';
import './pack1Frames';
import './pack1Body';
import './pack1Weapons';

export { buildPart, hasPartBuilder, registerPartBuilder } from './registry';
export type { PartAnimInput, PartBuilder, PartView } from './registry';
export type { PartColors } from './kit';
