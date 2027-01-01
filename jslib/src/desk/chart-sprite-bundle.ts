/** 键盘精灵（空格键）独立按需 chunk（IIFE → 全局 `DeskChartSprite`）✓ */
import { KeyboardSprite } from './keyboard-sprite';

const bundle = { KeyboardSprite };

(window as unknown as { DeskChartSprite?: typeof bundle })
    .DeskChartSprite = bundle;
