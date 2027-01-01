import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { installDom } from './dom';
import {
    indicatorErrorRows, indicatorErrorSignature,
    normalizeIndicatorErrorParams, normalizeIndicatorErrors,
} from '../src/desk/indicator-errors';
import { chartPageSharedMethods } from '../src/desk/chart-page-shared';

function fakePage(over: Record<string, unknown> = {}) {
    const calls: Array<Record<string, unknown>> = [];
    const page: any = {
        __localChartPage: false,
        options: {
            symbol: 'SHFE.a',
            pageId: 'chart:SHFE.a',
            onCommand: (cmd: string, payload: Record<string, unknown>) => {
                calls.push({ cmd, ...payload });
            },
            onToast: (level: string, text: string) =>
                calls.push({ toast: `${level}:${text}` }),
        },
        cellSymbols: ['SHFE.a'],
        symbolForCell(cell: number) {
            return this.cellSymbols[cell] || '';
        },
        _calls: calls,
        ...over,
    };
    Object.setPrototypeOf(page, chartPageSharedMethods);
    return page;
}

describe('A6 指标错误图例与重试', () => {
    it('错误列表归一化 / 排序 / 参数保留', () => {
        const raw = normalizeIndicatorErrors({
            b: 'boom', a: '  fail  ', empty: '', bad: null,
        });
        expect(raw).toEqual({ b: 'boom', a: 'fail' });
        const params = normalizeIndicatorErrorParams({
            a: { length: 20 }, b: 'bad',
        }, raw);
        expect(params.a).toEqual({ length: 20 });
        expect(params.b).toEqual({});
        const rows = indicatorErrorRows(raw, params);
        expect(rows.map((row) => row.key)).toEqual(['a', 'b']);
        expect(rows[0]).toMatchObject({
            label: 'a', message: 'fail', params: { length: 20 },
        });
        expect(indicatorErrorSignature(raw, params)).toContain('a=fail');
    });

    it('页面保存错误 + 参数，清除后签名消失', () => {
        installDom();
        const page = fakePage();
        page._setIndicatorErrors(0, {
            errors: { 'tv:MACD': '数据不足' },
            errorParams: { 'tv:MACD': { fast: 12 } },
        });
        expect(page._indicatorErrors(0)).toEqual({ 'tv:MACD': '数据不足' });
        expect(page._indicatorErrorParams(0)['tv:MACD']).toEqual({ fast: 12 });
        expect(page._indicatorErrorSignature(0)).toContain('数据不足');
        page._setIndicatorErrors(0, { errors: {} });
        expect(page._indicatorErrors(0)).toEqual({});
        expect(page._indicatorErrorSignature(0)).toBe('');
    });

    it('渲染失败图例行并点击重试发送 add_indicator(update)', () => {
        installDom();
        const page = fakePage();
        const host = document.createElement('div');
        page._setIndicatorErrors(0, {
            errors: { 'tv:MACD': 'ValueError: boom' },
            errorParams: { 'tv:MACD': { fast: 12 } },
        });
        page._syncIndicatorErrorRows(host, 0);
        const rows = host.querySelectorAll('.desk-legend-error');
        expect(rows).toHaveLength(1);
        expect(rows[0].textContent).toContain('⚠ tv 计算失败');
        expect(rows[0].textContent).toContain('ValueError: boom');
        const retry = rows[0].querySelector(
            '.desk-legend-error-retry') as HTMLElement;
        expect(retry).toBeTruthy();
        retry.click();
        const retryCall = page._calls.find((row) => row.cmd === 'add_indicator');
        expect(retryCall).toBeTruthy();
        expect(retryCall!.key).toBe('tv:MACD');
        expect(retryCall!.params).toEqual({ fast: 12 });
        expect(retryCall!.update).toBe(true);
        expect(retryCall!.cell).toBe(0);

        // 同一个 host 再同步会替换而不是叠加旧行 ✓
        page._setIndicatorErrors(0, { errors: [] });
        page._syncIndicatorErrorRows(host, 0);
        expect(host.querySelectorAll('.desk-legend-error')).toHaveLength(0);
    });

    it('第 59 轮：指标移除 / 替换后清理陈旧错误，保留存活与刚下发错误', () => {
        installDom();
        const page = fakePage();
        page.cellLegendRows = [{ textContent: '' }];
        page.legendRows = page.cellLegendRows[0];
        let rendered = 0;
        page._renderLegendRows = () => { rendered += 1; };
        page._reportIndicatorRenderError(0, { key: 'REMOVED' }, 'apply',
            new Error('renderer boom'));
        page._reportIndicatorRenderError(0, { key: 'KEEP' }, 'apply',
            new Error('still bad'));
        page.cellIndicatorErrorParams = [{ REMOVED: { fast: 12 }, KEEP: { slow: 26 } }];
        page.renderErrorAt['0:REMOVED'] = Date.now();
        rendered = 0;
        page._pruneIndicatorErrors(0, new Set([
            'KEEP', 'tv:NEW', 'tv:NEW_FAILED',
        ]));
        expect(page._indicatorErrors(0)).toEqual({ KEEP: 'apply: still bad' });
        expect(page._indicatorErrorParams(0)).toEqual({ KEEP: { slow: 26 } });
        expect(page.renderErrorAt['0:REMOVED']).toBeUndefined();
        // 清理只动存储，图例由 setCellIndicators 随后统一刷新，避免重入 ✓
        expect(rendered).toBe(0);
        // 全部移除（也不保留后端错误）→ 整个格存储删掉 ✓
        page._pruneIndicatorErrors(0, new Set());
        expect(page._indicatorErrors(0)).toEqual({});
        expect(page._indicatorErrorParams(0)).toEqual({});
    });

    it('第 59 轮：切布局 / 重建格子清空全部错误存储', () => {
        const page = fakePage();
        page.cellIndicatorErrors = [
            { A: 'apply: bad' }, { B: 'apply: bad2' },
        ];
        page.cellIndicatorErrorParams = [{ A: {} }, { B: { n: 1 } }];
        page.renderErrorAt = { '0:A': 1, '1:B': 2 };
        page._resetIndicatorErrorStore();
        expect(page.cellIndicatorErrors).toEqual([]);
        expect(page.cellIndicatorErrorParams).toEqual([]);
        expect(page.renderErrorAt).toEqual({});
    });

    it('第 59 轮：实时 / 本地图表都接入清理（删除指标 + 布局重建）', () => {
        const realtime = readFileSync('src/desk/chart-page.ts', 'utf8');
        const local = readFileSync('src/desk/local-chart-page.ts', 'utf8');
        for (const source of [realtime, local]) {
            expect(source).toContain('_pruneIndicatorErrors?.(cell, keepErrorKeys)');
            expect(source).toContain('_resetIndicatorErrorStore?.()');
            expect(source).toContain('errors?: Record<string, unknown>');
        }
    });
});
