/**
 * 第 52 轮：键盘精灵拆为独立懒加载 chunk（desk-chart-sprite.js）✓
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { installDom } from './dom';
import { KeyboardSprite, chartDialogsLoaded } from '../src/desk/chart-dialogs-lazy';

function lastScript(): any {
    const nodes = (document.head as any).children;
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
        if (nodes[i]?.tagName === 'script') return nodes[i];
    }
    return null;
}

beforeEach(() => {
    installDom();
    delete (window as any).DeskChartDialogs;
    delete (window as any).DeskChartSprite;
});

describe('KeyboardSprite 独立懒加载', () => {
    it('首次按空格加载 desk-chart-sprite.js，构造后按序回放方法 ✓', async () => {
        const calls: any[] = [];
        class FakeSprite {
            constructor(options: any) { calls.push(['ctor', !!options]); }
            open() { calls.push(['open']); }
            setResults(items: any[]) { calls.push(['setResults', items]); }
        }
        const sprite: any = new KeyboardSprite({ onPick: () => {} });
        sprite.open();
        sprite.setResults([{ kind: 'indicator', key: 'MA', label: 'MA' }]);
        const script = lastScript();
        expect(script).toBeTruthy();
        expect(String(script.src)).toContain('desk-chart-sprite.js');
        expect(chartDialogsLoaded()).toBe(false);
        (window as any).DeskChartSprite = { KeyboardSprite: FakeSprite };
        script.onload();
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(calls).toEqual([
            ['ctor', true],
            ['open'],
            ['setResults', [{ kind: 'indicator', key: 'MA', label: 'MA' }]],
        ]);
        expect(chartDialogsLoaded()).toBe(true);
    });
});
