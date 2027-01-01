import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VpOverlay } from '../src/desk/vp-overlay';

/**
 * VP 回放行为：
 * - 没有鼠标跟随（或鼠标不在当前 K 线范围内）→ 跟随当前最新 K 线（回放进度）；
 * - 鼠标在 K 线范围内 → 优先跟随鼠标所在那一根；
 * - 回放推进 / 实时来新 K 线 → 无需鼠标事件也会自动重画。
 */
describe('VpOverlay 回放自动更新与鼠标优先级', () => {
    let rafQueue: Array<() => void> = [];
    const originalWindow = (globalThis as any).window;
    const originalDocument = (globalThis as any).document;

    const flushRaf = (): void => {
        let guard = 0;
        while (rafQueue.length && guard < 20) {
            guard += 1;
            const jobs = rafQueue;
            rafQueue = [];
            jobs.forEach((job) => job());
        }
    };

    beforeEach(() => {
        rafQueue = [];
        const ctx: any = {
            fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
            textBaseline: '', textAlign: '', globalAlpha: 1,
            setTransform: () => {}, clearRect: () => {},
            fillRect: () => {}, strokeRect: () => {},
            beginPath: () => {}, moveTo: () => {}, lineTo: () => {},
            stroke: () => {}, setLineDash: () => {},
            measureText: (text: string) => ({ width: String(text).length * 6 }),
            fillText: () => {},
        };
        const canvas: any = {
            className: '', style: {}, width: 0, height: 0,
            getContext: () => ctx, remove: () => {},
        };
        (globalThis as any).document = {
            createElement: () => canvas,
        };
        (globalThis as any).window = {
            devicePixelRatio: 1,
            requestAnimationFrame: (cb: () => void) => {
                rafQueue.push(cb);
                return rafQueue.length;
            },
            LightweightCharts: { LineSeries: class {} },
            localStorage: { getItem: () => null, setItem: () => {} },
        };
    });

    afterEach(() => {
        (globalThis as any).window = originalWindow;
        (globalThis as any).document = originalDocument;
    });

    function makeOverlay() {
        const series = {
            setData: () => {},
            priceToCoordinate: (price: number) => 300 - (price - 100) * 15,
        };
        const chart: any = {
            addSeries: () => series,
            removeSeries: () => {},
            timeScale: () => ({ width: () => 300, height: () => 300 }),
        };
        const host: any = {
            style: { position: '' },
            appendChild: () => {},
            getBoundingClientRect: () => ({ width: 400, height: 300 }),
        };
        const overlay = new VpOverlay(host, chart, () => 'dark');
        overlay.resize();
        flushRaf();
        return overlay;
    }

    const bar = (time: number) => ({
        time, open: 100, high: 106, low: 99, close: 102, volume: 10,
    });

    // 3 行分布：总量分别是 1 / 2 / 3（便于从 lastPaint 验证画的是哪一行）
    const data = {
        matrix: [[1, 0, 0], [2, 0, 0], [3, 0, 0]],
        lo: [100, 100, 100],
        hi: [106, 106, 106],
        times: [10, 20, 30],
        windowBars: 3,
        style: { profile_frac: 0.3, bin_ratio: 0.88, show_labels: false },
    };

    it('回放推进（bars 增加新 K 线）→ 无鼠标事件也自动画当前最新一根，而非矩阵末行', () => {
        const overlay = makeOverlay();
        // 回放进度只到第 2 根（时间 20）；vpMatrix 是整段（含未来的 30）
        overlay.setBars([bar(10), bar(20)]);
        overlay.setData(data);
        flushRaf();
        expect(overlay.lastPaint?.row).toBe(1);
        expect(overlay.lastPaint?.totalVolume).toBe(2);

        // 回放再前进一步：只调用 setBars（页面每拍 setData 也会跟着来）
        overlay.setBars([bar(10), bar(20), bar(30)]);
        flushRaf();
        expect(overlay.lastPaint?.row).toBe(2);
        expect(overlay.lastPaint?.totalVolume).toBe(3);
    });

    it('鼠标在 K 线范围内优先跟随鼠标；回放推进不抢走鼠标跟随', () => {
        const overlay = makeOverlay();
        overlay.setBars([bar(10), bar(20)]);
        overlay.setData(data);
        flushRaf();
        overlay.onCrosshair(10);
        flushRaf();
        expect(overlay.lastPaint?.row).toBe(0);
        expect(overlay.lastPaint?.totalVolume).toBe(1);

        // 回放推进到第 3 根，但鼠标仍在时间 10 的历史 K 线上 → 保持鼠标跟随
        overlay.setBars([bar(10), bar(20), bar(30)]);
        flushRaf();
        expect(overlay.lastPaint?.row).toBe(0);
        expect(overlay.lastPaint?.totalVolume).toBe(1);
    });

    it('鼠标时间不在当前 K 线范围内（右侧空白 / 未来行 / 左侧）→ 回落到最新行情', () => {
        const overlay = makeOverlay();
        overlay.setBars([bar(10), bar(20)]);
        overlay.setData(data);
        flushRaf();

        // 鼠标时间指向尚未放出来的未来 K 线（整段矩阵里有，但当前回放没有）
        overlay.onCrosshair(30);
        flushRaf();
        expect(overlay.lastPaint?.row).toBe(1);
        expect(overlay.lastPaint?.totalVolume).toBe(2);

        overlay.onCrosshair(99);
        flushRaf();
        expect(overlay.lastPaint?.row).toBe(1);

        overlay.onCrosshair(5);
        flushRaf();
        expect(overlay.lastPaint?.row).toBe(1);

        // 回放推进到最新一根，鼠标仍不在范围内 → 自动画最新一根的分布
        overlay.setBars([bar(10), bar(20), bar(30)]);
        flushRaf();
        expect(overlay.lastPaint?.row).toBe(2);
        expect(overlay.lastPaint?.totalVolume).toBe(3);

        // 鼠标离开图表（null）→ 仍然按最新一根
        overlay.onCrosshair(null);
        flushRaf();
        expect(overlay.lastPaint?.row).toBe(2);
    });
});
