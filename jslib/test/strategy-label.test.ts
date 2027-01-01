/** 左上角「策略」标签：显示 / 悬停图标 / 眼睛 / 设置 / 三个策略操作 ✓ */
import { beforeEach, describe, expect, it } from 'vitest';
import { StubElement, installDom } from './dom';
import {
    renderStrategyLegend, type StrategyLabelModel,
} from '../src/desk/strategy-label';
import {
    renderIndicatorLegend, type IndicatorGroup,
} from '../src/desk/indicator-label';
import { chartPageSharedMethods } from '../src/desk/chart-page-shared';

function model(overrides: Partial<StrategyLabelModel> = {}): StrategyLabelModel {
    const row = {
        name: 'test', symbol: 'DCE.pp2701', page: 'chart:DCE.pp2701',
        cell: 0, local: false, overlay: false,
        next_on_new_bar: true, run_next: true,
    };
    return {
        owner: 'test', name: 'test', path: 'C:/s/test.py', overlay: false,
        row,
        indicators: [
            { name: 'sma_fast', label: 'sma_fast', lines: [] },
            { name: 'sma_slow', label: 'sma_slow', lines: [] },
        ],
        lineKeys: [
            { cell: 0, item: { key: 'editor:sma_fast:line:0' } },
            { cell: 0, item: { key: 'editor:sma_slow:line:1' } },
        ],
        allHidden: false,
        params: { fast: 3, slow: 5 },
        paramMeta: {},
        hasIndicators: true,
        ...overrides,
    };
}

describe('strategy label render', () => {
    beforeEach(() => { installDom(); });

    it('固定显示 策略 + 名称 + 注册指标，悬停动作 5 个无边框图标 ✓', () => {
        const host = new StubElement('div');
        const calls: any[] = [];
        const m = model();
        renderStrategyLegend(host, [m], {
            onToggleVisible: (model, show) => calls.push(['eye', model.name, show]),
            onSettings: (model) => calls.push(['gear', model.name]),
            onToggleNext: (model, key, value) =>
                calls.push(['toggle', key, value]),
            onDelete: (model) => calls.push(['delete', model.name]),
        });
        const row = host.children[0];
        expect(row.className).toContain('desk-legend-strategy');
        expect(row.textContent).toContain('策略');
        expect(row.textContent).toContain('test');
        expect(row.textContent).toContain('sma_fast');
        expect(row.textContent).toContain('sma_slow');
        const actions = row.querySelector('.desk-strategy-actions')!;
        expect(actions.children).toHaveLength(5);
        for (const button of actions.children) {
            expect(button.className).toContain('desk-legend-icon');
        }
        row.querySelector('.desk-strategy-eye')!.click();
        row.querySelector('.desk-strategy-gear')!.click();
        row.querySelector('.desk-strategy-next-new')!.click();
        row.querySelector('.desk-strategy-run-next')!.click();
        row.querySelector('.desk-strategy-delete')!.click();
        expect(calls).toEqual([
            ['eye', 'test', false],
            ['gear', 'test'],
            ['toggle', 'next_on_new_bar', false],
            ['toggle', 'run_next', false],
            ['delete', 'test'],
        ]);
    });

    it('全部隐藏后眼睛图标切换；只读叠加禁用 next 两个按钮 ✓', () => {
        const host = new StubElement('div');
        const cb = {
            onToggleVisible: () => {},
            onSettings: () => {},
            onToggleNext: () => {},
            onDelete: () => {},
        };
        renderStrategyLegend(host, [model({ allHidden: true })], cb);
        let row = host.children[0];
        let eye = row.querySelector('.desk-strategy-eye')!;
        expect(eye.className).toContain('off');
        expect(eye.title).toContain('显示策略全部注册指标');

        renderStrategyLegend(host, [model({
            overlay: true, overlayKey: 'C:/s/test.py|test',
            name: 'test', owner: 'test',
            row: { name: 'test', overlay: true, local: true,
                   symbol: 'l2609_60', page: 'local:1', cell: 0 },
        })], cb);
        row = host.children[0];
        expect(row.className).toContain('desk-legend-strategy-overlay');
        expect(row.querySelector('.desk-strategy-next-new')!.disabled).toBe(true);
        expect(row.querySelector('.desk-strategy-run-next')!.disabled).toBe(true);
        expect(row.querySelector('.desk-strategy-delete')!.disabled).toBe(false);
    });

    it('指标标签重建时保留策略行在首位，策略移除后清掉 ✓', () => {
        const host = new StubElement('div');
        const cb = {
            onToggleVisible: () => {},
            onSettings: () => {},
            onToggleNext: () => {},
            onDelete: () => {},
        };
        renderStrategyLegend(host, [model()], cb);
        const group: IndicatorGroup = {
            source: 'tv:MACD', identity: 'tv:MACD', label: 'MACD',
            params: {}, paramsText: '', lines: [{
                key: 'MACD:macd', label: 'MACD', overlay: false,
                kind: 'line', color: '#fff', data: [[1, 1]],
            } as any],
        };
        renderIndicatorLegend(host, [group], {
            hidden: new Set<string>(),
            onToggleGroup: () => {},
            onToggleLine: () => {},
            onSettings: () => {},
            onDelete: () => {},
            onMore: () => {},
        });
        expect(host.children[0].className).toContain('desk-legend-strategy');
        expect(host.querySelector('.desk-legend-tv')).toBeTruthy();

        renderStrategyLegend(host, [], cb);
        expect(host.children.some((node) =>
            node.className.includes('desk-legend-strategy'))).toBe(false);
        expect(host.querySelector('.desk-legend-tv')).toBeTruthy();
    });
});

describe('strategy label page helpers', () => {
    beforeEach(() => { installDom(); });

    it('按 strategyOwner 归组注册指标，并把眼睛作用到全部注册线（不含交易标记）✓', () => {
        installDom();
        const hidden = new Set<string>();
        const page: any = Object.create(chartPageSharedMethods);
        page.options = { symbol: 'DCE.pp2701', pageId: 'chart:DCE.pp2701' };
        page.pageId = 'chart:DCE.pp2701';
        page.strategyName = 'test';
        page.strategyPath = 'C:/s/test.py';
        page.strategyParams = { fast: 3, slow: 5 };
        page.strategyParamMeta = {};
        page.overlayItems = [];
        page.strategyRows = [{
            name: 'test', symbol: 'DCE.pp2701', page: 'chart:DCE.pp2701',
            cell: 0, next_on_new_bar: true, run_next: true,
        }];
        page.cells = [{}];
        page.cellItems = [[
            { key: 'editor:sma_fast:line:0', label: 'sma_fast',
              kind: 'line', strategyOwner: 'test' },
            { key: 'editor:sma_slow:line:1', label: 'sma_slow',
              kind: 'line', strategyOwner: 'test' },
            { key: 'editor:trades:signal:0', label: '交易标记',
              kind: 'marker', strategyOwner: 'test' },
        ]];
        page.cellHidden = [hidden];
        page.hiddenIndicators = new Set();
        page.layers = [{ setVisible: (key: string, show: boolean) => {
            if (!show) hidden.add(key); else hidden.delete(key);
        } }];
        page.indicators = page.layers[0];
        page._renderLegendRows = () => {};
        page._renderStrategyLegend = () => {};
        page.resize = () => {};
        page._themeName = () => 'dark';

        const models = page._strategyLabelModels();
        expect(models).toHaveLength(1);
        expect(models[0].name).toBe('test');
        expect(models[0].indicators.map((g: any) => g.name))
            .toEqual(['sma_fast', 'sma_slow']);
        page._setStrategyVisible(models[0], false);
        expect([...hidden]).toEqual([
            'editor:sma_fast:line:0', 'editor:sma_slow:line:1']);
        expect(hidden.has('editor:trades:signal:0')).toBe(false);
        expect(models[0].allHidden).toBe(false);
    });

    it('工作区策略附加状态：参数 / 线条样式 / 显隐可保存并恢复 ✓', () => {
        installDom();
        const hidden = new Set<string>(['editor:sma_slow:line:1']);
        const page: any = Object.create(chartPageSharedMethods);
        page.strategyParams = { fast: 7, slow: 15, size: 2 };
        page.strategyParamMeta = { fast: { min: 1 } };
        page.overlayItems = [{ key: 'C:/a.py|ov', params: { length: 9 } }];
        page.cells = [{}];
        page.cellItems = [[
            { key: 'editor:sma_fast:line:0', color: '#fff', overlay: false },
            { key: 'editor:sma_slow:line:1', color: '#fff', overlay: false },
            { key: 'editor:trades:signal:0', color: '#fff' },
        ]];
        page.cellHidden = [hidden];
        page.hiddenIndicators = new Set();
        page.layers = [{
            styleOf: (key: string) => key === 'editor:sma_fast:line:0'
                ? { color: '#f00', lineWidth: 3 } : null,
        }];
        const extras = page._strategyWorkspaceExtras();
        expect(extras.params).toEqual({ fast: 7, slow: 15, size: 2 });
        expect(extras.styles).toEqual({
            'editor:sma_fast:line:0': { color: '#f00', lineWidth: 3 } });
        expect(extras.hidden).toEqual({ '0': ['editor:sma_slow:line:1'] });
        expect(extras.overlayParams).toEqual({ 'C:/a.py|ov': { length: 9 } });

        const applied: Array<[string, any]> = [];
        const hidden2 = new Set<string>();
        const restored: any = Object.create(chartPageSharedMethods);
        restored.cells = [{}];
        restored.cellItems = [[
            { key: 'editor:sma_fast:line:0', color: '#fff', overlay: false },
            { key: 'editor:sma_slow:line:1', color: '#fff', overlay: false },
        ]];
        restored.cellHidden = [hidden2];
        restored.hiddenIndicators = new Set();
        restored.layers = [{
            applyStyle: (key: string, state: any) => applied.push([key, state]),
            setVisible: (key: string, show: boolean) => {
                if (!show) hidden2.add(key); else hidden2.delete(key);
            },
        }];
        restored.restoreStrategyExtras(extras);
        restored._applyPendingStrategyExtras();
        expect(restored.strategyParams).toEqual({ fast: 7, slow: 15, size: 2 });
        expect(applied[0][0]).toBe('editor:sma_fast:line:0');
        expect(applied[0][1]).toMatchObject({ color: '#f00', lineWidth: 3 });
        expect([...hidden2]).toEqual(['editor:sma_slow:line:1']);
    });

    it('只读叠加按 overlayKey 独立成标签，并带 path/params ✓', () => {
        installDom();
        const page: any = Object.create(chartPageSharedMethods);
        page.options = { symbol: 'l2609_60', pageId: 'local:1' };
        page.pageId = 'local:1';
        page.localName = 'l2609_60';
        page.strategyName = '';
        page.strategyPath = '';
        page.strategyParams = {};
        page.overlayItems = [
            { name: 'ov1', key: 'C:/a.py|ov1', path: 'C:/a.py',
              params: { length: 10 }, paramMeta: {} },
            { name: 'ov2', key: 'C:/b.py|ov2', path: 'C:/b.py',
              params: { length: 20 }, paramMeta: {} },
        ];
        page.strategyRows = [];
        page.cells = [{}];
        page.cellItems = [[
            { key: 'editor:x:line:0', label: 'x', kind: 'line',
              strategyOwner: 'ov1', strategyOverlayKey: 'C:/a.py|ov1' },
            { key: 'editor:y:line:0', label: 'y', kind: 'line',
              strategyOwner: 'ov2', strategyOverlayKey: 'C:/b.py|ov2' },
        ]];
        page.cellHidden = [new Set()];
        page.hiddenIndicators = new Set();
        page.layers = [{ setVisible: () => {} }];

        const models = page._strategyLabelModels();
        expect(models.map((m: any) => m.name)).toEqual(['ov1', 'ov2']);
        expect(models[0].overlay).toBe(true);
        expect(models[0].path).toBe('C:/a.py');
        expect(models[0].params).toEqual({ length: 10 });
        expect(models[0].indicators.map((g: any) => g.name)).toEqual(['x']);
        expect(models[1].indicators.map((g: any) => g.name)).toEqual(['y']);
    });
});
