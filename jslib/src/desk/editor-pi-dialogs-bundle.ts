/** PI 模型 / 技能对话框按需 chunk（IIFE → 全局 `DeskEditorPiDialogs`）✓ */
import { PiModelsDialog } from './pi-models';
import { PiSkillsDialog } from './pi-skills';

const bundle = { PiModelsDialog, PiSkillsDialog };

(window as unknown as { DeskEditorPiDialogs?: typeof bundle })
    .DeskEditorPiDialogs = bundle;
