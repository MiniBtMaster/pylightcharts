import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VpOverlay } from '../src/desk/vp-overlay';
import { IndicatorLayer } from '../src/desk/indicator';
import { StubElement, installDom } from './dom';

describe('VpOverlay 副图 VP（MACD 柱体 VP：同副图 Y 轴 + 正负着色）', () => {
    let rafQueue: Array<() => void> = [];
    let fillRects: Array<{ x: number; y: number; w: number; h: number; color: string }> = [];
    let clipRects: Array<{ x: number; y: number; w: number; h: number }> = [];
    let translates: Array<{ x: number; y: number }> = [];
    let addedSeries: Array<{ options: any; pane?: number }> = [];
    let removedSeries = 0;
    const originalWindow = (globalThis as any).window;
    const originalDocument = (globalThis as any).document;

    const flushRaf = (): void => {
        let guard = 0;
        while (rafQueue.length && guard < 30) {
            guard += 1;
            const jobs = rafQueue;
            rafQueue = [];
            jobs.forEach((job) => job());
        }
    };

    beforeEach(() => {
        rafQueue = [];
        fillRects = [];
        clipRects = [];
        translates = [];
        addedSeries = [];
        removedSeries = 0;
        const ctx: any = {
            fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
            textBaseline: '', textAlign: '', globalAlpha: 1,
            __ty: 0,
            setTransform: () => {},
            clearRect: () => {},
            save: () => {},
            restore: () => { ctx.__ty = 0; },
            translate: (_x: number, y: number) => {
                ctx.__ty += y;
                translates.push({ x: _x, y });
            },
            beginPath: () => {},
            rect: (x: number, y: number, w: number, h: number) => {
                clipRects.push({ x, y, w, h });
            },
            clip: () => {},
            fillRect: function (x: number, y: number, w: number, h: number) {
                fillRects.push({
                    x, y: y + ctx.__ty, w, h, color: String(this.fillStyle),
                });
            },
            strokeRect: () => {},
            moveTo: () => {}, lineTo: () => {},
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

    function makeOverlay(paneRect: { top: number; left: number; width: number; height: number }) {
        const series = {
            setData: () => {},
            // LWC v5：series.priceToCoordinate 返回的是**相对所在 pane 顶部**的坐标
            priceToCoordinate: (price: number) => 180 - (price - 100) * 16,
        };
        const paneEl = {
            getBoundingClientRect: () => paneRect,
        };
        const chart: any = {
            addSeries: (def: any, options: any, pane?: number) => {
                addedSeries.push({ options, pane });
                return series;
            },
            removeSeries: () => { removedSeries += 1; },
            panes: () => [{ getHTMLElement: () => null }, { getHTMLElement: () => paneEl }],
            timeScale: () => ({ width: () => 400, height: () => 200 }),
        };
        const host: any = {
            style: { position: '' },
            appendChild: () => {},
            getBoundingClientRect: () => ({ top: 0, left: 0, width: 400, height: 500 }),
        };
        return { overlay: new VpOverlay(host, chart, () => 'dark'), series };
    }

    it('挂到副图 pane：隐藏映射序列传 paneIndex 且不参与副图自动缩放', () => {
        const { overlay } = makeOverlay({ top: 300, left: 0, width: 400, height: 200 });
        overlay.resize();
        flushRaf();
        overlay.setPane(1);
        overlay.setBars([{ time: 1, close: 105 }]);
        overlay.setData({
            matrix: [[1, 1, 1, 1]],
            lo: [100], hi: [110], times: [1], windowBars: 1,
            style: { show_labels: false, profile_frac: 0.3, bin_ratio: 0.88 },
        });
        flushRaf();
        expect(addedSeries.length).toBe(1);
        expect(addedSeries[0].pane).toBe(1);
        expect(typeof addedSeries[0].options.autoscaleInfoProvider).toBe('function');
        expect(addedSeries[0].options.autoscaleInfoProvider()).toBeNull();
        // 裁剪在副图区域内，并平移 paneTop=300（局部 y 0..200 → 画布 300..500）
        expect(clipRects[clipRects.length - 1]).toEqual({ x: 0, y: 300, w: 400, h: 200 });
        expect(translates.length).toBeGreaterThan(0);
        expect(fillRects.length).toBeGreaterThan(0);
        expect(Math.min(...fillRects.map((r) => r.y))).toBeGreaterThanOrEqual(300);
        expect(Math.max(...fillRects.map((r) => r.y))).toBeLessThanOrEqual(500);
    });

    it('color_mode=sign：按档位中心正负着色（正绿负红），不依赖 K 线涨跌', () => {
        const { overlay } = makeOverlay({ top: 0, left: 0, width: 400, height: 300 });
        overlay.resize();
        flushRaf();
        overlay.setBars([{ time: 1, open: 110, close: 100, high: 110, low: 100, volume: 100 }]);
        overlay.setData({
            matrix: [[5, 5, 5, 5]],
            lo: [-10], hi: [10], times: [1], windowBars: 1,
            style: {
                color_mode: 'sign', show_labels: false,
                up_color: '#26a69a', down_color: '#ef5350',
                fill_alpha: 0.55, profile_frac: 0.3, bin_ratio: 0.88,
            },
        });
        flushRaf();
        const colors = fillRects.map((r) => r.color);
        expect(colors.filter((c) => c.includes('38, 166, 154')).length).toBe(2);
        expect(colors.filter((c) => c.includes('239, 83, 80')).length).toBe(2);
    });

    it('setData(null) 会移除隐藏映射序列，重新补数据后在正确 pane 重建', () => {
        const { overlay } = makeOverlay({ top: 300, left: 0, width: 400, height: 200 });
        overlay.resize();
        flushRaf();
        overlay.setPane(1);
        overlay.setBars([{ time: 1, close: 105 }]);
        overlay.setData({
            matrix: [[1, 1, 1, 1]], lo: [100], hi: [110], times: [1], windowBars: 1,
            style: { show_labels: false },
        });
        flushRaf();
        expect(addedSeries.length).toBe(1);
        overlay.setData(null);
        expect(removedSeries).toBe(1);
        // 同 pane 重新来数据：setBars 需重新给新序列灌数据（barsSig 已重置）
        overlay.setBars([{ time: 1, close: 105 }]);
        overlay.setData({
            matrix: [[1, 1, 1, 1]], lo: [100], hi: [110], times: [1], windowBars: 1,
            style: { show_labels: false },
        });
        flushRaf();
        expect(addedSeries.length).toBe(2);
        expect(addedSeries[1].pane).toBe(1);
    });
});

describe('IndicatorLayer：副图 VP 占 pane 且 paneIndexForKey 可定位', () => {
    beforeEach(() => {
        installDom();
        (globalThis as any).window.LightweightCharts = {
            LineSeries: { kind: 'line' },
            HistogramSeries: { kind: 'hist' },
        };
    });

    it('overlay=false 的 VP 会创建同 pane 并返回其 pane 下标', () => {
        const panes: any[] = [{ index: 0 }];
        const seriesCalls: Array<{ def: any; options: any; pane?: number }> = [];
        const chart: any = {
            addPane: () => {
                panes.push({ index: panes.length });
            },
            addSeries: (def: any, options: any, pane?: number) => {
                seriesCalls.push({ def, options, pane });
                return {
                    setData: () => {}, applyOptions: () => {},
                    priceScale: () => ({ applyOptions: () => {}, width: () => 0 }),
                    createPriceLine: () => ({}), removePriceLine: () => {},
                };
            },
            removeSeries: () => {},
            panes: () => panes,
            priceScale: () => ({ applyOptions: () => undefined, width: () => 0 }),
            timeScale: () => ({}),
            applyOptions: () => undefined,
        };
        const layer = new IndicatorLayer(
            new StubElement('div') as never,
            () => chart,
            () => ({ background: '#000', text: '#fff',
                     up: '#26a69a', down: '#ef5350' }),
            () => null,
            () => null,
        );
        layer.setBars([
            { time: 1000, low: 100, high: 102, close: 101 },
            { time: 1060, low: 101, high: 103, close: 102 },
        ] as never);
        const vpItem = {
            key: 'pi:我的指标/MACDHistVP:vp', label: 'MACDHistVP.vp',
            kind: 'vp', overlay: false, pane: 'MACDHistVP', color: '#26a69a',
            source: 'pi:我的指标/MACDHistVP',
            data: [],
            vpMatrix: [[1, 2, 3], [2, 3, 4]],
            vpLo: [-1, -1], vpHi: [1, 1],
            vpTimes: [1000, 1060], vpBars: 2,
        };
        layer.apply({ type: 'indicator', symbol: 'X', items: [vpItem] } as never);
        expect(layer.paneIndexForKey('MACDHistVP')).toBe(1);
        // 图例锚定序列仍在主图（pane 未指定 = 0）；不能强行塞副图
        expect(seriesCalls[0].pane).toBeUndefined();
    });
});
