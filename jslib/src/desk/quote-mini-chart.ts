/**
 * 行情报价「图表」视图：自绘 Canvas 迷你 K 线渲染器 ✓
 *
 * - 真实 OHLCV 数据（后端按周期 + 长度拉取；指标由后端 pandas_ta 计算）；
 * - 4 种主图：面积图 / K 线图 / 美国线 / 线形图；
 * - 成交量默认副图；SMA/EMA 叠加主图；MACD/RSI/EBSW 独立副窗格；
 * - 右轴价格刻度 / 最新价标签、底部时间刻度、悬停十字线 + 跟踪提示坐标；
 * - 完全不依赖 LightweightCharts，体积小，适合同时显示十几张卡片。
 */
import {
    chartBaseTimezone, defaultChartTimezone, formatChartDateTime,
} from './chart-timezone';
import { quotePageT } from './i18n/quote-page-dict';

export type MiniChartType = 'area' | 'candles' | 'bars' | 'line';

export interface MiniBar {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}

export interface MiniChartSettings {
    type: MiniChartType;
    indicators: string[];
    cycle: number;
    length?: number;
    symbol?: string;
    baseTimezone?: string;
    displayTimezone?: string;
    /** 卡片尺寸倍率：1 = 100%，2 = 200% ✓ */
    scale?: number;
}

export interface MiniChartTheme {
    text: string;
    muted: string;
    border: string;
    grid: string;
    positive: string;
    negative: string;
    accent: string;
}

export interface MiniChartData {
    bars: MiniBar[];
    indicators?: Record<string, any>;
    decimals?: number;
    error?: string;
    loading?: boolean;
}

export interface MiniChartHover {
    index: number;
    x: number;
    y: number;
}

export const MINI_OVERLAY_INDICATORS: string[] = [
    'sma20', 'sma60', 'sma120', 'ema20', 'ema60', 'ema120',
];
export const MINI_OSC_INDICATORS: string[] = ['macd', 'rsi', 'ebsw'];

export const MINI_INDICATOR_LABELS: Record<string, string> = {
    sma20: 'SMA(20)', sma60: 'SMA(60)', sma120: 'SMA(120)',
    ema20: 'EMA(20)', ema60: 'EMA(60)', ema120: 'EMA(120)',
    macd: 'MACD(12,26,9)', rsi: 'RSI(14)', ebsw: 'EBSW(40,10)',
    volume: '成交量',
};

export const MINI_INDICATOR_COLORS: Record<string, string> = {
    sma20: '#f5a623', sma60: '#2962ff', sma120: '#9c27b0',
    ema20: '#26a69a', ema60: '#ef6c00', ema120: '#e91e63',
    macd: '#2962ff', signal: '#f5a623', hist: '#26a69a',
    rsi: '#9c27b0', ebsw: '#26a69a',
};

export interface MiniChartLayout {
    width: number;
    height: number;
    plotLeft: number;
    plotRight: number;
    plotWidth: number;
    priceTop: number;
    priceBottom: number;
    priceMin: number;
    priceMax: number;
    volume: { top: number; bottom: number } | null;
    oscillators: Array<{ key: string; top: number; bottom: number }>;
    barsCount: number;
    slot: number;
}

const PAD_LEFT = 4;
const PAD_RIGHT = 46;
const PAD_TOP = 4;
const PRICE_HEIGHT = 148;
const VOLUME_HEIGHT = 34;
const OSC_HEIGHT = VOLUME_HEIGHT * 2;
const PANE_GAP = 4;
const TIME_AXIS_HEIGHT = 16;
/** 卡片除 Canvas 外的固定高度（padding + 标题行 + 间距 + 边框）✓ */
export const MINI_CARD_CHROME = 42;

export function clampMiniScale(value: unknown): number {
    const number = Number(value);
    if (!Number.isFinite(number)) return 1;
    return Math.max(1, Math.min(2, number));
}

function baseCanvasHeight(indicators: string[] = []): number {
    const set = new Set(indicators || []);
    const hasVolume = set.has('volume');
    const oscCount = MINI_OSC_INDICATORS.filter((key) => set.has(key)).length;
    return PAD_TOP + PRICE_HEIGHT
        + (hasVolume ? PANE_GAP + VOLUME_HEIGHT : 0)
        + oscCount * (PANE_GAP + OSC_HEIGHT)
        + TIME_AXIS_HEIGHT + 2;
}

/**
 * 按已选指标 + 图表尺寸倍率计算 Canvas 高度 ✓
 *
 * 尺寸倍率只改变外框长宽（卡片总高度 × 倍率），内部字体 / 线宽 / K 线
 * 粗细保持正常大小；多出的高度分配给主图区域，不做整体缩放。
 */
export function miniChartCanvasHeight(indicators: string[] = [],
                                      sizeScale = 1): number {
    const base = baseCanvasHeight(indicators);
    return Math.max(1, miniChartCardHeight(indicators, sizeScale)
        - MINI_CARD_CHROME);
}

export function miniChartCardHeight(indicators: string[] = [],
                                    sizeScale = 1): number {
    const scale = clampMiniScale(sizeScale);
    return (MINI_CARD_CHROME + baseCanvasHeight(indicators)) * scale;
}

function finite(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function formatPrice(value: number, decimals: number): string {
    if (!Number.isFinite(value)) return '--';
    return value.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
    });
}

function colorWithAlpha(color: string, alpha: number): string {
    const text = String(color || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(text)) {
        const r = parseInt(text.slice(1, 3), 16);
        const g = parseInt(text.slice(3, 5), 16);
        const b = parseInt(text.slice(5, 7), 16);
        return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
    }
    if (/^#[0-9a-fA-F]{3}$/.test(text)) {
        const r = parseInt(text[1] + text[1], 16);
        const g = parseInt(text[2] + text[2], 16);
        const b = parseInt(text[3] + text[3], 16);
        return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
    }
    return text;
}

function lineDash(ctx: CanvasRenderingContext2D, pattern: number[]): void {
    if (typeof (ctx as any).setLineDash === 'function') {
        ctx.setLineDash(pattern);
    }
}

function layoutFor(width: number, height: number,
                   settings: MiniChartSettings): MiniChartLayout {
    const set = new Set(settings.indicators || []);
    const plotLeft = PAD_LEFT;
    const plotRight = Math.max(plotLeft + 10, width - PAD_RIGHT);
    const priceTop = PAD_TOP;
    const extra = Math.max(0, height - baseCanvasHeight(settings.indicators));
    const priceBottom = priceTop + PRICE_HEIGHT + extra;
    let cursor = priceBottom;
    let volume: { top: number; bottom: number } | null = null;
    if (set.has('volume')) {
        cursor += PANE_GAP;
        volume = { top: cursor, bottom: cursor + VOLUME_HEIGHT };
        cursor += VOLUME_HEIGHT;
    }
    const oscillators: Array<{ key: string; top: number; bottom: number }> = [];
    for (const key of MINI_OSC_INDICATORS) {
        if (!set.has(key)) continue;
        cursor += PANE_GAP;
        oscillators.push({ key, top: cursor, bottom: cursor + OSC_HEIGHT });
        cursor += OSC_HEIGHT;
    }
    return {
        width, height, plotLeft, plotRight,
        plotWidth: plotRight - plotLeft,
        priceTop, priceBottom, priceMin: 0, priceMax: 1,
        volume, oscillators,
        barsCount: 0, slot: 0,
    };
}

function seriesOf(data: MiniChartData, key: string): Array<number | null> {
    const raw = data.indicators?.[key];
    if (!Array.isArray(raw)) return [];
    return raw.map((item) => finite(item));
}

function priceRange(data: MiniChartData, settings: MiniChartSettings): [number, number] {
    let low = Infinity;
    let high = -Infinity;
    for (const bar of data.bars) {
        const lo = finite(bar.low);
        const hi = finite(bar.high);
        if (lo !== null && lo < low) low = lo;
        if (hi !== null && hi > high) high = hi;
    }
    const set = new Set(settings.indicators || []);
    for (const key of MINI_OVERLAY_INDICATORS) {
        if (!set.has(key)) continue;
        for (const value of seriesOf(data, key)) {
            if (value === null) continue;
            if (value < low) low = value;
            if (value > high) high = value;
        }
    }
    if (!Number.isFinite(low) || !Number.isFinite(high)) return [0, 1];
    if (low === high) {
        const span = Math.max(Math.abs(low) * 0.01, 0.01);
        low -= span;
        high += span;
    }
    const pad = (high - low) * 0.06;
    return [low - pad, high + pad];
}

function drawOverlayLine(
    ctx: CanvasRenderingContext2D,
    values: Array<number | null>,
    mapX: (index: number) => number,
    mapY: (value: number) => number,
    color: string,
    width = 1.25,
): void {
    ctx.save();
    ctx.beginPath();
    let started = false;
    for (let index = 0; index < values.length; index++) {
        const value = values[index];
        if (value === null) {
            started = false;
            continue;
        }
        const x = mapX(index);
        const y = mapY(value);
        if (!started) {
            ctx.moveTo(x, y);
            started = true;
        } else {
            ctx.lineTo(x, y);
        }
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
}

function drawEmptyMessage(ctx: CanvasRenderingContext2D, width: number,
                          height: number, theme: MiniChartTheme,
                          text: string): void {
    ctx.fillStyle = theme.muted;
    ctx.font = '11px -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const maxWidth = Math.max(60, width - 24);
    const clipped = text.length > 28
        ? `${text.slice(0, 27)}…` : text;
    ctx.fillText(clipped, width / 2, height / 2, maxWidth);
    ctx.textAlign = 'left';
}

/**
 * 绘制一张迷你图；返回布局（用于鼠标命中 → bar 索引 / 十字线）✓
 */
export function drawMiniChart(
    canvas: HTMLCanvasElement,
    data: MiniChartData,
    settings: MiniChartSettings,
    theme: MiniChartTheme,
    hover: MiniChartHover | null = null,
    widthOverride = 0,
): MiniChartLayout | null {
    const sizeScale = clampMiniScale(settings.scale);
    const height = miniChartCanvasHeight(settings.indicators, sizeScale);
    const width = Math.max(120, Math.floor(
        widthOverride || Number(canvas.clientWidth) || 320));
    const dpr = Math.max(1, Math.min(3, Number(window?.devicePixelRatio) || 1));
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    canvas.style.width = '100%';
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const layout = layoutFor(width, height, settings);
    const bars = Array.isArray(data.bars) ? data.bars : [];
    const decimals = Number.isFinite(Number(data.decimals))
        ? Math.max(0, Math.min(6, Math.round(Number(data.decimals))))
        : 2;
    if (!bars.length) {
        const text = data.error
            ? `${quotePageT('加载失败：')}${quotePageT(data.error)}`
            : quotePageT('加载中…');
        drawEmptyMessage(ctx, width, height, theme, text);
        return layout;
    }
    const count = bars.length;
    const slot = layout.plotWidth / count;
    layout.barsCount = count;
    layout.slot = slot;
    const mapX = (index: number) => layout.plotLeft + (index + 0.5) * slot;
    const [min, max] = priceRange(data, settings);
    layout.priceMin = min;
    layout.priceMax = max;
    const mapPriceY = (value: number) => {
        const ratio = (value - min) / (max - min || 1);
        return layout.priceBottom - ratio * (layout.priceBottom - layout.priceTop);
    };

    // 价格轴刻度线 + 右侧价格文本
    ctx.font = '9.5px -apple-system, "Segoe UI", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.strokeStyle = colorWithAlpha(theme.grid, 0.55);
    ctx.lineWidth = 1;
    for (let tick = 0; tick <= 3; tick++) {
        const ratio = tick / 3;
        const value = min + (max - min) * ratio;
        const y = Math.round(layout.priceBottom - ratio
            * (layout.priceBottom - layout.priceTop)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(layout.plotLeft, y);
        ctx.lineTo(layout.plotRight, y);
        ctx.stroke();
        ctx.fillStyle = theme.muted;
        const label = formatPrice(value, decimals);
        const textY = Math.max(layout.priceTop + 5,
            Math.min(layout.priceBottom - 5, y));
        ctx.fillText(label, layout.plotRight + 4, textY);
    }
    ctx.strokeStyle = colorWithAlpha(theme.border, 0.5);
    ctx.beginPath();
    ctx.moveTo(layout.plotRight + 0.5, layout.priceTop);
    ctx.lineTo(layout.plotRight + 0.5, layout.priceBottom);
    ctx.stroke();

    const upColor = theme.positive;
    const downColor = theme.negative;
    const lastBar = bars[count - 1];
    const prevClose = count > 1 ? Number(bars[count - 2].close) : Number(lastBar.open);
    const lastUp = Number(lastBar.close) >= prevClose;

    // 主图
    ctx.save();
    ctx.beginPath();
    ctx.rect(layout.plotLeft, layout.priceTop,
        layout.plotWidth, layout.priceBottom - layout.priceTop);
    ctx.clip();
    if (settings.type === 'area' || settings.type === 'line') {
        const firstClose = Number(bars[0].close);
        const rising = Number(lastBar.close) >= firstClose;
        const mainColor = settings.type === 'line'
            ? theme.accent : (rising ? upColor : downColor);
        if (settings.type === 'area') {
            ctx.beginPath();
            ctx.moveTo(mapX(0), layout.priceBottom);
            for (let i = 0; i < count; i++) {
                ctx.lineTo(mapX(i), mapPriceY(Number(bars[i].close)));
            }
            ctx.lineTo(mapX(count - 1), layout.priceBottom);
            ctx.closePath();
            try {
                const gradient = ctx.createLinearGradient(
                    0, layout.priceTop, 0, layout.priceBottom);
                gradient.addColorStop(0, colorWithAlpha(mainColor, 0.28));
                gradient.addColorStop(1, colorWithAlpha(mainColor, 0.02));
                ctx.fillStyle = gradient;
            } catch {
                ctx.fillStyle = colorWithAlpha(mainColor, 0.12);
            }
            ctx.fill();
        }
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
            const x = mapX(i);
            const y = mapPriceY(Number(bars[i].close));
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = mainColor;
        ctx.lineWidth = 1.5;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
    } else {
        const bodyW = Math.max(1, Math.min(10, slot * 0.62));
        for (let i = 0; i < count; i++) {
            const bar = bars[i];
            const x = mapX(i);
            const open = Number(bar.open);
            const close = Number(bar.close);
            const high = Number(bar.high);
            const low = Number(bar.low);
            const up = close >= open;
            const color = up ? upColor : downColor;
            if (settings.type === 'candles') {
                const yHigh = mapPriceY(high);
                const yLow = mapPriceY(low);
                const yOpen = mapPriceY(open);
                const yClose = mapPriceY(close);
                ctx.strokeStyle = color;
                ctx.lineWidth = Math.max(1, Math.min(1.4, slot * 0.12));
                ctx.beginPath();
                ctx.moveTo(x, yHigh);
                ctx.lineTo(x, yLow);
                ctx.stroke();
                const top = Math.min(yOpen, yClose);
                const h = Math.max(1, Math.abs(yClose - yOpen));
                ctx.fillStyle = color;
                ctx.fillRect(x - bodyW / 2, top, bodyW, h);
            } else {
                const yHigh = mapPriceY(high);
                const yLow = mapPriceY(low);
                const yOpen = mapPriceY(open);
                const yClose = mapPriceY(close);
                const tick = Math.max(1.5, Math.min(4, slot * 0.32));
                ctx.strokeStyle = color;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(x, yHigh);
                ctx.lineTo(x, yLow);
                ctx.moveTo(x - tick, yOpen);
                ctx.lineTo(x, yOpen);
                ctx.moveTo(x, yClose);
                ctx.lineTo(x + tick, yClose);
                ctx.stroke();
            }
        }
    }
    // 均线叠加（SMA/EMA）
    const selected = new Set(settings.indicators || []);
    for (const key of MINI_OVERLAY_INDICATORS) {
        if (!selected.has(key)) continue;
        const values = seriesOf(data, key);
        if (!values.length) continue;
        drawOverlayLine(ctx, values, mapX,
            (value) => {
                const lo = layout.priceMin;
                const hi = layout.priceMax;
                return layout.priceBottom
                    - ((value - lo) / (hi - lo || 1))
                    * (layout.priceBottom - layout.priceTop);
            },
            MINI_INDICATOR_COLORS[key] || theme.accent, 1.1);
    }
    ctx.restore();

    // 最新价标签（右轴）
    try {
        const lastY = Math.max(layout.priceTop + 8,
            Math.min(layout.priceBottom - 8, mapPriceY(Number(lastBar.close))));
        const tagColor = lastUp ? upColor : downColor;
        ctx.fillStyle = tagColor;
        ctx.fillRect(layout.plotRight + 1, lastY - 7,
            width - layout.plotRight - 2, 14);
        ctx.fillStyle = '#ffffff';
        ctx.font = '9.5px -apple-system, "Segoe UI", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(formatPrice(Number(lastBar.close), decimals),
            layout.plotRight + 4, lastY);
    } catch {
        // 画布异常时不影响主图 ✓
    }

    // 成交量副图
    if (layout.volume) {
        const { top, bottom } = layout.volume;
        let maxVol = 0;
        for (const bar of bars) {
            const v = Number(bar.volume);
            if (Number.isFinite(v) && v > maxVol) maxVol = v;
        }
        ctx.strokeStyle = colorWithAlpha(theme.border, 0.4);
        ctx.beginPath();
        ctx.moveTo(layout.plotLeft, top + 0.5);
        ctx.lineTo(layout.plotRight, top + 0.5);
        ctx.stroke();
        const bodyW = Math.max(1, Math.min(9, slot * 0.62));
        for (let i = 0; i < count; i++) {
            const bar = bars[i];
            const volume = Math.max(0, Number(bar.volume) || 0);
            const ratio = maxVol > 0 ? volume / maxVol : 0;
            const h = Math.max(volume > 0 ? 1 : 0, ratio * (bottom - top - 2));
            const x = mapX(i);
            const up = Number(bar.close) >= Number(bar.open);
            ctx.fillStyle = colorWithAlpha(up ? upColor : downColor, 0.72);
            ctx.fillRect(x - bodyW / 2, bottom - h, bodyW, h);
        }
    }

    // 副图指标：MACD / RSI / EBSW
    for (const pane of layout.oscillators) {
        const top = pane.top;
        const bottom = pane.bottom;
        const paneH = bottom - top;
        ctx.strokeStyle = colorWithAlpha(theme.border, 0.45);
        ctx.beginPath();
        ctx.moveTo(layout.plotLeft, top + 0.5);
        ctx.lineTo(layout.plotRight, top + 0.5);
        ctx.stroke();
        ctx.fillStyle = theme.muted;
        ctx.font = '9px -apple-system, "Segoe UI", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(MINI_INDICATOR_LABELS[pane.key] || pane.key,
            layout.plotLeft + 2, top + 3);
        ctx.save();
        ctx.beginPath();
        ctx.rect(layout.plotLeft, top, layout.plotWidth, paneH);
        ctx.clip();
        if (pane.key === 'macd') {
            const raw = data.indicators?.macd || {};
            const macdVals = Array.isArray(raw.macd)
                ? raw.macd.map((v: unknown) => finite(v)) : [];
            const signalVals = Array.isArray(raw.signal)
                ? raw.signal.map((v: unknown) => finite(v)) : [];
            const histVals = Array.isArray(raw.hist)
                ? raw.hist.map((v: unknown) => finite(v)) : [];
            let low = 0;
            let high = 0;
            for (const list of [macdVals, signalVals, histVals]) {
                for (const value of list) {
                    if (value === null) continue;
                    if (value < low) low = value;
                    if (value > high) high = value;
                }
            }
            const span = (high - low) || 1;
            const yOf = (value: number) => bottom - 3
                - ((value - low) / span) * (paneH - 8);
            const zeroY = yOf(0);
            ctx.strokeStyle = colorWithAlpha(theme.muted, 0.45);
            ctx.lineWidth = 1;
            lineDash(ctx, [3, 3]);
            ctx.beginPath();
            ctx.moveTo(layout.plotLeft, zeroY);
            ctx.lineTo(layout.plotRight, zeroY);
            ctx.stroke();
            lineDash(ctx, []);
            const histW = Math.max(1, Math.min(7, slot * 0.55));
            for (let i = 0; i < count; i++) {
                const value = histVals[i];
                if (value === null) continue;
                const y = yOf(value);
                const x = mapX(i);
                const topY = Math.min(zeroY, y);
                const h = Math.max(1, Math.abs(y - zeroY));
                ctx.fillStyle = colorWithAlpha(
                    value >= 0 ? upColor : downColor, 0.72);
                ctx.fillRect(x - histW / 2, topY, histW, h);
            }
            drawOverlayLine(ctx, macdVals, mapX, yOf,
                MINI_INDICATOR_COLORS.macd, 1.15);
            drawOverlayLine(ctx, signalVals, mapX, yOf,
                MINI_INDICATOR_COLORS.signal, 1.05);
        } else if (pane.key === 'rsi') {
            const values = seriesOf(data, 'rsi');
            const yOf = (value: number) => bottom - 3
                - (Math.max(0, Math.min(100, value)) / 100) * (paneH - 10);
            ctx.strokeStyle = colorWithAlpha(theme.muted, 0.4);
            ctx.lineWidth = 1;
            lineDash(ctx, [3, 3]);
            for (const level of [30, 70]) {
                ctx.beginPath();
                ctx.moveTo(layout.plotLeft, yOf(level));
                ctx.lineTo(layout.plotRight, yOf(level));
                ctx.stroke();
            }
            lineDash(ctx, []);
            drawOverlayLine(ctx, values, mapX, yOf,
                MINI_INDICATOR_COLORS.rsi, 1.2);
        } else if (pane.key === 'ebsw') {
            const values = seriesOf(data, 'ebsw');
            const yOf = (value: number) => bottom - 4
                - ((Math.max(-1, Math.min(1, value)) + 1) / 2) * (paneH - 10);
            ctx.strokeStyle = colorWithAlpha(theme.muted, 0.4);
            ctx.lineWidth = 1;
            lineDash(ctx, [3, 3]);
            ctx.beginPath();
            ctx.moveTo(layout.plotLeft, yOf(0));
            ctx.lineTo(layout.plotRight, yOf(0));
            ctx.stroke();
            lineDash(ctx, []);
            drawOverlayLine(ctx, values, mapX, yOf,
                MINI_INDICATOR_COLORS.ebsw, 1.2);
        }
        ctx.restore();
    }

    // 时间轴
    try {
        const timeY = height - TIME_AXIS_HEIGHT / 2;
        ctx.fillStyle = theme.muted;
        ctx.font = '9px -apple-system, "Segoe UI", sans-serif';
        ctx.textBaseline = 'middle';
        const baseTz = settings.baseTimezone
            || chartBaseTimezone(settings.symbol || '');
        const displayTz = settings.displayTimezone || defaultChartTimezone();
        const span = Number(bars[count - 1].time) - Number(bars[0].time);
        const indices = [0, Math.floor((count - 1) / 3),
            Math.floor((count - 1) * 2 / 3), count - 1];
        const seen = new Set<number>();
        indices.forEach((index, position) => {
            if (seen.has(index)) return;
            seen.add(index);
            const bar = bars[Math.max(0, Math.min(count - 1, index))];
            const full = formatChartDateTime(
                Number(bar.time), baseTz, displayTz, false);
            let label = full;
            if (Number(settings.cycle) >= 86400) label = full.slice(5, 10);
            else if (span <= 86400 * 1.5) label = full.slice(11, 16);
            else label = full.slice(5, 16);
            const x = mapX(index);
            if (position === 0) {
                ctx.textAlign = 'left';
                ctx.fillText(label, layout.plotLeft, timeY);
            } else if (position === indices.length - 1) {
                ctx.textAlign = 'right';
                ctx.fillText(label, layout.plotRight, timeY);
            } else {
                ctx.textAlign = 'center';
                ctx.fillText(label, x, timeY);
            }
        });
    } catch {
        // 时间格式化失败不影响图形 ✓
    }

    // 十字线（悬停）
    if (hover && hover.index >= 0 && hover.index < count) {
        const x = mapX(hover.index);
        const lastPaneBottom = layout.oscillators.length
            ? layout.oscillators[layout.oscillators.length - 1].bottom
            : (layout.volume ? layout.volume.bottom : layout.priceBottom);
        ctx.save();
        ctx.strokeStyle = colorWithAlpha(theme.muted, 0.85);
        ctx.lineWidth = 1;
        lineDash(ctx, [3, 3]);
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, layout.priceTop);
        ctx.lineTo(Math.round(x) + 0.5, lastPaneBottom + 4);
        const hy = Math.max(layout.priceTop + 0.5,
            Math.min(lastPaneBottom - 0.5, Math.round(hover.y) + 0.5));
        ctx.moveTo(layout.plotLeft, hy);
        ctx.lineTo(layout.plotRight, hy);
        ctx.stroke();
        lineDash(ctx, []);
        ctx.restore();
    }
    return layout;
}

/** 鼠标 x 坐标 → 最近一根 K 线索引（不在绘图区返回 null）✓ */
export function miniChartHoverIndex(
    layout: MiniChartLayout | null, x: number, y: number,
    top = 0, bottom = 9999,
): number | null {
    if (!layout || !layout.barsCount || !layout.slot) return null;
    if (x < layout.plotLeft || x > layout.plotRight) return null;
    if (y < top || y > bottom) return null;
    const index = Math.floor((x - layout.plotLeft) / layout.slot);
    return Math.max(0, Math.min(layout.barsCount - 1, index));
}

/** 跨卡片跟踪提示文本（同图表页 `.desk-tracking-tooltip` 同样的字段）✓ */
export function miniTrackingHtml(
    bar: MiniBar, prevClose: number | null, decimals: number,
    symbol: string, displayTimezone = '',
): string {
    const fmt = (value: unknown) => Number.isFinite(Number(value))
        ? Number(value).toLocaleString('en-US', {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
        }) : '--';
    const close = Number(bar.close);
    const previous = prevClose ?? Number(bar.open);
    const change = Number.isFinite(previous) ? close - previous : NaN;
    const pct = Number.isFinite(change) && previous
        ? (change / previous) * 100 : NaN;
    const up = Number.isFinite(change) ? change >= 0 : true;
    const stamp = formatChartDateTime(
        Number(bar.time), chartBaseTimezone(symbol),
        displayTimezone || defaultChartTimezone(), false);
    const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
    }[ch] || ch));
    return `<div class="desk-tracking-date">${esc(stamp)}</div>`
        + `<div>开 <b>${fmt(bar.open)}</b>　高 <b>${fmt(bar.high)}</b>`
        + `　低 <b>${fmt(bar.low)}</b>　收 <b>${fmt(close)}</b></div>`
        + `<div>量 <b>${Number.isFinite(Number(bar.volume))
            ? Math.round(Number(bar.volume)) : '--'}</b>`
        + `<span class="${up ? 'up' : 'down'}">　涨跌 <b>`
        + `${Number.isFinite(change)
            ? (change >= 0 ? '+' : '') + change.toFixed(decimals) : '--'}`
        + `（${Number.isFinite(pct)
            ? (pct >= 0 ? '+' : '') + pct.toFixed(2) : '--'}%）</b></span></div>`;
}
