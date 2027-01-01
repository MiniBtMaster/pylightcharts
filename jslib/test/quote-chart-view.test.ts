/**
 * 行情报价页「图表」视图（2026-12-29）：
 * - 工具栏：图表尺寸/图表类型/指标/周期/数据长度/更新率 + 跟踪提示开关 + 刷新；
 * - 自绘 Canvas 迷你图：4 种图型、成交量、SMA/EMA/MACD/RSI/EBSW（后端 pta）；
 * - 左上角固定图例：3 行 K 线信息 + 已加载指标标签，随鼠标更新；
 * - 跟踪提示开关默认关闭；开启后鼠标跟随浮层；
 * - 默认数据长度 200、默认尺寸 100%（100%～200%）。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { installDom, StubElement } from './dom';
import { QuoteChartView, defaultQuoteChartConfig } from '../src/desk/quote-chart-view';
import { QUOTE_PAGE_EN, quotePageT, setQuotePageEnDict } from '../src/desk/i18n/quote-page-dict';
import { setAppLanguage } from '../src/desk/app-language';
import { QuotePage } from '../src/desk/quote-page';

const ROW_A = {
    symbol: 'DCE.pp2701', name: '聚丙烯', decimals: 0,
    last: 7002, chg: -2, chg_pct: -0.03,
    open: 7001, high: 7005, low: 6998, pre_close: 7004,
    volume: 15000, spark: [7000, 7001, 7002],
};
const ROW_B = {
    symbol: 'DCE.l2609', name: '塑料', decimals: 0,
    last: 8200, chg: 20, chg_pct: 0.24,
    open: 8180, high: 8210, low: 8170, pre_close: 8180,
    volume: 9000, spark: [8180, 8190, 8200],
};

function makeBars(count: number, base = 7000): any[] {
    return Array.from({ length: count }, (_, i) => ({
        time: 1798500000 + i * 60,
        open: base + i, high: base + i + 3,
        low: base + i - 2, close: base + i + 1,
        volume: 1000 + i,
    }));
}

function makeView(rows: any[] = [ROW_A, ROW_B]) {
    const host = new StubElement('div') as unknown as HTMLDivElement;
    const opened: Array<{ symbol: string; row: any }> = [];
    const menus: Array<{ symbol: string; row: any; clientX: number;
                         clientY: number }> = [];
    const visible: string[][] = [];
    const configs: any[] = [];
    const refreshes: any[] = [];
    const persisted: any[] = [];
    const view = new QuoteChartView({
        onOpen: (symbol, row) => opened.push({ symbol, row }),
        onContext: (symbol, row, event) => menus.push({
            symbol, row, clientX: event.clientX, clientY: event.clientY,
        }),
        onVisibleChange: (keys) => visible.push(keys),
        onConfigChange: (payload) => configs.push(payload),
        onRefresh: (payload) => refreshes.push(payload),
        onConfigPersist: (config) => persisted.push(config),
    }, host);
    view.setRows(rows);
    view.setActive(true);
    return { view, host, opened, menus, visible, configs, refreshes, persisted };
}

function dropdownItems(): StubElement[] {
    const panel = document.body.children.find((node) =>
        node.className.includes('desk-quote-chart-dropdown'));
    return (panel?.children || []).filter((node) =>
        node.className.includes('desk-quote-chart-option'));
}

function clickOption(value: string): StubElement {
    const row = dropdownItems().find((node) =>
        node.dataset.value === value || node.dataset.key === value);
    expect(row, value).toBeTruthy();
    row!.click();
    return row!;
}

function toolbarButtons(host: HTMLElement): StubElement[] {
    return (host as unknown as StubElement)
        .querySelectorAll('.desk-quote-chart-tool-btn');
}

beforeEach(() => {
    installDom();
});

describe('QuoteChartView：工具栏 + Canvas 迷你图', () => {
    it('默认工具栏：尺寸 100% / 面积图 / 成交量 / 1M / 200 / 手动 / 跟踪提示(关) + 刷新 ✓', () => {
        const { view, host, configs } = makeView();
        const buttons = toolbarButtons(host);
        expect(buttons.map((b) => b.querySelector('.desk-quote-chart-tool-label')!
            .textContent)).toEqual([
            '100%', '面积图', '成交量', '1M', '200', '手动', '跟踪提示',
            '刷新', '恢复默认',
        ]);
        expect((view as any).config).toMatchObject({
            size: 100, type: 'area', indicators: ['volume'],
            cycle: 60, length: 200, updateRate: 0, trackingTooltip: false,
        });
        const toggle = host.querySelector('.desk-quote-chart-toggle')!;
        expect(toggle.classList.contains('on')).toBe(false);
        expect(host.querySelector('.desk-quote-chart-switch')).toBeTruthy();
        expect(host.querySelector('.desk-quote-chart-knob')).toBeTruthy();
        const cards = host.querySelectorAll('.desk-quote-chart-card');
        expect(cards).toHaveLength(2);
        const first = cards[0];
        expect(first.dataset.symbol).toBe('DCE.pp2701');
        expect(first.querySelector('.desk-quote-chart-code')!.textContent)
            .toBe('DCE.pp2701');
        expect(first.querySelector('.desk-quote-chart-name')!.textContent)
            .toBe('聚丙烯');
        expect(first.querySelector('.desk-quote-chart-view')).toBeTruthy();
        expect(first.querySelector('.desk-preview-actions')).toBeNull();
        expect(first.querySelector('.desk-preview-count')).toBeNull();
        expect(first.textContent).not.toContain('打开图表');
        // 首次激活把可见卡片 + 配置发给后端 ✓
        expect(configs.length).toBeGreaterThan(0);
        expect(configs[configs.length - 1]).toMatchObject({
            active: true, cycle: 60, length: 200, update_rate: 0,
            indicators: [],
        });
        expect(configs[configs.length - 1].keys).toEqual(
            ['DCE.pp2701', 'DCE.l2609']);
    });

    it('图表尺寸下拉：默认 100%，100%～200% 间隔 20%；200% 图放大 2 倍 ✓', () => {
        const { view, host, configs } = makeView();
        const buttons = toolbarButtons(host);
        const sizeBtn = buttons[0];
        expect(sizeBtn.querySelector('.desk-quote-chart-tool-label')!.textContent)
            .toBe('100%');
        const cardBefore = host.querySelectorAll('.desk-quote-chart-card')[0];
        const canvasBefore = cardBefore.querySelector('.desk-quote-chart-view')!;
        const hBefore = Number(String(cardBefore.style.height).replace('px', ''));
        const canvasHBefore = Number(String(canvasBefore.style.height)
            .replace('px', ''));
        const configCount = configs.length;
        sizeBtn.click();
        expect(dropdownItems().map((row) => row.dataset.value))
            .toEqual(['100', '120', '140', '160', '180', '200']);
        clickOption('200');
        expect((view as any).config.size).toBe(200);
        expect(sizeBtn.querySelector('.desk-quote-chart-tool-label')!.textContent)
            .toBe('200%');
        const cardAfter = host.querySelectorAll('.desk-quote-chart-card')[0];
        const canvasAfter = cardAfter.querySelector('.desk-quote-chart-view')!;
        const hAfter = Number(String(cardAfter.style.height).replace('px', ''));
        const canvasHAfter = Number(String(canvasAfter.style.height)
            .replace('px', ''));
        // 尺寸只改长宽：卡片总高度正好 ×2，Canvas 填满剩余空间，不做整体缩放 ✓
        expect(hAfter).toBe(hBefore * 2);
        expect(canvasHAfter).toBe(hAfter - 42);
        expect(canvasHAfter).toBeGreaterThan(canvasHBefore);
        // 尺寸只影响前端卡片尺寸，不重新向后端拉数 ✓
        expect(configs.length).toBe(configCount);
    });

    it('图表类型下拉：默认面积图，可切换美国线 / K线图 / 线形图 ✓', () => {
        const { view, host } = makeView();
        const typeBtn = toolbarButtons(host)[1];
        typeBtn.click();
        expect(dropdownItems().map((row) => row.dataset.value))
            .toEqual(['bars', 'candles', 'line', 'area']);
        clickOption('candles');
        const label = typeBtn.querySelector('.desk-quote-chart-tool-label')!;
        expect(label.textContent).toBe('K线图');
        expect((view as any).config.type).toBe('candles');
        typeBtn.click();
        clickOption('bars');
        expect(label.textContent).toBe('美国线');
        typeBtn.click();
        clickOption('line');
        expect(label.textContent).toBe('线形图');
    });

    it('指标多选：默认成交量；SMA/EMA 叠加；MACD+RSI 同时选卡片变高 ✓', () => {
        const { view, host, configs } = makeView();
        const beforeH = Number(String(
            host.querySelectorAll('.desk-quote-chart-card')[0].style.height)
            .replace('px', ''));
        const indBtn = toolbarButtons(host)[2];
        indBtn.click();
        const rows = dropdownItems();
        expect(rows.map((row) => row.dataset.key)).toEqual([
            'sma20', 'sma60', 'sma120', 'ema20', 'ema60', 'ema120',
            'macd', 'rsi', 'ebsw', 'volume',
        ]);
        expect(rows[9].classList.contains('checked')).toBe(true);
        rows[0].click();
        rows[3].click();
        rows[6].click();
        expect((view as any).config.indicators).toEqual(
            ['sma20', 'ema20', 'macd', 'volume']);
        const afterOne = Number(String(
            host.querySelectorAll('.desk-quote-chart-card')[0].style.height)
            .replace('px', ''));
        // 非成交量副图高度 = 成交量副图高度 × 2（34×2=68，加间距 4）✓
        expect(afterOne).toBe(beforeH + 72);
        rows[7].click();
        expect((view as any).config.indicators).toEqual(
            ['sma20', 'ema20', 'macd', 'rsi', 'volume']);
        const afterTwo = Number(String(
            host.querySelectorAll('.desk-quote-chart-card')[0].style.height)
            .replace('px', ''));
        expect(afterTwo).toBe(afterOne + 72);
        expect(configs[configs.length - 1].indicators).toEqual(
            ['sma20', 'ema20', 'macd', 'rsi']);
    });

    it('图表设置本地持久化 + 恢复默认按钮 ✓', () => {
        const { view, host, persisted } = makeView();
        const buttons = toolbarButtons(host);
        const labelOf = (index: number) =>
            buttons[index].querySelector('.desk-quote-chart-tool-label')!.textContent;
        // 修改多种设置
        buttons[0].click(); clickOption('120');          // 尺寸
        buttons[1].click(); clickOption('candles');      // 类型
        buttons[2].click(); dropdownItems()[0].click();  // SMA(20)
        buttons[2].click();                              // 关下拉
        buttons[3].click(); clickOption('300');          // 5M
        buttons[4].click(); clickOption('500');          // 长度
        buttons[5].click(); clickOption('10');           // 10S
        buttons[6].click();                              // 跟踪提示开
        const expected = {
            size: 120, type: 'candles',
            indicators: ['sma20', 'volume'],
            cycle: 300, length: 500, updateRate: 10,
            trackingTooltip: true,
        };
        expect(view.getConfig()).toEqual(expected);
        expect(persisted[persisted.length - 1]).toEqual(expected);
        // 恢复默认：100% / 面积图 / 成交量 / 1M / 200 / 手动 / 跟踪提示关 ✓
        buttons[8].click();
        expect(view.getConfig()).toEqual(defaultQuoteChartConfig());
        expect(defaultQuoteChartConfig()).toEqual({
            size: 100, type: 'area', indicators: ['volume'],
            cycle: 60, length: 200, updateRate: 0, trackingTooltip: false,
        });
        expect(buttons.map((b) =>
            b.querySelector('.desk-quote-chart-tool-label')!.textContent)).toEqual([
            '100%', '面积图', '成交量', '1M', '200', '手动', '跟踪提示',
            '刷新', '恢复默认',
        ]);
        expect(persisted[persisted.length - 1]).toEqual(defaultQuoteChartConfig());
        // 从本地持久化恢复（不再次触发持久化）✓
        const persistCount = persisted.length;
        expect(view.setConfig(expected)).toBe(true);
        expect(view.getConfig()).toEqual(expected);
        expect(labelOf(0)).toBe('120%');
        expect(labelOf(1)).toBe('K线图');
        expect(labelOf(3)).toBe('5M');
        expect(labelOf(4)).toBe('500');
        expect(labelOf(5)).toBe('10S');
        expect(buttons[6].classList.contains('on')).toBe(true);
        expect(persisted.length).toBe(persistCount);
        // 相同配置重复设置无副作用 ✓
        expect(view.setConfig(expected)).toBe(false);
    });

    it('周期 / 数据长度 / 更新率下拉 + 刷新按钮下发后端 ✓', () => {
        const { view, host, configs, refreshes } = makeView();
        const buttons = toolbarButtons(host);
        expect(buttons[4].querySelector('.desk-quote-chart-tool-label')!.textContent)
            .toBe('200');
        // 周期 1H
        buttons[3].click();
        expect(dropdownItems().map((r) => r.dataset.value)).toEqual(
            ['60', '180', '300', '900', '1800', '3600', '7200', '14400', '86400']);
        clickOption('3600');
        expect(buttons[3].querySelector('.desk-quote-chart-tool-label')!.textContent)
            .toBe('1H');
        expect((view as any).config.cycle).toBe(3600);
        // 长度 500
        buttons[4].click();
        expect(dropdownItems().map((r) => r.dataset.value))
            .toEqual(['100', '200', '300', '400', '500', '600', '700', '800', '900', '1000']);
        clickOption('500');
        expect(buttons[4].querySelector('.desk-quote-chart-tool-label')!.textContent)
            .toBe('500');
        expect((view as any).config.length).toBe(500);
        // 更新率 10S
        buttons[5].click();
        expect(dropdownItems().map((r) => r.dataset.value)).toEqual(['0', '10', '60']);
        clickOption('10');
        expect(buttons[5].querySelector('.desk-quote-chart-tool-label')!.textContent)
            .toBe('10S');
        expect(configs[configs.length - 1]).toMatchObject({
            cycle: 3600, length: 500, update_rate: 10,
        });
        // 点刷新
        buttons[7].click();
        expect(refreshes).toHaveLength(1);
        expect(refreshes[0]).toMatchObject({
            active: true, action: 'refresh', cycle: 3600, length: 500,
            update_rate: 10,
        });
        expect(refreshes[0].keys).toEqual(['DCE.pp2701', 'DCE.l2609']);
    });

    it('双击卡片打开合约图表；右键菜单同表格行 ✓', () => {
        const { host, opened, menus } = makeView();
        const card = host.querySelectorAll('.desk-quote-chart-card')[0];
        card.click();
        expect(opened).toHaveLength(0);
        card.dispatch('dblclick', {});
        expect(opened).toHaveLength(1);
        expect(opened[0].symbol).toBe('DCE.pp2701');
        expect(opened[0].row.name).toBe('聚丙烯');
        let prevented = false;
        let stopped = false;
        card.dispatch('contextmenu', {
            clientX: 321, clientY: 123,
            preventDefault: () => { prevented = true; },
            stopPropagation: () => { stopped = true; },
        });
        expect(menus).toHaveLength(1);
        expect(menus[0]).toMatchObject({
            symbol: 'DCE.pp2701', clientX: 321, clientY: 123,
        });
        expect(prevented).toBe(true);
        expect(stopped).toBe(true);
    });

    it('左上角固定图例：三行 K 线信息 + 已加载指标标签；取消勾选/未加载不显示 ✓', () => {
        const { view, host } = makeView();
        const buttons = toolbarButtons(host);
        // 勾选 SMA(20)、MACD、RSI（RSI 暂未下发）
        buttons[2].click();
        const rows = dropdownItems();
        rows[0].click();       // sma20
        rows[6].click();       // macd
        rows[7].click();       // rsi
        buttons[2].click();    // 关掉下拉
        const bars = makeBars(100);
        view.applyPatch({
            type: 'quote_chart', symbol: 'DCE.pp2701', cycle: 60, length: 200,
            replace: true, decimals: 0, bars,
            indicators: {
                sma20: bars.map((bar: any) => bar.close),
                macd: {
                    macd: bars.map(() => 0.1),
                    signal: bars.map(() => 0.05),
                    hist: bars.map(() => 0.02),
                },
            },
        });
        const card = host.querySelectorAll('.desk-quote-chart-card')[0];
        const legend = card.querySelector('.desk-quote-chart-legend')!;
        const head = card.querySelector('.desk-quote-chart-legend-head')!;
        const rowList = () => card.querySelector('.desk-quote-chart-legend-tags')!
            .querySelectorAll('.desk-quote-chart-legend-ind');
        expect(legend.style.display).toBe('flex');
        expect(legend.style.left).toBe('14px');
        expect(legend.style.top).toBe('36px');
        expect(legend.style.transform).toBe('');
        // 三行：日期 / OHLC / 量+涨跌 ✓
        expect(head.innerHTML).toContain('desk-tracking-date');
        expect(head.innerHTML).toContain('开');
        expect(head.innerHTML).toContain('高');
        expect(head.innerHTML).toContain('低');
        expect(head.innerHTML).toContain('收');
        expect(head.innerHTML).toContain('量');
        expect(head.innerHTML).toContain('涨跌');
        expect(head.innerHTML).toContain('7,100');
        // 只显示“已加载”的已选指标（rsi 未加载 → 不显示；成交量不再重复列）✓
        expect(rowList().map((row) => row.dataset.indicator))
            .toEqual(['sma20', 'macd']);
        // 单线指标：指标名称 + 指标值 ✓
        expect(rowList()[0].textContent).toContain('SMA(20)');
        expect(rowList()[0].textContent).toContain('7100');
        // 多线指标：指标名称 + 各指标线 + 各线数值 ✓
        const macdText = rowList()[1].textContent;
        expect(macdText).toContain('MACD(12,26,9)');
        expect(macdText).toContain('DIF');
        expect(macdText).toContain('DEA');
        expect(macdText).toContain('HIST');
        expect(macdText).toContain('0.100');
        expect(macdText).toContain('0.050');
        expect(macdText).toContain('0.020');
        // 补发 RSI 后指标行出现（一行一个指标）✓
        view.applyPatch({
            type: 'quote_chart', symbol: 'DCE.pp2701', cycle: 60, length: 200,
            replace: true, decimals: 0, bars,
            indicators: {
                sma20: bars.map((bar: any) => bar.close),
                macd: {
                    macd: bars.map(() => 0.1),
                    signal: bars.map(() => 0.05),
                    hist: bars.map(() => 0.02),
                },
                rsi: bars.map(() => 50),
            },
        });
        expect(rowList().map((row) => row.dataset.indicator))
            .toEqual(['sma20', 'macd', 'rsi']);
        expect(rowList()[2].textContent).toContain('RSI(14)');
        expect(rowList()[2].textContent).toContain('50.00');
        // 取消勾选 MACD → 对应指标行立即删除 ✓
        buttons[2].click();
        const rowsAgain = dropdownItems();
        rowsAgain[6].click();
        expect(rowList().map((row) => row.dataset.indicator))
            .toEqual(['sma20', 'rsi']);
    });

    it('图例随鼠标更新；跟踪提示开关默认关，开启后鼠标跟随并离开隐藏 ✓', () => {
        const { view, host, configs } = makeView();
        const buttons = toolbarButtons(host);
        buttons[2].click();
        const indRows = dropdownItems();
        indRows[0].click();    // sma20
        buttons[2].click();
        const bars = makeBars(100);
        view.applyPatch({
            type: 'quote_chart', symbol: 'DCE.pp2701', cycle: 60, length: 200,
            replace: true, decimals: 0, bars,
            indicators: { sma20: bars.map((bar: any) => bar.close) },
        });
        const card = host.querySelectorAll('.desk-quote-chart-card')[0];
        const canvas = card.querySelector('.desk-quote-chart-view') as any;
        const legend = card.querySelector('.desk-quote-chart-legend')!;
        const head = card.querySelector('.desk-quote-chart-legend-head')!;
        const tooltip = card.querySelector('.desk-tracking-tooltip')!;
        // 默认：跟踪提示关闭；左上角图例显示最新一根 ✓
        expect(tooltip.style.display).toBe('none');
        expect(head.innerHTML).toContain('7,100');
        expect(legend.style.left).toBe('14px');
        const chart = (view as any).cards.get('DCE.pp2701');
        const layout = chart.layout;
        expect(layout.barsCount).toBe(100);
        const x = layout.plotLeft + layout.slot * 3.5;
        const y = layout.priceTop + 20;
        const configCount = configs.length;
        canvas.dispatch('pointermove', { clientX: x, clientY: y });
        expect(chart.hoverIndex).toBe(3);
        expect(head.innerHTML).toContain('7,004');
        expect(card.querySelector('.desk-quote-chart-legend-ind')!.textContent)
            .toContain('7004');
        expect(legend.style.left).toBe('14px');
        expect(tooltip.style.display).toBe('none');
        canvas.dispatch('pointerleave', {});
        expect(head.innerHTML).toContain('7,100');
        expect(tooltip.style.display).toBe('none');
        // 打开跟踪提示开关 → 鼠标跟随浮层 ✓
        const toggle = buttons[6];
        toggle.click();
        expect(toggle.classList.contains('on')).toBe(true);
        expect(toggle.getAttribute('aria-pressed')).toBe('true');
        canvas.dispatch('pointermove', { clientX: x, clientY: y });
        expect(tooltip.style.display).toBe('block');
        expect(tooltip.innerHTML).toContain('7,004');
        expect(tooltip.style.left).not.toBe('14px');
        expect(head.innerHTML).toContain('7,004');
        expect(card.querySelector('.desk-quote-chart-legend-ind')!.textContent)
            .toContain('7004');
        canvas.dispatch('pointerleave', {});
        expect(tooltip.style.display).toBe('none');
        expect(head.innerHTML).toContain('7,100');
        // 再点一次关闭 ✓
        toggle.click();
        expect(toggle.classList.contains('on')).toBe(false);
        canvas.dispatch('pointermove', { clientX: x, clientY: y });
        expect(tooltip.style.display).toBe('none');
        // 图例/跟踪提示纯前端，不触发后端重新拉数 ✓
        expect(configs.length).toBe(configCount);
    });

    it('后端补丁渲染 K 线；尾部更新合并；错误补丁与行更新 ✓', () => {
        const { view, host } = makeView();
        const bars = makeBars(100);
        view.applyPatch({
            type: 'quote_chart', symbol: 'DCE.pp2701', cycle: 60, length: 200,
            replace: true, decimals: 0, bars,
            indicators: {
                sma20: bars.map((bar: any) => bar.close),
                macd: {
                    macd: bars.map((_, i) => i * 0.01),
                    signal: bars.map((_, i) => i * 0.005),
                    hist: bars.map((_, i) => i * 0.004),
                },
            },
        });
        const card = host.querySelectorAll('.desk-quote-chart-card')[0];
        const canvas = card.querySelector('.desk-quote-chart-view') as any;
        expect(canvas.width).toBeGreaterThan(0);
        expect(canvas.height).toBeGreaterThan(0);
        const state = (view as any).dataByKey.get('DCE.pp2701');
        expect(state.bars).toHaveLength(100);
        expect(state.indicators.macd.signal).toHaveLength(100);
        // 尾部补丁：最后 2 根 + 指标尾值 ✓
        view.applyPatch({
            type: 'quote_chart', symbol: 'DCE.pp2701', cycle: 60, length: 200,
            replace: false, indicator_tail: 2,
            bars: bars.slice(-2).map((bar: any, i: number) =>
                i === 1 ? { ...bar, close: 7999 } : bar),
            indicators: {
                sma20: [7000, 7001],
                macd: { macd: [0.7, 0.8], signal: [0.3, 0.4], hist: [0.2, 0.3] },
            },
        });
        const merged = (view as any).dataByKey.get('DCE.pp2701');
        expect(merged.bars).toHaveLength(100);
        expect(merged.bars[99].close).toBe(7999);
        expect(merged.indicators.sma20[98]).toBe(7000);
        expect(merged.indicators.macd.macd[99]).toBe(0.8);
        // 错误补丁 → 保留错误信息；行更新改表头 ✓
        view.applyPatch({
            type: 'quote_chart', symbol: 'DCE.l2609', cycle: 60, length: 200,
            replace: true, bars: [], indicators: {}, error: '行情源未连接',
        });
        expect((view as any).dataByKey.get('DCE.l2609').error)
            .toBe('行情源未连接');
        view.updateRows([{
            symbol: 'DCE.pp2701', last: 7100, chg: 96, chg_pct: 1.37,
        }]);
        expect(card.querySelector('.desk-quote-chart-quote')!.textContent)
            .toContain('7,100');
        expect(card.querySelector('.desk-quote-chart-name')!.textContent)
            .toBe('聚丙烯');
    });

    it('筛选后可见集合同步 ✓', () => {
        const { view, host, visible } = makeView();
        view.setRows([ROW_B]);
        expect(host.querySelectorAll('.desk-quote-chart-card')).toHaveLength(1);
        expect(visible[visible.length - 1]).toEqual(['DCE.l2609']);
    });
});

describe('报价图表中英文文案', () => {
    it('工具栏 / 下拉 / 图例 / 错误占位英文翻译齐全 ✓', () => {
        setAppLanguage('en');
        setQuotePageEnDict(QUOTE_PAGE_EN);
        const expected: Array<[string, string]> = [
            ['图表尺寸', 'Chart Size'],
            ['图表类型', 'Chart Type'],
            ['指标', 'Indicators'],
            ['周期', 'Interval'],
            ['数据长度', 'Data Length'],
            ['更新率', 'Refresh Rate'],
            ['刷新', 'Refresh'],
            ['刷新当前图表', 'Refresh current charts'],
            ['恢复默认', 'Reset Defaults'],
            ['恢复默认图表设置', 'Reset chart settings to defaults'],
            ['跟踪提示', 'Tracking Tooltip'],
            ['手动', 'Manual'],
            ['面积图', 'Area'],
            ['美国线', 'Bars'],
            ['K线图', 'Candles'],
            ['线形图', 'Line'],
            ['成交量', 'Volume'],
            ['加载中…', 'Loading…'],
            ['加载失败：', 'Failed to load: '],
            ['行情源未连接', 'Market data source not connected'],
            ['暂无 K 线（行情源未连接或该周期无数据）',
                'No K-line data (feed not connected or unsupported interval)'],
        ];
        for (const [zh, en] of expected) {
            expect(quotePageT(zh), zh).toBe(en);
        }
        setAppLanguage('zh');
        setQuotePageEnDict({});
    });
});

describe('QuotePage：表格 / 热力图 / 图表 三视图切换', () => {
    it('点「图表」切到迷你图卡片视图，再切回表格/热力图 ✓', () => {
        const page: any = Object.create(QuotePage.prototype);
        installDom();
        page.view = 'table';
        page.tableButton = new StubElement('button');
        page.heatmapButton = new StubElement('button');
        page.chartButton = new StubElement('button');
        page.heatmapRow = new StubElement('div');
        page.heatmapHost = new StubElement('div');
        page.chartHost = new StubElement('div');
        page.gridHost = new StubElement('div');
        page.selectedSymbol = '';
        page.selectedSymbols = new Set();
        page.heatmapAlerted = new Set();
        page.heatmapMetric = 'amount';
        page.currentTheme = null;
        page.filter = { market: '', type: '', exchange: '', text: '' };
        page.chartView = null;
        const visible: string[][] = [];
        const opened: string[] = [];
        const contexts: string[] = [];
        page.grid = {
            viewRows: [ROW_A],
            select: () => undefined,
        };
        page.options = {
            onVisibleChange: (keys: string[]) => visible.push(keys),
            onRowDoubleClick: (key: string) => opened.push(key),
            onRowContext: (key: string) => contexts.push(key),
        };
        page._emitHeatmap = () => undefined;
        page._ensureHeatmap = () => undefined;
        page._ensureHeatmapScopeAvailable = () => false;
        page._renderHeatmapCrumb = () => undefined;
        page._applyHeatmapTheme = () => undefined;
        page._scheduleVisible = () => undefined;
        // 懒加载 chunk 已就绪的同步场景（真实运行首次切图表时按需加载）✓
        (window as unknown as Record<string, unknown>).DeskQuoteChartBundle = {
            QuoteChartView,
        };

        page.setView('chart');
        expect(page.view).toBe('chart');
        expect(page.chartHost.style.display).toBe('');
        expect(page.gridHost.style.display).toBe('none');
        expect(page.heatmapHost.style.display).toBe('none');
        expect(page.chartButton.classList.contains('on')).toBe(true);
        expect(page.tableButton.classList.contains('on')).toBe(false);
        expect(visible[visible.length - 1]).toEqual(['DCE.pp2701']);
        const card = page.chartHost.querySelector('.desk-quote-chart-card');
        expect(card).toBeTruthy();
        card.dispatch('dblclick', {});
        expect(opened).toEqual(['DCE.pp2701']);
        card.dispatch('contextmenu', { clientX: 5, clientY: 6 });
        expect(contexts).toEqual(['DCE.pp2701']);

        page.setView('table');
        expect(page.view).toBe('table');
        expect(page.gridHost.style.display).toBe('');
        expect(page.chartHost.style.display).toBe('none');
        expect(page.tableButton.classList.contains('on')).toBe(true);
        expect(page.chartButton.classList.contains('on')).toBe(false);
    });
});
