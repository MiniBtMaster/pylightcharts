/** 行情报价页「图表」视图按需加载（desk-quote-chart.js）✓ */
import type { QuoteChartView, QuoteChartViewOptions } from './quote-chart-view';
import { cachedPageBundle, loadPageBundle } from './lazy-page';
import { quotePageT } from './i18n/quote-page-dict';

export interface QuoteChartBundle {
    QuoteChartView: typeof import('./quote-chart-view').QuoteChartView;
}

export function loadQuoteChartBundle(): Promise<QuoteChartBundle> {
    return loadPageBundle<QuoteChartBundle>(
        'quote-chart', 'desk-quote-chart.js', 'DeskQuoteChartBundle');
}

type AnyFn = (...args: unknown[]) => unknown;

/** 懒加载 QuoteChartView 代理：加载完成前的 setRows / applyPatch 先排队 ✓ */
export function createLazyQuoteChartView(
    options: QuoteChartViewOptions,
    host?: HTMLDivElement,
): QuoteChartView {
    let real: QuoteChartView | null = null;
    let destroyed = false;
    const queue: Array<{ prop: PropertyKey; args: unknown[] }> = [];
    const invoke = (target: unknown, prop: PropertyKey,
                    args: unknown[]): unknown => {
        const fn = (target as Record<PropertyKey, unknown>)[prop];
        if (typeof fn !== 'function') return undefined;
        return (fn as AnyFn).apply(target, args);
    };
    const install = (Ctor: QuoteChartBundle['QuoteChartView']): void => {
        if (destroyed) return;
        real = new Ctor(options, host);
        for (const item of queue.splice(0)) invoke(real, item.prop, item.args);
    };
    const cached = cachedPageBundle<QuoteChartBundle>('DeskQuoteChartBundle');
    if (cached && typeof cached.QuoteChartView === 'function') {
        try {
            install(cached.QuoteChartView);
        } catch { /* fallback to async load */ }
    } else {
        void loadQuoteChartBundle().then((bundle) => {
            const Ctor = bundle.QuoteChartView;
            if (typeof Ctor !== 'function') {
                throw new Error('desk-quote-chart.js 缺少 QuoteChartView');
            }
            install(Ctor);
        }).catch((error) => {
            console.warn('[desk] 行情报价图表视图加载失败', error);
            if (host) {
                try {
                    host.textContent = '';
                    const note = document.createElement('div');
                    note.className = 'desk-quote-chart-error';
                    note.style.cssText = 'padding:24px;text-align:center;'
                        + 'opacity:.75;font-size:13px;';
                    note.textContent = quotePageT('图表视图加载失败');
                    host.appendChild(note);
                } catch { /* ignore */ }
            }
        });
    }
    const proxy = new Proxy({} as Record<PropertyKey, unknown>, {
        get(_target, prop) {
            if (prop === 'then' || prop === Symbol.toStringTag) return undefined;
            if (prop === 'element') return real ? real.element : (host || null);
            if (prop === 'destroy') {
                return (...args: unknown[]) => {
                    destroyed = true;
                    queue.length = 0;
                    if (real) invoke(real, 'destroy', args);
                };
            }
            if (real) {
                const value = (real as unknown as
                    Record<PropertyKey, unknown>)[prop];
                return typeof value === 'function'
                    ? (value as AnyFn).bind(real) : value;
            }
            return (...args: unknown[]) => {
                if (destroyed) return undefined;
                queue.push({ prop, args });
                return undefined;
            };
        },
    });
    return proxy as unknown as QuoteChartView;
}
