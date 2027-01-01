/**
 * VpOverlay — **成交量分布（Volume Profile）自绘层**
 *
 * 为什么自己画（不再用 LWC 的 custom series）：
 *
 * * custom series 的 `shapes.left/right` 是「相对某一根 bar 的根数偏移」，
 *   锚点只能挂在真实 K 线上 → 想画到右边缘外必须猜 LWC 内部可视范围；
 * * 这里用一块 `<canvas>` 覆盖在图表上，自己算 x/y。
 *
 * 布局（参考画线工具 VolumeProfile 的样式，**水平镜像**）：
 *
 * * 固定在 **价格轴（Y 轴）左侧紧贴边缘**：`xRight = timeScale 宽度 - 2`；
 * * 横条从右往左生长（0 刻度在右端，`profile_frac` 控制满量程）；
 * * 上涨 / 下跌成交量分两色（绿 / 红），POC / VAH / VAL 虚线 + 文本标签；
 * * 鼠标跟随（优先级与 minibt `_vp_interactive` 一致）：
 *
 *   1. `onCrosshair(time)` 且时间落在当前 K 线范围内 → 画鼠标所在 K 线的分布；
 *   2. `onCrosshair(null)` / 鼠标时间不在当前 K 线范围 → 当前**最新一根 K 线**
 *      （回放时 = 回放进度最后一根，不是整段数据最后一行）✓
 *   3. `setBars()` 有新 K 线（回放推进 / 实时更新）→ 自动切到最新那根并重画 ✓
 */
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import { themeMode } from './theme-mode';
import { ct, ctf } from './chart-text-i18n';

export interface VpStyleOptions {
    bar_color?: string;
    poc_color?: string;
    fill_alpha?: number;
    bin_ratio?: number;
    profile_frac?: number;
    line_color?: string;
    line_width?: number;
    highlight_poc?: boolean;
    /** 画线工具同款配色（未传时用默认绿 / 红）✓ */
    up_color?: string;
    down_color?: string;
    value_area_color?: string;
    text_color?: string;
    background_color?: string;
    font_size?: number;
    value_area_percent?: number;
    show_labels?: boolean;
    price_bars?: number;
    /** 自定义纵轴列名（如 MACD 柱 hist）；仅作样式记录，绘图用 vpLo/vpHi */
    axis_column?: string | null;
    /** `sign` = 按档位中心正负着色（正绿负红）；默认按 K 线涨跌拆分 */
    color_mode?: string | null;
}

export interface VpData {
    /** `(根数, 档数)` 的分布矩阵（列 = 等宽价格档 ✓） */
    matrix: number[][];
    /** 每根的滚动档区下/上边界（与指标端同一条规则 ✓） */
    lo: number[];
    hi: number[];
    style?: VpStyleOptions;
    /** 每行对应的 K 线时间（有它就能按**时间**找行 ✓） */
    times?: number[];
    /** 指标滚动窗口根数（price_bars；用于计算 barCount / 涨跌拆分 ✓） */
    windowBars?: number;
    /** 价值区比例（默认 70%）✓ */
    valueAreaPercent?: number;
}

interface BarLike {
    time: number;
    close: number;
    open?: number;
    high?: number;
    low?: number;
    volume?: number;
    [key: string]: unknown;
}

/** VP 档数上限（参考 Talyx `MAX_VOLUME_PROFILE_BINS = 500`）✓ */
export const MAX_VP_BINS = 500;

/** 超过上限时合并相邻档（总成交量不变 → 柱形轮廓基本一致）✓ */
function capVpBins(values: number[], limit = MAX_VP_BINS): number[] {
    const count = values.length;
    if (!count || count <= limit || limit <= 0) return values;
    const out = new Array<number>(limit).fill(0);
    for (let i = 0; i < count; i += 1) {
        const bucket = Math.min(limit - 1, Math.floor((i * limit) / count));
        out[bucket] += Number(values[i]) || 0;
    }
    return out;
}

function barsSignature(bars: BarLike[]): string {
    const count = bars.length;
    if (!count) return '0';
    const first = bars[0];
    const last = bars[count - 1];
    return [
        count, Number(first?.time) || 0, Number(last?.time) || 0,
        Number(last?.close) || 0,
    ].join('|');
}

function vpDataSignature(data: VpData | null): string {
    if (!data) return '';
    const matrix = Array.isArray(data.matrix) ? data.matrix : [];
    const rows = matrix.length;
    const first = rows ? matrix[0] || [] : [];
    const last = rows ? matrix[rows - 1] || [] : [];
    const rowSum = (row: number[]): number => {
        let sum = 0;
        for (const value of row) sum += Number(value) || 0;
        return Math.round(sum * 1000);
    };
    const times = Array.isArray(data.times) ? data.times : [];
    const lo = Array.isArray(data.lo) ? data.lo : [];
    const hi = Array.isArray(data.hi) ? data.hi : [];
    return [
        rows, rowSum(first), rowSum(last),
        lo.length, Number(lo[rows - 1]) || 0,
        hi.length, Number(hi[rows - 1]) || 0,
        times.length, Number(times[0]) || 0,
        Number(times[times.length - 1]) || 0,
        Number(data.windowBars) || 0,
        Number(data.valueAreaPercent) || 0,
        JSON.stringify(data.style || {}),
    ].join('|');
}

function clampNumber(value: unknown, low: number, high: number,
                      fallback: number): number {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(low, Math.min(high, number));
}

interface ProfileStats {
    totalVolume: number;
    peakIndex: number;
    peakVolume: number;
    pocPrice: number;
    valueAreaFrom: number;
    valueAreaTo: number;
    valueAreaLow: number;
    valueAreaHigh: number;
    valueAreaPercent: number;
}

function profileStats(values: number[], lo: number, hi: number,
                      valueAreaPercent = 70): ProfileStats | null {
    const bins = values.length;
    if (!bins || !(hi > lo)) return null;
    let totalVolume = 0;
    let peakIndex = 0;
    let peakVolume = 0;
    for (let index = 0; index < bins; index += 1) {
        const value = Number(values[index]) || 0;
        totalVolume += value;
        if (value > peakVolume) {
            peakVolume = value;
            peakIndex = index;
        }
    }
    if (!(totalVolume > 0) || !(peakVolume > 0)) return null;
    const pct = clampNumber(valueAreaPercent, 1, 100, 70);
    const target = totalVolume * pct / 100;
    let from = peakIndex;
    let to = peakIndex;
    let inside = peakVolume;
    while (inside < target && (from > 0 || to < bins - 1)) {
        const below = from > 0 ? Number(values[from - 1]) || 0 : -1;
        const above = to < bins - 1 ? Number(values[to + 1]) || 0 : -1;
        if (above >= below) {
            to += 1;
            inside += above;
        } else {
            from -= 1;
            inside += below;
        }
    }
    const step = (hi - lo) / bins;
    return {
        totalVolume,
        peakIndex,
        peakVolume,
        pocPrice: lo + (peakIndex + 0.5) * step,
        valueAreaFrom: from,
        valueAreaTo: to,
        valueAreaLow: lo + from * step,
        valueAreaHigh: lo + (to + 1) * step,
        valueAreaPercent: pct,
    };
}

/**
 * 用主图 K 线给当前行拆分上涨 / 下跌成交量（与画线工具 VolumeProfile 同口径：
 * 按每根 K 线 low~high 区间均匀摊量，close >= open 计入上涨）。
 * 最后按矩阵每档总量等比缩放，保证柱长仍严格对应指标输出 ✓
 */
function splitUpDown(
    bars: BarLike[], endIndex: number, windowBars: number,
    lo: number, hi: number, totals: number[],
): { up: number[]; down: number[] } {
    const bins = totals.length;
    const up = new Array<number>(bins).fill(0);
    const down = new Array<number>(bins).fill(0);
    if (!bins) return { up, down };
    if (!bars.length || !(hi > lo)) {
        return {
            up: totals.map((value) => (Number(value) || 0) / 2),
            down: totals.map((value) => (Number(value) || 0) / 2),
        };
    }
    const end = Math.max(0, Math.min(bars.length - 1, Math.round(endIndex)));
    const spanBars = Math.max(1, Math.round(windowBars || 120));
    const start = Math.max(0, end - spanBars + 1);
    const step = (hi - lo) / bins;
    for (let index = start; index <= end; index += 1) {
        const bar = bars[index];
        const volume = Number(bar?.volume);
        if (!bar || !(volume > 0)) continue;
        const close = Number(bar.close);
        const side = (Number.isFinite(close) && Number.isFinite(Number(bar.open))
            && close < Number(bar.open)) ? down : up;
        let low = Number(bar.low);
        let high = Number(bar.high);
        if (!Number.isFinite(low) || !Number.isFinite(high)) {
            low = high = close;
        }
        if (!Number.isFinite(low) || !Number.isFinite(high)) continue;
        const barLo = Math.max(lo, low);
        const barHi = Math.min(hi, high);
        if (!(barHi > barLo)) {
            const slot = Math.min(bins - 1, Math.max(0,
                Math.floor(((Number.isFinite(close) ? close : lo) - lo) / step)));
            side[slot] += volume;
            continue;
        }
        const barSpan = high - low;
        const first = Math.min(bins - 1, Math.max(0,
            Math.floor((barLo - lo) / step)));
        const last = Math.min(bins - 1, Math.max(first,
            Math.floor((barHi - lo) / step)));
        if (!(barSpan > 0)) {
            side[first] += volume;
            continue;
        }
        for (let bin = first; bin <= last; bin += 1) {
            const lower = Math.max(barLo, lo + bin * step);
            const upper = Math.min(barHi, lo + (bin + 1) * step);
            if (upper > lower) side[bin] += volume * ((upper - lower) / barSpan);
        }
    }
    return {
        up: totals.map((raw, index) => {
            const total = Number(raw) || 0;
            const sum = up[index] + down[index];
            return sum > 0 ? total * (up[index] / sum) : total / 2;
        }),
        down: totals.map((raw, index) => {
            const total = Number(raw) || 0;
            const sum = up[index] + down[index];
            return sum > 0 ? total * (down[index] / sum) : total / 2;
        }),
    };
}

function fmtPrice(value: number): string {
    const number = Number(value);
    if (!Number.isFinite(number)) return '--';
    const abs = Math.abs(number);
    return abs >= 1000 ? number.toFixed(1)
        : number.toPrecision(6).replace(/\.?0+$/, '');
}

function fmtVolume(value: number): string {
    const number = Number(value);
    if (!Number.isFinite(number)) return '--';
    return Math.abs(number) >= 1000 ? number.toFixed(1)
        : number.toPrecision(6).replace(/\.?0+$/, '');
}

interface LabelOptions {
    align?: 'left' | 'right';
    textColor?: string;
    background?: string;
    border?: string;
    fontSize?: number;
}

/** 画一块带背景的标签（和画线工具 `_drawText` 同风格 ✓） */
function drawLabel(ctx: CanvasRenderingContext2D | null,
                   text: string, x: number, y: number,
                   options: LabelOptions = {}): void {
    if (!ctx || !text || typeof ctx.fillText !== 'function'
        || typeof ctx.measureText !== 'function') return;
    const fontSize = Math.max(9, Math.round(Number(options.fontSize) || 11));
    ctx.font = `${fontSize}px sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let width = 0;
    try {
        width = Number(ctx.measureText(text)?.width) || 0;
    } catch { width = text.length * fontSize * 0.6; }
    const pad = 4;
    const boxH = fontSize + 6;
    const rawLeft = options.align === 'right'
        ? x - width - pad * 2 : x - pad;
    const left = Math.max(2, rawLeft);
    const top = y - boxH / 2;
    if (options.background && typeof ctx.fillRect === 'function') {
        ctx.fillStyle = options.background;
        ctx.fillRect(left, top, width + pad * 2, boxH);
    }
    if (options.border && typeof ctx.strokeRect === 'function') {
        ctx.strokeStyle = options.border;
        ctx.lineWidth = 1;
        ctx.strokeRect(left + 0.5, top + 0.5,
            Math.max(0, width + pad * 2 - 1), Math.max(0, boxH - 1));
    }
    if (options.textColor) ctx.fillStyle = options.textColor;
    ctx.fillText(text, left + pad, y);
}

export class VpOverlay {
    private canvas: HTMLCanvasElement;
    private ctx: CanvasRenderingContext2D | null;
    private series: ISeriesApi<'Line'> | null = null;
    private bounds: { width: number; height: number } = { width: 0, height: 0 };
    private bars: BarLike[] = [];
    private data: VpData | null = null;
    /** 鼠标所在那根的**时间**（`null` = 实时/最右 ✓） */
    private mouseTime: number | null = null;
    private frame = 0;
    private barsSig = '';
    /** 0 = 主图；>0 = 同指标副图 pane（VP 与 MACD 叠在同一个副图）✓ */
    private paneIndex = 0;
    /** ★ 时间轴压缩（去休市缺口）：真实时间 → 画布时间 ✓ */
    private timeMap: ((time: number) => number) | null = null;
    private dataSig = '';
    private lastPaintKey = '';
    /** 最后一次绘制的位置快照（调试 / 排查用 ✓） */
    lastPaint: {
        row: number; bins: number; xRight: number;
        yTop: number; yBottom: number; lo: number; hi: number; peak: number;
        totalVolume?: number; pocPrice?: number;
        valueAreaLow?: number; valueAreaHigh?: number;
    } | null = null;

    constructor(
        private readonly host: HTMLElement,
        private readonly chart: IChartApi,
        private readonly theme: () => string,
    ) {
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'desk-vp-overlay';
        this.canvas.style.cssText = 'position:absolute;left:0;top:0;'
            + 'pointer-events:none;z-index:6;';
        this.host.style.position = this.host.style.position || 'relative';
        this.host.appendChild(this.canvas);
        this.ctx = this.canvas.getContext('2d');
    }

    destroy(): void {
        try {
            this.canvas.remove();
        } catch { /* ignore */ }
        this._dropSeries();
        this.data = null;
        this.barsSig = '';
        this.dataSig = '';
        this.lastPaintKey = '';
        this.lastPaint = null;
    }

    private _dropSeries(): void {
        const series = this.series;
        this.series = null;
        if (!series) return;
        try {
            this.chart.removeSeries(series);
        } catch { /* ignore */ }
    }

    /** 绑定的副图 pane（0 = 主图；副图 VP 需与指标线共用同一 pane 的 Y 轴）✓ */
    setPane(paneIndex: number): void {
        const next = Math.max(0, Math.round(Number(paneIndex) || 0));
        if (next === this.paneIndex) return;
        this.paneIndex = next;
        // 隐藏映射序列必须重新挂到新 pane 上（旧的会在副图/主图用错 Y 轴 ✗）
        this._dropSeries();
        this.barsSig = '';
        this.lastPaintKey = '';
        this.draw();
    }

    /** 价格 → 像素：借用一条**隐形折线序列**（`priceToCoordinate` 唯一稳定入口 ✓） */
    private ensureSeries(): ISeriesApi<'Line'> | null {
        if (this.series) return this.series;
        try {
            const lwc = (window as unknown as {
                LightweightCharts?: { LineSeries?: never };
            }).LightweightCharts;
            if (!lwc?.LineSeries) return null;
            const options: Record<string, unknown> = {
                color: 'transparent',
                lineVisible: false,
                priceLineVisible: false,
                lastValueVisible: false,
                crosshairMarkerVisible: false,
            };
            // 副图里隐藏序列的数据是 K 线 close（价格），若不屏蔽自动缩放
            // 会把 MACD 副图的 Y 轴撑到价格量级、VP 完全跑飞 ✗
            if (this.paneIndex > 0) {
                options.autoscaleInfoProvider = () => null;
            }
            const add = this.chart.addSeries.bind(this.chart) as unknown as (
                definition: never, opts: never, pane?: number,
            ) => ISeriesApi<'Line'>;
            this.series = (this.paneIndex > 0
                ? add(lwc.LineSeries as never, options as never, this.paneIndex)
                : add(lwc.LineSeries as never, options as never)
            ) as unknown as ISeriesApi<'Line'>;
        } catch { /* ignore */ }
        return this.series;
    }

    /** 真实时间 → 画布时间（页面按格注入；`null` = 不压 ✓） */
    setTimeMap(mapper: ((time: number) => number) | null): void {
        this.timeMap = typeof mapper === 'function' ? mapper : null;
        this.barsSig = '';        // 时间改了 → 隐藏线序列要重下 ✓
        this.lastPaintKey = '';
    }

    private _axisTime(time: unknown): number {
        const value = Number(time);
        const mapper = this.timeMap;
        if (!mapper || !Number.isFinite(value)) return value;
        try {
            const mapped = Number(mapper(value));
            return Number.isFinite(mapped) ? mapped : value;
        } catch {
            return value;
        }
    }

    setBars(bars: BarLike[]): void {
        const next = bars || [];
        const sig = barsSignature(next);
        const changed = sig !== this.barsSig;
        this.bars = next;
        if (changed) {
            this.barsSig = sig;
            const series = this.ensureSeries();
            if (series && next.length) {
                try {
                    series.setData(next.map((bar) => ({
                        time: this._axisTime(bar.time) as never,
                        value: Number(bar.close) || 0,
                    })));
                } catch { /* ignore */ }
            }
        }
        this.draw();
    }

    setData(data: VpData | null): void {
        this.data = data;
        this.dataSig = vpDataSignature(data);
        if (!data) {
            // ★ 删指标 → 立刻清画布（否则残留最后一屏 ✗）
            //   同时释放隐藏映射序列（副图删除后不能留一条死序列 / 占住空 pane）
            this._dropSeries();
            this.barsSig = '';
            this.mouseTime = null;
            this.lastPaintKey = '';
            this.lastPaint = null;
            try {
                const ratio = window.devicePixelRatio || 1;
                this.ctx?.clearRect(0, 0, this.canvas.width / ratio,
                    this.canvas.height / ratio);
            } catch { /* ignore */ }
            return;
        }
        this.draw();
    }

    /** 鼠标在某一根上（`null` / 空白区 = 回到实时最新 VP ✓） */
    onCrosshair(time: number | null | undefined): void {
        const stamp = time == null ? null : Number(time);
        if (stamp === this.mouseTime) return;
        this.mouseTime = Number.isFinite(stamp) ? stamp : null;
        this.draw();
    }

    /** VP 矩阵的行数（`vpMatrix` 的行）✓ */
    private _rowCount(): number {
        return this.data?.matrix?.length || 0;
    }

    /** 当前 K 线最新一根的时间（回放时 = 回放进度最后一根）✓ */
    private _latestBarTime(): number | null {
        const bars = this.bars;
        if (!bars.length) return null;
        const stamp = Number(bars[bars.length - 1]?.time);
        return Number.isFinite(stamp) ? stamp : null;
    }

    /** 鼠标时间是否落在当前 K 线范围内（不在范围内 → 不跟随鼠标）✓ */
    private _inBarRange(time: number): boolean {
        const bars = this.bars;
        if (!bars.length) return false;
        const first = Number(bars[0]?.time);
        const last = Number(bars[bars.length - 1]?.time);
        if (!Number.isFinite(first) || !Number.isFinite(last)) return false;
        return time >= first && time <= last;
    }

    /**
     * 无鼠标时画「最新行情」那一行。
     *
     * ★ 不能用矩阵最后一行：回放时 `vpMatrix / vpTimes` 是整段数据算好的
     *   （含未来），固定取 rows-1 会一直画最终状态、不随回放进度推进 ✗。
     *   这里按当前 `bars` 最后一根的**时间**找对应行（回放最后一根 / 实时最新）✓
     */
    private _lastRow(): number {
        const rows = this._rowCount();
        const times = this.data?.times || [];
        if (!rows) return Math.max(0, (times.length || this.bars.length) - 1);
        const latest = this._latestBarTime();
        if (latest === null || !times.length) return rows - 1;
        const count = Math.min(rows, times.length);
        const first = Number(times[0]);
        const last = Number(times[count - 1]);
        if (!Number.isFinite(first) || !Number.isFinite(last)) return rows - 1;
        // 最新 K 线比矩阵覆盖范围更新（新 K 线刚来、VP 还没补行）→ 末行 ✓
        if (latest >= last) return count - 1;
        // 回放进度早于矩阵第一行（矩阵只保留了末尾一段）→ 最早一行 ✓
        if (latest < first) return 0;
        // 二分找 `times[row] <= latest` 的最后一行（允许时间不完全相等）✓
        let low = 0;
        let high = count - 1;
        let found = 0;
        while (low <= high) {
            const mid = (low + high) >> 1;
            const value = Number(times[mid]);
            if (!Number.isFinite(value) || value > latest) {
                high = mid - 1;
            } else {
                found = mid;
                low = mid + 1;
            }
        }
        return found;
    }

    /** 鼠标所在行（鼠标不在当前 K 线范围内 → null = 回落到最新行情）✓ */
    private _mouseRow(): number | null {
        if (this.mouseTime === null) return null;
        if (!this._inBarRange(this.mouseTime)) return null;
        const row = this._rowFor(this.mouseTime);
        if (row === null) return null;
        // 鼠标时间在范围内，但最近的一行是"未来行"（矩阵时间单调时不会发生）
        // → 不跟随，仍按最新行情画 ✓
        const rowTime = Number(this.data?.times?.[row]);
        const latest = this._latestBarTime();
        if (Number.isFinite(rowTime) && latest !== null && rowTime > latest) {
            return null;
        }
        return row;
    }

    /** 时间 → VP 矩阵的**行号**（优先用 `times`，回退图表下标 ✓） */
    private _rowFor(time: number): number | null {
        const times = this.data?.times || [];
        if (times.length) {
            const row = this._search(times, time);
            if (row !== null) return row;
            return null;
        }
        return this._indexOf(time);
    }

    private _search(values: number[], time: number): number | null {
        if (!values.length) return null;
        // ★ 精确命中最好；**找不到就取最近的一根**（真实图表十字线的
        //   `param.time` 时常落在两根之间 / 是可视区右侧空白 ✓）
        const first = Number(values[0]);
        const last = Number(values[values.length - 1]);
        if (!Number.isFinite(first) || !Number.isFinite(last)) return null;
        if (time < first || time > last) return null;
        let low = 0;
        let high = values.length - 1;
        let nearest = 0;
        let best = Number.POSITIVE_INFINITY;
        while (low <= high) {
            const mid = (low + high) >> 1;
            const value = Number(values[mid]);
            if (value === time) return mid;
            const distance = Math.abs(value - time);
            if (distance < best) { best = distance; nearest = mid; }
            if (value < time) low = mid + 1; else high = mid - 1;
        }
        return nearest;
    }

    private _indexOf(time: number): number | null {
        const bars = this.bars;
        if (!bars.length) return null;
        let low = 0;
        let high = bars.length - 1;
        while (low <= high) {
            const mid = (low + high) >> 1;
            const value = Number(bars[mid]?.time);
            if (value === time) return mid;
            if (value < time) low = mid + 1;
            else high = mid - 1;
        }
        return null;
    }

    /** 容器尺寸（由页面在 `resize()` 时调用 ✓） */
    resize(): void {
        const rect = this.host.getBoundingClientRect();
        const width = Math.max(0, Math.round(rect.width));
        const height = Math.max(0, Math.round(rect.height));
        if (!width || !height) return;
        this.bounds = { width, height };
        const ratio = window.devicePixelRatio || 1;
        const nextW = Math.round(width * ratio);
        const nextH = Math.round(height * ratio);
        if (this.canvas.width !== nextW) this.canvas.width = nextW;
        if (this.canvas.height !== nextH) this.canvas.height = nextH;
        this.canvas.style.width = `${width}px`;
        this.canvas.style.height = `${height}px`;
        this.lastPaintKey = '';
        this.draw();
        window.requestAnimationFrame(() => this.draw());
    }

    /** rAF 节流重绘（拖动/缩放时每帧最多一次 ✓） */
    draw(): void {
        if (this.frame) return;
        this.frame = window.requestAnimationFrame(() => {
            this.frame = 0;
            this._paint();
        });
    }

    private _barIndexForRow(row: number, rowTime: number): number {
        if (Number.isFinite(rowTime)) {
            const found = this._indexOf(rowTime);
            if (found !== null) return found;
        }
        if (!this.bars.length) return Math.max(0, row);
        return Math.max(0, Math.min(this.bars.length - 1, row));
    }

    /** 副图 pane 在 host 容器内的几何（顶部 / 左侧偏移 + 高度）✓ */
    private _paneBox(): { top: number; left: number; width: number; height: number } | null {
        try {
            const chartAny = this.chart as unknown as {
                panes?: () => Array<{
                    getHTMLElement?: () => HTMLElement | null;
                }>;
            };
            const element = chartAny.panes?.()?.[this.paneIndex]
                ?.getHTMLElement?.();
            if (!element || typeof element.getBoundingClientRect !== 'function') {
                return null;
            }
            const hostRect = this.host.getBoundingClientRect();
            const rect = element.getBoundingClientRect();
            const left = Math.max(0, rect.left - hostRect.left);
            const top = Math.max(0, rect.top - hostRect.top);
            const width = Math.max(0, rect.width);
            const height = Math.max(0, rect.height);
            if (!width || !height) return null;
            return { top, left, width, height };
        } catch {
            return null;
        }
    }

    private _paint(): void {
        const ctx = this.ctx;
        const data = this.data;
        if (!ctx) return;
        if (!data?.matrix?.length) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
            return;
        }
        const ratio = window.devicePixelRatio || 1;
        const width = this.bounds.width;
        const height = this.bounds.height;
        if (!width || !height) return;

        const series = this.ensureSeries();
        if (!series) return;
        // 副图 VP：只画在该 pane 的高度范围内（y 坐标从 pane 顶部算）
        let paneTop = 0;
        let paneLeft = 0;
        let viewHeight = height;
        if (this.paneIndex > 0) {
            const box = this._paneBox();
            if (!box) return;
            paneTop = box.top;
            paneLeft = box.left;
            viewHeight = box.height;
        }
        const hovered = this._mouseRow();
        const barIndex = hovered ?? this._lastRow();
        const values = data.matrix[barIndex];
        const lo = data.lo[barIndex];
        const hi = data.hi[barIndex];
        if (!values || !Number.isFinite(lo) || !Number.isFinite(hi)
            || hi <= lo) {
            return;
        }
        const style = data.style || {};
        const drawValues = capVpBins(values);
        const bins = drawValues.length;
        if (!bins) return;
        const stats = profileStats(drawValues, lo, hi,
            Number(data.valueAreaPercent ?? style.value_area_percent) || 70);
        if (!stats) return;
        const step = (hi - lo) / bins;
        const binRatio = clampNumber(style.bin_ratio, 0.15, 1, 0.88);
        const frac = clampNumber(style.profile_frac, 0.08, 0.65, 0.30);
        const peak = stats.peakVolume;
        let paneWidth = width;
        try {
            const scale = this.chart.timeScale() as unknown as {
                width?: () => number; height?: () => number;
            };
            const w = Number(scale.width?.());
            if (Number.isFinite(w) && w > 0) paneWidth = w;
        } catch { /* ignore */ }
        // ★ 固定在价格轴（Y 轴）左侧，紧贴坐标轴左边；横条从右往左生长 ✓
        const xRight = Math.max(paneLeft, paneLeft + paneWidth - 2);
        const band = Math.max(24, Math.min(
            Math.max(24, paneWidth * 0.58), paneWidth * frac));
        const profileLeft = Math.max(paneLeft, xRight - band);
        const rowTimes = data.times || [];
        const rowTime = Number(rowTimes[barIndex]);
        const windowBars = Math.max(1, Math.round(
            Number(data.windowBars || style.price_bars) || 120));
        const barEnd = this._barIndexForRow(barIndex, rowTime);
        const barCount = Math.max(1, Math.min(windowBars, barEnd + 1));
        // `color_mode='sign'`（MACD 柱体 VP）：按档位中心相对 0 轴正负着色；
        // 默认沿用 K 线涨跌把每档总量拆成上涨 / 下跌两色 ✓
        let split: { up: number[]; down: number[] };
        if (String(style.color_mode || '').toLowerCase() === 'sign') {
            const up = new Array<number>(bins).fill(0);
            const down = new Array<number>(bins).fill(0);
            for (let index = 0; index < bins; index += 1) {
                const total = Number(drawValues[index]) || 0;
                if (lo + (index + 0.5) * step >= 0) up[index] = total;
                else down[index] = total;
            }
            split = { up, down };
        } else {
            split = splitUpDown(this.bars, barEnd, windowBars,
                lo, hi, drawValues);
        }

        let yLo: number | null = null;
        let yHi: number | null = null;
        let yMid: number | null = null;
        try {
            yLo = series.priceToCoordinate(lo) as number | null;
            yHi = series.priceToCoordinate(hi) as number | null;
            yMid = series.priceToCoordinate((lo + hi) / 2) as number | null;
        } catch { /* ignore */ }
        const themeDark = themeMode(this.theme()) !== 'light';
        const paintKey = [
            width, height, ratio, this.theme(), themeDark ? 'dark' : 'light',
            this.dataSig, this.barsSig,
            this.mouseTime, barIndex, lo, hi, xRight,
            yLo, yHi, yMid, windowBars,
            this.paneIndex, paneTop, paneLeft, viewHeight,
        ].join('|');
        if (paintKey === this.lastPaintKey && this.lastPaint) return;
        this.lastPaintKey = paintKey;
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.clearRect(0, 0, width, height);
        // 副图模式：限制绘制在 pane 内，并把 pane 顶部作为局部 y=0
        let clipped = false;
        if (this.paneIndex > 0) {
            try {
                if (typeof ctx.save === 'function') {
                    ctx.save();
                    clipped = true;
                }
                if (typeof ctx.beginPath === 'function'
                        && typeof ctx.rect === 'function'
                        && typeof ctx.clip === 'function') {
                    ctx.beginPath();
                    ctx.rect(paneLeft, paneTop, Math.max(0, paneWidth), viewHeight);
                    ctx.clip();
                }
                if (typeof ctx.translate === 'function') {
                    ctx.translate(0, paneTop);
                }
            } catch { /* ignore */ }
        }

        const keepValues = Array.isArray(drawValues) ? drawValues : [];
        // ★ 自定义应用主题可能是“浅色底 + 默认 graphite 预设”，
        //   只看主题名字会误判成深色（标签底色发黑 ✗）→ 结合覆盖层的
        //   实际明暗极性判断 ✓
        const upColor = String(style.up_color || '#26a69a');
        const downColor = String(style.down_color || '#ef5350');
        const pocColor = String(style.poc_color || '#f5a623');
        const valueAreaColor = String(style.value_area_color || '#b4becd');
        const textColor = String(style.text_color
            || (themeDark ? '#f0f2f5' : '#1f2329'));
        const labelBg = String(style.background_color
            || (themeDark ? 'rgba(20,24,31,0.82)'
                : 'rgba(255,255,255,0.88)'));
        const baseAlpha = clampNumber(style.fill_alpha, 0.15, 1, 0.72);
        const topY = Number.isFinite(Number(yHi)) ? Number(yHi) : 0;
        const bottomY = Number.isFinite(Number(yLo)) ? Number(yLo) : viewHeight;

        // ★ VP 指标图不画柱体范围外框（用户 2026-12-29 要求）；
        //   画线工具 VolumeProfile 的边框保持不变 ✓

        let painted = 0;
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        for (let index = 0; index < bins; index += 1) {
            const value = Number(keepValues[index]) || 0;
            if (value <= 0) continue;
            const top = lo + (index + 1) * step;
            const bottom = lo + index * step;
            const gap = step * (1 - binRatio) / 2;
            const y1 = series.priceToCoordinate(top - gap) as number | null;
            const y2 = series.priceToCoordinate(bottom + gap) as number | null;
            if (y1 === null || y2 === null) continue;
            const h = Math.max(1, Math.abs(y2 - y1));
            const y = Math.min(y1, y2);
            const w = Math.max(1, (value / peak) * band);
            const upPart = Math.max(0, Math.min(1,
                (Number(split.up[index]) || 0) / value));
            const upWidth = w * upPart;
            const downWidth = w - upWidth;
            const inside = index >= stats.valueAreaFrom
                && index <= stats.valueAreaTo;
            const alpha = inside
                ? Math.min(1, baseAlpha + 0.15)
                : Math.max(0.16, baseAlpha * 0.55);
            // 水平镜像：右端 = Y 轴左侧（0 刻度），向左生长；上涨贴近右端 ✓
            if (downWidth > 0.2) {
                ctx.fillStyle = rgba(downColor, alpha);
                ctx.fillRect(xRight - w, y, downWidth, h);
            }
            if (upWidth > 0.2) {
                ctx.fillStyle = rgba(upColor, alpha);
                ctx.fillRect(xRight - upWidth, y, upWidth, h);
            }
            painted += 1;
            minY = Math.min(minY, y1, y2);
            maxY = Math.max(maxY, y1, y2);
        }

        const yAt = (price: number): number | null => {
            try {
                const value = series.priceToCoordinate(price) as number | null;
                return value === null || value === undefined
                    ? null : Number(value);
            } catch { return null; }
        };
        const drawHLine = (y: number | null, color: string,
                           lineWidth: number, dash: number[]): void => {
            if (y === null || !Number.isFinite(y)) return;
            try {
                if (typeof (ctx as unknown as {
                    setLineDash?: (pattern: number[]) => void;
                }).setLineDash === 'function') {
                    (ctx as unknown as {
                        setLineDash: (pattern: number[]) => void;
                    }).setLineDash(dash);
                }
            } catch { /* ignore */ }
            ctx.strokeStyle = color;
            ctx.lineWidth = lineWidth;
            ctx.beginPath();
            ctx.moveTo(profileLeft, y);
            ctx.lineTo(xRight, y);
            ctx.stroke();
            try {
                if (typeof (ctx as unknown as {
                    setLineDash?: (pattern: number[]) => void;
                }).setLineDash === 'function') {
                    (ctx as unknown as {
                        setLineDash: (pattern: number[]) => void;
                    }).setLineDash([]);
                }
            } catch { /* ignore */ }
        };
        const yPoc = yAt(stats.pocPrice);
        const yVah = yAt(stats.valueAreaHigh);
        const yVal = yAt(stats.valueAreaLow);
        drawHLine(yVah, rgba(valueAreaColor, 0.6), 1, [4, 4]);
        drawHLine(yVal, rgba(valueAreaColor, 0.6), 1, [4, 4]);
        drawHLine(yPoc, rgba(pocColor, 0.95), 2, []);

        // 文本数据：VP · N bars · Total Volume ... · Value Area 70% / VAH / POC / VAL ✓
        if (style.show_labels !== false) {
            const fontSize = clampNumber(style.font_size, 9, 18, 11);
            const border = rgba(valueAreaColor, 0.45);
            const tagRight = Math.max(54, profileLeft - 6);
            const labelAt = (price: number, name: string, color: string): void => {
                const y = yAt(price);
                if (y === null) return;
                drawLabel(ctx, `${name} ${fmtPrice(price)}`, tagRight, y, {
                    align: 'right', textColor: color,
                    background: labelBg, border, fontSize,
                });
            };
            labelAt(stats.valueAreaHigh, 'VAH', textColor);
            labelAt(stats.pocPrice, 'POC', pocColor);
            labelAt(stats.valueAreaLow, 'VAL', textColor);
            const countText = ctf('{v1} 根', { v1: barCount });
            const header = `VP · ${countText} · ${ct('总量')} `
                + `${fmtVolume(stats.totalVolume)} · ${ct('价值区')} `
                + `${Math.round(stats.valueAreaPercent)}%`;
            const headerY = Math.max(fontSize + 5, Math.min(viewHeight - fontSize - 5,
                Math.min(topY, bottomY) - fontSize - 7));
            drawLabel(ctx, header, xRight - 2, headerY, {
                align: 'right', textColor, background: labelBg,
                border, fontSize,
            });
        }

        this.lastPaint = {
            row: barIndex, bins: painted, xRight,
            yTop: Math.round(minY + paneTop),
            yBottom: Math.round(maxY + paneTop),
            lo, hi, peak,
            totalVolume: stats.totalVolume,
            pocPrice: stats.pocPrice,
            valueAreaLow: stats.valueAreaLow,
            valueAreaHigh: stats.valueAreaHigh,
        };
        // 0 刻度（右端竖线，紧贴 Y 轴左侧 ✓）
        ctx.strokeStyle = rgba(themeDark ? '#5a5f66' : '#8a8f98', 0.5);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(xRight, 0);
        ctx.lineTo(xRight, viewHeight);
        ctx.stroke();
        if (clipped) {
            try {
                if (typeof ctx.restore === 'function') ctx.restore();
            } catch { /* ignore */ }
        }
    }
}

const NAMED: Record<string, [number, number, number]> = {
    skyblue: [135, 206, 235], orange: [255, 165, 0], lime: [0, 255, 0],
    tomato: [255, 99, 71], white: [255, 255, 255], red: [255, 0, 0],
    green: [0, 128, 0], blue: [0, 0, 255], gold: [255, 215, 0],
    steelblue: [70, 130, 180], gray: [128, 128, 128], grey: [128, 128, 128],
};

/** 颜色 → `rgba()`（命名色 / `#rrggbb` 两种 ✓） */
export function rgba(color: string, alpha: number): string {
    const text = String(color || '').trim();
    const named = NAMED[text.toLowerCase()];
    if (named) return `rgba(${named[0]}, ${named[1]}, ${named[2]}, ${alpha})`;
    if (/^#[0-9a-f]{6}$/i.test(text)) {
        const r = parseInt(text.slice(1, 3), 16);
        const g = parseInt(text.slice(3, 5), 16);
        const b = parseInt(text.slice(5, 7), 16);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    return text;
}
