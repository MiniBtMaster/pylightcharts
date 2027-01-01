/**
 * 第 52 轮：PI 模型 / 技能对话框拆为独立懒加载 chunk ✓
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { installDom } from './dom';
import { PiModelsDialog, PiSkillsDialog } from '../src/desk/editor-pi-dialogs-lazy';

function lastScript(): any {
    const nodes = (document.head as any).children;
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
        if (nodes[i]?.tagName === 'script') return nodes[i];
    }
    return null;
}

async function flush(): Promise<void> {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
    installDom();
    delete (window as any).DeskEditorPiDialogs;
});

describe('PI 模型 / 技能对话框懒加载', () => {
    it('加载 desk-editor-pi-dialogs.js 且排队方法按原顺序回放 ✓', async () => {
        const calls: any[] = [];
        class FakeModels {
            constructor(options: any) { calls.push(['models:ctor', !!options]); }
            setData(patch: any) { calls.push(['models:setData', patch.active]); }
            setOffline(text?: string) { calls.push(['models:offline', text]); }
            open() { calls.push(['models:open']); }
        }
        class FakeSkills {
            setSkills(patch: any) { calls.push(['skills:setSkills', patch.dir]); }
            open() { calls.push(['skills:open']); }
        }
        const models: any = new PiModelsDialog({ theme: 'dark' });
        models.setData({ active: 'p1' });
        models.open();
        const second: any = new PiModelsDialog({ theme: 'dark' });
        second.setOffline('offline');
        const script = lastScript();
        expect(script).toBeTruthy();
        expect(String(script.src)).toContain('desk-editor-pi-dialogs.js');
        // 同一 chunk 排队只注入一次脚本
        const skills: any = new PiSkillsDialog({ theme: 'dark' });
        skills.setSkills({ dir: '/skills' });
        skills.open();
        expect(lastScript()).toBe(script);
        (window as any).DeskEditorPiDialogs = {
            PiModelsDialog: FakeModels, PiSkillsDialog: FakeSkills,
        };
        script.onload();
        await flush();
        expect(calls).toEqual([
            ['models:ctor', true],
            ['models:setData', 'p1'],
            ['models:open'],
            ['models:ctor', true],
            ['models:offline', 'offline'],
            ['skills:setSkills', '/skills'],
            ['skills:open'],
        ]);
    });
});
