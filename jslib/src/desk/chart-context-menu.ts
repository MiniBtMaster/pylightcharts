/**
 * 看盘窗口的**图表右键菜单**（复刻 miniqt `show_context_menu`）。
 *
 * 菜单结构：
 *
 *   指标 / 收藏指标 / 收藏策略 / 我的模板 / 保存当前指标模板 / 删除指标策略
 *   ── 周期
 *   ── 布局 / 收藏布局
 *   ── 画线 / 清除画线
 *   ── 价格预警 / 清除预警
 *   ── 截图
 *
 * 实时看盘与本地图表共用这一个构建器；两者把各自的数据（收藏、布局、
 * 周期、预警）和回调传进来即可。
 */
import { showMenu, type MenuItem } from './menu';
import type { ChartAiMode } from './chart-ai';

export interface ChartContextSpec {
    favorites: Array<Record<string, unknown>>;
    strategies: Array<Record<string, unknown>>;
    /** 工具栏「模板 → 我的模板」里列出的指标模板（右键「我的模板」✓） */
    templates?: Array<Record<string, unknown>>;
    layouts: Array<Record<string, unknown>>;
    cycle: number;
    cycleGroups: Array<{
        label: string;
        items: Array<{ value: number; label: string }>;
    }>;
    /** 本地图表：周期固定 ✓ */
    local?: boolean;
    /** 本地图表的多图布局（传了就用它，不再用「固定单图」） */
    layoutItems?: MenuItem[];
    hasAlerts?: boolean;
    /** 当前页有 ≥2 个图表 → 「关闭图表」可用（用户要求 ✓） */
    canCloseChart?: boolean;
    onIndicatorPicker: () => void;
    /** 右键「搜索指标…」→ 弹出工具栏那个带搜索框的指标面板（用户 2026-12-09） */
    onSearchIndicators?: () => void;
    /** 工具栏「更多指标」= 指标和策略选择器（用户 2026-11-08 要求进右键 ✓） */
    onMoreIndicators?: () => void;
    /** 工具栏「模板」= 指标模板对话框 ✓ */
    onTemplates?: () => void;
    /** 编辑器「策略管理」= 所有图表已加载策略（含运行开关）✓ */
    onStrategyManage?: () => void;
    /** 布局「已保存的布局」下面：保存当前布局 ✓ */
    onSaveLayout?: () => void;
    /** 「资讯 / 财务…」= 打开标的资讯页（多布局带多标的导航 ✓） */
    onSymbolInfo?: () => void;
    onAddFavorite: (key: string) => void;
    /** 收藏策略 → 按文件路径加到图表（和编辑器「加到图表」同一条命令 ✓） */
    onAddStrategy?: (path: string, key?: string) => void;
    /** 右键「我的模板 → xxx」= 把模板应用到**当前图表**（鼠标最后点的格 ✓） */
    onApplyTemplate?: (key: string) => void;
    /** 右键「保存当前指标模板」= 和工具栏「保存当前指标为模板」一样 ✓ */
    onSaveTemplate?: () => void;
    onRemove: () => void;
    onCycle: (cycle: number) => void;
    onLayoutPreset: (cols: number, rows: number) => void;
    onLayoutApply: (key: string) => void;
    onToggleToolBox: () => void;
    onClearDrawings: () => void;
    onAlert: () => void;
    onClearAlerts: () => void;
    onScreenshot: () => void;
    /** 全局水印开关（设置页 / 右键双向同步 ✓） */
    watermarkOn?: boolean;
    onToggleWatermark?: () => void;
    /** 右键「全部K线」/「最新K线」（作用在鼠标最后点击的那格 ✓） */
    onFitAll?: () => void;
    onLastBars?: () => void;
    /** 关闭**鼠标最后点击的那一格**（布局里只剩一格时不会调用 ✓） */
    onCloseChart?: () => void;
    /** 「AI 分析行情」：前端组装上下文，App 打开 PI 悬浮窗发送 ✓ */
    onAiAnalyze?: (mode: ChartAiMode) => void;
    /** 当前布局的不同合约数（配对分析 ≥2 才启用） */
    aiContractCount?: number;
}

function favoriteLabel(row: Record<string, unknown>): string {
    const provider = String(row.provider || '').trim();
    const label = String(row.label || row.key || '');
    return provider ? `${provider}.${label}` : label;
}

export function showChartContextMenu(spec: ChartContextSpec,
                                     x: number, y: number): void {
    const favoriteItems: MenuItem[] = spec.favorites.length
        ? spec.favorites.map((row) => ({
            label: favoriteLabel(row),
            run: () => spec.onAddFavorite(String(row.key || '')),
        }))
        : [{ label: '（还没有收藏的指标）', disabled: true }];

    const strategyItems: MenuItem[] = spec.strategies.length
        ? spec.strategies.map((row) => ({
            label: favoriteLabel(row),
            disabled: !row.path || !spec.onAddStrategy,
            run: () => spec.onAddStrategy?.(String(row.path || ''),
                                            String(row.key || '')),
        }))
        : [{ label: '（还没有收藏的策略）', disabled: true }];

    // ★ 右键「我的模板」：和工具栏「模板 → 我的模板」同一个列表 ✓
    const templateItems: MenuItem[] = (spec.templates || []).length
        ? (spec.templates || []).map((row) => ({
            label: String(row.name || row.key || ''),
            run: () => spec.onApplyTemplate?.(
                String(row.key || row.name || '')),
        }))
        : [{ label: '（还没有保存过模板）', disabled: true }];

    const cycleItems: MenuItem[] = spec.local
        ? [{ label: '本地图表：周期由数据决定', disabled: true }]
        : spec.cycleGroups.map((group) => ({
            label: group.label,
            submenu: group.items.map((item) => ({
                label: `${item.label}${item.value === spec.cycle ? '  ✓' : ''}`,
                run: () => spec.onCycle(item.value),
            })),
        }));

    const layoutPresets: MenuItem[] = spec.layoutItems
        || (spec.local
            ? [{ label: '本地图表：固定单图', disabled: true }]
            : [
                { label: '单图', run: () => spec.onLayoutPreset(1, 1) },
                { label: '左右两图', run: () => spec.onLayoutPreset(2, 1) },
                { label: '四图', run: () => spec.onLayoutPreset(2, 2) },
            ]);
    const savedLayouts: MenuItem[] = spec.layouts.map((row) => ({
        label: `${row.name || row.key}${row.favorite ? '  ★' : ''}`,
        run: () => spec.onLayoutApply(String(row.key || '')),
    }));
    if (savedLayouts.length) {
        layoutPresets.push({
            label: '已保存的布局', separator: true, submenu: savedLayouts,
        });
    }
    const favoriteLayouts: MenuItem[] = spec.layouts
        .filter((row) => row.favorite)
        .map((row) => ({
            label: String(row.name || row.key || ''),
            run: () => spec.onLayoutApply(String(row.key || '')),
        }));

    const items: MenuItem[] = [
        { label: '指标', run: spec.onIndicatorPicker },
        // ★ 用户 2026-12-09：右键也要能直接搜指标（和工具栏「指标」那个
        //   带搜索框的面板是同一个 ✓）
        {
            label: '搜索指标…',
            disabled: !spec.onSearchIndicators,
            run: spec.onSearchIndicators,
        },
        // ★ 用户 2026-11-08：工具栏这两个入口也要能用右键进 ✓
        {
            label: '更多指标…',
            disabled: !spec.onMoreIndicators,
            run: spec.onMoreIndicators,
        },
        {
            label: '模板',
            disabled: !spec.onTemplates,
            run: spec.onTemplates,
        },
        { label: '收藏指标', submenu: favoriteItems },
        { label: '收藏策略', submenu: strategyItems },
        { label: '我的模板', submenu: templateItems },
        {
            label: '保存当前指标模板',
            disabled: !spec.onSaveTemplate,
            run: spec.onSaveTemplate,
        },
        { label: '删除指标策略', run: spec.onRemove },
        {
            label: '策略管理…',
            disabled: !spec.onStrategyManage,
            run: spec.onStrategyManage,
        },
        {
            label: '资讯 / 财务…（F10）',
            disabled: !spec.onSymbolInfo,
            run: spec.onSymbolInfo,
        },

        { label: '周期', separator: true, submenu: cycleItems },

        { label: '布局', separator: true, submenu: layoutPresets },
        {
            label: spec.canCloseChart ? '关闭图表' : '关闭图表（只有一格）',
            disabled: !spec.canCloseChart,
            run: spec.onCloseChart,
        },
        {
            label: '收藏布局',
            submenu: favoriteLayouts.length ? favoriteLayouts
                : [{ label: '（暂无收藏布局）', disabled: true }],
        },
        // ★ 「已保存的布局」下面紧跟「保存当前布局」（用户 2026-11-08 ✓）
        {
            label: '保存当前布局…',
            disabled: !spec.onSaveLayout,
            run: spec.onSaveLayout,
        },

        { label: '画线', separator: true, run: spec.onToggleToolBox },
        { label: '清除画线', run: spec.onClearDrawings },

        { label: '价格预警', separator: true, run: spec.onAlert },
        {
            label: '清除预警',
            disabled: !spec.hasAlerts,
            run: spec.onClearAlerts,
        },

        { label: '全部K线', separator: true, run: spec.onFitAll },
        { label: '最新K线（300 根）', run: spec.onLastBars },
        {
            label: `水印（${spec.watermarkOn === false ? '关' : '开'}）`,
            title: spec.watermarkOn === false
                ? '水印可开启' : '水印可关闭',
            separator: true,
            run: spec.onToggleWatermark,
        },
        { label: '截图', run: spec.onScreenshot },
    ];
    // ★ AI 分析行情：技术面四项 + 配对 + 基本面 + 建议 + 综合
    const aiTechnical: MenuItem[] = [
        { label: '当前周期技术面', run: () => spec.onAiAnalyze?.('technical') },
        { label: '多周期分析', run: () => spec.onAiAnalyze?.('multi_cycle') },
        { label: '多指标分析', run: () => spec.onAiAnalyze?.('indicators') },
        {
            label: '技术面综合分析  ★', separator: true,
            run: () => spec.onAiAnalyze?.('technical_all'),
        },
    ];
    const aiItems: MenuItem[] = [
        { label: '技术面分析', submenu: aiTechnical },
        {
            label: `配对交易分析（合约 ${Number(spec.aiContractCount || 0)} 个）`,
            disabled: Number(spec.aiContractCount || 0) < 2,
            run: () => spec.onAiAnalyze?.('pair'),
        },
    ];
    if (!spec.local) {
        aiItems.push({
            label: '基本面分析',
            run: () => spec.onAiAnalyze?.('fundamental'),
        });
    }
    aiItems.push(
        { label: '投资建议', separator: true,
          run: () => spec.onAiAnalyze?.('advice') },
        { label: '综合分析', run: () => spec.onAiAnalyze?.('comprehensive') },
    );
    items.push(
        { label: 'AI 分析行情', separator: true,
          disabled: !spec.onAiAnalyze, submenu: aiItems },
    );
    showMenu(x, y, items);
}
