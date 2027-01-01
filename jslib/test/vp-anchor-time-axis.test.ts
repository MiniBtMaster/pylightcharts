import { beforeEach, describe, expect, it } from 'vitest';
import { IndicatorLayer } from '../src/desk/indicator';
import { StubElement, installDom } from './dom';

class FakeSeries {
    data: unknown[] = [];
    kind: string;
    constructor(kind: string) { this.kind = kind; }
    setData(rows: unknown[]): void { this.data = rows; }
    applyOptions(): void { /* noop */ }
    priceToCoordinate(price: number): number { return 300 - price; }
    priceScale() { return { applyOptions: () => undefined, width: () => 0 }; }
    createPriceLine() { return {}; }
    removePriceLine(): void { /* noop */ }
}

describe('VP 隐藏锚定序列跟随时间轴压缩并随删除清理', () => {
    let created: FakeSeries[] = [];
    let removed: FakeSeries[] = [];
    let layer: IndicatorLayer;

    beforeEach(() => {
        installDom();
        created = [];
        removed = [];
        (globalThis as any).window.LightweightCharts = {
            LineSeries: { kind: 'line' },
            HistogramSeries: { kind: 'hist' },
            CandlestickSeries: { kind: 'candles' },
        };
        const pane: any = { index: 0 };
        const chart: any = {
            addSeries: (def: any) => {
                const series = new FakeSeries(def?.kind || 'line');
                created.push(series);
                return series;
            },
            removeSeries: (series: FakeSeries) => { removed.push(series); },
            panes: () => [pane],
            priceScale: () => ({ applyOptions: () => undefined, width: () => 0 }),
            timeScale: () => ({}),
            applyOptions: () => undefined,
        };
        layer = new IndicatorLayer(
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
            { time: 5000, low: 102, high: 104, close: 103 },
            { time: 5060, low: 103, high: 105, close: 104 },
        ] as never);
    });

    it('vpTimes 映射到画布时间，删除 VP 后锚定序列被移除', () => {
        const vpItem = {
            key: 'pi:我的指标/StyleZoo_VP:vp', label: 'StyleZoo_VP',
            kind: 'vp', overlay: true, pane: '', color: '#26a69a',
            data: [],
            vpMatrix: [[1, 2, 3], [2, 3, 4]],
            vpLo: [102, 102], vpHi: [105, 105],
            vpTimes: [5000, 5060], vpBars: 2,
        };
        layer.apply({ type: 'indicator', symbol: 'X', items: [vpItem] } as never);
        const anchor = created.find((series) => series.kind === 'line');
        expect(anchor).toBeTruthy();
        const rows = anchor!.data as Array<{ time: number; value: number }>;
        expect(rows.map((row) => row.time)).toEqual([1120, 1180]);
        expect(rows[0].value).toBe(3);

        layer.apply({ type: 'indicator', symbol: 'X', items: [] } as never);
        expect(removed).toContain(anchor);

        // 再加回来要重新创建（不能复用已删除的死序列）✓
        layer.apply({ type: 'indicator', symbol: 'X', items: [vpItem] } as never);
        expect(created.length).toBeGreaterThan(1);
        const again = created[created.length - 1];
        expect(again).not.toBe(anchor);
        expect((again.data as Array<{ time: number }>).map((r) => r.time))
            .toEqual([1120, 1180]);
    });
});
