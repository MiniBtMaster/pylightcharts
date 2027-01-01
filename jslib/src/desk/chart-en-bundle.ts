/**
 * 图表共用层英文词典（懒加载 chunk `desk-chart-en.js`）✓
 *
 * 词典分两片：本 chunk 是基础部分（`CHART_EN_BASE`），尾部词条在
 * `desk-chart-en-extra.js`；英文界面在打开图表前先串行加载两片并合并 ✓
 * 中文界面永不下载。
 */
import { CHART_EN_BASE as CHART_EN } from './i18n/chart-en-base';
import { setLazyEnDict } from './i18n/en-dict-global';
import { registerUiEnBundle } from './ui-i18n-client';

setLazyEnDict('chart', CHART_EN);
registerUiEnBundle(CHART_EN);

const bundle = { CHART_EN };

(window as unknown as { DeskChartEn?: typeof bundle }).DeskChartEn = bundle;
