/**
 * 同一格多个 VP 指标共存（如主图 style_zoo_vp + 副图 MACDHistVP）：
 * 每个 `kind='vp'` 的 item 必须各自对应一个覆盖层，不能只画第一个。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { installDom } from './dom';

let ChartPage: any;
let LocalChartPage: any;

const vpItem = (key: string, overlay: boolean, pane?: string) => ({
    key: `${key}:vp`, source: key, kind: 'vp', overlay, pane,
    vpMatrix: [[1, 2, 3, 4]], vpLo: [0], vpHi: [1],
    vpTimes: [1000], vpBars: 20, vpStyle: {},
});

function makeContext() {
    const made = new Map<string, any>();
    const context: any = {
        vpOverlays: [made],
        cellBars: [[{ time: 1000, close: 10 }]],
        vpBarTime: [],
        layers: [{
            paneIndexForKey: (key: string) => (key === 'MACDHistVP' ? 1 : 0),
        }],
        _syncHeatOverlay: () => undefined,
        _syncTableIndex: () => undefined,
        _ensureVpOverlay(_cell: number, key: string) {
            let overlay = made.get(key);
            if (!overlay) {
                overlay = {
                    key, pane: 0, data: null, destroyed: false,
                    setPane(pane: number) { this.pane = pane; },
                    setBars() { /* ignore */ },
                    setData(data: unknown) { this.data = data; },
                    destroy() { this.destroyed = true; },
                    resize() { /* ignore */ },
                    onCrosshair() { /* ignore */ },
                };
                made.set(key, overlay);
            }
            return overlay;
        },
    };
    return { made, context };
}

describe.each([
    ['实时图表', () => ChartPage],
    ['本地图表', () => LocalChartPage],
])('%s：同格多个 VP 指标各自绘制', (_name, ctor) => {
    beforeAll(async () => {
        installDom();
        ({ ChartPage } = await import('../src/desk/chart-page'));
        ({ LocalChartPage } = await import('../src/desk/local-chart-page'));
    });

    it('主图 VP 与副图 MACDHistVP 同时保留；删除一个不影响另一个', () => {
        const { made, context } = makeContext();
        const proto = ctor().prototype;
        const mainItem = vpItem('pi:我的指标/StyleZooVP', true);
        const subItem = vpItem('pi:我的指标/MACDHistVP', false, 'MACDHistVP');

        proto._syncVpOverlay.call(context, 0, [mainItem, subItem]);

        expect(made.size).toBe(2);
        const main = made.get('pi:我的指标/StyleZooVP:vp');
        const sub = made.get('pi:我的指标/MACDHistVP:vp');
        expect(main.pane).toBe(0);
        expect(main.data).toBeTruthy();
        expect(sub.pane).toBe(1);
        expect(sub.data).toBeTruthy();

        // 去掉副图指标：只销毁副图覆盖层，主图 VP 仍保留
        proto._syncVpOverlay.call(context, 0, [mainItem]);
        expect(made.size).toBe(1);
        expect(sub.destroyed).toBe(true);
        expect(main.destroyed).toBe(false);
        expect(main.data).toBeTruthy();

        // 全部去掉 → 覆盖层清空
        proto._syncVpOverlay.call(context, 0, []);
        expect(made.size).toBe(0);
        expect(main.destroyed).toBe(true);
    });
});
