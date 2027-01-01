/** 图表低频对话框按需 chunk（IIFE → 全局 `DeskChartDialogs`）✓
 *
 * 由 `chart-dialogs-lazy.ts` 在首次打开预警 / 指标选择器 / 模板 / 商品搜索时
 * 动态加载；不进入 desk-chart-core.js 首屏 ✓
 */
import { AlertDialog } from '../panels/alert-dialog';
import { IndicatorPicker } from '../panels/indicator-picker';
import { TemplatePicker } from '../panels/template-picker';
import { SymbolSearch } from '../panels/symbol-search';
// ★ 指标参数菜单 openIndicatorParams 已复用 `desk-chart-extras.js`
//   （indicator-settings 只打包一次）✓
const bundle = {
    AlertDialog, IndicatorPicker, TemplatePicker, SymbolSearch,
};

(window as unknown as { DeskChartDialogs?: typeof bundle })
    .DeskChartDialogs = bundle;
