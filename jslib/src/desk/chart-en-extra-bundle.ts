/**
 * 图表共用层英文词典扩展片（懒加载 chunk `desk-chart-en-extra.js`）✓
 *
 * 与 `desk-chart-en.js` 一起由 `chart-en-loader.ts` 在英文界面加载；合并进
 * `__deskLazyEnDicts.chart`（不覆盖基础片）并注册 DOM 翻译层 ✓
 */
import { CHART_EN_EXTRA } from './i18n/chart-en-extra';
import { mergeLazyEnDict } from './i18n/en-dict-global';
import { registerUiEnBundle } from './ui-i18n-client';

mergeLazyEnDict('chart', CHART_EN_EXTRA);
registerUiEnBundle(CHART_EN_EXTRA);

const bundle = { CHART_EN_EXTRA };

(window as unknown as { DeskChartEnExtra?: typeof bundle }).DeskChartEnExtra = bundle;
