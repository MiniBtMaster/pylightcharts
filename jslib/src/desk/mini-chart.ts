/**
 * 迷你折线图（设置页「模拟账户」权益曲线 / 各品种累计盈亏用）✓
 *
 * 纯 SVG（不依赖 LightweightCharts / Canvas），支持多曲线、面积填充、
 * 零轴线和图例；容器宽度变化时自动重绘。
 */
export interface MiniChartPoint {
    label?: string;
    value: number;
}

export interface MiniChartSeriesInput {
    name?: string;
    color?: string;
    points: Array<number | [string, number] | MiniChartPoint>;
}

export interface MiniChartOptions {
    height?: number;
    area?: boolean;
    zeroLine?: boolean;
    format?: (value: number) => string;
    empty?: string;
}

export interface MiniChartSeries {
    name: string;
    color: string;
    points: MiniChartPoint[];
}

const PALETTE = [
    '#2962ff', '#f23645', '#089981', '#ff9800', '#9c27b0',
    '#00bcd4', '#e91e63', '#7c4dff', '#8d6e63', '#607d8b',
];

const SVG_NS = 'http://www.w3.org/2000/svg';
const chartCache = new WeakMap<HTMLElement, {
    series: MiniChartSeriesInput[];
    options: MiniChartOptions;
}>();
const resizeObservers = new WeakMap<HTMLElement, ResizeObserver>();

function svgEl(tag: string): SVGElement {
    return document.createElementNS(SVG_NS, tag) as SVGElement;
}

/** 渲染（或重绘）一个轻量 SVG 折线图 ✓ */
export function renderMiniChart(
    host: HTMLElement,
    input: MiniChartSeriesInput[],
    options: MiniChartOptions = {},
): void {
    chartCache.set(host, { series: input, options });
    if (typeof ResizeObserver !== 'undefined' && !resizeObservers.has(host)) {
        const observer = new ResizeObserver(() => {
            const cached = chartCache.get(host);
            if (!cached) return;
            const width = Math.max(240, host.clientWidth || 0);
            const old = Number(host.dataset.miniWidth || 0);
            if (width > 0 && Math.abs(width - old) > 2) {
                renderMiniChart(host, cached.series, cached.options);
            }
        });
        observer.observe(host);
        resizeObservers.set(host, observer);
    }
    host.textContent = '';
    host.classList.add('desk-mini-chart');
    const height = Number(options.height) || 160;
    const format = options.format || ((value: number) => value.toFixed(2));
    const series: MiniChartSeries[] = (input || []).map((item, index) => ({
        name: String(item.name || `曲线 ${index + 1}`),
        color: item.color || PALETTE[index % PALETTE.length],
        points: (item.points || []).map((point) => {
            const value = Number(Array.isArray(point) ? point[1] : point);
            const label = Array.isArray(point) ? String(point[0]) : '';
            return { label, value };
        }).filter((point) => Number.isFinite(point.value)),
    })).filter((item) => item.points.length > 0);
    if (!series.length) {
        const empty = document.createElement('div');
        empty.className = 'desk-mini-chart-empty';
        empty.textContent = options.empty || '暂无数据';
        host.appendChild(empty);
        return;
    }
    const values: number[] = [];
    let firstLabel = '';
    let lastLabel = '';
    for (const item of series) {
        for (const point of item.points) values.push(point.value);
        const start = item.points[0].label;
        const end = item.points[item.points.length - 1].label;
        if (!firstLabel && start) firstLabel = start;
        if (end) lastLabel = end;
    }
    if (options.zeroLine) values.push(0);
    let minimum = Math.min(...values);
    let maximum = Math.max(...values);
    if (!Number.isFinite(minimum) || !Number.isFinite(maximum)) {
        minimum = 0;
        maximum = 1;
    }
    if (Math.abs(maximum - minimum) < 1e-9) {
        const pad = Math.abs(maximum) > 0 ? Math.abs(maximum) * 0.05 : 1;
        minimum -= pad;
        maximum += pad;
    }
    const padding = (maximum - minimum) * 0.12;
    minimum -= padding;
    maximum += padding;
    const width = Math.max(240, host.clientWidth || 0) || 600;
    host.dataset.miniWidth = String(width);
    const left = 76;
    const plotWidth = Math.max(10, width - left - 10);
    const plotHeight = Math.max(20, height - 8 - 20);
    const maxSteps = Math.max(1,
        Math.max(...series.map((item) => item.points.length)) - 1);
    const xFor = (index: number) => left + (index / maxSteps) * plotWidth;
    const yFor = (value: number) => 8
        + (1 - (value - minimum) / (maximum - minimum)) * plotHeight;

    const svg = svgEl('svg');
    svg.setAttribute('class', 'desk-mini-chart-svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', String(height));
    svg.setAttribute('preserveAspectRatio', 'none');
    for (let tick = 0; tick <= 3; tick += 1) {
        const value = minimum + (maximum - minimum) * tick / 3;
        const y = yFor(value);
        const line = svgEl('line');
        line.setAttribute('x1', String(left));
        line.setAttribute('x2', String(left + plotWidth));
        line.setAttribute('y1', String(y));
        line.setAttribute('y2', String(y));
        line.setAttribute('class', 'desk-mini-chart-grid');
        svg.appendChild(line);
        const text = svgEl('text');
        text.setAttribute('x', '70');
        text.setAttribute('y', String(y + 3));
        text.setAttribute('text-anchor', 'end');
        text.setAttribute('class', 'desk-mini-chart-axis');
        text.textContent = format(value);
        svg.appendChild(text);
    }
    if (options.zeroLine && minimum < 0 && maximum > 0) {
        const zeroY = yFor(0);
        const line = svgEl('line');
        line.setAttribute('x1', String(left));
        line.setAttribute('x2', String(left + plotWidth));
        line.setAttribute('y1', String(zeroY));
        line.setAttribute('y2', String(zeroY));
        line.setAttribute('class', 'desk-mini-chart-zero');
        svg.appendChild(line);
    }
    for (const item of series) {
        const points = item.points.length === 1
            ? `${left},${yFor(item.points[0].value)} `
                + `${left + plotWidth},${yFor(item.points[0].value)}`
            : item.points.map((point, index) =>
                `${xFor(index)},${yFor(point.value)}`).join(' ');
        if (options.area && item.points.length > 1) {
            const polygon = svgEl('polygon');
            polygon.setAttribute('points',
                `${left},${yFor(minimum)} ${points} `
                + `${xFor(item.points.length - 1)},${yFor(minimum)}`);
            polygon.setAttribute('fill', item.color);
            polygon.setAttribute('opacity', '0.12');
            polygon.setAttribute('stroke', 'none');
            svg.appendChild(polygon);
        }
        const line = svgEl('polyline');
        line.setAttribute('points', points);
        line.setAttribute('fill', 'none');
        line.setAttribute('stroke', item.color);
        line.setAttribute('stroke-width', '1.6');
        line.setAttribute('stroke-linejoin', 'round');
        line.setAttribute('stroke-linecap', 'round');
        svg.appendChild(line);
        const last = item.points[item.points.length - 1];
        const dot = svgEl('circle');
        dot.setAttribute('cx', String(item.points.length === 1
            ? left + plotWidth : xFor(item.points.length - 1)));
        dot.setAttribute('cy', String(yFor(last.value)));
        dot.setAttribute('r', '2.6');
        dot.setAttribute('fill', item.color);
        svg.appendChild(dot);
    }
    const edges: Array<[string, string, number]> = [
        ['start', firstLabel, left],
        ['end', lastLabel, left + plotWidth],
    ];
    for (const [anchor, label, x] of edges) {
        if (!label) continue;
        const text = svgEl('text');
        text.setAttribute('x', String(x));
        text.setAttribute('y', String(height - 5));
        text.setAttribute('text-anchor', anchor);
        text.setAttribute('class', 'desk-mini-chart-axis');
        text.textContent = label;
        svg.appendChild(text);
    }
    host.appendChild(svg);
    if (series.length > 1) {
        const legend = document.createElement('div');
        legend.className = 'desk-mini-chart-legend';
        for (const item of series) {
            const chip = document.createElement('span');
            chip.className = 'desk-mini-chart-chip';
            const dot = document.createElement('i');
            dot.style.background = item.color;
            const name = document.createElement('span');
            name.textContent = item.name;
            chip.append(dot, name);
            legend.appendChild(chip);
        }
        host.appendChild(legend);
    }
}
