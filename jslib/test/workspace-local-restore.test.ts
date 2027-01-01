/**
 * 本地图表工作区恢复：2 个本地图表必须各自建页、各自恢复指标 ✓
 *
 * 用户 2026-12-28：
 * 1. 关闭时 2 个本地图表只恢复成 1 个 / 指标全叠到同一页；
 * 2. 原因是离线启动先自动加载了第一个内置 CSV（l2609_60）占住 local:1，
 *    恢复时又用 `openLocalChart(first)` 按 CSV 名命中已有页面 → 合并；
 * 3. 修复：有保存工作区时不自动加载样本；恢复按保存的页签 id 各自建页。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StubElement, installDom } from './dom';

let DeskApp: any;
let LocalChartPage: any;

function fakePage(options: any): any {
    const page: any = {
        __localChartPage: true,
        options,
        element: new StubElement('div'),
        cellNames: [''],
        cellSymbols: [''],
        cellItems: [[]],
        localIndicators: [],
        localDataName: '',
        activeCellIndex: 0,
        cycle: 60,
        watchRows: [],
        sent: [],
    };
    for (const name of [
        'setToolBox', 'applyTheme', 'setSettings', 'setChartConfig',
        'setLocalData', 'setName', 'loadLocal', 'setCellLock',
        'restoreLinkState', 'restoreVisibleBars', 'adoptCellCycle',
        'setCellSymbol', 'setCellNames', 'setLayoutSpec',
        'restoreCellSettings', 'restoreMarkers', 'setChartType',
        'setBoundLayout', 'destroy', 'saveSidePanel', 'setTdxList',
        'setFavorites', 'setWatchRows', 'setLayouts',
    ]) {
        page[name] = () => undefined;
    }
    return page;
}

function makeApp(): any {
    const app: any = Object.create(DeskApp.prototype);
    app.tabs = new Map();
    app.pages = new Map();
    app.settingsValues = {};
    app.watchRows = [];
    app.sent = [];
    app.home = { recordRecent: () => undefined };
    app.stack = { appendChild: () => undefined };
    app.send = (cmd: string, payload: unknown) =>
        app.sent.push({ cmd, payload: payload as Record<string, unknown> });
    app._deferCommands = () => undefined;
    app._setStatus = () => undefined;
    app._themeArg = () => 'dark';
    app._setLayoutTabName = () => undefined;
    app._restoreCompareWorkspace = () => undefined;
    app._whenPageReady = (_page: unknown, run: () => void) => run();
    app._addTab = (tab: any) => {
        app.tabs.set(tab.id, { ...tab, baseLabel: tab.label });
    };
    app.activate = (id: string) => { app.activeId = id; };
    app._newLocalChartPage = (options: any) => {
        const page = fakePage(options);
        const name = String(options.symbol || '');
        page.cellNames = [name];
        page.cellSymbols = [name];
        app._lastFakePage = page;
        return page;
    };
    return app;
}

beforeEach(async () => {
    installDom();
    (window as any).DeskLocalChartBundle = {
        LocalChartPage: function FakeLocalChartPage() { /* unused */ },
    };
    ({ DeskApp } = await import('../src/desk/app'));
    ({ LocalChartPage } = await import('../src/desk/local-chart-page'));
});

afterEach(() => {
    delete (window as any).DeskLocalChartBundle;
    delete (window as any).__deskWorkspace;
});

describe('工作区恢复本地图表（2026-12-28）', () => {
    it('有保存工作区时，离线启动不自动加载默认内置 CSV ✓', () => {
        (window as any).__deskWorkspace = {
            tabs: [{ id: 'local:1', kind: 'local', cells: ['pp2609_60'] }],
        };
        const app = makeApp();
        expect(app._hasSavedWorkspaceTabs()).toBe(true);
        delete (window as any).__deskWorkspace;
        (window as any).__deskWorkspace = { tabs: [] };
        expect(app._hasSavedWorkspaceTabs()).toBe(false);
    });

    it('local_data 补丁：保存工作区有页签时跳过自动加载样本 ✓', () => {
        (window as any).__deskWorkspace = {
            tabs: [{ id: 'local:1', kind: 'local', cells: ['pp2609_60'] }],
        };
        const app = makeApp();
        app.localDataNames = new Set<string>();
        app.localDataCache = { items: [], folders: [], tdx: {} };
        app.tvPage = null;
        app._localLayoutQueue = null;
        app.pendingLocalAutoLoad = true;
        const page = fakePage({ symbol: '', pageId: 'local:1' });
        let loaded = '';
        page.loadLocal = (name: string) => { loaded = name; };
        page.setLocalData = () => undefined;
        app.pages.set('local:1', page);
        app.tabs.set('local:1', { id: 'local:1', kind: 'local',
            label: '本地图表1' });
        app.activeId = 'local:1';
        app._activeLocalPage = () => page;
        app.applyPatch({
            type: 'local_data',
            items: [{ name: 'l2609_60', source: '内置' }],
            folders: [],
        });
        expect(loaded).toBe('');

        // 没有保存工作区时照常自动加载第一个内置 CSV ✓
        (window as any).__deskWorkspace = { tabs: [] };
        app.pendingLocalAutoLoad = true;
        app.applyPatch({
            type: 'local_data',
            items: [{ name: 'l2609_60', source: '内置' }],
            folders: [],
        });
        expect(loaded).toBe('l2609_60');
    });

    it('`_createLocalChart` 支持指定原页签 id（local:2）✓', () => {
        const app = makeApp();
        app.tabs.set('local:1', { id: 'local:1', kind: 'local',
            label: '本地图表1' });
        app.pages.set('local:1', fakePage({ symbol: 'pp', pageId: 'local:1' }));
        const id = app._createLocalChart('l2609_60', 'local:2');
        expect(id).toBe('local:2');
        expect(app.tabs.has('local:2')).toBe(true);
        expect(app.tabs.get('local:2').label).toBe('本地图表2');
        expect(app.pages.get('local:2').options.pageId).toBe('local:2');
        expect(app.sent.some((row: any) => row.cmd === 'local_load'
            && row.payload.page === 'local:2')).toBe(true);
    });

    it('恢复 2 个本地页签（即使同一 CSV）→ 各自建页、指标不合并 ✓', () => {
        const app = makeApp();
        const created: Array<{ name: string; preferredId: string }> = [];
        app._createLocalChart = (name: string, preferredId = '') => {
            created.push({ name, preferredId });
            const id = preferredId || `local:${app.tabs.size + 1}`;
            const page = fakePage({ symbol: name, pageId: id });
            page.cellNames = [name];
            app.pages.set(id, page);
            app.tabs.set(id, { id, kind: 'local', label: id });
            return id;
        };
        app.openLocalChart = () => {
            throw new Error('恢复不能按 CSV 名复用已有页面');
        };
        app._restoreLocalWorkspace({
            id: 'local:1', tabId: 'local:1', kind: 'local',
            cells: ['l2609_60'], layout: { cols: 1, rows: 1, cells: [[0, 0, 1, 1]] },
            indicators: [[{ key: 'pi:我的指标/A', params: {} }]],
        });
        app._restoreLocalWorkspace({
            id: 'local:2', tabId: 'local:2', kind: 'local',
            cells: ['l2609_60'], layout: { cols: 1, rows: 1, cells: [[0, 0, 1, 1]] },
            indicators: [[{ key: 'pi:我的指标/B', params: {} }]],
        });
        expect(created).toEqual([
            { name: '', preferredId: 'local:1' },
            { name: '', preferredId: 'local:2' },
        ]);
        expect(app.pages.size).toBe(2);
        expect(app.tabs.has('local:1')).toBe(true);
        expect(app.tabs.has('local:2')).toBe(true);
        const adds = app.sent.filter((row: any) =>
            row.cmd === 'local_add_indicator');
        expect(adds).toHaveLength(2);
        expect(adds.find((row: any) => row.payload.page === 'local:1')
            .payload.key).toBe('pi:我的指标/A');
        expect(adds.find((row: any) => row.payload.page === 'local:2')
            .payload.key).toBe('pi:我的指标/B');
        const loads = app.sent.filter((row: any) => row.cmd === 'local_load');
        expect(loads.map((row: any) => row.payload.page).sort())
            .toEqual(['local:1', 'local:2']);
    });

    it('同 id 已有不同数据的占位页 → 关掉并按原 id 重建 ✓', () => {
        const app = makeApp();
        const stale = fakePage({ symbol: 'l2609_60', pageId: 'local:1' });
        stale.cellNames = ['l2609_60'];          // 启动误自动加载的数据
        stale.cellSymbols = ['l2609_60'];
        app.pages.set('local:1', stale);
        app.tabs.set('local:1', { id: 'local:1', kind: 'local',
            label: '本地图表1' });
        const closed: string[] = [];
        app.closeTab = (id: string) => {
            closed.push(id);
            app.pages.delete(id);
            app.tabs.delete(id);
        };
        app._createLocalChart = (name: string, preferredId = '') => {
            const id = preferredId || 'local:1';
            const page = fakePage({ symbol: name, pageId: id });
            page.cellNames = [name];
            app.pages.set(id, page);
            app.tabs.set(id, { id, kind: 'local', label: id });
            return id;
        };
        app._restoreLocalWorkspace({
            id: 'local:1', tabId: 'local:1', kind: 'local',
            cells: ['pp2609_60'], indicators: [[]],
        });
        expect(closed).toEqual(['local:1']);
        expect(app.pages.get('local:1')).not.toBe(stale);
        expect(app.pages.get('local:1').options.pageId).toBe('local:1');
        expect(app.sent.some((row: any) => row.cmd === 'local_load'
            && row.payload.name === 'pp2609_60'
            && row.payload.page === 'local:1')).toBe(true);
    });
});

describe('本地布局 payload 轻量（关窗保存不超时）', () => {
    it('_layoutCellsPayload 去掉 data / markers 等运行时大数组 ✓', () => {
        const page: any = Object.create(LocalChartPage.prototype);
        page.cellSymbols = ['pp2609_60'];
        page.localIndicators = [{
            items: [{
                key: 'pi:我的指标/StyleZoo_Main:ma_solid',
                params: { band: 2 }, color: '#0f0', lineWidth: 2,
                data: Array.from({ length: 10000 }, (_v, i) => [i, i]),
                markers: [{ time: 1 }], vpMatrix: [[1, 2]],
            }],
        }];
        page.cellItems = [[]];
        page.cellHidden = [new Set()];
        page.hiddenIndicators = new Set();
        page.layers = [{ styleOf: () => ({ lineStyle: 1 }) }];
        page._cellSnapshot = () => ({});
        page.visibleBarsOf = () => 120;
        page.isCellLocked = () => false;
        const cells = page._layoutCellsPayload();
        const row = cells[0].indicators[0];
        expect(row.key).toBe('pi:我的指标/StyleZoo_Main:ma_solid');
        expect(row.params).toEqual({ band: 2 });
        expect(row.color).toBe('#0f0');
        expect(row.lineWidth).toBe(2);
        expect(row.lineStyle).toBe(1);
        expect(row.visible).toBe(true);
        expect(row).not.toHaveProperty('data');
        expect(row).not.toHaveProperty('markers');
        expect(row).not.toHaveProperty('vpMatrix');
    });
});
