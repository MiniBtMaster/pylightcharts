/**
 * 第 61 轮回归：全量 K 线去重 + 蜡烛/成交量严格递增时间。
 *
 * 真实故障：多页第 2 格全量 `replace` 推来 3002 根 bars 含 2 个重复时间；
 * 过去 setCellBars 全量直接 slice，`axisForBars` 因重复返回 null，
 * 重复时间原样写进成交量 Histogram，LWC 在价格区间取颜色器时索引越界
 * 抛 `Value is null`。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { StubElement, installDom } from './dom';

let ChartPage: any;
let sanitizeBars: any;

function bar(time: number, close: number) {
    return { time, open: close - 1, high: close + 1, low: close - 2, close, volume: 100 + time };
}

describe('chart-page 全量 bars 去重与严格时间（第 61 轮）', () => {
    beforeAll(async () => {
        installDom();
        ({ ChartPage, sanitizeBars } = await import('../src/desk/chart-page'));
    });

    it('sanitizeBars：重复时间保留最新，坏时间 / 倒序丢弃，输出严格递增 ✓', () => {
        const rows = [
            bar(100, 10), bar(200, 20), bar(200, 21),
            bar(Number.NaN, 30), bar(150, 15), bar(300, 30),
        ];
        const out = sanitizeBars(rows);
        expect(out.map((item: any) => item.time)).toEqual([100, 200, 300]);
        expect(out[1].close).toBe(21);
    });

    it('_candlesFor / _volumesFor 跳过重复时间且两序列时间完全对齐 ✓', () => {
        const page: any = Object.create(ChartPage.prototype);
        page.cellTimeAxes = [];
        page.cellBars = [];
        const rows = [bar(100, 10), bar(200, 20), bar(200, 21), bar(300, 30)];
        const candles = page._candlesFor(0, rows);
        const volumes = page._volumesFor(0, rows);
        expect(candles.map((item: any) => item.time)).toEqual([100, 200, 300]);
        expect(volumes.map((item: any) => item.time)).toEqual([100, 200, 300]);
        expect(volumes[1].value).toBe(rows[2].volume);
    });
});