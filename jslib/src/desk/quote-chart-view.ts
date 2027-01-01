/**
 * 行情报价页「图表」视图：TradingView 风格迷你图卡片 + 工具栏 ✓
 *
 * - 工具栏：图表类型 / 指标 / 周期 / 数据长度 / 更新率 + 刷新；
 * - 自绘 Canvas 迷你图（真实 OHLCV + 成交量 + pta 指标）；
 * - 双击卡片打开合约图表；右键同表格行菜单；悬停十字线 + 跟踪提示；
 * - 虚拟滚动只创建视口附近卡片；只把可见 keys 上报后端按需拉取。
 */
import type { RowData } from '../panels/data-grid';
import { previewDisplay, type PreviewData } from './symbol-preview';
import { quotePageT } from './i18n/quote-page-dict';
import { gridPalette, type DeskTheme } from './theme';
import {
    drawMiniChart, miniChartCardHeight, miniChartHoverIndex,
    miniTrackingHtml, MINI_INDICATOR_COLORS, MINI_INDICATOR_LABELS,
    type MiniBar, type MiniChartData,
    type MiniChartHover, type MiniChartLayout, type MiniChartSettings,
    type MiniChartTheme, type MiniChartType,
} from './quote-mini-chart';

const GAP = 10;
const MIN_CARD_W = 300;
const MAX_CACHE = 64;

export const QUOTE_CHART_CYCLES: Array<{ cycle: number; label: string }> = [
    { cycle: 60, label: '1M' },
    { cycle: 180, label: '3M' },
    { cycle: 300, label: '5M' },
    { cycle: 900, label: '15M' },
    { cycle: 1800, label: '30M' },
    { cycle: 3600, label: '1H' },
    { cycle: 7200, label: '2H' },
    { cycle: 14400, label: '4H' },
    { cycle: 86400, label: '1D' },
];

export const QUOTE_CHART_LENGTHS: number[] = Array.from(
    { length: 10 }, (_, index) => (index + 1) * 100);

export const QUOTE_CHART_TYPES: Array<{ key: MiniChartType; label: string }> = [
    { key: 'bars', label: '美国线' },
    { key: 'candles', label: 'K线图' },
    { key: 'line', label: '线形图' },
    { key: 'area', label: '面积图' },
];

export const QUOTE_CHART_INDICATORS: Array<{ key: string; label: string }> = [
    { key: 'sma20', label: 'SMA(20)' },
    { key: 'sma60', label: 'SMA(60)' },
    { key: 'sma120', label: 'SMA(120)' },
    { key: 'ema20', label: 'EMA(20)' },
    { key: 'ema60', label: 'EMA(60)' },
    { key: 'ema120', label: 'EMA(120)' },
    { key: 'macd', label: 'MACD(12,26,9)' },
    { key: 'rsi', label: 'RSI(14)' },
    { key: 'ebsw', label: 'EBSW(40,10)' },
    { key: 'volume', label: '成交量' },
];

const QUOTE_CHART_INDICATOR_KEYS = QUOTE_CHART_INDICATORS.map((item) => item.key);
const PTA_INDICATOR_KEYS = new Set(QUOTE_CHART_INDICATORS
    .map((item) => item.key).filter((key) => key !== 'volume'));

const UPDATE_RATES: Array<{ value: number; label: string }> = [
    { value: 0, label: '手动' },
    { value: 10, label: '10S' },
    { value: 60, label: '1M' },
];

const MACD_LINE_SPECS: Array<{ key: string; label: string; color: string }> = [
    { key: 'macd', label: 'DIF', color: MINI_INDICATOR_COLORS.macd || '#2962ff' },
    { key: 'signal', label: 'DEA', color: MINI_INDICATOR_COLORS.signal || '#f5a623' },
    { key: 'hist', label: 'HIST', color: MINI_INDICATOR_COLORS.hist || '#26a69a' },
];

export const QUOTE_CHART_SIZES: number[] = [100, 120, 140, 160, 180, 200];

export interface QuoteChartConfig {
    type: MiniChartType;
    indicators: string[];
    cycle: number;
    length: number;
    updateRate: number;
    size: number;
    trackingTooltip: boolean;
}

/** 默认图表设置：100% / 面积图 / 成交量 / 1M / 200 / 手动 / 跟踪提示关闭 ✓ */
export function defaultQuoteChartConfig(): QuoteChartConfig {
    return {
        size: 100,
        type: 'area',
        indicators: ['volume'],
        cycle: 60,
        length: 200,
        updateRate: 0,
        trackingTooltip: false,
    };
}

export function normalizeQuoteChartConfig(raw: unknown): QuoteChartConfig {
    const out = defaultQuoteChartConfig();
    if (!raw || typeof raw !== 'object') return out;
    const src = raw as Record<string, unknown>;
    if (QUOTE_CHART_TYPES.some((item) => item.key === src.type)) {
        out.type = String(src.type) as MiniChartType;
    }
    const sizeNumber = Number(src.size);
    if (Number.isFinite(sizeNumber)) {
        out.size = Math.max(100, Math.min(200,
            Math.round(sizeNumber / 20) * 20));
    }
    const cycleNumber = Number(src.cycle);
    if (QUOTE_CHART_CYCLES.some((item) => item.cycle === cycleNumber)) {
        out.cycle = cycleNumber;
    }
    const lengthNumber = Number(src.length);
    if (Number.isFinite(lengthNumber)) {
        out.length = Math.max(100, Math.min(1000,
            Math.round(lengthNumber / 100) * 100));
    }
    const rateNumber = Number(src.updateRate);
    if (rateNumber === 0 || rateNumber === 10 || rateNumber === 60) {
        out.updateRate = rateNumber;
    }
    if (typeof src.trackingTooltip === 'boolean') {
        out.trackingTooltip = src.trackingTooltip;
    }
    if (Array.isArray(src.indicators)) {
        const set = new Set(src.indicators
            .map((item) => String(item || '').trim().toLowerCase()));
        out.indicators = QUOTE_CHART_INDICATOR_KEYS
            .filter((key) => set.has(key));
    }
    return out;
}

export interface QuoteChartViewOptions {
    onOpen: (symbol: string, row: RowData) => void;
    onContext: (symbol: string, row: RowData, event: MouseEvent) => void;
    onVisibleChange?: (keys: string[]) => void;
    onConfigChange?: (payload: Record<string, unknown>) => void;
    onRefresh?: (payload: Record<string, unknown>) => void;
    /** 本地持久化：设置变化时把完整图表配置交给宿主落盘 ✓ */
    onConfigPersist?: (config: QuoteChartConfig) => void;
}

interface ChartCard {
    key: string;
    el: HTMLDivElement;
    code: HTMLSpanElement;
    name: HTMLDivElement;
    quote: HTMLDivElement;
    canvas: HTMLCanvasElement;
    legend: HTMLDivElement;
    legendHead: HTMLDivElement;
    legendHeadSig: string;
    legendTags: HTMLDivElement;
    legendTagsSig: string;
    tooltip: HTMLDivElement;
    row: RowData;
    layout: MiniChartLayout | null;
    hoverIndex: number | null;
    hoverX: number;
    hoverY: number;
    tooltipIndex: number;
    innerWidth: number;
    drawSig: string;
}

interface ChartDataEntry extends MiniChartData {
    version: number;
    cycle: number;
    length: number;
}

const DEFAULT_THEME: MiniChartTheme = {
    text: '#d8d9db',
    muted: '#8b93a1',
    border: '#2a303c',
    grid: '#2a303c',
    positive: '#ef5350',
    negative: '#26a69a',
    accent: '#4c9aff',
};

function symbolOf(row: RowData): string {
    return String(row?.symbol ?? '');
}

function normalizeBar(raw: any): MiniBar | null {
    if (!raw) return null;
    let time: number;
    let open: number;
    let high: number;
    let low: number;
    let close: number;
    let volume: number;
    if (Array.isArray(raw)) {
        time = Number(raw[0]);
        open = Number(raw[1]);
        high = Number(raw[2]);
        low = Number(raw[3]);
        close = Number(raw[4]);
        volume = Number(raw[5] ?? 0);
    } else {
        time = Number(raw.time);
        open = Number(raw.open);
        high = Number(raw.high);
        low = Number(raw.low);
        close = Number(raw.close);
        volume = Number(raw.volume ?? 0);
    }
    if (![time, open, high, low, close].every(Number.isFinite)) return null;
    return {
        time, open, high, low, close,
        volume: Number.isFinite(volume) ? volume : 0,
    };
}

function mergeIndicatorArray(prev: unknown, incoming: unknown,
                             tailCount: number): unknown {
    if (!Array.isArray(incoming)) return incoming;
    if (!Array.isArray(prev)) return incoming.slice();
    if (!tailCount) return incoming.slice();
    const out = prev.slice();
    const start = Math.max(0, out.length - incoming.length);
    for (let i = 0; i < incoming.length; i++) out[start + i] = incoming[i];
    return out;
}

function mergeIndicators(prev: unknown, incoming: unknown,
                         tailCount: number): Record<string, any> {
    const out: Record<string, any> = {
        ...(prev && typeof prev === 'object' ? prev as Record<string, any> : {}),
    };
    if (!incoming || typeof incoming !== 'object') return out;
    for (const [key, value] of Object.entries(incoming as Record<string, any>)) {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            const base = out[key] && typeof out[key] === 'object'
                ? out[key] as Record<string, any> : {};
            const merged: Record<string, any> = { ...base };
            for (const [name, series] of Object.entries(
                    value as Record<string, any>)) {
                merged[name] = mergeIndicatorArray(base[name], series, tailCount);
            }
            out[key] = merged;
        } else {
            out[key] = mergeIndicatorArray(out[key], value, tailCount);
        }
    }
    return out;
}

export class QuoteChartView {
    public readonly element: HTMLDivElement;

    private readonly toolbar: HTMLDivElement;
    private readonly scrollHost: HTMLDivElement;
    private readonly canvas: HTMLDivElement;
    private readonly controls: Record<string, HTMLButtonElement> = {};
    private readonly controlLabels: Record<string, HTMLSpanElement> = {};
    private dropdown: HTMLDivElement | null = null;
    private dropdownKind = '';
    private dropdownDismiss: ((event: any) => void) | null = null;

    private config: QuoteChartConfig = defaultQuoteChartConfig();
    private theme: MiniChartTheme = { ...DEFAULT_THEME };
    private rows: RowData[] = [];
    private cards = new Map<string, ChartCard>();
    private dataByKey = new Map<string, ChartDataEntry>();
    private active = false;
    private pageVisible = true;
    private visibleKeys: string[] = [];
    private visibleSig = '\u0000';
    private lastBackendSig = '';
    private frame: number | undefined;
    private renderedWidth = 0;
    private resizeObserver: ResizeObserver | null = null;

    constructor(private readonly options: QuoteChartViewOptions,
                host?: HTMLDivElement) {
        this.element = host || document.createElement('div');
        this.element.className = 'desk-quote-chart-wrap';
        this.toolbar = document.createElement('div');
        this.toolbar.className = 'desk-quote-chart-toolbar';
        this.scrollHost = document.createElement('div');
        this.scrollHost.className = 'desk-quote-chart-host';
        this.canvas = document.createElement('div');
        this.canvas.className = 'desk-quote-chart-canvas';
        this.scrollHost.appendChild(this.canvas);
        this.element.append(this.toolbar, this.scrollHost);
        this._buildToolbar();
        this._syncToolbar();
        this.scrollHost.addEventListener('scroll', () => this._scheduleRender());
        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => {
                const width = this._clientWidth();
                if (width !== this.renderedWidth) this._scheduleRender();
            });
            this.resizeObserver.observe(this.scrollHost);
        }
        if (typeof window !== 'undefined'
            && typeof window.addEventListener === 'function') {
            window.addEventListener('resize', () => this._scheduleRender());
        }
    }

    // --------------------------------------------------------------- toolbar
    private _btnLabel(key: string): string {
        return quotePageT(key);
    }

    private _buildToolbar(): void {
        const makeButton = (kind: string, title: string): HTMLButtonElement => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'desk-quote-chart-tool-btn';
            button.dataset.control = kind;
            button.title = quotePageT(title);
            const label = document.createElement('span');
            label.className = 'desk-quote-chart-tool-label';
            const caret = document.createElement('span');
            caret.className = 'desk-quote-chart-caret';
            caret.textContent = '▾';
            button.append(label, caret);
            button.addEventListener('click', (event: any) => {
                event?.stopPropagation?.();
                this._openDropdown(kind);
            });
            this.controls[kind] = button;
            this.controlLabels[kind] = label;
            return button;
        };
        const sizeBtn = makeButton('size', '图表尺寸');
        const typeBtn = makeButton('type', '图表类型');
        const indicatorBtn = makeButton('indicators', '指标');
        const cycleBtn = makeButton('cycle', '周期');
        const lengthBtn = makeButton('length', '数据长度');
        const updateBtn = makeButton('updateRate', '更新率');
        const tooltipToggle = document.createElement('button');
        tooltipToggle.type = 'button';
        tooltipToggle.className = 'desk-quote-chart-tool-btn desk-quote-chart-toggle';
        tooltipToggle.dataset.control = 'trackingTooltip';
        tooltipToggle.title = quotePageT('跟踪提示工具');
        const toggleLabel = document.createElement('span');
        toggleLabel.className = 'desk-quote-chart-tool-label';
        toggleLabel.textContent = quotePageT('跟踪提示');
        const toggleSwitch = document.createElement('span');
        toggleSwitch.className = 'desk-quote-chart-switch';
        const toggleKnob = document.createElement('span');
        toggleKnob.className = 'desk-quote-chart-knob';
        toggleSwitch.appendChild(toggleKnob);
        tooltipToggle.append(toggleLabel, toggleSwitch);
        tooltipToggle.addEventListener('click', (event: any) => {
            event?.stopPropagation?.();
            this._applyConfig({
                ...this.config,
                trackingTooltip: !this.config.trackingTooltip,
            }, { persist: true });
        });
        this.controls.trackingTooltip = tooltipToggle;
        this.controlLabels.trackingTooltip = toggleLabel;
        const refresh = document.createElement('button');
        refresh.type = 'button';
        refresh.className = 'desk-quote-chart-tool-btn desk-quote-chart-refresh';
        refresh.title = quotePageT('刷新当前图表');
        const refreshLabel = document.createElement('span');
        refreshLabel.className = 'desk-quote-chart-tool-label';
        refreshLabel.textContent = quotePageT('刷新');
        refresh.appendChild(refreshLabel);
        refresh.addEventListener('click', (event: any) => {
            event?.stopPropagation?.();
            this._refreshNow();
        });
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.className = 'desk-quote-chart-tool-btn desk-quote-chart-reset';
        reset.title = quotePageT('恢复默认图表设置');
        const resetLabel = document.createElement('span');
        resetLabel.className = 'desk-quote-chart-tool-label';
        resetLabel.textContent = quotePageT('恢复默认');
        reset.appendChild(resetLabel);
        reset.addEventListener('click', (event: any) => {
            event?.stopPropagation?.();
            this._resetDefaults();
        });
        this.toolbar.append(sizeBtn, typeBtn, indicatorBtn, cycleBtn,
            lengthBtn, updateBtn, tooltipToggle, refresh, reset);
    }

    private _cycleLabel(cycle: number): string {
        return QUOTE_CHART_CYCLES.find((item) => item.cycle === cycle)?.label
            || '1M';
    }

    private _typeLabel(type: MiniChartType): string {
        return QUOTE_CHART_TYPES.find((item) => item.key === type)?.label
            || '面积图';
    }

    private _indicatorLabel(key: string): string {
        return MINI_INDICATOR_LABELS[key]
            || QUOTE_CHART_INDICATORS.find((item) => item.key === key)?.label
            || key;
    }

    private _sizeScale(): number {
        return Math.max(1, Math.min(2, (Number(this.config.size) || 100) / 100));
    }

    private _syncToolbar(): void {
        const sizeLabel = `${this.config.size}%`;
        if (this.controlLabels.size) this.controlLabels.size.textContent = sizeLabel;
        if (this.controls.size) {
            this.controls.size.title = `${quotePageT('图表尺寸')}：${sizeLabel}`;
        }
        const typeLabel = this._btnLabel(this._typeLabel(this.config.type));
        if (this.controlLabels.type) this.controlLabels.type.textContent = typeLabel;
        if (this.controls.type) {
            this.controls.type.title = `${quotePageT('图表类型')}：${typeLabel}`;
        }
        const selected = this.config.indicators
            .map((key) => this._indicatorLabel(key));
        let indicatorBrief = this._btnLabel('指标');
        if (selected.length === 1) indicatorBrief = this._btnLabel(selected[0]);
        else if (selected.length > 1) {
            indicatorBrief = `${this._btnLabel('指标')} (${selected.length})`;
        }
        if (this.controlLabels.indicators) {
            this.controlLabels.indicators.textContent = indicatorBrief;
        }
        if (this.controls.indicators) {
            this.controls.indicators.title = `${quotePageT('指标')}：`
                + (selected.join(' / ') || quotePageT('无'));
        }
        const cycleLabel = this._cycleLabel(this.config.cycle);
        if (this.controlLabels.cycle) this.controlLabels.cycle.textContent = cycleLabel;
        if (this.controls.cycle) {
            this.controls.cycle.title = `${quotePageT('周期')}：${cycleLabel}`;
        }
        if (this.controlLabels.length) {
            this.controlLabels.length.textContent = String(this.config.length);
        }
        if (this.controls.length) {
            this.controls.length.title = `${quotePageT('数据长度')}：`
                + `${this.config.length} ${quotePageT('根')}`;
        }
        const rateLabel = this._btnLabel(
            UPDATE_RATES.find((item) => item.value === this.config.updateRate)?.label
            || '手动');
        if (this.controlLabels.updateRate) {
            this.controlLabels.updateRate.textContent = rateLabel;
        }
        if (this.controls.updateRate) {
            this.controls.updateRate.title = `${quotePageT('更新率')}：${rateLabel}`;
        }
        if (this.controls.trackingTooltip) {
            const on = !!this.config.trackingTooltip;
            this.controls.trackingTooltip.classList.toggle('on', on);
            this.controls.trackingTooltip.setAttribute(
                'aria-pressed', on ? 'true' : 'false');
            this.controls.trackingTooltip.title = quotePageT('跟踪提示工具');
        }
    }

    private _openDropdown(kind: string): void {
        if (this.dropdown && this.dropdownKind === kind) {
            this._closeDropdown();
            return;
        }
        this._closeDropdown();
        const panel = document.createElement('div');
        panel.className = 'desk-quote-chart-dropdown';
        panel.dataset.control = kind;
        const heading = document.createElement('div');
        heading.className = 'desk-quote-chart-dropdown-head';
        const headings: Record<string, string> = {
            size: '图表尺寸', type: '图表类型', indicators: '指标', cycle: '周期',
            length: '数据长度', updateRate: '更新率',
        };
        heading.textContent = quotePageT(headings[kind] || '');
        panel.appendChild(heading);
        if (kind === 'indicators') {
            for (const item of QUOTE_CHART_INDICATORS) {
                const row = document.createElement('div');
                row.className = 'desk-quote-chart-option desk-quote-chart-indicator';
                row.dataset.key = item.key;
                const check = document.createElement('span');
                check.className = 'desk-quote-chart-check';
                const label = document.createElement('span');
                label.className = 'desk-quote-chart-option-label';
                label.textContent = quotePageT(item.label);
                if (item.key !== 'volume' && MINI_INDICATOR_COLORS[item.key]) {
                    const swatch = document.createElement('i');
                    swatch.className = 'desk-quote-chart-color';
                    swatch.style.background = MINI_INDICATOR_COLORS[item.key];
                    row.append(check, swatch, label);
                } else {
                    row.append(check, label);
                }
                const checked = this.config.indicators.includes(item.key);
                row.classList.toggle('checked', checked);
                check.textContent = checked ? '✓' : '';
                row.addEventListener('click', (event: any) => {
                    event?.stopPropagation?.();
                    this._toggleIndicator(item.key);
                    const nextChecked = this.config.indicators.includes(item.key);
                    row.classList.toggle('checked', nextChecked);
                    check.textContent = nextChecked ? '✓' : '';
                });
                panel.appendChild(row);
            }
        } else {
            const options: Array<{ value: string | number; label: string }> = [];
            if (kind === 'size') {
                for (const value of QUOTE_CHART_SIZES) {
                    options.push({ value, label: `${value}%` });
                }
            } else if (kind === 'type') {
                for (const item of QUOTE_CHART_TYPES) {
                    options.push({ value: item.key, label: item.label });
                }
            } else if (kind === 'cycle') {
                for (const item of QUOTE_CHART_CYCLES) {
                    options.push({ value: item.cycle, label: item.label });
                }
            } else if (kind === 'length') {
                for (const value of QUOTE_CHART_LENGTHS) {
                    options.push({ value, label: `${value} ${quotePageT('根')}` });
                }
            } else if (kind === 'updateRate') {
                for (const item of UPDATE_RATES) {
                    options.push({ value: item.value, label: item.label });
                }
            }
            const current = kind === 'size' ? this.config.size
                : kind === 'type' ? this.config.type
                    : kind === 'cycle' ? this.config.cycle
                        : kind === 'length' ? this.config.length
                            : this.config.updateRate;
            for (const item of options) {
                const row = document.createElement('div');
                row.className = 'desk-quote-chart-option';
                row.dataset.value = String(item.value);
                const check = document.createElement('span');
                check.className = 'desk-quote-chart-check';
                const selected = item.value === current;
                check.textContent = selected ? '✓' : '';
                row.classList.toggle('selected', selected);
                const label = document.createElement('span');
                label.className = 'desk-quote-chart-option-label';
                label.textContent = quotePageT(item.label);
                row.append(check, label);
                row.addEventListener('click', (event: any) => {
                    event?.stopPropagation?.();
                    this._setConfigValue(kind, item.value);
                    this._closeDropdown();
                });
                panel.appendChild(row);
            }
        }
        const anchor = this.controls[kind];
        if (anchor) {
            const rect = anchor.getBoundingClientRect();
            const viewportW = Number(window?.innerWidth) || 1200;
            panel.style.left = `${Math.max(6, Math.min(rect.left, viewportW - 220))}px`;
            panel.style.top = `${(Number(rect.bottom) || 0) + 3}px`;
        }
        document.body.appendChild(panel);
        this.dropdown = panel;
        this.dropdownKind = kind;
        const dismiss = (event: any) => {
            const target = event?.target;
            if (panel.contains?.(target) || anchor?.contains?.(target)) return;
            this._closeDropdown();
        };
        this.dropdownDismiss = dismiss;
        if (typeof document !== 'undefined'
            && typeof document.addEventListener === 'function') {
            document.addEventListener('mousedown', dismiss);
        }
    }

    private _closeDropdown(): void {
        if (this.dropdownDismiss) {
            try {
                document.removeEventListener('mousedown', this.dropdownDismiss);
            } catch { /* ignore */ }
            this.dropdownDismiss = null;
        }
        this.dropdown?.remove();
        this.dropdown = null;
        this.dropdownKind = '';
    }

    private _setConfigValue(kind: string, value: string | number): void {
        if (kind === 'size') {
            const next = Math.max(100, Math.min(200,
                Math.round((Number(value) || 100) / 20) * 20));
            this._applyConfig({ ...this.config, size: next }, { persist: true });
        } else if (kind === 'type') {
            const next = String(value) as MiniChartType;
            this._applyConfig({ ...this.config, type: next }, { persist: true });
        } else if (kind === 'cycle') {
            const next = Number(value) || 60;
            this._applyConfig({ ...this.config, cycle: next }, { persist: true });
        } else if (kind === 'length') {
            const next = Math.max(100, Math.min(1000, Number(value) || 200));
            this._applyConfig({ ...this.config, length: next }, { persist: true });
        } else if (kind === 'updateRate') {
            const next = Number(value) || 0;
            this._applyConfig({ ...this.config, updateRate: next }, { persist: true });
        }
    }

    private _toggleIndicator(key: string): void {
        const set = new Set(this.config.indicators);
        if (set.has(key)) set.delete(key);
        else set.add(key);
        const indicators = QUOTE_CHART_INDICATOR_KEYS
            .filter((item) => set.has(item));
        this._applyConfig({ ...this.config, indicators }, {
            persist: true, keepDropdown: true,
        });
    }

    /** 读取当前图表配置（供本地持久化 / 测试）✓ */
    getConfig(): QuoteChartConfig {
        return {
            ...this.config,
            indicators: [...this.config.indicators],
        };
    }

    /** 从本地持久化恢复图表配置（不回头再次触发持久化）✓ */
    setConfig(raw: unknown): boolean {
        return this._applyConfig(raw, {
            persist: false, closeDropdown: true,
        });
    }

    private _resetDefaults(): void {
        this._applyConfig(defaultQuoteChartConfig(), {
            persist: true, closeDropdown: true,
        });
    }

    private _applyConfig(raw: unknown, options: {
        persist?: boolean;
        keepDropdown?: boolean;
        closeDropdown?: boolean;
    } = {}): boolean {
        const next = normalizeQuoteChartConfig(raw);
        if (JSON.stringify(next) === JSON.stringify(this.config)) return false;
        const prev = this.config;
        this.config = next;
        if (options.closeDropdown && !options.keepDropdown) this._closeDropdown();
        this._syncToolbar();
        const clearData = prev.cycle !== next.cycle
            || prev.length !== next.length;
        if (clearData) {
            this.dataByKey.clear();
            this.lastBackendSig = '';
        }
        if (clearData || prev.size !== next.size) {
            for (const card of this.cards.values()) {
                card.hoverIndex = null;
                card.hoverX = 0;
                card.hoverY = 0;
                card.tooltipIndex = -1;
                card.tooltip.style.display = 'none';
                card.tooltip.classList.remove('is-fixed');
                card.drawSig = '';
                if (clearData) this._hideLegend(card);
            }
        }
        if (this.active) this._render();
        if (prev.trackingTooltip !== next.trackingTooltip) {
            this._syncTrackingTooltip();
        }
        this._syncBackend();
        if (options.persist) {
            this.options.onConfigPersist?.(this.getConfig());
        }
        return true;
    }

    private _backendPayload(): Record<string, unknown> {
        const active = this.active && this.pageVisible;
        return {
            active,
            keys: active ? this.visibleKeys.slice() : [],
            cycle: this.config.cycle,
            length: this.config.length,
            indicators: this.config.indicators.filter(
                (key) => PTA_INDICATOR_KEYS.has(key)),
            update_rate: this.config.updateRate,
        };
    }

    private _syncBackend(force = false): void {
        const payload = this._backendPayload();
        const sig = JSON.stringify(payload);
        if (!force && sig === this.lastBackendSig) return;
        this.lastBackendSig = sig;
        this.options.onConfigChange?.(payload);
    }

    private _refreshNow(): void {
        this._closeDropdown();
        const payload = this._backendPayload();
        payload.active = true;
        payload.action = 'refresh';
        this.options.onRefresh?.(payload);
    }

    // ------------------------------------------------------------------ data
    setRows(rows: RowData[]): void {
        this.rows = Array.isArray(rows) ? rows.slice() : [];
        if (this.active) this._render();
    }

    updateRows(rows: RowData[]): void {
        const byKey = new Map<string, RowData>();
        for (const row of rows || []) byKey.set(symbolOf(row), row);
        let changed = false;
        for (let i = 0; i < this.rows.length; i++) {
            const prev = this.rows[i];
            const key = symbolOf(prev);
            const incoming = byKey.get(key);
            if (!incoming) continue;
            const next: RowData = { ...prev, ...incoming };
            if (next.spark == null && prev.spark != null) {
                next.spark = prev.spark;
            }
            if (!String(next.name ?? '').trim()) next.name = prev.name;
            this.rows[i] = next;
            changed = true;
            const card = this.cards.get(key);
            if (card) {
                card.row = next;
                this._updateHeader(card, next);
            }
        }
        if (changed && this.active) this._pruneCards();
    }

    applyPatch(patch: Record<string, any>): void {
        const symbol = String(patch?.symbol || '');
        if (!symbol) return;
        const cycle = Number(patch.cycle || 0);
        const length = Number(patch.length || 0);
        if (cycle && cycle !== this.config.cycle) return;
        if (length && length !== this.config.length) return;
        const prev = this.dataByKey.get(symbol);
        const incomingBars = Array.isArray(patch.bars)
            ? patch.bars.map(normalizeBar)
                .filter((bar: MiniBar | null): bar is MiniBar => !!bar)
            : [];
        const replace = patch.replace !== false;
        if (patch.error && !incomingBars.length) {
            const error = String(patch.error || '');
            this.dataByKey.set(symbol, {
                bars: prev?.bars || [],
                indicators: prev?.indicators || {},
                decimals: patch.decimals ?? prev?.decimals,
                error,
                version: (prev?.version || 0) + 1,
                cycle: cycle || this.config.cycle,
                length: length || this.config.length,
            });
        } else if (incomingBars.length || replace) {
            let bars: MiniBar[];
            if (replace) {
                bars = incomingBars;
            } else {
                bars = prev?.bars ? prev.bars.slice() : [];
                for (const bar of incomingBars) {
                    const last = bars[bars.length - 1];
                    if (!last) bars.push(bar);
                    else if (bar.time === last.time) bars[bars.length - 1] = bar;
                    else if (bar.time > last.time) bars.push(bar);
                    else {
                        const index = bars.findIndex((item) => item.time === bar.time);
                        if (index >= 0) bars[index] = bar;
                    }
                }
                if (bars.length > this.config.length) {
                    bars = bars.slice(bars.length - this.config.length);
                }
            }
            const tailCount = Number(patch.indicator_tail || 0);
            const indicators = replace
                ? (patch.indicators || {})
                : mergeIndicators(prev?.indicators, patch.indicators || {}, tailCount);
            this.dataByKey.set(symbol, {
                bars,
                indicators,
                decimals: patch.decimals ?? prev?.decimals,
                error: '',
                version: (prev?.version || 0) + 1,
                cycle: cycle || this.config.cycle,
                length: length || this.config.length,
            });
        } else {
            return;
        }
        this._trimCache();
        const card = this.cards.get(symbol);
        if (card) {
            const entry = this.dataByKey.get(symbol) || null;
            if (card.hoverIndex !== null && entry
                && (card.hoverIndex >= entry.bars.length || !entry.bars.length)) {
                this._clearHover(card);
            }
            this._drawCard(card, true);
            if (card.hoverIndex !== null && entry?.bars?.length) {
                this._renderLegend(card, entry);
                if (this.config.trackingTooltip) {
                    this._updateTooltip(card, entry, card.hoverIndex,
                        card.hoverX, card.hoverY);
                } else {
                    this._hideTooltip(card);
                }
            } else if (entry?.bars?.length) {
                this._renderLegend(card, entry);
                this._hideTooltip(card);
            } else {
                this._hideLegend(card);
                this._hideTooltip(card);
            }
        }
    }

    private _trimCache(): void {
        if (this.dataByKey.size <= MAX_CACHE) return;
        const protectedKeys = new Set(this.visibleKeys);
        for (const key of [...this.dataByKey.keys()]) {
            if (this.dataByKey.size <= MAX_CACHE) break;
            if (protectedKeys.has(key)) continue;
            this.dataByKey.delete(key);
        }
    }

    applyTheme(theme: DeskTheme | unknown): void {
        const palette = gridPalette(theme || 'dark');
        this.theme = {
            text: palette.text,
            muted: palette.muted,
            border: palette.border,
            grid: palette.gridLine,
            positive: palette.positive,
            negative: palette.negative,
            accent: palette.accent,
        };
        for (const card of this.cards.values()) this._drawCard(card, true);
    }

    setActive(active: boolean): void {
        this.active = !!active;
        if (this.active) {
            this.visibleSig = '\u0000';
            this._render();
        } else {
            this.visibleSig = '';
            this.visibleKeys = [];
            this._closeDropdown();
            for (const card of this.cards.values()) card.el.remove();
            this.cards.clear();
            this.options.onVisibleChange?.([]);
            this._syncBackend(true);
        }
    }

    setPageVisible(visible: boolean): void {
        const next = !!visible;
        if (this.pageVisible === next) return;
        this.pageVisible = next;
        if (!this.active) return;
        if (this.pageVisible) {
            this.visibleSig = '\u0000';
            this._render();
        } else {
            this._closeDropdown();
            this._syncBackend(true);
        }
    }

    /** 立即按当前尺寸/筛选结果重画（滚动、筛选、测试用 ✓） */
    refresh(): void {
        if (this.active) this._render();
    }

    private _clientWidth(): number {
        const width = Number(this.scrollHost.clientWidth) || 0;
        return width > 0 ? width : 1200;
    }

    private _clientHeight(): number {
        const height = Number(this.scrollHost.clientHeight) || 0;
        return height > 0 ? height : 600;
    }

    private _scheduleRender(): void {
        if (!this.active) return;
        if (typeof requestAnimationFrame === 'undefined') {
            this._render();
            return;
        }
        if (this.frame !== undefined) return;
        this.frame = requestAnimationFrame(() => {
            this.frame = undefined;
            if (this.active) this._render();
        });
    }

    private _render(): void {
        const width = this._clientWidth();
        this.renderedWidth = width;
        const scale = this._sizeScale();
        const minCardW = MIN_CARD_W * scale;
        const cols = Math.max(1, Math.floor((width + GAP) / (minCardW + GAP)));
        const cardW = Math.max(180, (width - GAP * (cols + 1)) / cols);
        const cardH = miniChartCardHeight(this.config.indicators, scale);
        const rows = this.rows;
        const rowCount = Math.ceil(rows.length / cols);
        const rowStep = cardH + GAP;
        this.canvas.style.height = rows.length
            ? `${rowCount * rowStep + GAP}px` : '0px';

        const scrollTop = Number(this.scrollHost.scrollTop) || 0;
        const viewH = this._clientHeight();
        const firstRow = Math.max(0, Math.floor(scrollTop / rowStep) - 1);
        const lastRow = Math.min(rowCount,
            Math.ceil((scrollTop + viewH) / rowStep) + 1);
        const wanted = new Set<string>();
        const keys: string[] = [];
        for (let r = firstRow; r < lastRow; r++) {
            for (let c = 0; c < cols; c++) {
                const index = r * cols + c;
                if (index >= rows.length) break;
                const row = rows[index];
                const key = symbolOf(row);
                if (!key) continue;
                wanted.add(key);
                keys.push(key);
                let card = this.cards.get(key);
                if (!card) {
                    card = this._createCard(row, key);
                    this.cards.set(key, card);
                    this.canvas.appendChild(card.el);
                }
                card.row = row;
                card.innerWidth = Math.max(120, cardW - 22);
                card.el.style.left = `${GAP + c * (cardW + GAP)}px`;
                card.el.style.top = `${GAP + r * rowStep}px`;
                card.el.style.width = `${cardW}px`;
                card.el.style.height = `${cardH}px`;
                this._updateHeader(card, row);
                this._drawCard(card);
            }
        }
        for (const [key, card] of [...this.cards]) {
            if (!wanted.has(key)) {
                card.el.remove();
                this.cards.delete(key);
            }
        }
        const sig = keys.join('|');
        if (sig !== this.visibleSig) {
            this.visibleSig = sig;
            this.visibleKeys = keys;
            this.options.onVisibleChange?.(keys);
            this._syncBackend();
        }
    }

    private _pruneCards(): void {
        const valid = new Set(this.rows.map(symbolOf));
        for (const [key, card] of [...this.cards]) {
            if (!valid.has(key)) {
                card.el.remove();
                this.cards.delete(key);
            }
        }
    }

    private _createCard(row: RowData, key: string): ChartCard {
        const el = document.createElement('div');
        el.className = 'desk-quote-chart-card';
        el.dataset.symbol = key;
        el.title = quotePageT('双击打开图表');
        const head = document.createElement('div');
        head.className = 'desk-quote-chart-head';
        const code = document.createElement('span');
        code.className = 'desk-quote-chart-code';
        const name = document.createElement('div');
        name.className = 'desk-quote-chart-name';
        const quote = document.createElement('div');
        quote.className = 'desk-quote-chart-quote';
        head.append(code, name, quote);
        const canvas = document.createElement('canvas') as HTMLCanvasElement;
        canvas.className = 'desk-quote-chart-view';
        const legend = document.createElement('div');
        legend.className = 'desk-quote-chart-legend';
        legend.style.display = 'none';
        const legendHead = document.createElement('div');
        legendHead.className = 'desk-quote-chart-legend-head';
        const legendTags = document.createElement('div');
        legendTags.className = 'desk-quote-chart-legend-tags';
        legend.append(legendHead, legendTags);
        const tooltip = document.createElement('div');
        tooltip.className = 'desk-tracking-tooltip';
        tooltip.style.display = 'none';
        el.append(head, canvas, legend, tooltip);
        el.addEventListener('dblclick', (event: any) => {
            event?.preventDefault?.();
            event?.stopPropagation?.();
            const current = this.rows.find((item) => symbolOf(item) === key)
                || row;
            this.options.onOpen(key, current);
        });
        el.addEventListener('contextmenu', (event: any) => {
            event?.preventDefault?.();
            event?.stopPropagation?.();
            const current = this.rows.find((item) => symbolOf(item) === key)
                || row;
            this.options.onContext(key, current, event as MouseEvent);
        });
        const card: ChartCard = {
            key, el, code, name, quote, canvas,
            legend, legendHead, legendHeadSig: '', legendTags, legendTagsSig: '',
            tooltip, row,
            layout: null, hoverIndex: null, hoverX: 0, hoverY: 0,
            tooltipIndex: -1, innerWidth: 320, drawSig: '',
        };
        canvas.addEventListener('pointermove', (event: any) =>
            this._onPointerMove(card, event));
        canvas.addEventListener('pointerleave', () => this._clearHover(card));
        return card;
    }

    private _updateHeader(card: ChartCard, row: RowData): void {
        const symbol = String(row.symbol || card.key);
        card.code.textContent = symbol;
        card.name.textContent = String(row.name || '');
        const display = previewDisplay(row as Partial<PreviewData>, 2);
        card.quote.textContent = display.price;
        card.quote.className = `desk-quote-chart-quote ${display.priceClass}`;
    }

    private _cardHeight(): number {
        return miniChartCardHeight(this.config.indicators, this._sizeScale());
    }

    private _drawCard(card: ChartCard, force = false): void {
        const entry = this.dataByKey.get(card.key) || null;
        const data: MiniChartData = entry || {
            bars: [], indicators: {}, decimals: Number(card.row?.decimals) || undefined,
        };
        const scale = this._sizeScale();
        const settings: MiniChartSettings = {
            type: this.config.type,
            indicators: this.config.indicators,
            cycle: this.config.cycle,
            length: this.config.length,
            symbol: card.key,
            scale,
        };
        const sig = [
            this.config.type, this.config.indicators.join(','),
            this.config.cycle, this.config.length, this.config.size,
            card.innerWidth, entry?.version ?? -1, entry?.error || '',
            card.hoverIndex ?? -1, Math.round(card.hoverX),
            Math.round(card.hoverY),
        ].join('|');
        if (!force && sig === card.drawSig) return;
        card.drawSig = sig;
        const hover: MiniChartHover | null = card.hoverIndex !== null
            ? { index: card.hoverIndex, x: card.hoverX, y: card.hoverY }
            : null;
        card.layout = drawMiniChart(card.canvas, data, settings,
            this.theme, hover, card.innerWidth);
        if (entry?.bars?.length) {
            this._renderLegend(card, entry);
        } else {
            this._hideLegend(card);
        }
        if (!this.config.trackingTooltip || card.hoverIndex === null) {
            this._hideTooltip(card);
        }
    }

    private _onPointerMove(card: ChartCard, event: any): void {
        const entry = this.dataByKey.get(card.key);
        if (!entry?.bars?.length || !card.layout) {
            this._clearHover(card);
            return;
        }
        const rect = card.canvas.getBoundingClientRect();
        const x = Number(event?.clientX ?? 0) - Number(rect.left ?? 0);
        const y = Number(event?.clientY ?? 0) - Number(rect.top ?? 0);
        const lastPaneBottom = card.layout.oscillators.length
            ? card.layout.oscillators[card.layout.oscillators.length - 1].bottom
            : (card.layout.volume ? card.layout.volume.bottom
                : card.layout.priceBottom);
        const index = miniChartHoverIndex(
            card.layout, x, y, card.layout.priceTop, lastPaneBottom + 2);
        if (index === null) {
            this._clearHover(card);
            return;
        }
        const sameIndex = card.hoverIndex === index;
        card.hoverIndex = index;
        card.hoverX = x;
        card.hoverY = y;
        this._drawCard(card, true);
        this._renderLegend(card, entry);
        if (this.config.trackingTooltip) {
            if (!sameIndex || card.tooltipIndex !== index) {
                this._updateTooltip(card, entry, index, x, y);
            } else {
                this._positionTooltip(card, x, y);
            }
        } else {
            this._hideTooltip(card);
        }
    }

    private _positionTooltip(card: ChartCard, x: number, y: number): void {
        const cardWidth = card.innerWidth + 22;
        const cardHeight = this._cardHeight();
        const tooltipWidth = Number((card.tooltip as any).offsetWidth) || 190;
        const left = Math.max(4, Math.min(x + 12, cardWidth - tooltipWidth - 4));
        const top = Math.max(4, Math.min(y + 12, cardHeight - 76));
        card.tooltip.style.left = `${left}px`;
        card.tooltip.style.top = `${top}px`;
    }

    private _indicatorInfoHtml(card: ChartCard, entry: ChartDataEntry,
                               index: number): string {
        const bar = entry.bars[index];
        if (!bar) return '';
        const decimals = Number.isFinite(Number(entry.decimals))
            ? Math.max(0, Math.min(6, Math.round(Number(entry.decimals))))
            : (Number.isFinite(Number(card.row?.decimals))
                ? Number(card.row.decimals) : 2);
        const prevClose = index > 0
            ? Number(entry.bars[index - 1].close) : null;
        return miniTrackingHtml(bar, prevClose, decimals, card.key);
    }

    private _formatIndicatorValue(key: string, value: unknown,
                                  decimals: number): string {
        if (value === null || value === undefined || value === '') return '--';
        const number = Number(value);
        if (!Number.isFinite(number)) return '--';
        if (key.startsWith('sma') || key.startsWith('ema')) {
            return number.toFixed(Math.max(0, Math.min(6, decimals)));
        }
        if (key === 'rsi') return number.toFixed(2);
        if (key === 'ebsw') return number.toFixed(3);
        return number.toFixed(3);
    }

    private _renderLegend(card: ChartCard, entry: ChartDataEntry): void {
        if (!entry?.bars?.length) {
            this._hideLegend(card);
            return;
        }
        const index = card.hoverIndex !== null
            ? Math.max(0, Math.min(entry.bars.length - 1, card.hoverIndex))
            : entry.bars.length - 1;
        const html = this._indicatorInfoHtml(card, entry, index);
        if (!html) {
            this._hideLegend(card);
            return;
        }
        const headSig = `${index}|${entry.version}|${entry.decimals ?? ''}`;
        if (card.legendHeadSig !== headSig) {
            card.legendHeadSig = headSig;
            card.legendHead.innerHTML = html;
        }
        card.legend.style.transform = '';
        card.legend.style.left = '14px';
        card.legend.style.top = '36px';
        const decimals = Number.isFinite(Number(entry.decimals))
            ? Math.max(0, Math.min(6, Math.round(Number(entry.decimals))))
            : (Number.isFinite(Number(card.row?.decimals))
                ? Number(card.row.decimals) : 2);
        const loaded = entry.indicators || {};
        // 只显示已加载的 pta 指标（成交量已在 K 线三行里，不重复列标签）✓
        const selected = this.config.indicators.filter((key) => {
            if (key === 'volume') return false;
            const raw = loaded[key];
            return raw !== null && raw !== undefined;
        });
        const tagsSig = `${index}|${entry.version}|${selected.join('|')}`;
        if (card.legendTagsSig !== tagsSig) {
            card.legendTagsSig = tagsSig;
            card.legendTags.textContent = '';
            for (const key of selected) {
                const row = document.createElement('div');
                row.className = 'desk-quote-chart-legend-ind';
                row.dataset.indicator = key;
                const name = document.createElement('span');
                name.className = 'ind-name';
                name.textContent = quotePageT(this._indicatorLabel(key));
                const mainColor = MINI_INDICATOR_COLORS[key] || this.theme.accent;
                name.style.color = mainColor;
                row.appendChild(name);
                const raw = loaded[key];
                if (key === 'macd') {
                    const group = (raw && typeof raw === 'object')
                        ? raw as Record<string, any[]> : {};
                    for (const spec of MACD_LINE_SPECS) {
                        const line = document.createElement('span');
                        line.className = 'ind-line';
                        line.style.color = spec.color;
                        const lineName = document.createElement('span');
                        lineName.className = 'ind-line-name';
                        lineName.textContent = spec.label;
                        const lineValue = document.createElement('span');
                        lineValue.className = 'ind-line-value';
                        const series = Array.isArray(group[spec.key])
                            ? group[spec.key] : [];
                        lineValue.textContent = this._formatIndicatorValue(
                            key, series[index], decimals);
                        line.append(lineName, lineValue);
                        row.appendChild(line);
                    }
                } else {
                    const series = Array.isArray(raw) ? raw : [];
                    const value = document.createElement('span');
                    value.className = 'ind-value';
                    value.style.color = mainColor;
                    value.textContent = this._formatIndicatorValue(
                        key, series[index], decimals);
                    row.appendChild(value);
                }
                card.legendTags.appendChild(row);
            }
        }
        card.legend.style.display = 'flex';
    }

    private _hideLegend(card: ChartCard): void {
        card.legend.style.display = 'none';
        card.legendHead.textContent = '';
        card.legendHeadSig = '';
        card.legendTags.textContent = '';
        card.legendTagsSig = '';
    }

    private _renderTooltipContent(card: ChartCard, entry: ChartDataEntry,
                                  index: number): void {
        const html = this._indicatorInfoHtml(card, entry, index);
        if (!html) return;
        if (card.tooltipIndex !== index) {
            card.tooltip.innerHTML = html;
            card.tooltipIndex = index;
        }
    }

    private _hideTooltip(card: ChartCard): void {
        card.tooltip.style.display = 'none';
        card.tooltip.classList.remove('is-fixed');
        card.tooltipIndex = -1;
    }

    private _syncTrackingTooltip(): void {
        for (const card of this.cards.values()) {
            const entry = this.dataByKey.get(card.key) || null;
            this._renderLegend(card, entry as ChartDataEntry);
            if (this.config.trackingTooltip && card.hoverIndex !== null
                && entry?.bars?.length) {
                this._drawCard(card, true);
                this._updateTooltip(card, entry, card.hoverIndex,
                    card.hoverX, card.hoverY);
            } else {
                this._hideTooltip(card);
            }
        }
    }

    private _updateTooltip(card: ChartCard, entry: ChartDataEntry,
                           index: number, x: number, y: number): void {
        const bar = entry.bars[index];
        if (!bar) {
            this._clearHover(card);
            return;
        }
        if (!this.config.trackingTooltip) {
            this._hideTooltip(card);
            return;
        }
        this._renderTooltipContent(card, entry, index);
        this._positionTooltip(card, x, y);
        card.tooltip.style.display = 'block';
    }

    private _clearHover(card: ChartCard): void {
        if (card.hoverIndex === null
            && card.tooltip.style.display === 'none') return;
        card.hoverIndex = null;
        card.hoverX = 0;
        card.hoverY = 0;
        card.tooltipIndex = -1;
        this._hideTooltip(card);
        const entry = this.dataByKey.get(card.key) || null;
        if (entry?.bars?.length) this._renderLegend(card, entry);
        this._drawCard(card, true);
    }
}
