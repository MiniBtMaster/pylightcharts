/** Phase 4/5 图表共用层 + 实时/本地图表页 + 画线工具箱 i18n 词典 ✓
 *
 * 英文界面由懒加载 chunk `desk-chart-en.js` + `desk-chart-en-extra.js` 载入并
 * 注册到 `__deskUiEnBundles`；DOM 文本 / title / placeholder 由 ui-i18n 的 DOM
 * 层自动翻译，JS 原生对话框与 Canvas 自绘文字通过 `chartT` / `ct` / `ctf` 显式翻译。
 * 模板词条按“含中文的专属模板（长→短）→ 纯占位符通用模板”排序，避免通用模板抢先匹配。 */
import { getAppLanguage } from '../app-language';
import { getLazyEnDict } from './en-dict-global';
import { CHART_EN_BASE } from './chart-en-base';
import { CHART_EN_EXTRA } from './chart-en-extra';

export { CHART_EN_BASE, CHART_EN_EXTRA };

/** 完整词典（测试 / 源码引用 / 兼容旧导入；运行时按 chunk 分两段加载 ✓） */
export const CHART_EN: Record<string, string> = {
    ...CHART_EN_BASE,
    ...CHART_EN_EXTRA,
};

const CJK = /[\u4e00-\u9fff]/;

/** 翻译静态 UI 词条或模板，并按参数填充 {v1}/{v2}…（zh 原样返回并填充参数） */
export function chartT(source: string, params?: Record<string, string | number>): string {
    const raw = String(source ?? '');
    const dict = getLazyEnDict('chart');
    let out = getAppLanguage() === 'en' && CJK.test(raw) ? (dict[raw] ?? raw) : raw;
    if (params) {
        out = out.replace(/\{(\w+)\}/g, (whole, name: string) => (
            params[name] === undefined ? whole : String(params[name])
        ));
    }
    return out;
}
