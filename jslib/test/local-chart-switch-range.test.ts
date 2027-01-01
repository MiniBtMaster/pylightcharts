/**
 * 本地图表切页恢复可视范围（2027-01-02 用户实测）：
 * 从本地图表切去别的页再切回来，只剩最后两根巨型 K 线。
 * 隐藏时采样、显示时恢复；重复 hide / 已显示再次 show 不能覆盖或回退用户视窗 ✓
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { installDom } from './dom';

let LocalChartPage: any;
beforeAll(async () => {
    installDom();
    ({ LocalChartPage } = await import('../src/desk/local-chart-page'));
});

function makePage(initial: Array<{ from: number; to: number }>) {
    const states = initial.map((range) => ({
        range: { ...range }, sets: [] as Array<{ from: number; to: number }>,
    }));
    const page: any = Object.create(LocalChartPage.prototype);
    page.element = { style: { display: '' } };
    page.attached = true;
    page.pageHidden = false;
    page.pageViewRanges = [];
    page.resize = () => undefined;
    page.cells = states.map((state) => ({
        chart: {
            timeScale: () => ({
                getVisibleLogicalRange: () => ({ ...state.range }),
                setVisibleLogicalRange: (range: { from: number; to: number }) => {
                    state.sets.push({ ...range });
                    state.range = { ...range };
                },
            }),
        },
    }));
    return { page, states };
}

describe('LocalChartPage 切页保留可视范围', () => {
    it('hide 采样 → show 恢复每格上一次的范围 ✓', () => {
        const { page, states } = makePage([
            { from: 100, to: 220 }, { from: 300, to: 420 },
        ]);
        page.hide();
        expect(page.element.style.display).toBe('none');
        expect(page.pageViewRanges).toEqual([
            { from: 100, to: 220 }, { from: 300, to: 420 },
        ]);
        // 模拟隐藏期间视口被带偏成只剩两根
        states[0].range = { from: 498, to: 500 };
        states[1].range = { from: 698, to: 700 };
        // 首次显示：走 2×rAF + 400ms 定时器；测试里直接观察恢复后的结果
        page._restoreViewRangesSoon = (ranges: unknown) => page._restoreViewRanges(ranges);
        page.show();
        expect(page.element.style.display).toBe('');
        expect(states[0].range).toEqual({ from: 100, to: 220 });
        expect(states[1].range).toEqual({ from: 300, to: 420 });
    });

    it('隐藏态重复 hide 不重新采样坏范围 ✓', () => {
        const { page, states } = makePage([{ from: 10, to: 110 }]);
        page.hide();
        states[0].range = { from: 199, to: 200 };
        page.hide();
        expect(page.pageViewRanges).toEqual([{ from: 10, to: 110 }]);
        page._restoreViewRangesSoon = (ranges: unknown) => page._restoreViewRanges(ranges);
        page.show();
        expect(states[0].range).toEqual({ from: 10, to: 110 });
    });

    it('页面已显示时再次 show 不把用户当前缩放拉回旧范围 ✓', () => {
        const { page, states } = makePage([{ from: 10, to: 110 }]);
        page.hide();
        page._restoreViewRangesSoon = (ranges: unknown) => page._restoreViewRanges(ranges);
        page.show();
        states[0].range = { from: 50, to: 70 };
        states[0].sets.length = 0;
        page.show();
        expect(states[0].sets).toEqual([]);
        expect(states[0].range).toEqual({ from: 50, to: 70 });
    });
});
