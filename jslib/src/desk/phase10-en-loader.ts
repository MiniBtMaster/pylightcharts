/** Lazy loader for the Phase 10 English dictionary chunk (`desk-phase10-en.js`). */
import { getAppLanguage } from './app-language';
import { cachedPageBundle, loadPageBundle } from './lazy-page';

export interface Phase10EnBundle {
    PHASE10_EN: Record<string, string>;
}

const GLOBAL_NAME = 'DeskPhase10En';
const FILE = 'desk-phase10-en.js';

let enDictionary: Promise<Phase10EnBundle | null> | null = null;

export function ensurePhase10EnDict(): Promise<Phase10EnBundle | null> {
    if (getAppLanguage() !== 'en') return Promise.resolve(null);
    if (cachedPageBundle<Phase10EnBundle>(GLOBAL_NAME)) {
        return Promise.resolve(cachedPageBundle<Phase10EnBundle>(GLOBAL_NAME));
    }
    if (!enDictionary) {
        enDictionary = loadPageBundle<Phase10EnBundle>(
            'phase10-en', FILE, GLOBAL_NAME)
            .catch((error) => {
                enDictionary = null;
                console.warn('[desk] Phase 10 English dictionary failed to load', error);
                return null;
            });
    }
    return enDictionary;
}

/** Test helper: clear cached load promise (not used at runtime). */
export function resetPhase10EnDictLoader(): void {
    enDictionary = null;
}
