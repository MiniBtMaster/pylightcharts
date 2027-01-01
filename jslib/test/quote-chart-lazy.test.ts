/** 报价页「图表」视图懒加载代理：预加载时同步安装，方法委托真实实例 ✓ */
import { describe, expect, it } from 'vitest';
import { installDom, StubElement } from './dom';
import { QuoteChartView } from '../src/desk/quote-chart-view';
import { createLazyQuoteChartView } from '../src/desk/quote-chart-loader';

describe('quote-chart lazy loader', () => {
    it('installs preloaded QuoteChartView and forwards methods', () => {
        installDom();
        (window as unknown as Record<string, unknown>).DeskQuoteChartBundle = {
            QuoteChartView,
        };
        const host = new StubElement('div') as unknown as HTMLDivElement;
        const view = createLazyQuoteChartView({
            onVisibleChange: () => undefined,
        }, host);
        view.setRows([{
            symbol: 'DCE.pp2701', name: '聚丙烯', last: 7002,
            chg: 1, chg_pct: 0.2, open: 7000, high: 7005, low: 6998,
            pre_close: 7001, volume: 1000, spark: [7000, 7002],
        } as never]);
        view.setActive(true);
        expect(view.element).toBe(host);
        expect((host as unknown as StubElement)
            .querySelector('.desk-quote-chart-card')).toBeTruthy();
    });
});
