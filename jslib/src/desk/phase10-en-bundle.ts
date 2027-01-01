/** Phase 10 English dictionary (lazy chunk `desk-phase10-en.js`) ✓ */
import { PHASE10_EN } from './i18n/phase10-dict';
import { registerUiEnBundle } from './ui-i18n-client';

registerUiEnBundle(PHASE10_EN);

const bundle = { PHASE10_EN };

(window as unknown as { DeskPhase10En?: typeof bundle }).DeskPhase10En = bundle;
