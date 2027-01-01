import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VpOverlay } from '../src/desk/vp-overlay';
import { setThemeOverrideState } from '../src/desk/theme-mode';

describe('VpOverlay 画线工具风格（贴 Y 轴左侧 / 水平镜像 / 文本数据）', () => {
    let rafQueue: Array<() => void> = [];
    let fillRects: Array<{ x: number; y: number; w: number; h: number; color: string }> = [];
    let fillTexts: string[] = [];
    let strokeRects: Array<{ x: number; y: number; w: number; h: number }> = [];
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
        fillRects = [];
        fillTexts = [];
        strokeRects = [];
        const ctx: any = {
            fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
            textBaseline: '', textAlign: '', globalAlpha: 1,
            setTransform: () => {}, clearRect: () => {},
            fillRect: function (x: number, y: number, w: number, h: number) {
                fillRects.push({ x, y, w, h, color: String(this.fillStyle) });
            },
            strokeRect: function (x: number, y: number, w: number, h: number) {
                strokeRects.push({ x, y, w, h });
            },
            beginPath: () => {}, moveTo: () => {}, lineTo: () => {},
            stroke: () => {}, setLineDash: () => {},
            measureText: (text: string) => ({ width: String(text).length * 6 }),
            fillText: (text: string) => { fillTexts.push(String(text)); },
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

    function makeOverlay(theme: () => string = () => 'dark') {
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
        const overlay = new VpOverlay(host, chart, theme);
        overlay.resize();
        flushRaf();
        return overlay;
    }

    const bars = [
        { time: 1, open: 100, high: 103, low: 99, close: 102, volume: 10 },
        { time: 2, open: 102, high: 106, low: 101, close: 101, volume: 20 },
        { time: 3, open: 101, high: 104, low: 100, close: 103, volume: 30 },
    ];

    it('锚定在 Y 轴左侧（xRight），水平镜像向左生长，并带 VAH/POC/VAL 文本', () => {
        const overlay = makeOverlay();
        overlay.setBars(bars);
        overlay.setData({
            matrix: [[1, 2, 3], [2, 8, 4], [3, 5, 6]],
            lo: [100, 100, 100], hi: [106, 106, 106],
            times: [1, 2, 3], windowBars: 3,
            style: {
                poc_color: '#f5a623', fill_alpha: 0.72,
                bin_ratio: 0.88, profile_frac: 0.3, show_labels: true,
            },
        });
        flushRaf();
        expect(fillRects.length).toBeGreaterThan(0);
        const maxRight = Math.max(...fillRects.map((r) => r.x + r.w));
        expect(maxRight).toBeLessThanOrEqual(300);   // 不超过 Y 轴左侧
        expect(maxRight).toBeGreaterThan(290);       // 紧贴 Y 轴左侧
        // 分上涨 / 下跌两色（画线工具风格）✓
        const colors = new Set(fillRects.map((r) => r.color));
        expect([...colors].some((color) => color.includes('38, 166, 154'))).toBe(true);
        expect([...colors].some((color) => color.includes('239, 83, 80'))).toBe(true);
        // 文本数据保留 ✓
        const joined = fillTexts.join(' | ');
        expect(joined).toContain('VP ·');
        expect(joined).toContain('VAH');
        expect(joined).toContain('POC');
        expect(joined).toContain('VAL');
        expect(joined).toMatch(/价值区|Value Area/);
        expect(joined).toMatch(/总量|Total Volume/);
    });

    it('VP 指标图不画柱体范围外框（仅标签可带框，画线工具不受影响）✓', () => {
        const overlay = makeOverlay();
        overlay.setBars(bars);
        overlay.setData({
            matrix: [[1, 2, 3], [2, 8, 4], [3, 5, 6]],
            lo: [100, 100, 100], hi: [106, 106, 106],
            times: [1, 2, 3], windowBars: 3,
            style: { profile_frac: 0.3, bin_ratio: 0.88, show_labels: false },
        });
        flushRaf();
        expect(fillRects.length).toBeGreaterThan(0);
        // 关闭标签后不应再有任何 strokeRect（外框已彻底移除）✓
        expect(strokeRects).toEqual([]);
    });

    it('自定义浅色主题（graphite + 浅底覆盖）VP 文本标签用浅色背景 ✓', () => {
        setThemeOverrideState({
            contrast: 50, background: '#ffffff', accent: '#3b82f6',
            polarity: 'light',
        });
        try {
            const overlay = makeOverlay(() => 'graphite');
            overlay.setBars(bars);
            overlay.setData({
                matrix: [[1, 2, 3], [2, 8, 4], [3, 5, 6]],
                lo: [100, 100, 100], hi: [106, 106, 106],
                times: [1, 2, 3], windowBars: 3,
                style: {
                    poc_color: '#f5a623', fill_alpha: 0.72,
                    bin_ratio: 0.88, profile_frac: 0.3, show_labels: true,
                },
            });
            flushRaf();
            const colors = fillRects.map((r) => r.color);
            expect(colors).toContain('rgba(255,255,255,0.88)');
            expect(colors).not.toContain('rgba(20,24,31,0.82)');
        } finally {
            setThemeOverrideState(null);
        }
    });

    it('鼠标移到历史 K 线 → 动态切换到那一行的分布', () => {
        const overlay = makeOverlay();
        overlay.setBars(bars);
        overlay.setData({
            matrix: [[1, 2, 3], [2, 20, 4], [3, 5, 6]],
            lo: [100, 100, 100], hi: [106, 106, 106],
            times: [1, 2, 3], windowBars: 3,
            style: { profile_frac: 0.3, bin_ratio: 0.88 },
        });
        flushRaf();
        const last = overlay.lastPaint!;
        expect(last.row).toBe(2);
        expect(last.peak).toBe(6);      // 第 3 行峰值 6
        overlay.onCrosshair(1);
        flushRaf();
        expect(overlay.lastPaint!.row).toBe(0);
        expect(overlay.lastPaint!.peak).toBe(3);
        overlay.onCrosshair(2);
        flushRaf();
        expect(overlay.lastPaint!.row).toBe(1);
        expect(overlay.lastPaint!.peak).toBe(20);
        expect(overlay.lastPaint!.totalVolume).toBe(26);
        expect(overlay.lastPaint!.pocPrice).toBeGreaterThan(100);
        expect(overlay.lastPaint!.valueAreaLow)
            .toBeLessThanOrEqual(overlay.lastPaint!.pocPrice);
        expect(overlay.lastPaint!.valueAreaHigh)
            .toBeGreaterThanOrEqual(overlay.lastPaint!.pocPrice);
    });
});
