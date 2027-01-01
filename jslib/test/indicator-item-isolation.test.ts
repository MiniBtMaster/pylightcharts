/**
 * 第 51 轮：指标前端逐条异常隔离（单条坏序列不中断整批）✓
 */
import { describe, expect, it, vi } from 'vitest';
import { IndicatorLayer } from '../src/desk/indicator';
import { chartPageSharedMethods } from '../src/desk/chart-page-shared';

function bareLayer(): any {
    const layer: any = Object.create(IndicatorLayer.prototype);
    layer.lastValues = new Map();
    layer.theme = () => ({
        background: '', text: '', up: '#0f0', down: '#f00',
    });
    layer._chartTime = (time: number) => time;
    layer._mapRows = (rows: any[]) => rows;
    return layer;
}

describe('IndicatorLayer per-item 异常隔离', () => {
    it('applyLast：一条序列合并抛错，其它指标仍照常更新 ✓', () => {
        const updates: any[] = [];
        const sets: any[] = [];
        const series = {
            data: () => [],
            update: (row: any) => updates.push(row),
        };
        const dropSeries = {
            data: () => [],
            setData: (rows: any[]) => sets.push(rows),
        };
        const layer = bareLayer();
        layer.lastItems = [
            { key: 'BAD', kind: 'line', overlay: true,
                data: [[1, 10]], markers: [] },
            { key: 'GOOD', kind: 'line', overlay: true,
                data: [[1, 10]] },
            { key: 'DROP', kind: 'line', overlay: true,
                data: [[1, 1], [2, 2], [3, 3]] },
        ];
        layer._seriesOf = (key: string) =>
            (key === 'DROP' ? dropSeries : series);
        layer._mergeSignalTail = () => {
            throw new Error('bad signal tail');
        };
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(() => layer.applyLast({
            type: 'indicator', symbol: 'S', mode: 'last',
            items: [
                { key: 'BAD', kind: 'line', overlay: true, markers: [],
                    markersTail: [{ time: 2, value: 1 }],
                    data: [[2, 20]] },
                { key: 'GOOD', kind: 'line', overlay: true,
                    data: [[2, 20]] },
                { key: 'DROP', kind: 'line', overlay: true,
                    dropBefore: 2, data: [[4, 4]] },
            ],
        } as never)).not.toThrow();
        expect(updates).toEqual([{ time: 2, value: 20 }]);
        expect(sets).toHaveLength(1);
        expect(sets[0]).toEqual([
            { time: 2, value: 2 },
            { time: 3, value: 3 },
            { time: 4, value: 4 },
        ]);
        warn.mockRestore();
    });

    it('_replaceSeriesData：单条重建异常被吞掉，其它序列正常 setData ✓', () => {
        const sets: any[] = [];
        const layer = bareLayer();
        layer._seriesOf = () => ({
            setData: (rows: any[]) => sets.push(rows),
        });
        layer._lineDataFor = (item: any) => {
            if (item.key === 'BAD') throw new Error('bad map rows');
            return [{ time: 1, value: 1 }];
        };
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(() => layer._replaceSeriesData(
            { key: 'BAD', kind: 'line', overlay: true },
            { key: 'BAD', kind: 'line', overlay: true, data: [[1, 1]] },
        )).not.toThrow();
        layer._replaceSeriesData(
            { key: 'GOOD', kind: 'line', overlay: true },
            { key: 'GOOD', kind: 'line', overlay: true, data: [[1, 1]] },
        );
        expect(sets).toHaveLength(1);
        expect(sets[0]).toEqual([{ time: 1, value: 1 }]);
        warn.mockRestore();
    });
});


describe('IndicatorLayer 全量 apply 异常隔离 + 错误回调', () => {
    it('apply：单条序列转换抛错，其它指标仍写入且汇总错误 ✓', () => {
        const dataSeen: any[] = [];
        const reported: any[] = [];
        const layer = bareLayer();
        layer.payloadSymbol = 'S';
        layer._fitsBand = () => true;
        layer._applyStyleOverride = () => {};
        layer._dropVpAnchor = () => {};
        layer._dropLegendRow = () => {};
        layer._dropShapeSeries = () => {};
        layer._pruneNativeLegend = () => {};
        layer._applyBands = () => {};
        layer._applyTables = () => {};
        layer._applySpans = () => {};
        layer._applyWatermarks = () => {};
        layer._syncPaneVisibility = () => {};
        layer._dedupeNativeLegend = () => {};
        layer._syncLegendRow = () => {};
        layer._addPane = () => ({ index: 1, series: new Map() });
        layer._addSeriesToPane = () => ({});
        layer._setSeriesData = (_series: any, data: any[]) => dataSeen.push(data);
        layer._family = (key: string) => key;
        layer.overlaySeries = new Map();
        layer.overlayState = new Map();
        layer.panes = new Map();
        layer.candleSeries = new Map();
        layer.shapeSeries = new Map();
        layer.markerSeries = new Map();
        layer.markerPrimitive = new Map();
        layer.legendRows = new Map();
        layer.styleOverrides = new Map();
        layer.paneVisible = new Set(['GOOD']);
        layer._lineDataFor = (item: any) => {
            if (item.key === 'BAD') throw new Error('bad rows');
            return [{ time: 1, value: 2 }];
        };
        layer.onItemError = (item: any, phase: string, error: unknown) =>
            reported.push([item.key, phase, String((error as Error).message)]);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(() => layer.apply({
            type: 'indicator', symbol: 'S',
            items: [
                { key: 'BAD', label: 'bad', kind: 'line', overlay: false,
                    pane: 'GOOD', data: [[1, 1]] },
                null,
                { key: 'GOOD', label: 'good', kind: 'line', overlay: false,
                    pane: 'GOOD', data: [[1, 1]] },
            ],
        } as never)).not.toThrow();
        expect(dataSeen).toHaveLength(1);
        expect(dataSeen[0]).toEqual([{ time: 1, value: 2 }]);
        expect(reported).toHaveLength(1);
        expect(reported[0]).toEqual(['BAD', 'apply', 'bad rows']);
        expect(layer.itemErrorSummary().BAD).toBe(1);
        warn.mockRestore();
    });

    it('页面 _reportIndicatorRenderError 把异常写进图例错误行 ✓', () => {
        const page: any = Object.create(chartPageSharedMethods);
        page.cellLegendRows = [{ textContent: '' }];
        page.legendRows = page.cellLegendRows[0];
        page._renderLegendRows = () => {};
        page._syncIndicatorErrorRows = () => {};
        page._reportIndicatorRenderError(0, { key: 'tv:X' }, 'apply',
            new Error('boom'));
        expect(page._indicatorErrors(0)['tv:X']).toBe('apply: boom');
    });

    it('第 53 轮：下次成功应用 → 清掉页面错误存储与残留 ⚠ 图例行 ✓', () => {
        const page: any = Object.create(chartPageSharedMethods);
        page.cellLegendRows = [{ textContent: '' }];
        page.legendRows = page.cellLegendRows[0];
        let legendRendered = 0;
        let errorRowsSynced = 0;
        page._renderLegendRows = () => { legendRendered += 1; };
        page._syncIndicatorErrorRows = () => { errorRowsSynced += 1; };
        page._reportIndicatorRenderError(0, { key: 'tv:X' }, 'apply',
            new Error('boom'));
        expect(page._indicatorErrors(0)['tv:X']).toBe('apply: boom');
        legendRendered = 0;
        errorRowsSynced = 0;
        page._clearIndicatorRenderError(0, { key: 'tv:X' });
        expect(page._indicatorErrors(0)).toEqual({});
        expect(legendRendered).toBe(1);
        expect(errorRowsSynced).toBe(1);
        // 本来就没有错误时不触发重绘（避免每拍全量刷图例 ✓）
        page._clearIndicatorRenderError(0, { key: 'tv:X' });
        expect(legendRendered).toBe(1);
    });

    it('第 53 轮：_clearItemError 仅在曾经出错时触发 onItemRecovered ✓', () => {
        const layer = bareLayer();
        layer.itemErrorCounts = new Map();
        layer.itemErrorWarnAt = new Map();
        const recovered: string[] = [];
        layer.onItemRecovered = (item: any) => recovered.push(item.key);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        layer._reportItemError({ key: 'A' }, 'apply', new Error('x'));
        layer._clearItemError({ key: 'A' });
        expect(recovered).toEqual(['A']);
        expect(layer.itemErrorSummary().A).toBeUndefined();
        layer._clearItemError({ key: 'A' });
        expect(recovered).toEqual(['A']);
        warn.mockRestore();
    });
});

describe('IndicatorLayer 全局图元逐项隔离（第 53 轮）', () => {
    function globalLayer(): any {
        const layer = bareLayer();
        layer.itemErrorCounts = new Map();
        layer.itemErrorWarnAt = new Map();
        layer.bands = new Map();
        layer.spans = new Map();
        layer.spanSig = new Map();
        layer.panes = new Map();
        layer.overlaySeries = new Map();
        layer.watermarks = new Map();
        layer.tables = new Map();
        layer.tableOffsets = new Map();
        layer.legendRows = new Map();
        layer._makeTableDraggable = () => {};
        const cell: any = { children: [], appendChild(node: any) { node.parentElement = cell; cell.children.push(node); } };
        layer._tableHost = () => cell;
        layer.element = { parentElement: cell };
        return layer;
    }

    it('色带：坏项跳过，后一条正常挂载 ✓', () => {
        const layer = globalLayer();
        const attached: any[] = [];
        layer._seriesOf = (key: string) => key === 'UP'
            ? { attachPrimitive: (fill: any) => attached.push(fill) }
            : { key, priceToCoordinate: () => 0 };
        const bad: any = { key: 'BAD_BAND', kind: 'band', upperKey: 'UP' };
        Object.defineProperty(bad, 'lowerKey', { get() { throw new Error('bad band'); } });
        const failed = new Set<string>();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        layer._applyBands([
            bad,
            { key: 'GOOD_BAND', kind: 'band', upperKey: 'UP', lowerKey: 'LO', color: '#123456' },
        ], failed);
        expect(failed.has('BAD_BAND')).toBe(true);
        expect(layer.bands.has('GOOD_BAND')).toBe(true);
        expect(attached).toHaveLength(1);
        warn.mockRestore();
    });

    it('参考线：坏项跳过，后一条正常创建 ✓', () => {
        const layer = globalLayer();
        layer._paneCarrier = () => ({ createPriceLine: () => ({ line: 1 }) });
        const bad: any = { key: 'BAD_SPAN', kind: 'span' };
        Object.defineProperty(bad, 'spans', { get() { throw new Error('bad span'); } });
        const failed = new Set<string>();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        layer._applySpans([
            bad,
            { key: 'GOOD_SPAN', kind: 'span', spans: [{ price: 10 }] },
        ], failed);
        expect(failed.has('BAD_SPAN')).toBe(true);
        expect(layer.spans.has('GOOD_SPAN')).toBe(true);
        warn.mockRestore();
    });

    it('水印 / 表格：坏项跳过，后续表格与水印仍渲染 ✓', () => {
        const layer = globalLayer();
        const nodes: any[] = [];
        const doc = {
            createElement: () => {
                const node: any = {
                    style: {}, dataset: {}, className: '', innerHTML: '',
                    textContent: '', title: '', parentElement: null,
                    remove() {}, querySelector: () => null,
                };
                nodes.push(node);
                return node;
            },
        };
        vi.stubGlobal('document', doc);
        try {
            const badMark: any = { key: 'BAD_WM', kind: 'watermark' };
            Object.defineProperty(badMark, 'label', { get() { throw new Error('bad wm'); } });
            const badTable: any = { key: 'BAD_TABLE', kind: 'table' };
            Object.defineProperty(badTable, 'rows', { get() { throw new Error('bad table'); } });
            const failed = new Set<string>();
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            layer._applyWatermarks([
                badMark,
                { key: 'GOOD_WM', kind: 'watermark', label: 'W', fontSize: 20 },
            ], failed);
            layer._applyTables([
                badTable,
                { key: 'GOOD_TABLE', kind: 'table', label: 'T', rows: [['a']] },
            ], failed);
            expect(failed.has('BAD_WM')).toBe(true);
            expect(failed.has('BAD_TABLE')).toBe(true);
            expect(layer.watermarks.has('GOOD_WM')).toBe(true);
            expect(layer.tables.has('GOOD_TABLE')).toBe(true);
            expect(layer.tables.get('GOOD_TABLE').innerHTML).toContain('<td>a</td>');
            warn.mockRestore();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('apply：某全局阶段整体抛错，后续阶段与尾部同步仍执行 ✓', () => {
        const layer = bareLayer();
        layer.payloadSymbol = 'S';
        layer._fitsBand = () => true;
        layer._applyStyleOverride = () => {};
        layer._dropVpAnchor = () => {};
        layer._dropLegendRow = () => {};
        layer._dropShapeSeries = () => {};
        layer._pruneNativeLegend = () => {};
        layer._applyFullItem = () => {};
        layer._applyBands = () => { throw new Error('band init boom'); };
        const tables = vi.fn();
        const spans = vi.fn();
        const watermarks = vi.fn();
        const syncPanes = vi.fn();
        const dedupe = vi.fn();
        layer._applyTables = tables;
        layer._applySpans = spans;
        layer._applyWatermarks = watermarks;
        layer._syncPaneVisibility = syncPanes;
        layer._dedupeNativeLegend = dedupe;
        layer.overlaySeries = new Map();
        layer.overlayState = new Map();
        layer.panes = new Map();
        layer.candleSeries = new Map();
        layer.shapeSeries = new Map();
        layer.markerSeries = new Map();
        layer.markerPrimitive = new Map();
        layer.legendRows = new Map();
        layer.styleOverrides = new Map();
        layer.paneVisible = new Set();
        layer._syncLegendRow = () => {};
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(() => layer.apply({
            type: 'indicator', symbol: 'S',
            items: [{ key: 'A', kind: 'line', overlay: true, data: [[1, 1]] }],
        } as never)).not.toThrow();
        expect(tables).toHaveBeenCalled();
        expect(spans).toHaveBeenCalled();
        expect(watermarks).toHaveBeenCalled();
        expect(syncPanes).toHaveBeenCalled();
        expect(dedupe).toHaveBeenCalled();
        warn.mockRestore();
    });
});


describe('IndicatorLayer._mapRows 压缩时间轴去重', () => {
    it('越界时间夹到首尾后只保留最新一条，避免重复时间戳 ✓', () => {
        const layer: any = Object.create(IndicatorLayer.prototype);
        layer.gapAxis = {
            compressed: true,
            toVirtual: (time: number) => {
                if (time < 100) return 100;
                if (time > 200) return 200;
                return time;
            },
        };
        const mapped = layer._mapRows([
            [1, 1], [50, 2], [100, 3], [150, 4], [200, 5], [260, 6],
        ]);
        expect(mapped).toEqual([
            [100, 3], [150, 4], [200, 6],
        ]);
    });
});
