/**
 * DeskApp — the top-level shell: tab strip + page stack + patch dispatcher.
 *
 * Python (or any backend) drives the UI by evaluating one JS statement:
 *
 *     window.__desk.applyPatch({type: 'rows', market: 'FUT', rows: [...]})
 *
 * and receives commands through the transport (`desk_~_{cmd,payload}`).
 */
import { ChartPage } from './chart-page';
import { HomePage, type HomeMarkets } from './home-page';
import { LocalChartPage } from './local-chart-page';
import { StrategyLabPage } from './strategy-lab-page';
import { TvPage } from './tv-page';
import { CommandPalette, type CommandItem } from './command-palette';
import { AlertLogPage, DataPage, OpsPage, ResearchPage, SchedulePage,
    WorkbenchPage } from './suite-pages';
import type { LabPage } from './lab-page';
import { loadLabBundle } from './lab-loader';
import { deskLogo } from './logo';
import { ICON_WECHAT } from './icons';
import { StrategyManager, type StrategyRow } from './layout-dialogs';
import { ensureDeskDialogStyle, LoginDialog,
    type LoginKind } from './login-dialog';
import { LogPage, type LogItem } from './log-page';
import {
    addToGroup, applyState as applyWatchState,
    favorites as watchFavorites, groupSymbols, isFavorite,
    setPersistHook, snapshot as watchSnapshot,
    toggleFavorite as toggleWatchFavorite, writableGroups,
} from './watch-store';
import { openIndicatorMenu, showPersonalManager } from './indicator-menu';
import { closeMenu, showMenu, showMenuBelow, type MenuItem } from './menu';
import { QuotePage } from './quote-page';
// 「设置」页（复刻 miniqt 设置界面 ✓）
import { SettingsPage, type SettingsValues } from './settings-page';
import { PiPage } from './pi-page';
import { InfoPage } from './info-page';
import { SymbolInfoPage } from './symbol-info';
import { PiFloat } from './pi-float';
import { buildChartAiPrompt, type ChartAiRequest } from './chart-ai';
import { AlertCenterPage, ReplayLabPage, WorkspacePage } from './workspace-pages';
import { SymbolPreview } from './symbol-preview';
import { detectTransport, MockTransport, type DeskBootstrap, type DeskTransport } from './transport';

export interface DeskAppOptions extends Omit<DeskBootstrap, 'transport'> {
    /** already-built transport (wins over auto-detection) */
    transport?: DeskTransport;
}

interface TabItem {
    id: string;
    label: string;
    /** 原始标签（`本地图表1`；策略名接在后面 ` · test` ✓） */
    baseLabel?: string;
    kind: 'home' | 'quote' | 'chart' | 'local' | 'strategy'
        | 'tv' | 'settings' | 'ai' | 'pi'
        | 'log' | 'web' | 'workspace' | 'replay-lab' | 'alerts'
        | 'workbench' | 'research' | 'datahub' | 'ops' | 'info'
        | 'lab' | 'symbol-info';
    symbol?: string;
}

/** 页面里「编辑器面板」的最小接口（图表页 / PI 独立界面共用 ✓） */
interface EditorPanelLike {
    /** 后端 LSP 就绪 / 重连 → 给已打开但没连上的编辑器补连 ✓ */
    refreshLsp?: (force?: boolean) => void;
    piOnPatch?: (patch: unknown) => void;
    piPingResult?: (patch: unknown) => void;
    setFontSize?: (px: number) => void;
    setFormatOnSave?: (on: boolean) => void;
    setFile?: (file: never) => void;
    markSaved?: (path: string) => void;
    /** ★ 「另存」后把临时页签换成真实路径 ✓ */
    adoptPath?: (from: string, to: string, text?: string) => void;
    /** ★ 「另存为」对话框的目录列表 ✓ */
    setSaveList?: (payload: unknown) => void;
    setFormatted?: (path: string, text: string, tool: string) => void;
    setCheck?: (path: string, result: never) => void;
    setExplorer?: (data: never) => void;
    setPersonalKind?: (kind: never) => void;
    setFormattedRange?: (path: string, text: string) => void;
    setDebugState?: (state: never) => void;
    setTerminalOutput?: (text: string) => void;
    setReplResult?: (output: string, error?: string) => void;
    remove?: (path: string) => void;
}

const HOME_TAB_ID = '__home';
const QUOTE_TAB_ID = '__quote';
/** 「设置」页签（顶栏可关闭 ✓） */
const SETTINGS_TAB_ID = '__settings';
/** 「运行日志」页签（从「＋ 新建 ▾」打开 ✓） */
const LOG_TAB_ID = '__log';
const WORKSPACE_TAB_ID = '__workspace';
/** PI 独立界面（对话 + 编辑代码；不需要图表 ✓） */
const PI_TAB_ID = 'pi:app';
/** 资讯中心（快讯 / 要闻 / 财经日历 ✓） */
const INFO_TAB_ID = 'info:app';
/** 标的资讯 / 资料页（多合约导航 ✓） */
const SYMBOL_INFO_TAB_ID = 'symbol-info:app';
const REPLAY_LAB_TAB_ID = '__replay_lab';
const ALERT_CENTER_TAB_ID = '__alerts';
/** 「指标和策略」页签 id ✓ */
const TV_TAB_ID = '__tv';
const WORKBENCH_TAB_ID = '__workbench';
const RESEARCH_TAB_ID = '__research';
/** 策略实验室（minibt.lab：因子 / 过拟合 / 流水线 / 台账 ✓） */
const LAB_TAB_ID = '__lab';
const DATAHUB_TAB_ID = '__datahub';
const OPS_TAB_ID = '__ops';
const SCHEDULE_TAB_ID = '__schedule';
const ALERT_LOG_TAB_ID = '__alertlog';
/** 日志环形缓冲（页面打开前的日志也保留，最多 800 条 ✓） */
const LOG_BUFFER = 800;

/** toast 上的按钮（导出的「打开文件 / 打开文件夹」✓） */
export interface ToastAction {
    label: string;
    cmd: string;
    payload?: Record<string, unknown>;
}

export interface ExportItem {
    path: string;
    name?: string;
    rows?: number;
    at?: string;
}
/** 同时打开的看盘 tab 上限（多了就提示，避免一堆图吃内存 ✓） */
export const MAX_CHART_TABS = 12;
/** 主题记忆（localStorage，浏览器壳刷新也保持 ✓） */
const THEME_KEY = 'minibt.desk.theme';

function escapeHtml(value: unknown): string {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch] as string));
}

export class DeskApp {
    public readonly root: HTMLDivElement;
    public readonly transport: DeskTransport;

    private readonly tabStrip: HTMLDivElement;
    private readonly stack: HTMLDivElement;
    private readonly status: HTMLSpanElement;
    private settingsButton: HTMLButtonElement | null = null;
    private addButton: HTMLButtonElement | null = null;
    private home: HomePage | null = null;

    /**
     * 上次记住的登录信息（每打开登录框都**同步**预填 ✓）
     *
     * 用户 2026-11-05：第二次打开登录框数据就没了 ✗
     * → 除了后端文件，前端也留一份：`openLogin()` 直接用它填，
     *   不必等后端 `login_info` 回来（慢一拍就显示空白）。
     */
    private loginCache: Record<string, Record<string, any>> = {};
    private markets: HomeMarkets = {
        futures: false, stocks: false, crypto: false, ctp: false,
        offline: true, no_service: true,
    };
    /** 首页是否可见（不可见时后端不刷新 home） */
    private homeActive = false;
    /** 是否已经根据 boot 的连接状态决定初始页 */
    private initialRouted = false;
    /** 上次会话（图表 tab）是否已经恢复（只恢复一次 ✓） */
    private sessionRestored = false;
    /** 报价页是否已经请求过（按需创建 / 拉数 ✓） */
    private quoteRequested = false;
    /** 报价页没打开时先攒着补丁，打开后回放 ✓ */
    private quoteQueue: Array<Record<string, any>> = [];
    /** 离线启动：本地图表拿到 local_data 后自动加载第一个 CSV ✓ */
    private pendingLocalAutoLoad = false;
    /** 策略回测 / 参数优化 Tab（独立于本地图表 ✓） */
    private readonly strategyPages = new Map<string, StrategyLabPage>();
    private readonly strategySources = new Map<string, string>();
    private strategySeq = 0;
    /** 上次同步给后端的本地图表页（避免每拍重复发 `local_cells`） */
    private localCellsSyncedId = '';
    /**
     * ★ **本地数据集名字集合**（后端 `local_data` 补丁带的全量清单）
     *
     * 用途：任何地方想"打开某个名字"时，只要它在本地数据集里 → 一律走
     * **本地图表**（`openLocalChart`），不再误开实时图表 ✗
     * （用户 2026-11-22：最近打开 / 自选表双击 `pp2609_60` 都跑去实时图表）
     */
    private localDataNames = new Set<string>();
    /** 「实时图表」正在等后端默认合约（未连接 → 空白图表 ✓） */
    private pendingRealtime = false;
    /** 「＋ → 实时图表」总是新开一页（同合约也开新的 ✓） */
    private pendingRealtimeNew = false;

    private readonly tabs = new Map<string, TabItem>();
    private readonly pages = new Map<string,
        HomePage | QuotePage | ChartPage | LocalChartPage | StrategyLabPage
        | SettingsPage | LogPage>();
    /** 「指标和策略」页：策略写死的合约（页签 id → 合约）✓ */
    private readonly tvPinned = new Map<string, string[]>();
    /** 设置页（一个实例，关掉就销毁 ✓） */
    private settingsPage: SettingsPage | null = null;
    /** AI 悬浮对话窗（v1.3.7-40 ✓） */
    private piFloat: PiFloat | null = null;
    /** 后端推来的偏好设置（设置页读它 ✓） */
    private settingsValues: SettingsValues = {};
    /** 行情名称缓存（水印「名称」/ 商品搜索显示用 ✓） */
    private readonly symbolNames = new Map<string, string>();

    /** UI 卡顿心跳（`requestAnimationFrame` 句柄）✓ */
    private stallTimer = 0;

    /**
     * 买卖盘总开关（落盘 `settings.ticket_visible_on` ✓）
     *
     * 用户 2026-11-04：**去掉每格行尾的 👁**，布局里所有格的买卖盘统一由
     * 工具栏「买卖盘」按钮控制（"不用搞那么复杂"）。
     */
    private ticketsOn = false;

    /** 统一账户目录（`account_kind` 补丁；首页 / 交易页共用 ✓） */
    private accountKind: Record<string, unknown> | null = null;

    /** 最近一次首页账户卡数据（`home_account` 补丁，合并用 ✓） */
    private homeAccount: Record<string, unknown> | null = null;

    /** 把账户目录转成首页账户卡能吃的形状（保留原来的 values / label） */
    private _accountKindAsHome(): Record<string, unknown> {
        const catalog = (this.accountKind || {}) as {
            items?: Array<{ key?: string; label?: string; available?: boolean;
                            kind?: string }>;
            active?: string;
        };
        const items = catalog.items || [];
        const active = String(catalog.active || 'kq');
        const current = items.find((item) => item.key === active) || {};
        const previous = (this.homeAccount || {}) as {
            choices?: Array<Record<string, unknown>>; key?: string;
        };
        // ★ 目录为空（还没登录 / 后端没推）时**保留上一次的选项**，
        //   否则首页「切账户」下拉框会变空（用户 2026-11-05 ✗）
        const choices = items.length
            ? items.map((item) => ({
                key: item.key, kind: item.kind, label: item.label,
                available: item.available,
            }))
            : (previous.choices || []);
        return {
            ...(this.homeAccount || {}),
            key: items.length ? active : String(previous.key || active),
            kind: current.kind || (this.homeAccount as never as {
                kind?: string })?.kind || 'futures',
            label: current.label || (this.homeAccount as never as {
                label?: string })?.label || '快期模拟',
            choices,
        };
    }
    /** 本地 LSP（jedi）地址；`null` = 还没起来 / 不可用 ✓ */
    private lspInfo: {
        url: string; root: string;
        /** 编辑器解析到的 `minibt` 目录（空 = 找不到，悬停不会有注释 ✓） */
        minibtPath?: string;
        /** 编辑器用的 sys.path 条数（诊断用 ✓） */
        sysPathCount?: number;
    } | null = null;
    private lspStatus = '';
    private lspError = '';
    /** 编辑器「帮助」对话框（同一时刻只留一个 ✓） */
    private helpDialog: HTMLDivElement | null = null;
    /** 「指标和策略」页（仿 TradingView，只针对 tv: 指标 ✓） */
    private tvPage: TvPage | null = null;
    /** 「一个文件里有多个策略」→ 选哪个加到图表 ✓ */
    private choiceDialog: HTMLDivElement | null = null;
    private alertDialog: HTMLDivElement | null = null;
    private strategyManager: StrategyManager | null = null;
    private version = '';
    private readonly buttons = new Map<string, HTMLButtonElement>();
    /** 页签上的文字节点（改策略后缀用 ✓） */
    private readonly tabLabels = new Map<string, HTMLElement>();

    private activeId = HOME_TAB_ID;
    /** 后端下发的状态栏文本（`{type:'status'}`），优先于 transport 名 ✓ */
    private serverStatus = '';
    /** ★ 收藏的指标 / 策略（后端 `favorites` 补丁 → 工具栏下拉 ✓） */
    private favorites: Array<Record<string, unknown>> = [];
    private strategyFavorites: Array<Record<string, unknown>> = [];
    private theme: 'light' | 'dark';
    /** pi（命令行）的版本（`pi --version`，来自 `pi_status` 补丁 ✓） */
    private _piVersion = '';
    private readonly logo: HTMLDivElement;
    private quotePage: QuotePage | null = null;
    private preview: SymbolPreview | null = null;
    /** 「指标」菜单最近一次的数据（后台刷新时缓存，点按钮时直接用 ✓） */
    private indicatorMenuItems: Array<Record<string, unknown>> = [];

    /** 「指标」菜单数据（供外部 SDK / 测试读 ✓，只读） */
    get indicatorItems(): Array<Record<string, unknown>> {
        return this.indicatorMenuItems;
    }

    /** 最近导出的文件（后端 `exports` 补丁 ✓） */
    private exportHistory: ExportItem[] = [];
    /** 个人指标（编辑器保存后推过来；下次打开菜单时合并 ✓） */
    private personalIndicators: Array<Record<string, unknown>> = [];
    /** 登录框（期货 / 股票；离线也能打开 ✓） */
    private login: LoginDialog | null = null;
    /** 独立「运行日志」页（`＋ 新建 ▾ → 运行日志` ✓） */
    private logPage: LogPage | null = null;
    private workspacePage: WorkspacePage | null = null;
    private replayLabPage: ReplayLabPage | null = null;
    private alertCenter: AlertCenterPage | null = null;
    private workbenchPage: WorkbenchPage | null = null;
    private researchPage: ResearchPage | null = null;
    private labPage: LabPage | null = null;
    /** 策略实验室懒加载中（避免重复下载 ✓） */
    private labLoading = false;
    /** 资讯中心（快讯 / 要闻 / 日历 ✓） */
    private infoPage: InfoPage | null = null;
    /** 上次请求日历的时间（避免反复请求 ✓） */
    private _calendarAskedAt = 0;
    /** 标的资讯页（合约 / 个股资料 + 多标的切换 ✓） */
    private symbolInfoPage: SymbolInfoPage | null = null;
    private datahubPage: DataPage | null = null;
    private opsPage: OpsPage | null = null;
    private schedulePage: SchedulePage | null = null;
    private alertLogPage: AlertLogPage | null = null;
    private palette: CommandPalette | null = null;
    /** 所有日志的环形缓冲（后开的日志页也能看到之前的 ✓） */
    private logBuffer: LogItem[] = [];
    constructor(options: DeskAppOptions = {}) {
        this.theme = options.theme || 'dark';
        this.transport = options.transport || detectTransport(options as DeskBootstrap);

        this.root = document.createElement('div');
        this.root.className = 'desk-root';

        // ---- tab strip -----------------------------------------------------
        const topbar = document.createElement('div');
        topbar.className = 'desk-topbar';
        this._blockNativeMenus();          // 顶栏 / 工具栏 / 报价 / 导航条禁原生右键 ✓
        // 顶栏 LOGO（深色 / 浅色两套 SVG，切主题时换 ✓）
        this.logo = document.createElement('div');
        this.logo.className = 'desk-logo';
        this.logo.title = 'MiniBT Desk';
        this.logo.innerHTML = deskLogo(this.theme);
        this.logo.addEventListener('click', () => this._goHome());
        this.tabStrip = document.createElement('div');
        this.tabStrip.className = 'desk-tabstrip';
        // ★ 页签多了要能滚：鼠标滚轮 → 横向滚动（Shift / 横向滚轮也支持 ✓）
        this.tabStrip.addEventListener('wheel', (event) => {
            const bar = this.tabStrip;
            const scrollable = bar.scrollWidth - bar.clientWidth > 1;
            if (!scrollable) return;
            const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX)
                ? event.deltaY : event.deltaX;
            if (!delta) return;
            event.preventDefault();
            bar.scrollLeft += delta;
        }, { passive: false });
        const add = document.createElement('button');
        add.className = 'desk-tab-add desk-tab-new';
        // ★ 只留图标（用户要求：去掉「新建」二字 ✓）
        add.innerHTML = '<span class="desk-tab-new-plus">+</span>'
            + '<span class="desk-tab-new-chev">▾</span>';
        add.title = ('新建页面（行情报价 / 本地图表 / 交易工作台 / '
                     + '策略研究 / 数据平台 / 平台运维）');
        add.addEventListener('click', () => this._showNewMenu(add));
        this.addButton = add;
        this.status = document.createElement('span');
        this.status.className = 'desk-muted desk-status';
        const themeButton = document.createElement('button');
        themeButton.className = 'desk-tab-add';
        themeButton.title = '切换主题（浅色 / 深色）';
        themeButton.textContent = '◐';
        themeButton.addEventListener('click', () => {
            this.toggleTheme();
        });
        // ---- 右侧：minibt 官网 / 设置（对应 miniqt 左侧导航最底下两项 ✓）
        const site = document.createElement('button');
        site.className = 'desk-tab-add desk-topbar-btn';
        site.title = '打开 minibt 官网（顶栏新 tab；可关闭 ✓）';
        site.textContent = '🌐';
        site.addEventListener('click', () => this.openWebPage(
            'https://www.minibt.cn'));
        const gear = document.createElement('button');
        gear.className = 'desk-tab-add desk-topbar-btn';
        gear.title = '设置（本地文件 / 个性化 / 关于 / 图表配置 / 图表颜色）';
        gear.textContent = '⚙';
        gear.addEventListener('click', () => this.openSettings());
        this.settingsButton = gear;
        // ★ 顶栏右侧「微信」按钮：鼠标悬停弹出交流群二维码 ✓
        const wechat = document.createElement('button');
        wechat.className = 'desk-tab-add desk-topbar-btn desk-wechat-btn';
        wechat.title = '微信交流群（鼠标悬停显示二维码）';
        // ★ 用户 2026-11-22：顶栏「微信」两个字改成**微信图标按钮** ✓
        wechat.innerHTML = ICON_WECHAT;
        const wechatPop = document.createElement('div');
        wechatPop.className = 'desk-wechat-pop';
        wechatPop.innerHTML = '<img alt="微信交流群二维码" '
            + 'src="https://minibt-img.oss-cn-shenzhen.aliyuncs.com/minibt-group.png">';
        document.body.appendChild(wechatPop);
        let wechatCloseTimer = 0;
        const showWechat = () => {
            window.clearTimeout(wechatCloseTimer);
            wechatPop.style.display = 'block';
        };
        const hideWechat = () => {
            wechatCloseTimer = window.setTimeout(() => {
                wechatPop.style.display = 'none';
            }, 150);
        };
        wechat.addEventListener('mouseenter', showWechat);
        wechat.addEventListener('mouseleave', hideWechat);
        wechatPop.addEventListener('mouseenter', showWechat);
        wechatPop.addEventListener('mouseleave', hideWechat);
        // ★ 顶栏全局搜索 / 运行日志（文档 13.3 / 13.13 的入口 ✓）
        const search = document.createElement('button');
        search.className = 'desk-tab-add desk-topbar-btn';
        search.title = '全局搜索（打开报价页并聚焦搜索框）';
        search.textContent = '🔍';
        search.addEventListener('click', () => {
            this.openQuote();
            window.setTimeout(() => this.quotePage?.focusSearch(), 0);
        });
        const logButton = document.createElement('button');
        logButton.className = 'desk-tab-add desk-topbar-btn';
        logButton.title = '打开运行日志';
        logButton.textContent = '🗒';
        logButton.addEventListener('click', () => this.openLog());
        const paletteButton = document.createElement('button');
        paletteButton.className = 'desk-tab-add desk-topbar-btn';
        paletteButton.title = '全局命令面板（Ctrl/⌘ + P）';
        paletteButton.textContent = '⌘';
        paletteButton.addEventListener('click', () => this.openPalette());
        topbar.append(this.logo, this.tabStrip, add, this.status,
                      search, paletteButton, logButton, site, gear,
                      wechat, themeButton);

        this.stack = document.createElement('div');
        this.stack.className = 'desk-stack';

        this.root.append(topbar, this.stack);
        // ★ 收藏 / 自选分组改动 → 落盘（重启还在 ✓）
        setPersistHook((state) => this.send('watch_set', state));
        this.send('watch_get', {});
        // ★ 初始主题的优先级（用户 2026-12-09：启动动画主题要跟初始界面一致）：
        //   ① `localStorage`（上次用过的）
        //   ② **启动动画已经判定出来的主题**（`desk.html` 的内联脚本会先读
        //      `window.__deskConfig.theme`（Qt 壳现在**首帧就有**）→ 再读
        //      localStorage → 都没有才深色）——以前这里直接 `this.theme`
        //      （Qt 壳的 config 还没到 → 'dark'）→ 把浅色盖成深色 ✗
        //   ③ 构造参数里的主题
        //   真正的权威值随后端 `boot` 补丁（`settings.app_theme`）再对齐 ✓
        const saved = this._readTheme();
        const splashTheme = this._splashTheme();
        this.applyTheme(saved || splashTheme || this.theme);

        this._installShortcuts();
        this._installLinkGuard();
        this._installWebNav();
        // ★ 最大化 / 还原窗口时显式让各页重新量尺寸（PI 页面在流式输出时
        //   单纯靠 CSS 布局偶尔不会立即重排，右侧 / 下方会留白 ✓）
        try {
            window.addEventListener('resize', () => {
                const run = () => this._resizeAllPages();
                const raf = (globalThis as unknown as {
                    requestAnimationFrame?: (cb: () => void) => number;
                }).requestAnimationFrame;
                if (typeof raf === 'function') raf(() => raf(run));
                else run();
                window.setTimeout(run, 120);
            });
        } catch { /* 测试 / 老内核 */ }
    }

    // ------------------------------------------------------------- lifecycle
    /**
     * 关掉 `desk.html` 里的启动动画（`#desk-splash` ✓）
     *
     * 启动顺序：窗口先画出遮罩 → desk.js 解析 / 建页面 / 等后端 `boot` 补丁
     * → 这里收尾（下一帧再关，保证首页已经画出来，不会闪一下白屏 ✓）。
     * 遮罩自己的脚本还有 8 秒 / 30 秒兜底：desk.js 出错或后端起不来也不会
     * 把窗口永久挡死 ✗
     */
    private _dismissSplash(): void {
        const finish = (globalThis as unknown as {
            __deskSplashDone?: (reason?: string) => void }).__deskSplashDone;
        if (typeof finish !== 'function') return;
        const raf = (globalThis as unknown as {
            requestAnimationFrame?: (cb: () => void) => number;
        }).requestAnimationFrame;
        const run = () => {
            try {
                finish('ready');
            } catch {
                /* 遮罩已经移除 → 忽略 */
            }
        };
        if (typeof raf === 'function') raf(() => raf(run));
        else run();
    }

    mount(parent: HTMLElement): void {
        parent.appendChild(this.root);
        this.activate(HOME_TAB_ID);
        this._setStatus();
    }

    /** Tell the backend we are ready (it answers with a `boot` patch). */
    /**
     * 界面卡顿自测：`requestAnimationFrame` 的间隔一旦变大，说明 **JS 主线程
     * 被卡住**（补丁太多 / 同步渲染 / WebSocket 堵塞）。超过 1.5s 就上报一次，
     * 后端写进运行日志 —— 用户报"界面卡死几分钟"时这是唯一能定位的线索 ✓
     */
    private _watchStall(): void {
        if (this.stallTimer) return;
        let last = performance.now();
        let reported = 0;
        const tick = () => {
            const now = performance.now();
            const span = now - last;
            last = now;
            if (span > 1500 && now - reported > 30000) {
                reported = now;
                this.send('ui_stall', {
                    ms: Math.round(span),
                    page: this.activeId,
                });
            }
            this.stallTimer = window.requestAnimationFrame(tick);
        };
        this.stallTimer = window.requestAnimationFrame(tick);
    }

    boot(): void {
        this._watchStall();
        this.send('ready', {
            transport: this.transport.kind,
            width: window.innerWidth,
            height: window.innerHeight,
        });
    }

    send(cmd: string, payload?: unknown): void {
        // ★ AI 相关命令自动带上当前配置（后端没存成功也能用 ✓）
        if (cmd.startsWith('ai_')) {
            const base = (payload && typeof payload === 'object')
                ? payload as Record<string, unknown> : {};
            if (!base.config) {
                payload = { ...base, config: this._aiOverride() };
            }
        }
        // ★ 纯前端动作（后端没有这个命令）→ 就地处理，别发出去 ✓
        // ★ 资讯 → 图表联动（纯前端动作：不发后端 ✓）
        if (cmd === 'news_focus') {
            const data = (payload || {}) as {
                symbol?: string; time?: number; label?: string;
            };
            const symbol = String(data.symbol || '');
            const seconds = Number(data.time) || 0;
            const label = String(data.label || '');
            if (!symbol) {
                // 综合 / 宏观类资讯：找不到标的 → 明确提示（以前静默失败 ✗）
                this.toast('warning',
                    '这条资讯没有对应标的（综合 / 宏观类），没法打开图表');
                return;
            }
            // ★ 必须**真的打开那一页**再跳时间（以前只对当前页 focusTime，
            //   当前页不是这个标的时看起来「什么都没发生」✗ 用户 2026-11-08）
            const id = this.openChart(symbol);
            const page = this.pages.get(id) as unknown as {
                focusTime?: (seconds: number, label?: string) => void;
            } | null;
            const jump = (tries: number) => {
                if (page && typeof page.focusTime === 'function'
                        && seconds > 0) {
                    page.focusTime(seconds, label);
                    return;
                }
                if (tries > 0) {
                    window.setTimeout(() => jump(tries - 1), 260);
                }
            };
            // 图表 K 线还没到 → 等一拍再跳（最多约 1.5 秒 ✓）
            jump(6);
            return;
        }
        if (cmd === 'open_symbol_info') {
            const data = (payload || {}) as { symbols?: string[];
                                             active?: string };
            this.openSymbolInfo(data.symbols || [], data.active || '');
            return;
        }
        this.transport.send({ cmd, payload });
    }

    /**
     * 延后发命令（开图时不和 K 线抢主线程 ✓）
     *
     * `[cmd, payload, delayMs]` —— 每条一个 `setTimeout`，默认错开 120ms；
     * 页面已经关掉就跳过（避免给已销毁的图表发补丁 ✗）。
     */
    private _deferCommands(rows: Array<[string, unknown, number]>): void {
        rows.forEach(([cmd, payload, delay], index) => {
            window.setTimeout(() => {
                this.send(cmd, payload);
            }, Math.max(0, Number(delay) || index * 120));
        });
    }

    /** 命令面板用：从当前图表取标的清单 ✓ */
    private _openSymbolInfoFromChart(): void {
        // ★ 用户 2026-11-25：本地图表用不到资讯 / 财务 → 只认实时图表 ✓
        const page = this._activeChartPage();
        if (!page) return;
        const symbols = ((page as unknown as { cellSymbols?: string[] })
            ?.cellSymbols || []).filter(Boolean);
        const active = (page as unknown as {
            symbolForCell?: (index: number) => string;
        })?.symbolForCell?.(0) || '';
        this.openSymbolInfo(symbols, active);
    }

    // ------------------------------------------------------------- home / lazy quote
    private _createHomePage(): void {
        const page = new HomePage({
            theme: this.theme,
            markets: this.markets,
            onCommand: (cmd, payload) => this.send(cmd, payload),
            onOpenQuote: () => this.openQuote(),
            onOpenLocal: (name) => this.openLocalChart(name || ''),
            onOpenChart: (symbol, name) => this.openChart(symbol, { name }),
            // 左键选中自选行 → 下面画 K 线（替代原来的折线 ✓）
            onPreviewBars: (symbol, cycle) => this.send('home_preview', {
                symbol, cycle,
            }),
            // 点「主力行情」某交易所 → 后端取该所主力合约 ✓
            onMainRows: (exchange) => this.send('home_main', { exchange }),
            onNew: () => {
                if (this.addButton) this._showNewMenu(this.addButton);
            },
            // 左下角「数据源」两行：点一下就打开对应登录框 ✓
            onLogin: (kind) => this.openLogin(kind as LoginKind),
            onToast: (level, text) => this.toast(level, text),
            defaultGroup: String(
                this.settingsValues.watch_default_group || 'recent'),
            onOpenWorkspace: () => this.openWorkspace(),
            onOpenReplayLab: () => this.openReplayLab(),
            onOpenAlerts: () => this.openAlertCenter(),
            // ★ PI 独立界面（对话 + 编辑代码；首页「预警中心」下面 ✓）
            onOpenPi: () => this.openPiWorkspace(),
            onOpenTv: () => this.openTvPage(),
            // ★ 首页事件日历右上角「资讯中心」：打开 / 切到资讯中心页 ✓
            onOpenInfo: () => this.openInfo(),
        });
        page.hide();
        this.home = page;
        this.pages.set(HOME_TAB_ID, page);
        this.stack.appendChild(page.element);
    }

    /**
     * 实时图表（看盘窗口）→ **空白图表** + 自动弹「商品搜索」（P208 ✓）
     *
     * 没有合约的看盘页：图表区提示"按空格搜索合约 / 点商品搜索"，
     * 选到合约后自动 `switch_symbol` 到该合约 ✓
     */
    openBlankChart(forceNew = true): string {
        // 天勤已连接 → 后端给「主力 + 上期所第一个合约」；
        // 未连接 / 没有合约 → 仍然打开空白图表 + 商品搜索。
        //
        // ★ 用户实测 2026-11-18：已经开着一个实时图表时，再点「＋ → 实时图表」
        //   什么都不发生 —— 因为 `openChart()` 按 `chart:<合约>` 去重、直接
        //   `activate()` 了旧页。现在**每次都新开一页**（`~2 / ~3 …`）✓
        if (this.pendingRealtime) return '';
        this.pendingRealtime = true;
        this.pendingRealtimeNew = forceNew;
        this.send('default_realtime', {});
        window.setTimeout(() => {
            if (!this.pendingRealtime) return;
            this.pendingRealtime = false;
            this._openBlankChartFallback(this.pendingRealtimeNew);
        }, 2500);
        return '';
    }

    private _openBlankChartFallback(forceNew = true): void {
        const placeholder = `blank:${Date.now()}`;
        const id = this.openChart(placeholder, {
            name: '实时图表', blank: true, label: '实时图表', forceNew,
        });
        const page = this.pages.get(id) as unknown as {
            openSymbolSearch?: () => void;
            setBlankHint?: (text: string) => void;
        } | null;
        window.setTimeout(() => {
            page?.setBlankHint?.('按 空格 搜索合约，或点「商品搜索」');
            page?.openSymbolSearch?.();
        }, 350);
    }

    /** 启动时恢复上次打开的图表（后端 `session` 补丁；只做一次 ✓） */
    private _restoreSession(patch: Record<string, any>): void {
        if (this.sessionRestored) return;
        const tabs = Array.isArray(patch.tabs)
            ? patch.tabs.slice(0, 12) : [];
        if (!tabs.length) return;
        this.sessionRestored = true;
        // 等 boot 的路由（首页 / 报价）跑完再建页，避免被覆盖 ✓
        window.setTimeout(() => {
            if (this.tabs.size > 1) return;      // 用户已经手动开过图 ✓
            for (const item of tabs) {
                const symbol = String(item?.symbol || '');
                if (!symbol) continue;
                try {
                    this.openChart(symbol, {
                        name: String(item?.name || ''),
                        cycle: Number(item?.cycle) || undefined,
                    });
                } catch { /* 单个失败不影响其它 ✓ */ }
            }
            if (tabs.length) {
                this.toast('info', `已恢复上次会话：${tabs.length} 个图表`);
            }
        }, 80);
    }

    private _showNewMenu(anchor: HTMLElement): void {
        const futuresOn = !!this.markets.futures;
        const stocksOn = !!this.markets.stocks;
        const cryptoOn = !!this.markets.crypto;
        const ctpOn = !!this.markets.ctp;
        const xtpOn = !!this.markets.xtp;
        showMenuBelow(anchor, [
            {
                // ★ 首页恢复可用（P105）：点它才打开，启动不再自动出现 ✓
                label: '首页',
                run: () => this.openHome(),
            },
            {
                // ★ 离线也能打开：只显示本地缓存的合约，连上行情才更新 ✓
                label: '行情报价',
                run: () => this.openQuote(),
            },
            {
                // ★ 实时图表（看盘窗口）：打开**空白图表**，再用商品搜索 /
                //   键盘精灵选合约（用户要求 ✓）
                label: '实时图表（看盘窗口）',
                separator: true,
                run: () => this.openBlankChart(),
            },
            {
                // ★ 「＋ → 本地图表」= 新建一个**副本**（本地图表1 / 2 / 3…）
                //   本地图表可多开 → 一个页面一个策略 ✓
                label: '本地图表（minibt 内置数据 / CSV）',
                run: () => this.newLocalChart(),
            },
            {
                // ★ 「指标和策略」：仿 TradingView 的指标库（tv: 组 ✓）
                label: '指标和策略（TradingView 指标库）',
                separator: true,
                run: () => this.openTvPage(),
            },
            {
                // ★ PI 助手：**独立界面**（对话 + 编辑代码，不用先开图表 ✓）
                label: 'PI 助手（对话 / 编辑代码）',
                separator: true,
                run: () => this.openPiWorkspace(),
            },
            {
                // ★ AI 悬浮窗：随时在右下角问一句（`F1` ✓）
                label: 'AI 悬浮窗（对话 / 快捷键 F1）',
                run: () => this.openPiFloat(),
            },
            {
                // ★ 资讯中心：快讯 / 要闻 / 财经日历（AkShare 可选依赖 ✓）
                label: '资讯中心（快讯 / 要闻 / 财经日历）',
                run: () => this.openInfo(),
            },
            {
                // ★ 策略实验室：因子评估 / 过拟合检验 / 参数扫描 / 流水线 ✓
                label: '策略实验室（因子 / 过拟合 / 参数扫描）',
                run: () => this.openLab(),
            },
            {
                // ★ 独立日志页：不打开图表也能看日志（用户要求 ✓）
                label: '运行日志',
                run: () => this.openLog(),
            },
            /* 四个扩展入口暂时关闭（用户 2026-11-11：使用频率低 + 功能未完善 ✓）
               定时任务页仍然开放（它是独立页，见下一条）✓
            {
                label: '交易工作台（订单票 / 风控 / 审计）',
                separator: true,
                run: () => this.openWorkbench(),
            },
            {
                label: '策略研究（walk-forward / 实验库）',
                run: () => this.openResearch(),
            },
            {
                label: '本地数据平台（质检 / 换月 / SQL）',
                run: () => this.openDataHub(),
            },
            {
                label: '平台 / 运维（Token / 告警 / 版本）',
                run: () => this.openOps(),
            },
            */
            {
                label: '定时任务（工具 / AI / 内置）',
                separator: true,
                run: () => this.openSchedule(),
            },
            {
                label: '告警中心（历史告警 / 搜索）',
                run: () => this.openAlertLog(),
            },
            {
                label: futuresOn ? '切换 / 重新登录期货账户…'
                    : '登录期货账户（天勤）…',
                separator: true,
                // ⚠ 首页暂停用 → 登录不再打开首页（只弹登录框 ✓）
                run: () => this.openLogin('futures'),
            },
            {
                label: stocksOn ? '股票已连接（重新连接…）'
                    : '连接股票（富途 OpenD）…',
                run: () => this.openLogin('stocks'),
            },
            {
                label: cryptoOn ? '加密行情已连接（重新连接…）'
                    : '连接加密行情（币安 · 只读）…',
                run: () => this.openLogin('crypto'),
            },
            {
                label: ctpOn ? '期货柜台已连接（重新连接…）'
                    : '连接期货柜台（CTP · 只读行情）…',
                run: () => this.openLogin('ctp'),
            },
            {
                label: xtpOn ? 'XTP 交易已连接（重新连接…）'
                    : '连接股票柜台（XTP · 交易）…',
                run: () => this.openLogin('xtp'),
            },
            {
                // 本地模拟账户（离线也能设置初始资金 / 手续费）
                label: '本地模拟账户…',
                run: () => this.openSettings('sim'),
            },
        ]);
    }

    /** 打开登录框（离线状态下的接入口 ✓） */
    openLogin(kind: LoginKind = 'futures',
              saved: Record<string, any> | null = null): LoginDialog {
        if (!this.login) {
            this.login = new LoginDialog({
                theme: this.theme,
                onSubmit: (target, values) => {
                    if (target === 'futures' && this.markets.futures) {
                        // ★ 换账户会断开旧连接 → 二次确认（用户 2026-11-05 要求 ✓）
                        const ok = window.confirm(
                            '将断开当前账户并重新订阅，确认？'
                            + '\n\n同一组账户不会重连；换账户后图表会自动补齐数据');
                        if (!ok) return;
                        (values as Record<string, unknown>).switch = true;
                    }
                    this.send(target === 'stocks'
                        ? 'connect_stocks'
                        : (target === 'crypto' ? 'connect_crypto'
                            : (target === 'ctp' ? 'connect_ctp'
                                : (target === 'xtp' ? 'connect_xtp'
                                    : 'connect_futures'))), values);
                },
                onTest: (values) => this.send(
                    values.kind === 'crypto' ? 'test_crypto'
                        : (values.kind === 'ctp' ? 'test_ctp'
                            : (values.kind === 'xtp' ? 'test_xtp'
                                : 'test_futu')), values),
                // ★ 股票「帮助」在弹窗里点「打开下载页面」才开外链（复刻 miniqt ✓）
                onOpenUrl: (url) => this.send('open_url', { url }),
                onHelp: (which) => {
                    const urls: Record<string, string> = {
                        futu: 'https://openapi.futunn.com/futu-api-doc/quick/'
                            + 'opend-base.html',
                        real: 'https://www.minibt.cn',
                        tqsdk: 'https://www.shinnytech.com/tqsdk',
                    };
                    this.send('open_url', { url: urls[which] || urls.futu });
                },
                onCommand: (target) => this.send('login_info', { kind: target }),
                // ★ 字段一变就落盘（不依赖点「登录」✓ 用户 2026-11-05）
                onDirty: (kind, values) => {
                    this.loginCache[kind] = { ...values };
                    this.send('login_save', { kind, values });
                },
            });
        }
        this.login.setTheme(this.theme);
        // ★ 先用**前端缓存**同步预填（点开就有数据，不等后端 ✓）
        const cached = saved || this.loginCache[kind] || null;
        this.login.open(kind, cached);
        this.send('login_info', { kind });        // 后端再校正一次 ✓
        return this.login;
    }

    /** 对所有已打开的本地图表页的编辑器跑一个回调 ✓ */
    /** 每个页面里的编辑器都刷一遍（策略按钮 / 大纲 等 ✓） */
    private _refreshEditors(): void {
        const list: Array<{ refreshStrategyButtons?: () => void }> = [];
        for (const page of this.pages.values()) {
            const panel = (page as unknown as {
                editorPanel?: { refreshStrategyButtons?: () => void } })
                .editorPanel;
            if (panel) list.push(panel);
        }
        for (const panel of list) panel.refreshStrategyButtons?.();
    }

    private _forEditors(run: (page: ChartPage | LocalChartPage) => void): void {
        // ★ 实时图表（ChartPage）也有编辑器面板：以前只遍历 LocalChartPage →
        //   看盘窗口的「策略实盘 / 停止实盘」按钮永远收不到状态，
        //   停止按钮一直禁用（用户实测 ✗）
        for (const page of this.pages.values()) {
            if (!(page instanceof ChartPage)
                && !(page instanceof LocalChartPage)) continue;
            const editor = page.editorPanel;
            if (editor) run(page);
        }
    }

    /**
     * 禁用指定区域的**原生右键菜单**（2026-11-02 用户要求 ✓）
     *
     * 覆盖：主界面顶栏、看盘 / 本地图表工具栏、左侧画线导航条、右侧二级报价；
     * 图表 iframe 内部由驱动自己 `preventDefault` 后回调 `chartMenu`（我们自己的
     * 菜单）✓；编辑器 / 输入框 / 下拉**保留**原生菜单（复制、粘贴要用 ✓）。
     */
    private _blockNativeMenus(): void {
        if ((this as unknown as { _menusBlocked?: boolean })._menusBlocked) return;
        (this as unknown as { _menusBlocked?: boolean })._menusBlocked = true;
        const blocked = [
            '.desk-topbar',
            '.desk-chart-toolbar',
            '.desk-toolbar',
            '.desk-draw-rail',
            '.desk-book',
            '.desk-strategy-lab',
            '.desk-quote-head',
            '.desk-tv',            // 指标和策略页（卡片自己有右键菜单 ✓）
            // ★ 「指标、衡量标准和策略」选择器（pylightcharts IndicatorPicker）
            //   —— 用户 2026-11-08：这里的**原始右键菜单**要禁用 ✓
            //   （搜索框/输入框走下面的 allow，粘贴仍然可用 ✓）
            '.pylc-ip-mask',
            '.pylc-ip',
            // 其它 pylightcharts 浮层（模板选择器 / 提醒对话框…）同样禁用
            '.pylc-tp-mask',        // 模板选择器
            '.pylc-al-mask',        // 预警对话框
            '.pylc-ss-mask',        // 合约搜索
            '.pylc-menu',
            '.desk-menu',          // 工具栏下拉菜单（指标 / 模板 / 🗑 …）
        ].join(', ');
        const allow = [
            'input', 'textarea', 'select', '[contenteditable="true"]',
            '.cm-editor', '.desk-editor-body', '.desk-editor-panel',
        ].join(', ');
        document.addEventListener('contextmenu', (event) => {
            const target = event.target as HTMLElement | null;
            if (!target || typeof target.closest !== 'function') return;
            if (target.closest(allow)) return;      // 输入 / 可编辑区 → 原生菜单 ✓
            if (target.closest(blocked)) event.preventDefault();
        });
    }

    /** 编辑器「帮助」：复刻 MiniQT 的 Pi Agent Web 环境配置指引 ✓ */
    private _showEditorHelp(text: string): void {
        if (!text) return;
        ensureDeskDialogStyle();      // 没登录过也要有弹窗样式 ✓
        if (this.helpDialog) this.helpDialog.remove();
        const mask = document.createElement('div');
        mask.className = 'desk-help-mask';
        const box = document.createElement('div');
        box.className = 'desk-help-box desk-help-wide';
        const head = document.createElement('div');
        head.className = 'desk-help-head';
        head.innerHTML = '<span>帮助</span>';
        const close = document.createElement('button');
        close.className = 'desk-help-close';
        close.textContent = '✕';
        close.title = '关闭';
        head.appendChild(close);
        const body = document.createElement('div');
        body.className = 'desk-help-body';
        const pre = document.createElement('pre');
        pre.className = 'desk-help-pre';
        pre.textContent = text;
        body.appendChild(pre);
        const foot = document.createElement('div');
        foot.className = 'desk-help-foot';
        const ok = document.createElement('button');
        ok.className = 'desk-help-btn primary';
        ok.textContent = '确定';
        foot.appendChild(ok);
        box.append(head, body, foot);
        mask.appendChild(box);
        const dismiss = () => {
            mask.remove();
            this.helpDialog = null;
        };
        close.addEventListener('click', dismiss);
        ok.addEventListener('click', dismiss);
        mask.addEventListener('mousedown', (event) => {
            if (event.target === mask) dismiss();
        });
        document.body.appendChild(mask);
        this.helpDialog = mask;
    }

    /**
     * 「文件里有多个策略」→ 让用户选一个再加到图表 ✓
     *
     * 点某个策略 → 把同一个 `editor_add_indicator` 请求补上 `strategy: 类名`
     * 重发一次（后端 `_pick_strategy_class` 按名字取 ✓）；点「取消」什么都不做。
     */
    showStrategyChoice(info: Record<string, any>): void {
        ensureDeskDialogStyle();      // 弹窗样式和「帮助」共用 ✓
        if (this.choiceDialog) this.choiceDialog.remove();
        const items = (Array.isArray(info.strategies) ? info.strategies
            : []) as Array<{ name?: string; doc?: string }>;
        const mask = document.createElement('div');
        mask.className = 'desk-help-mask';
        const box = document.createElement('div');
        box.className = 'desk-help-box desk-choice-box';
        const head = document.createElement('div');
        head.className = 'desk-help-head';
        head.innerHTML = '<span>选择策略</span>';
        const close = document.createElement('button');
        close.className = 'desk-help-close';
        close.textContent = '✕';
        close.title = '关闭';
        head.appendChild(close);
        const body = document.createElement('div');
        body.className = 'desk-help-body desk-choice-body';
        const tip = document.createElement('div');
        tip.className = 'desk-choice-tip';
        const file = String(info.path || '').replace(/^.*[\/]/, '');
        tip.textContent = `${file} 里有 ${items.length} 个策略，`
            + '选一个加到图表：';
        body.appendChild(tip);
        const dismiss = (): void => {
            mask.remove();
            this.choiceDialog = null;
        };
        for (const item of items) {
            const name = String(item.name || '');
            if (!name) continue;
            const row = document.createElement('button');
            row.className = 'desk-choice-item';
            const title = document.createElement('b');
            title.textContent = name;
            row.appendChild(title);
            const doc = String(item.doc || '');
            if (doc) {
                const desc = document.createElement('span');
                desc.textContent = doc;
                row.appendChild(desc);
            }
            row.addEventListener('click', () => {
                dismiss();
                this.send('editor_add_indicator', {
                    path: String(info.path || ''),
                    local: !!info.local,
                    symbol: String(info.symbol || ''),
                    cell: Number(info.cell) || 0,
                    page: String(info.page || ''),
                    strategy: name,
                });
            });
            body.appendChild(row);
        }
        const foot = document.createElement('div');
        foot.className = 'desk-help-foot';
        const cancel = document.createElement('button');
        cancel.className = 'desk-help-btn';
        cancel.textContent = '取消';
        cancel.addEventListener('click', dismiss);
        foot.appendChild(cancel);
        box.append(head, body, foot);
        mask.appendChild(box);
        close.addEventListener('click', dismiss);
        mask.addEventListener('mousedown', (event) => {
            if (event.target === mask) dismiss();
        });
        document.body.appendChild(mask);
        this.choiceDialog = mask;
    }

    /** 模态提醒弹窗（体检没通过 / 加到图表失败 ✓） */
    showAlert(info: { title?: string; message?: string; detail?: string;
                      level?: string }): void {
        ensureDeskDialogStyle();      // 同上 ✓
        const level = String(info.level || 'warning');
        if (this.alertDialog) this.alertDialog.remove();
        const mask = document.createElement('div');
        mask.className = 'desk-help-mask';
        const box = document.createElement('div');
        box.className = 'desk-help-box desk-alert-box';
        const head = document.createElement('div');
        head.className = 'desk-help-head';
        head.innerHTML = `<span>${
            level === 'error' ? '错误' : (level === 'info' ? '提示' : '提醒')
        }</span>`;
        const close = document.createElement('button');
        close.className = 'desk-help-close';
        close.textContent = '✕';
        close.title = '关闭';
        head.appendChild(close);
        const body = document.createElement('div');
        body.className = 'desk-help-body desk-alert-body';
        const title = document.createElement('div');
        title.className = `desk-alert-title is-${level}`;
        title.textContent = String(info.title || '提示');
        const message = document.createElement('div');
        message.className = 'desk-alert-message';
        message.textContent = String(info.message || '');
        body.append(title, message);
        const detail = String(info.detail || '');
        if (detail) {
            const tag = document.createElement('div');
            tag.className = 'desk-alert-detail';
            tag.textContent = detail;
            body.appendChild(tag);
        }
        const foot = document.createElement('div');
        foot.className = 'desk-help-foot';
        const ok = document.createElement('button');
        ok.className = 'desk-help-btn primary';
        ok.textContent = '知道了';
        foot.appendChild(ok);
        box.append(head, body, foot);
        mask.appendChild(box);
        const dismiss = (): void => {
            mask.remove();
            this.alertDialog = null;
        };
        close.addEventListener('click', dismiss);
        ok.addEventListener('click', dismiss);
        mask.addEventListener('mousedown', (event) => {
            if (event.target === mask) dismiss();
        });
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') dismiss();
        }, { once: true });
        document.body.appendChild(mask);
        this.alertDialog = mask;
        ok.focus();
    }

    /** 策略管理（看盘窗口「指标 → 策略管理…」✓ 界面复用「布局管理」） */
    showStrategyManage(patch: Record<string, any>): void {
        if (!this.strategyManager) {
            const manager = new StrategyManager();
            manager.onToggleCallback = (row, key, value) => {
                // ★ 策略实盘那一行：用 `file` 定位（symbol 只是显示名 ✓）
                this.send('strategy_manage_update', {
                    action: 'toggle', symbol: row.symbol,
                    cell: row.cell || 0, key, value,
                    live: !!row.live, file: row.file || row.path || '',
                });
            };
            manager.onDeleteCallback = (row) => {
                this.send('strategy_manage_update', {
                    action: 'delete', symbol: row.symbol,
                    // ★ 本地图表行带 `key`（页签 id / CSV 名）→ 后端按它删 ✓
                    key: (row as unknown as { key?: string }).key || '',
                    cell: row.cell || 0, local: !!row.local,
                    live: !!row.live, file: row.file || row.path || '',
                });
            };
            document.body.appendChild(manager.element);
            this.strategyManager = manager;
        }
        this.strategyManager.open((patch.rows || []) as StrategyRow[]);
    }

    private _goHome(): void {
        this.openHome();
    }

    /** 收起首页（离线启动时默认不显示，用户点「首页」再打开 ✓） */
    private _dropHome(): void {
        if (!this.tabs.has(HOME_TAB_ID)) return;
        this.pages.delete(HOME_TAB_ID);
        this.tabs.delete(HOME_TAB_ID);
        this.buttons.get(HOME_TAB_ID)?.remove();
        this.buttons.delete(HOME_TAB_ID);
        this.home?.element.remove();
        this.home = null;
        this.homeActive = false;
    }

/** 启动时是否自动打开首页（`boot.home`；**只有命令行带账号**才为真 ✓） */
    private autoHome = false;

    /** 打开（必要时重建）首页 ✓ */
    openHome(): void {
        if (!this.tabs.has(HOME_TAB_ID)) {
            this._createHomePage();
            this._addTab({ id: HOME_TAB_ID, label: '首页', kind: 'home' });
            // ★ 首页永远排在**顶栏第一位**（后打开也插到最左 ✓）
            const button = this.buttons.get(HOME_TAB_ID);
            if (button) this.tabStrip.prepend(button);
        }
        this.home?.setMarkets(this.markets);
        this.activate(HOME_TAB_ID);
        this.send('home', { active: true });
        // ★ 事件日历的刷新统一放在 `activate()` 里（打开 / 切回首页各一次 ✓）
    }

    private _routeInitial(): void {
        if (this.initialRouted) return;
        this.initialRouted = true;
        // ★ 首页只在「命令行带账号登录」时自动出现（用户要求 ✓）
        if (this.autoHome) {
            this.openHome();
            return;
        }
        this.home?.setMarkets(this.markets);
        if (this.markets.futures || this.markets.stocks) {
            this.openQuote();
            return;
        }
        this._dropHome();
        this.pendingLocalAutoLoad = true;
        this.openLocalChart();
    }

    /** 打开行情报价（按需创建 + 拉数；首页启动时不请求全市场 ✓） */
    openQuote(): void {
        const first = !this.quoteRequested;
        this.quoteRequested = true;
        this._ensureQuoteTab();
        this.activate(QUOTE_TAB_ID);
        // ★ 关闭后重新打开 / 全局搜索进入：chips 也要重发（否则类型 /
        //   交易所按钮全空 ✗）
        this.send('quote_chips', {});
        if (!first) return;
        const queued = this.quoteQueue;
        this.quoteQueue = [];
        for (const patch of queued) this.applyPatch(patch);
        this.send('reload_contracts', {});
    }

    private _ensureQuoteTab(): void {
        if (this.tabs.has(QUOTE_TAB_ID)) return;
        this._createQuotePage();
        this._addTab({
            id: QUOTE_TAB_ID,
            label: '行情报价',
            kind: 'quote',
        });
    }

    /** 报价页还没打开：先攒补丁（只留 screen 状态，rows 打开后会重拉）✓ */
    private _queueQuote(patch: Record<string, any>): void {
        if (this.quoteQueue.length >= 120) return;
        this.quoteQueue.push(patch);
    }

    // ------------------------------------------------------------- tabs
    /** 页签标签后缀 = 当前页面的策略名（`本地图表1 · test` ✓） */
    private _syncTabStrategy(id: string, name: string): void {
        const tab = this.tabs.get(id);
        if (!tab) return;
        const base = tab.baseLabel || tab.label.split(' · ')[0];
        const next = name ? `${base} · ${name}` : base;
        if (next === tab.label) return;
        tab.label = next;
        tab.baseLabel = base;
        const label = this.tabLabels.get(id);
        if (label) label.textContent = next;
    }

    /** 图表页变成前台时补一次「标的专属事件」（页面早开、数据后到 ✓） */
    private _ensureCalendarForPage(id: string): void {
        const page = this.pages.get(id);
        if (!(page instanceof ChartPage) && !(page instanceof LocalChartPage)) {
            return;
        }
        const target = page as unknown as {
            calendarMarkerCount?: number;
            refreshSymbolEvents?: () => void;
        };
        if (Number(target.calendarMarkerCount || 0) > 0) return;
        const now = Date.now();
        if (now - this._calendarAskedAt < 60000) return;
        this._calendarAskedAt = now;
        target.refreshSymbolEvents?.();
    }

    private _addTab(tab: TabItem): void {
        tab.baseLabel = tab.baseLabel || tab.label;
        this.tabs.set(tab.id, tab);
        const button = document.createElement('button');
        button.className = 'desk-tab';
        button.dataset.id = tab.id;
        const label = document.createElement('span');
        label.textContent = tab.label;
        button.appendChild(label);
        if (tab.kind !== 'home') {
            const close = document.createElement('span');
            close.className = 'desk-tab-close';
            close.textContent = '×';
            close.addEventListener('click', (event) => {
                event.stopPropagation();
                this.closeTab(tab.id);
            });
            button.appendChild(close);
        }
        button.addEventListener('click', () => this.activate(tab.id));
        // ★ 页签右键菜单：关闭 / 关闭其它 / 复制 / **查看原始码（只读）** ✓
        button.addEventListener('contextmenu', (event) => {
            event.preventDefault();
            this._showTabMenu(tab.id, button);
        });
        this.tabStrip.appendChild(button);
        this._scrollTabIntoView(button);
        this.buttons.set(tab.id, button);
        this.tabLabels.set(tab.id, label);
        this.workspacePage?.refresh();          // 图表工作台列表跟着刷新 ✓
    }

    /** 页签标签上的 ★（收藏状态；只有指标 / 策略图表页会用到 ✓） */
    private _setTabStar(id: string, on: boolean): void {
        const label = this.tabLabels.get(id);
        const tab = this.tabs.get(id);
        if (!label || !tab) return;
        const base = (tab.baseLabel || tab.label).replace(/\s*★$/, '');
        tab.baseLabel = base;
        tab.label = on ? `${base} ★` : base;
        label.textContent = tab.label;
    }

    /** 把某个页签横向滚进可见区（新开 / 切换时用 ✓） */
    private _scrollTabIntoView(button?: HTMLElement | null): void {
        const bar = this.tabStrip;
        const target = button || this.buttons.get(this.activeId);
        if (!target) return;
        const barRect = bar.getBoundingClientRect();
        const tabRect = target.getBoundingClientRect();
        if (!barRect.width) return;
        if (tabRect.left < barRect.left) {
            bar.scrollLeft -= barRect.left - tabRect.left + 8;
        } else if (tabRect.right > barRect.right) {
            bar.scrollLeft += tabRect.right - barRect.right + 8;
        }
    }

    /** 页签右键菜单（「指标和策略」的图表页多一项「查看原始码」✓） */
    private _showTabMenu(id: string, anchor: HTMLElement): void {
        const tab = this.tabs.get(id);
        if (!tab) return;
        const items: Array<{
            label: string; run: () => void; separator?: boolean;
        }> = [];
        // 指标图表页（`tv:xxx#nnn`）→ 只读原始码 ✓
        if (id.startsWith('tv:')) {
            // ★ 页签 id 里的是 **slug**（用户文件的绝对路径被洗成 `C__..._py`）
            //   → 拿它查源码 / 加到图表都找不到（`tutorials/strategies` 打开
            //   原始码是空的 ✗ 用户实测）。这里读页面里保存的**原始 key** ✓
            const openPage = this.pages.get(id) as unknown as {
                options?: { tvKey?: string } };
            const key = String(openPage?.options?.tvKey
                || `tv:${id.replace(/^tv:/, '').split('#')[0]}`);
            items.push({
                label: '查看原始码（只读）',
                run: () => this.send('tv_source', { page: id, key }),
            });
            items.push({
                label: '在图表上使用（当前图表）',
                separator: true,
                run: () => this._tvApplyToChart(key),
            });
        }
        items.push({
            label: '关闭页签', separator: id.startsWith('tv:'),
            run: () => this.closeTab(id),
        });
        items.push({
            label: '关闭其它页签',
            run: () => {
                for (const other of [...this.tabs.keys()]) {
                    if (other !== id && other !== HOME_TAB_ID) {
                        this.closeTab(other);
                    }
                }
            },
        });
        showMenuBelow(anchor, items as never);
    }

    /** 打开「运行日志」页（独立 tab；历史日志一起带过来 ✓） */
    openLog(): LogPage {
        const id = LOG_TAB_ID;
        if (!this.logPage) {
            const page = new LogPage({
                theme: this.theme,
                items: this.logBuffer.slice(),
            });
            this.logPage = page;
            this.pages.set(id, page);
            this._addTab({ id, label: '运行日志', kind: 'log' });
            this.stack.appendChild(page.element);
        }
        this.logPage.setTheme(this.theme);
        this.activate(id);
        return this.logPage;
    }

    /** 图表工作台：当前打开的图表列表 + 新建入口 ✓ */
    openWorkspace(): WorkspacePage {
        if (!this.tabs.has(WORKSPACE_TAB_ID)) {
            const page = new WorkspacePage({
                theme: this.theme,
                getTabs: () => [...this.tabs.values()].map((tab) => ({
                    id: tab.id, label: tab.label, kind: tab.kind,
                })),
                onActivate: (id) => this.activate(id),
                onNewQuote: () => this.openQuote(),
                onNewLocal: () => this.newLocalChart(),
            });
            this.workspacePage = page;
            this.pages.set(WORKSPACE_TAB_ID, page as never);
            this.stack.appendChild(page.element);
            this._addTab({ id: WORKSPACE_TAB_ID, label: '图表工作台',
                           kind: 'workspace' });
        }
        this.activate(WORKSPACE_TAB_ID);
        return this.workspacePage as WorkspacePage;
    }

    /** 回放实验室：选一个本地图表页打开 / 直接进入回放 ✓ */
    openReplayLab(): ReplayLabPage {
        if (!this.tabs.has(REPLAY_LAB_TAB_ID)) {
            const page = new ReplayLabPage({
                theme: this.theme,
                // ★ 本地图表可多开 → 按钮弹菜单列出「本地图表1 / 2 / 3…」
                getLocals: () => [...this.tabs.values()]
                    .filter((tab) => tab.kind === 'local')
                    .map((tab) => ({ id: tab.id, label: tab.label,
                                     kind: tab.kind })),
                onOpenLocal: (id) => this.activate(id),
                onStartReplay: (id) => this._startReplayOf(id),
                // 一个本地图表都没建过 → 新建一个并转过去 ✓
                onNewLocal: () => { this.newLocalChart(); },
            });
            this.replayLabPage = page;
            this.pages.set(REPLAY_LAB_TAB_ID, page as never);
            this.stack.appendChild(page.element);
            this._addTab({ id: REPLAY_LAB_TAB_ID, label: '回放实验室',
                           kind: 'replay-lab' });
        }
        this.activate(REPLAY_LAB_TAB_ID);
        return this.replayLabPage as ReplayLabPage;
    }

    /** 打开指定的本地图表页并进入回放 ✓ */
    private _startReplayOf(id: string): void {
        const page = this.pages.get(id);
        if (!(page instanceof LocalChartPage)) return;
        this.activate(id);
        window.setTimeout(() => {
            (page as unknown as { toggleReplay?: () => void })
                ?.toggleReplay?.();
        }, 450);
    }

    /** 预警中心：全局预警列表 / 删除 / 清空 ✓ */
    /**
     * 「指标和策略」页（仿 TradingView 的 Indicators & Strategies ✓）
     *
     * 入口：首页左侧「工作区」、顶栏「＋」菜单、命令面板 ✓
     */
    /**
     * 打开 PI 助手：**没有独立页面** —— 打开当前图表页的编辑器，
     * 并切到左栏「PI 会话」（用户 2026-11-08 要求 ✓）
     */
    /** 所有带编辑器面板的页面（图表 / 本地图表 / **PI 独立界面** ✓） */
    private _editorPanels(): EditorPanelLike[] {
        const rows: EditorPanelLike[] = [];
        for (const page of this.pages.values()) {
            const panel = (page as { editorPanel?: unknown }).editorPanel;
            if (panel) rows.push(panel as EditorPanelLike);
        }
        return rows;
    }

    /**
     * AI 悬浮窗：**先出现 PI 小球**（双击小球才开对话窗口 ✓ 用户 2026-11-08）
     *
     * 小球可以拖到界面任意位置（不再吸附边界）；关掉对话窗口又会变回小球。
     */
    openPiFloat(): PiFloat {
        if (!this.piFloat) {
            this.piFloat = new PiFloat({
                theme: this.theme,
                // ★ 用户自选的小球背景色（设置 → 个性化 → PI 操控 desk ✓）
                ballColor: String(this.settingsValues.pi_float_color || ''),
                onCommand: (cmd, payload) => this.send(cmd, payload),
                onToast: (level, text) => this.toast(level, text),
                onOpenSession: (id) => {
                    const page = this.openPiWorkspace();
                    page.editorPanel.openPiSession(String(id));
                },
                onModels: () => {
                    const page = this.openPiWorkspace();
                    (page.editorPanel as unknown as {
                        _openPiModels?: () => void;
                    })._openPiModels?.();
                },
                onClose: () => { /* 保持实例，下次直接复用 ✓ */ },
                // ★ 右键「关闭悬浮窗」= 彻底退出：销毁实例 + 关掉独立小窗 ✓
                onQuit: () => {
                    this.piFloat?.destroy();
                    this.piFloat = null;
                    this.send('pi_float_close', {});
                    this.toast('info', '已关闭 AI 悬浮窗（菜单 / F1 可再打开）');
                },
            });
            document.body.appendChild(this.piFloat.element);
            document.body.appendChild(this.piFloat.icon);
        }
        this.piFloat.setTheme(this.theme);
        // ★ 快捷入口 = 出现小球（不是直接弹对话窗口 ✓）
        if (!this.piFloat.visible) this.piFloat.show();
        else this.piFloat.showBall();
        return this.piFloat;
    }

    /** 资讯中心「让 AI 分析这条」：打开悬浮球 → PI 窗 → 发送 ✓ */
    private analyzeInfoWithPi(text: string, title = ''): void {
        const value = String(text || '').trim();
        if (!value) return;
        const float = this.openPiFloat();     // 没打开 → 自动创建悬浮球
        float.ask(value);                     // 内部会打开 PI 对话窗并发送
        this.toast('info', title
            ? `已发送到 PI 悬浮窗：${title}`
            : '已发送到 PI 悬浮窗，正在分析…');
    }

    /** 图表右键「AI 分析行情」：组装提示词 → 打开 PI 悬浮窗发送 ✓ */
    private analyzeChartWithPi(request: ChartAiRequest): void {
        try {
            const prompt = buildChartAiPrompt(request);
            const float = this.openPiFloat();
            float.ask(prompt);
            this.toast('info', '已发送到 PI 悬浮窗，正在分析当前图表…');
        } catch (error) {
            this.toast('warning', `AI 分析准备失败：${String(error)}`);
        }
    }

    /** PI 独立界面：编辑器 + 对话（不需要本地图表 / 实时图表 ✓） */
    openPiWorkspace(): PiPage {
        if (!this.tabs.has(PI_TAB_ID)) {
            const page = new PiPage({
                theme: this.theme,
                version: this.version,
                // ⚠ 不能覆盖 `payload.id`：PI 的命令里 `id` = **会话 id**
                //   （以前被改成 `pi:app` → 删除 / 历史 / 发送全打错会话 ✗）
                onCommand: (cmd: string, payload?: unknown) =>
                    this.send(cmd, payload),
                onToast: (level: string, text: string) => this.toast(level,
                                                                    text),
                lsp: () => this.lspInfo || undefined,
                formatOnSave: this.settingsValues
                    .editor_format_on_save === true,
                // ★ pi（命令行）自己的版本，不是 minibt 版本 ✓
                piVersion: String(this._piVersion || ''),
                rootHint: String(
                    (this.settingsValues as { pi_root?: string })
                        .pi_root || ''),
            });
            this.pages.set(PI_TAB_ID, page as never);
            this.stack.appendChild(page.element);
            this._addTab({ id: PI_TAB_ID, label: 'PI 助手', kind: 'pi' });
        }
        this.activate(PI_TAB_ID);
        const page = this.pages.get(PI_TAB_ID) as unknown as PiPage;
        page?.show();
        return page;
    }

    openChartEditorForPi(): void {
        const page = this._activeChartPage() || this._activeLocalPage();
        if (!page) {
            this.toast('warning', '先打开一个实时图表 / 本地图表，再用 PI 助手');
            return;
        }
        page.openEditor();
        page.editorPanel?.openPiSidebar();
    }


    openTvPage(): TvPage {
        if (!this.tabs.has(TV_TAB_ID)) {
            const page = new TvPage({
                id: TV_TAB_ID,
                theme: this.theme,
                onCommand: (cmd, payload) => this.send(cmd, {
                    ...(payload || {}), id: TV_TAB_ID,
                }),
                onToast: (level, text) => this.toast(level, text),
                onApply: (key, position) => this._tvApplyToChart(
                    key, {}, position),
                charts: () => this._chartTargets().map((target) => ({
                    id: target.id,
                    label: `${target.label}`
                        + (target.kind === 'local' ? '（本地图表）'
                            : '（实时图表）'),
                })),
                onApplyToChart: (key, targetId) =>
                    this._tvApplyToPage(key, {}, targetId),
                onOpen: (key, name, kind) => this.openTvIndicator(
                    key, name, kind),
            });
            // ★ 记住「光标停在哪个卡片上」（下次打开定位到它 ✓ 用户 2026-11-18）
            page.onFocusCallback = (key: string) => {
                try {
                    window.localStorage.setItem('desk.tvPage.focus', key);
                } catch { /* ignore */ }
            };
            this.tvPage = page;
            this.pages.set(TV_TAB_ID, page as never);
            this.stack.appendChild(page.element);
            this._addTab({ id: TV_TAB_ID, label: '指标和策略', kind: 'tv' });
        }
        this.activate(TV_TAB_ID);
        // ★ 上次停留的卡片 → 打开时定位 + 高亮（没有则用滚动位置 ✓）
        try {
            const key = window.localStorage.getItem('desk.tvPage.focus') || '';
            if (key) this.tvPage?.setFocusKey(key);
        } catch { /* ignore */ }
        this.send('tv_list', { id: TV_TAB_ID, theme: this.theme });
        return this.tvPage as TvPage;
    }

    /**
     * 「指标和策略」点卡片 → **新开一个页签**（多开互不影响 ✓ 用户需求 3）
     *
     * 页面就是**本地图表的图表组件**（preset `tv`：工具栏只留商品搜索框 /
     * 周期（禁用）/ 图表类型，左侧画线导航栏默认显示 ✓ 需求 5）；
     * 加载 `test` 数据后自动把该指标加进去（失败会回滚 + 弹窗 ✓）。
     */
    openTvIndicator(key: string, name = '', kind = 'indicator'): void {
        if (!key) return;
        // ★ 记住刚打开的卡片：从指标 / 策略图表切回列表时，列表会把它
        //   **完整滚进可视区**（最后一行也不会只露半张卡 ✓）
        try {
            window.localStorage.setItem('desk.tvPage.focus', key);
        } catch { /* ignore */ }
        this.tvPage?.setFocusKey(key);
        // ★ 已经打开过同一个指标 / 策略 → 直接跳过去（不重复开 ✓）
        for (const [openId, openPage] of this.pages) {
            const target = openPage as unknown as {
                options?: { tvKey?: string } };
            if (target?.options?.tvKey === key) {
                this.activate(openId);
                return;
            }
        }
        // ★ 用户自己的指标 / 策略：`file:<绝对路径>`（打开原文件，不加头 ✓）
        const isFile = key.startsWith('file:');
        const label = name || (isFile
            ? (key.slice('file:'.length).split(/[\\/]/).pop() || '指标')
            : key.replace(/^tv:/, ''));
        // ★ 页签 id 唯一 → 同一个指标也能开多个页（互不影响 ✓）
        const slug = isFile
            ? key.slice('file:'.length).replace(/[^\w.-]+/g, '_')
            : key.replace(/^tv:/, '');
        const id = `tv:${slug}#${Date.now().toString(36)}`;
        const dataset = 'test';
        let pageRef: LocalChartPage | null = null;
        const page = new LocalChartPage({
            symbol: dataset,
            pageId: id,
            name: label,
            preset: 'tv',
            // ★ 「截图」按钮 → 覆盖「指标和策略」里这张卡片的封面 ✓
            tvKey: key,
            // ★ 编辑器要的 LSP（以前**只给**本地图表页传了 → 指标 / 策略页的
            //   编辑器永远显示「LSP 未启用」、补全 / 悬停全哑 ✗ 用户 2026-11-22）
            lsp: () => this.lspInfo || undefined,
            // 连了股票 / 期货 → 商品搜索框走在线搜索（否则照旧搜本地数据 ✓）
            online: () => !!(this.markets.futures || this.markets.stocks),
            onTicketAll: (visible, cells) =>
                this._rememberTicket(visible, cells, id),
            ticketVisibleOf: () => this.ticketsOn,
            theme: this.theme,
            cycle: 60,
            onCycleChange: () => undefined,      // 周期由数据决定（禁用 ✓）
            onChartTypeChange: (kind) => pageRef?.setChartType(kind),
            onCommand: (cmd, payload) => {
                const body = (payload || {}) as Record<string, unknown>;
                const cell = Number(body.cell ?? pageRef?.activeCellIndex ?? 0);
                const cellSymbol = pageRef?.symbolForCell(cell) || dataset;
                this.send(cmd === 'add_indicator' ? 'local_add_indicator'
                    : (cmd === 'remove_indicator' ? 'local_remove_indicator'
                        : cmd), {
                    ...body,
                    symbol: body.symbol || cellSymbol,
                    cell,
                    local: true,
                    page: id,
                });
            },
            onAddIndicator: (item, params) => this.send(
                'local_add_indicator', {
                    symbol: pageRef?.symbolForCell(0) || dataset,
                    key: item, params: params || {}, cell: 0,
                    local: true, page: id,
                }),
            onToast: (level, text) => this.toast(level, text),
            onStrategy: (path, mode) => this.openStrategyLab(path, mode),
            onAiAnalyze: (request) => this.analyzeChartWithPi(request),
        });
        pageRef = page;
        page.element.style.display = 'none';
        this.stack.appendChild(page.element);
        this.pages.set(id, page);
        // ★ 标签上写清楚是**指标**还是**策略** ✓
        const tag = kind === 'strategy' ? '策略' : '指标';
        this._addTab({ id, label: `${tag} · ${label}`, kind: 'local' });
        this.activate(id);
        // ★ 底部「交易 / 编辑器」面板直接展开（用户要求 ✓）
        page.openEditor();
        // ★ 本地数据列表：商品搜索框和本地图表一样（内置 + 用户文件夹 ✓）
        this.send('local_list', {});
        // ★ 收藏状态（顶栏 ★ / 工具栏 ⭐ 初始值 ✓）
        this.send('tv_star', { key, query: true });
        // 先加载数据（K 线），再把指标加进去（后端按 page 路由 ✓）
        this.send('local_load', { name: dataset, cell: 0, page: id });
        if (isFile) {
            // 用户文件：把分类副本开在编辑器里 ✓
            this.send('tv_script', { page: id, path: key.slice('file:'.length) });
            // ★ 用户的指标 / 策略都**自动加载到图表**（和 TradingView 卡片一致 ✓）
            //   策略走 `editor_add_indicator`：只画线 / 信号，不建 runner、不下单 ✓
            this.send('editor_add_indicator', {
                path: key.slice('file:'.length), symbol: dataset,
                cell: 0, local: true, page: id,
                // 策略：**预览模式**（不逐根回放 → 秒开；线 / 信号照样有 ✓）
                preview: kind === 'strategy',
            });
        } else {
            this.send('local_add_indicator', {
                symbol: dataset, key, params: {}, cell: 0,
                local: true, page: id,
            });
            // ★ 把指标源码落成一个**持久化**的 .py（个人指标目录）并在编辑器里打开；
            //   文件已存在就直接加载，不再覆盖（用户要求 ✓）
            this.send('tv_script', { page: id, key });
        }
    }

    /**
     * 「指标和策略」→「在图表上使用」：加到**当前**图表 ✓
     *
     * 本地图表优先（`local_add_indicator`，带 CSV 名 + 格 + 页），
     * 其次实时图表（`add_indicator`）；都没有就提示先开图。
     * 一律走后端既有路径 → 算不出来会回滚 + 弹窗（不会假成功 ✓）
     */
    private _tvApplyToChart(key: string,
                            params: Record<string, unknown> = {},
                            position?: { x: number; y: number }): void {
        if (!key) return;
        // ★ 列出**当前打开的所有**图表（本地 + 实时），让用户选加到哪个 ✓
        const targets = this._chartTargets();
        if (!targets.length) {
            this.toast('warning',
                '先打开一个图表（本地图表 / 实时图表），再点「在图表上使用」');
            return;
        }
        const apply = (targetId: string) => {
            this._tvApplyToPage(key, params, targetId);
        };
        if (targets.length === 1) {
            apply(targets[0].id);
            return;
        }
        // 多个图表 → 弹菜单选（当前激活页放最前面并标注 ✓）
        targets.sort((a, b) => (a.id === this.activeId ? -1
            : (b.id === this.activeId ? 1 : a.order - b.order)));
        const items = targets.map((target) => ({
            label: `${target.label}`
                + (target.kind === 'local' ? '（本地图表）' : '（实时图表）'),
            run: () => apply(target.id),
        }));
        if (position && Number.isFinite(position.x)) {
            showMenu(position.x, position.y, items as never);
            return;
        }
        const anchor = document.querySelector(
            '.desk-tv-card-use, .desk-tv-grid') as HTMLElement | null;
        if (anchor) {
            showMenuBelow(anchor, items as never);
            return;
        }
        // 没找到锚点（少见）→ 直接加到最后打开的那个图表
        apply(targets[0].id);
    }

    /** 当前打开的**本地图表 / 实时图表**（「在图表上使用」用 ✓）
     *
     * 排除「指标和策略」卡片打开的图表页（它们带 `tvKey` ✓）
     */
    private _chartTargets(): Array<{
        id: string; label: string; kind: 'local' | 'chart'; order: number;
    }> {
        const targets: Array<{
            id: string; label: string; kind: 'local' | 'chart';
            order: number;
        }> = [];
        let order = 0;
        for (const [id, page] of this.pages) {
            order += 1;
            const isTvChart = !!((page as unknown as {
                options?: { tvKey?: string } }).options?.tvKey);
            if (isTvChart) continue;
            if (page instanceof LocalChartPage) {
                const tab = this.tabs.get(id);
                const symbol = page.symbolForCell(page.activeCellIndex);
                targets.push({
                    id, kind: 'local', order,
                    label: `${tab?.label || id}${symbol ? ` · ${symbol}` : ''}`,
                });
            } else if (page instanceof ChartPage) {
                const tab = this.tabs.get(id);
                targets.push({
                    id, kind: 'chart', order,
                    label: `${tab?.label || id}`
                        + (page.symbol ? ` · ${page.symbol}` : ''),
                });
            }
        }
        return targets;
    }

    /** 把指标 / 策略加到**指定页签**的图表里 ✓ */
    private _tvApplyToPage(key: string,
                           params: Record<string, unknown>,
                           targetId: string): void {
        const isFile = key.startsWith('file:');
        const name = isFile
            ? (key.slice('file:'.length).split(/[\\/]/).pop() || '指标')
            : key.replace(/^tv:/, '');
        const page = this.pages.get(targetId) as unknown as {
            activeCellIndex?: number;
            symbolForCell?: (cell: number) => string;
            symbol?: string;
            pageId?: string;
        } | undefined;
        if (!page) return;
        // ★ 用户选了要加载的图表 → **直接跳到那张图表**（用户要求 ✓）：
        //   以前只是把指标推过去，页面还停在「指标和策略」上，
        //   看起来像“点了没反应”（得自己切页签才看得到 ✗）
        this.activate(targetId);
        // ★ 用 instanceof 区分本地图表 / 实时图表：ChartPage 也有
        //   `symbolForCell` / `pageId`，之前被误判成本地图表 → 把
        //   `US.AAPL` 这类实时合约当成 CSV 名推给本地页，指标被安全网丢掉 ✗
        if (page instanceof LocalChartPage) {
            const cell = Number(page.activeCellIndex || 0);
            const symbol = page.symbolForCell(cell) || '';
            if (isFile) {
                this.send('editor_add_indicator', {
                    path: key.slice('file:'.length), symbol, cell,
                    local: true, page: page.pageId,
                });
            } else {
                this.send('local_add_indicator', {
                    symbol, key, params, cell, local: true,
                    page: page.pageId,
                });
            }
            this.toast('success', `已加到本地图表：${name}`);
            return;
        }
        this.send('add_indicator', {
            symbol: page.symbol || '', key, params,
            cell: Number(page.activeCellIndex || 0),
        });
        this.toast('success', `已加到图表：${name}`);
    }

    openAlertCenter(): AlertCenterPage {
        if (!this.tabs.has(ALERT_CENTER_TAB_ID)) {
            const page = new AlertCenterPage({
                theme: this.theme,
                onRefresh: () => this.send('alerts', {}),
                onDrop: (id) => this.send('drop_alert', { id }),
                onClear: () => this.send('clear_alerts', {}),
                onOpen: (symbol) => this.openChart(symbol),
            });
            this.alertCenter = page;
            this.pages.set(ALERT_CENTER_TAB_ID, page as never);
            this.stack.appendChild(page.element);
            this._addTab({ id: ALERT_CENTER_TAB_ID, label: '预警中心',
                           kind: 'alerts' });
        }
        this.activate(ALERT_CENTER_TAB_ID);
        this.send('alerts', {});
        return this.alertCenter as AlertCenterPage;
    }

    // -------------------------------------------------- 扩展功能页
    private _suitePage<T extends { element: HTMLDivElement }>(
            id: string, label: string, kind: TabItem['kind'],
            make: () => T, command: string): T {
        if (!this.tabs.has(id)) {
            const page = make();
            this.pages.set(id, page as never);
            this.stack.appendChild(page.element);
            this._addTab({ id, label, kind });
        }
        this.activate(id);
        this.send(command, {});
        return this.pages.get(id) as unknown as T;
    }

    /** 交易工作台：订单票 / 条件单 / 风控 / 对账 / 审计 ✓ */
    openWorkbench(): WorkbenchPage {
        const page = this._suitePage(WORKBENCH_TAB_ID, '交易工作台',
            'workbench',
            () => new WorkbenchPage({
                theme: this.theme,
                onCommand: (cmd, payload) => this.send(cmd, payload),
            }),
            'workbench');
        this.workbenchPage = page;
        return page;
    }

    /** 策略研究：walk-forward / 批量 / 网格 / 实验库 ✓ */
    openResearch(): ResearchPage {
        const page = this._suitePage(RESEARCH_TAB_ID, '策略研究',
            'research',
            () => new ResearchPage({
                theme: this.theme,
                onCommand: (cmd, payload) => this.send(cmd, payload),
            }),
            'research');
        this.researchPage = page;
        return page;
    }

    /**
     * 策略实验室：因子 / 过拟合 / 参数扫描 / 流水线 / 台账（minibt.lab ✓）
     *
     * ⚠ 懒加载：`lab-page.ts` 1.1 万行，单独打成 `desk-lab.js`，
     *   第一次点进来才下载（首屏 desk.js 少 ~1MB）✓
     */
    openLab(): LabPage | null {
        if (this.labPage && this.pages.has(LAB_TAB_ID)) {
            this.activate(LAB_TAB_ID);
            return this.labPage;
        }
        if (!this.labLoading) {
            this.labLoading = true;
            this.toast('info', '正在加载策略实验室…');
            loadLabBundle().then((bundle) => {
                this.labLoading = false;
                const page = this._suitePage(LAB_TAB_ID, '策略实验室', 'lab',
                    () => bundle.create({
                        theme: this.theme,
                        onCommand: (cmd: string, payload?: unknown) =>
                            this.send(cmd, payload),
                        onOpenStrategy: (path: string, name?: string) =>
                            this.openStrategyInLocalChart(path, name),
                    }) as LabPage,
                    'lab');
                this.labPage = page;
            }).catch((error) => {
                this.labLoading = false;
                this.toast('error',
                    `策略实验室加载失败：${String(error)}`);
            });
        }
        return this.labPage;
    }

    /** 资讯中心：快讯 / 要闻 / 财经日历（AkShare，可选依赖 ✓） */
    openInfo(): InfoPage {
        const page = this._suitePage(INFO_TAB_ID, '资讯中心', 'info',
            () => new InfoPage({
                theme: this.theme,
                onCommand: (cmd, payload) => this.send(cmd, payload),
                onToast: (level, text) => this.toast(level as never, text),
                // ★ 资讯右键「让 AI 分析这条」→ 打开 PI 悬浮球 + 悬浮窗并发送
                onAnalyze: (text, title) => this.analyzeInfoWithPi(
                    text, title || ''),
            }),
            'info_news');
        this.infoPage = page;
        return page;
    }

    /**
     * 标的资讯页：`symbols` 来自图表**每格**的合约（多布局可切换 ✓）
     *
     * 入口：图表右键「资讯 / 财务…」、命令面板「标的资讯」。
     */
    openSymbolInfo(symbols: string[], active = ''): SymbolInfoPage {
        // ★ 页签被关掉后 `pages` 里没有了，但字段还挂着旧对象 →
        //   以前再点「资讯 / 财务…」什么都不出现（用户 2026-11-08 ✗）
        if (this.symbolInfoPage && !this.pages.has(SYMBOL_INFO_TAB_ID)) {
            this.symbolInfoPage = null;
        }
        if (!this.symbolInfoPage) {
            const page = new SymbolInfoPage({
                theme: this.theme,
                symbols,
                active,
                onCommand: (cmd, payload) => this.send(cmd, payload),
                onToast: (level, text) => this.toast(level as never, text),
            });
            this.symbolInfoPage = page;
            this.pages.set(SYMBOL_INFO_TAB_ID, page as never);
            this.stack.appendChild(page.element);
            this._addTab({ id: SYMBOL_INFO_TAB_ID, label: '标的资讯',
                           kind: 'symbol-info' });
        }
        this.symbolInfoPage.setSymbols(symbols || [], active);
        this.activate(SYMBOL_INFO_TAB_ID);
        this.symbolInfoPage.show();
        return this.symbolInfoPage;
    }

    /** 本地数据平台：行情库 / 质检 / 换月 / SQL / Tick ✓ */
    openDataHub(): DataPage {
        const page = this._suitePage(DATAHUB_TAB_ID, '数据平台',
            'datahub',
            () => new DataPage({
                theme: this.theme,
                onCommand: (cmd, payload) => this.send(cmd, payload),
            }),
            'datahub');
        this.datahubPage = page;
        return page;
    }

    /** 运维：API Token / 定时任务 / 告警 / 策略版本 ✓ */
    openOps(): OpsPage {
        const page = this._suitePage(OPS_TAB_ID, '平台 / 运维',
            'ops',
            () => new OpsPage({
                theme: this.theme,
                onCommand: (cmd, payload) => this.send(cmd, payload),
                onToast: (level, text) => this.toast(level, text),
            }),
            'ops');
        this.opsPage = page;
        return page;
    }

    /** 定时任务：独立页（v1.3.7-88；原来在运维页里）✓ */
    openSchedule(): SchedulePage {
        const page = this._suitePage(SCHEDULE_TAB_ID, '定时任务',
            'ops',
            () => new SchedulePage({
                theme: this.theme,
                onCommand: (cmd, payload) => this.send(cmd, payload),
                onToast: (level, text) => this.toast(level, text),
            }),
            'ops_task_history');
        this.schedulePage = page;
        return page;
    }

    /** 告警中心：所有命中过的告警（时间轴 + 搜索 ✓ v1.3.7-97） */
    openAlertLog(): AlertLogPage {
        const page = this._suitePage(ALERT_LOG_TAB_ID, '告警中心',
            'ops',
            () => new AlertLogPage({
                theme: this.theme,
                onCommand: (cmd, payload) => this.send(cmd, payload),
                onToast: (level, text) => this.toast(level, text),
                // 一键复现：打开对应合约的实时图表 ✓
                onOpen: (symbol) => {
                    if (!symbol) return;
                    this.openChart(symbol);
                },
            }),
            'ops_alert_log');
        this.alertLogPage = page;
        return page;
    }

    // -------------------------------------------------- 命令面板
    private _paletteCommands(): CommandItem[] {
        return [
            { label: '首页', hint: 'Home', run: () => this.openHome() },
            { label: '行情报价', hint: '搜索合约 / 双击看盘',
              run: () => this.openQuote() },
            { label: '实时图表（空白看盘）', hint: '空格搜索合约',
              run: () => this.openBlankChart() },
            { label: '本地图表', hint: 'CSV / 回放',
              run: () => this.openLocalChart() },
            { label: '复制当前本地图表页', hint: '同布局 + 同数据，不带策略',
              run: () => this.duplicateLocalChart() },
            { label: '图表工作台', hint: '当前打开的图表',
              run: () => this.openWorkspace() },
            { label: '回放实验室', hint: '本地图表回放',
              run: () => this.openReplayLab() },
            { label: '指标和策略', hint: 'TradingView 指标库',
              keywords: 'tradingview tv indicators strategies',
              run: () => this.openTvPage() },
            { label: '标的资讯', hint: '当前合约 / 个股资料（多布局可切换）',
              keywords: 'symbol info contract inventory basis 合约 资料',
              run: () => this._openSymbolInfoFromChart() },
            { label: '资讯中心', hint: '快讯 / 要闻 / 财经日历',
              keywords: 'news info calendar macro 资讯 快讯 日历',
              run: () => this.openInfo() },
            { label: '策略实验室', hint: '因子 / 过拟合 / 参数扫描 / 流水线',
              keywords: 'lab factor ic dsr pbo walkforward overfit scan '
                  + 'pipeline ledger 因子 过拟合 参数 扫描 流水线 台账',
              run: () => this.openLab() },
            { label: '预警中心', hint: '全局价格预警',
              run: () => this.openAlertCenter() },
            /* 四个扩展页暂时不进命令面板（v1.3.7-94 再次关闭，同 ＋新建 ▾）✓
            { label: '交易工作台', hint: '订单票 / 风控 / 审计',
              keywords: 'order trade risk audit 工作台 订单 风控 审计',
              run: () => this.openWorkbench() },
            { label: '策略研究', hint: 'walk-forward / 实验库',
              keywords: 'research walk forward pareto 研究 实验',
              run: () => this.openResearch() },
            { label: '数据平台', hint: '质检 / 换月 / SQL',
              keywords: 'data parquet duckdb quality 数据 质检 换月',
              run: () => this.openDataHub() },
            { label: '平台 / 运维', hint: 'Token / 告警 / 版本',
              keywords: 'ops token notify version 运维 令牌 告警',
              run: () => this.openOps() },
            */
            { label: '定时任务', hint: '每 N 秒 / 每天 HH:MM / 前置任务',
              keywords: 'schedule cron timer task 定时 任务 调度 定时器',
              run: () => this.openSchedule() },
            { label: '告警中心', hint: '历史告警 / 时间轴 / 搜索',
              keywords: 'alert log history 告警 记录 历史 通知',
              run: () => this.openAlertLog() },
            { label: '运行日志', hint: '后端日志',
              run: () => this.openLog() },
            { label: '设置', hint: '本地文件 / 图表 / 个性化',
              run: () => this.openSettings() },
            { label: '期货登录', hint: '天勤（模拟 / 实盘）',
              run: () => this.openLogin('futures') },
            { label: '股票连接', hint: '富途 OpenD',
              run: () => this.openLogin('stocks') },
            { label: '加密行情', hint: '币安 / 欧易 / Bybit（只看盘）',
              keywords: 'crypto binance btc okx bybit 加密 币安 欧易 比特币',
              run: () => this.openLogin('crypto') },
            { label: '期货柜台（CTP）', hint: 'SimNow / 期货公司 · 只读行情',
              keywords: 'ctp simnow 期货 柜台 前置 行情',
              run: () => this.openLogin('ctp') },
            { label: '股票柜台（XTP）', hint: '中泰 XTP · 只做交易',
              keywords: 'xtp 中泰 股票 柜台 交易 openctp',
              run: () => this.openLogin('xtp') },
            /* 工作台入口关了 → 这两条也先关（v1.3.7-94）✓
            { label: '工作台：对账', hint: '本地流水 vs 券商',
              keywords: 'reconcile 对账',
              run: () => { this.openWorkbench();
                  this.send('workbench_reconcile', {}); } },
            { label: '工作台：导出审计 CSV', hint: '交易审计日志',
              keywords: 'audit csv export 审计 导出',
              run: () => { this.openWorkbench();
                  this.send('workbench_export', { table: 'audit' }); } },
            */
        ];
    }

    /** 全局命令面板（Ctrl / ⌘ + P）✓ */
    openPalette(): CommandPalette {
        if (!this.palette) {
            this.palette = new CommandPalette({
                theme: this.theme,
                commands: () => this._paletteCommands(),
            });
            this.root.appendChild(this.palette.element);
        }
        this.palette.applyTheme(this.theme);
        this.palette.open();
        return this.palette;
    }

    /** 打开「设置」页（顶栏页签，可关闭 ✓） */
    openSettings(section = 'personal'): SettingsPage {
        const id = SETTINGS_TAB_ID;
        if (!this.settingsPage) {
            const page = new SettingsPage({
                theme: this.theme,
                values: this.settingsValues,
                version: this.version,
                onSetting: (key, value) => this._onSetting(key, value),
                onCommand: (cmd, payload) => this.send(cmd, payload),
                onToast: (level, text) => this.toast(level, text),
                // ★ 行情源 → 连接入口：打开顶栏「＋ 新建」菜单（登录期货 /
                //   CTP / 股票 / 加密都从那里进 ✓）
                onNewMenu: () => {
                    if (this.addButton) this._showNewMenu(this.addButton);
                },
                // ★ 「查看最近导出」→ 弹菜单（以前只发 `exports` 命令，
                //   列表谁也不显示 → 按钮像"没反应"✗ 用户 2026-12-08）
                onExports: (anchor) => this.openExportsMenu(anchor),
            });
            this.settingsPage = page;
            this.pages.set(id, page);
            this._addTab({ id, label: '设置', kind: 'settings' });
            this.stack.appendChild(page.element);
        }
        this.settingsPage.setTheme(this.theme);
        this.settingsPage.setValues({
            ...this.settingsValues, theme: this.theme,
        });
        this.activate(id);
        this.settingsPage.show(section);
        this.settingsButton?.classList.add('on');
        return this.settingsPage;
    }

    /** 设置页改了某一项 → 立即生效 + 交给后端落盘 ✓ */
    /** AI 配置：设置里的值 + 浏览器本地缓存（后端没存成功也能用 ✓） */
    private _aiOverride(): Record<string, unknown> {
        const read = (key: string): string => {
            const fromStore = this.settingsValues
                ? String((this.settingsValues as Record<string, unknown>)[key]
                    ?? '') : '';
            if (fromStore) return fromStore;
            try {
                return window.localStorage.getItem(`desk.ai.${key}`) || '';
            } catch {
                return '';
            }
        };
        const turns = Number(read('ai_max_turns') || 0) || 6;
        const config: Record<string, unknown> = {
            base: read('ai_base_url'),
            model: read('ai_model'),
            key: read('ai_api_key'),
            priceIn: read('ai_price_in'),
            priceOut: read('ai_price_out'),
            window: read('ai_context_window'),
            turns,
        };
        if ('ai_tools' in (this.settingsValues || {})) {
            config.tools = (this.settingsValues as Record<string, unknown>)
                .ai_tools !== false;
        }
        return config;
    }

    private _onSetting(key: string, value: unknown): void {
        if (key === 'app_theme') {
            this.applyTheme(value === 'light' ? 'light' : 'dark');
            this.send('set_theme', { theme: this.theme });
            this.settingsValues = { ...this.settingsValues, theme: this.theme };
            return;
        }
        if (key === 'chart_reset') {
            // ★ 必须交给后端统一恢复：后端会一起清掉
            //   `indicator_main/sub/custom_interval_ms` / `custom_new_bar`，
            //   再由 settings 补丁回推，前端按真实默认值重绘 ✓。
            //   以前前端手写 defaults（且没有指标刷新键）→ 指标刷新不恢复 ✗
            this.send('set_setting', { key: 'chart_reset', value: true });
            return;
        }
        this.settingsValues = { ...this.settingsValues, [key]: value };
        this.send('set_setting', { key, value });
        // ★ 水印开关 / 内容：不等后端回包，先**立即**作用到所有打开图表 ✓
        if (key === 'watermark' || key === 'watermark_mode'
            || key === 'symbol_search_display') {
            const settings = { ...this.settingsValues };
            this.pages.forEach((page) => {
                if (page instanceof ChartPage
                    || page instanceof LocalChartPage) {
                    page.setSettings(settings);
                }
            });
        }
        // ★ PI 悬浮球颜色：立即生效（不用重开悬浮窗 ✓）
        if (key === 'pi_float_color') {
            this.piFloat?.setBallColor(String(value || ''));
        }
        // ★ 「全部事件都画」开关：让所有图表页重新拉一次事件 ✓
        if (key === 'chart_events_all') {
            for (const page of this.pages.values()) {
                (page as unknown as {
                    refreshSymbolEvents?: () => void;
                }).refreshSymbolEvents?.();
            }
        }
        // 立即在前端生效（不用等后端回推 ✓）
        const charts = [...this.pages.values()].filter(
            (page): page is ChartPage | LocalChartPage =>
                page instanceof ChartPage || page instanceof LocalChartPage);
        if (key === 'position_line' || key === 'order_line') {
            // 立即作用到**所有**图表（不等后端回推 ✓）
            for (const page of charts) {
                (page as unknown as {
                    setChartConfig?: (item: Record<string, unknown>) => void;
                }).setChartConfig?.({ [key]: value });
            }
            return;
        }
        if (key === 'ui_zoom') {
            this._applyZoom(Number(value) || 0);
        } else if (key === 'theme_accent') {
            this._applyAccent(String(value || ''));
        } else {
            const patch = { [key]: value };
            for (const page of charts) {
                (page as unknown as {
                    setChartConfig?: (values: Record<string, unknown>) => void;
                }).setChartConfig?.(patch);
            }
            // 策略回测 / 参数优化页的图是 iframe，也要立即同步（字体 / 鼠标标签色 ✓）
            for (const page of this.strategyPages.values()) {
                page.setChartConfig?.(patch);
            }
        }
    }

    /** 后端推来的设置 → 一次性应用到界面 ✓ */
    private _applySettings(values: Record<string, unknown>): void {
        if (!values) return;
        // ★ 没设置过 = **100%**（不缩放）；`0` 才是「跟随系统」✓
        this._applyZoom(values.ui_zoom === undefined
            || values.ui_zoom === null ? 1 : Number(values.ui_zoom) || 0);
        if ('theme_accent' in values) {
            this._applyAccent(String(values.theme_accent || ''));
        }
        if ('watch_default_group' in values) {
            this.home?.setDefaultGroup(String(values.watch_default_group || ''));
        }
        // ★ AI 助手：配置一变就刷新页头的模型 / Key 提示 ✓
        if (['ai_model', 'ai_base_url', 'ai_api_key', 'ai_tools']
            .some((key) => key in values)) {
            this.send('ai_status', {});
        }
        // ★ 编辑器字号 = 设置里的基准 × 界面缩放（v1.3.7 ✓）
        if ('editor_font_size' in values || 'ui_zoom' in values) {
            const base = Number(values.editor_font_size) || 12.5;
            const zoom = values.ui_zoom === undefined
                || values.ui_zoom === null
                ? 1 : (Number(values.ui_zoom) || 1);
            const px = Math.max(9, Math.min(28, base * (zoom || 1)));
            for (const panel of this._editorPanels()) {
                panel.setFontSize?.(px);
            }
        }
        const chartKeys = ['chart_color_up',
            'chart_color_down', 'chart_color_crosshair',
            'chart_crosshair_style', 'position_line', 'order_line',
            'editor_format_on_save'];
        if (chartKeys.some((key) => key in values)) {
            // 策略回测 / 参数优化页的图表是 iframe，也要跟着改字号 ✓
            for (const page of this.strategyPages.values()) {
                page.setChartConfig?.(values);
            }
            for (const page of this.pages.values()) {
                if (page instanceof ChartPage
                    || page instanceof LocalChartPage) {
                    (page as unknown as {
                        setChartConfig?: (item: Record<string, unknown>) => void;
                    }).setChartConfig?.(values);
                }
            }
        }
    }

    /** 界面缩放（`ui_zoom`：0 = 跟随系统 ✓） */
    /**
     * 界面缩放（`ui_zoom`：0 = 跟随系统 ✓）
     *
     * 用 `transform: scale()` 而不是 CSS `zoom`：
     * `.desk-root` 是 `position:absolute; inset:0`，`zoom` 在 QtWebEngine 里
     * 表现不一致（缩 125% 后右侧 / 底部留白 ✗）。`transform` 不影响布局，
     * 再配合 `width/height = 100%/z` 就刚好铺满视口 ✓
     */
    /**
     * 界面缩放变了 → 让每页**重新量一遍尺寸**
     *
     * ★ 用 `transform: scale()` 缩放时，元素的**布局尺寸**（`offsetWidth`）会
     *   随根元素的 `width: 100/z %` 变化，但浏览器不会给子元素发 `resize`
     *   事件（`ResizeObserver` 只报内容盒变化，页面根宽度变了才算）——
     *   实测切缩放后图表仍是旧尺寸（用户 2026-12-08：125% 右侧 Y 轴被切 ✗）。
     *   这里显式重排一次 ✓
     */
    private _resizeAllPages(): void {
        for (const page of this.pages.values()) {
            const resize = (page as unknown as { resize?: () => void }).resize;
            if (typeof resize !== 'function') continue;
            try {
                resize.call(page);
            } catch {
                /* 单页失败不影响其它页 ✓ */
            }
        }
    }

    private _applyZoom(zoom: number): void {
        const value = Number(zoom) || 0;
        const root = this.root;
        if (value > 0 && Math.abs(value - 1) > 0.001) {
            root.style.zoom = '';
            root.style.inset = 'auto';
            root.style.left = '0';
            root.style.top = '0';
            root.style.right = 'auto';
            root.style.bottom = 'auto';
            root.style.width = `${100 / value}%`;
            root.style.height = `${100 / value}%`;
            root.style.transformOrigin = '0 0';
            root.style.transform = `scale(${value})`;
        } else {
            root.style.zoom = '';
            root.style.transform = '';
            root.style.transformOrigin = '';
            root.style.inset = '0';
            root.style.left = '';
            root.style.top = '';
            root.style.right = '';
            root.style.bottom = '';
            root.style.width = '';
            root.style.height = '';
        }
        // ★ 缩放改完让每页重新量尺寸（否则图表还是旧的布局尺寸 ✗）
        const raf = (globalThis as unknown as {
            requestAnimationFrame?: (cb: () => void) => number;
        }).requestAnimationFrame;
        const apply = () => this._resizeAllPages();
        if (typeof raf === 'function') {
            raf(() => raf(apply));
        } else {
            apply();
        }
    }

    /** 当前主题色（启动时由 settings 补丁恢复 ✓） */
    private accent = '';

    /**
     * 主题色（`theme_accent`：空 = 用主题默认 accent ✓）
     *
     * ★ 同时写到 `html` 和 `body`：浅色主题的 `body.theme-light` 自己声明了
     *   `--desk-accent`，只写 html 会被 body 的 CSS 变量盖住（重启后按钮还
     *   是蓝色，用户实测 ✗）。
     */
    private _applyAccent(accent: string): void {
        this.accent = String(accent || '');
        for (const node of [document.documentElement, document.body]) {
            if (this.accent) {
                node.style.setProperty('--desk-accent', this.accent);
                // 选中 / 开启态的背景也从主题色派生（以前固定蓝色 ✗）
                node.style.setProperty('--desk-active',
                    `color-mix(in srgb, ${this.accent} 16%, transparent)`);
            } else {
                node.style.removeProperty('--desk-accent');
                node.style.removeProperty('--desk-active');
            }
        }
    }

    openChart(symbol: string, options: { name?: string; cycle?: number;
        blank?: boolean; label?: string; forceNew?: boolean } = {}): string {
        // ★ 用户 2026-11-22：名字命中**本地数据集**（CSV / 通达信）→ 一律用
        //   本地图表打开，绝不发 `open_chart`（否则后端报"不是合法合约代码"✗）
        if (!options.blank && symbol && this.localDataNames.has(symbol)) {
            return this.openLocalChart(symbol);
        }
        // ★ `forceNew`：同一合约也**再开一页**（`chart:X` → `chart:X~2`
        //   → `chart:X~3`…），「＋ → 实时图表」走这条路 ✓
        if (symbol && options.name) {
            this.symbolNames.set(symbol, String(options.name));
        }
        const id = options.forceNew
            ? this._uniqueChartId(`chart:${symbol}`)
            : `chart:${symbol}`;
        if (!options.forceNew && this.tabs.has(id)) {
            const existing = this.pages.get(id);
            if (existing instanceof ChartPage && options.name) {
                existing.setName(String(options.name));
            }
            this.activate(id);
            return id;
        }
        if (this.tabs.size >= MAX_CHART_TABS + 1) {
            this.toast('warning',
                `最多同时打开 ${MAX_CHART_TABS} 个图表，请先关掉一些`);
            return id;
        }
        // ⚠ 这些回调是**创建时**闭包：切合约后 `page.symbol` 变了，
        //   闭包里的 `symbol` 仍是旧合约 → 周期 / 指标会被推到旧 tab，
        //   图表出现新旧合约混合 / 闪烁 ✗。统一走 currentSymbol()。
        let pageRef: ChartPage | null = null;
        const currentSymbol = () => pageRef?.symbol || symbol;
        const page = new ChartPage({
            symbol,
            // ★ 页签 id 必须**唯一**：同一合约可以开多页（`chart:X~2`），
            //   写死 `chart:${symbol}` 会让两页共用同一个 pageId →
            //   账户 / 买卖盘 / 策略补丁全落到同一页（用户实测"串联"✗）
            pageId: id,
            // ★ 编辑器要的 LSP（以前**只给本地图表页**传了 → 实时图表页
            //   的编辑器永远「LSP 未启用」，用户实测 2026-11-18 ✗）
            lsp: () => this.lspInfo || undefined,
            theme: this.theme,
            name: options.name,
            nameOf: (code: string) => this.symbolNames.get(code) || '',
            cycle: options.cycle,
            // ★ 换周期要带**鼠标最后点击的那一格**（多布局每格自己一个周期 ✓）
            onCycleChange: (cycle, cell) => this.send('set_cycle', {
                symbol: pageRef?.symbolForCell(cell ?? 0) || currentSymbol(),
                cycle,
                cell: Number(cell ?? 0),
            }),
            onChartTypeChange: (kind) => this.send('set_chart_type', {
                symbol: currentSymbol(), kind,
            }),
            onIndicatorMenu: () => this.send('indicator_menu', {
                symbol: currentSymbol(),
            }),
            onCommand: (cmd, payload) => this.send(cmd, payload),
            onAddIndicator: (key, params) => {
                // ★ 工具栏 / 收藏 / 键盘精灵 / 右键都走这里：
                //   必须按鼠标最后点击的格子取合约 + cell，不能总是格 1 ✗
                const cell = pageRef?.activeCellIndex ?? 0;
                this.send('add_indicator', {
                    symbol: pageRef?.symbolForCell(cell) || currentSymbol(),
                    key, params: params || {}, cell,
                    page: pageRef?.pageId || '',
                });
            },
            onToast: (level, text) => this.toast(level, text),
            onAiAnalyze: (request) => this.analyzeChartWithPi(request),
            favorites: this.favorites,
            strategyFavorites: this.strategyFavorites,
            // 买卖盘：每格 👁 → 落盘 + 让后端订阅 / 退订该格盘口 ✓
            onTicketAll: (visible, cells) =>
                this._rememberTicket(visible, cells, `chart:${symbol}`),
            ticketVisibleOf: () => this.ticketsOn,
        });
        pageRef = page;
        page.element.style.display = 'none';
        this.stack.appendChild(page.element);
        this.pages.set(id, page);
        (page as unknown as {
            setChartConfig?: (values: Record<string, unknown>) => void;
        }).setChartConfig?.({ ...this.settingsValues });
        const seqText = /~(\d+)$/.exec(id);
        const baseLabel = options.label || symbol;
        this._addTab({
            id,
            label: seqText ? `${baseLabel} ${seqText[1]}` : baseLabel,
            kind: 'chart', symbol,
        });
        this.activate(id);
        // ★ 必须让后端推 K 线（以前只在前端建了空页 → 打开后没有图 ✗）
        // 空白实时图表（未连天勤）不请求后端，避免 `blank:` 非法合约告警 ✓
        if (!options.blank) {
            this.send('open_chart', {
                symbol, name: options.name, cycle: options.cycle,
                // ★ 页签 id：后端据此把**策略 / 布局**存到这一页
                //   （同合约多页互不继承，用户 2026-11-20）
                page: id,
            });
        }
        this.home?.recordRecent(symbol, options.name || '', 'chart');
        // 交易开关 / 是否实盘（开启下单按钮 + 二次确认 ✓）
        page.applyTheme(this.theme);
        page.setSettings({ ...this.settingsValues });
        // ★ 跨周期联动：任一 tab 拖动时间轴 → 其它 tab 按**时间**对齐 ✓
        page.onRangeChange = (from, to) => this._broadcastRange(id, from, to);
        // ★ 用户 2026-11-08：开图**先要 K 线**，其余（账户 / 预警 / 收藏 /
        //   模板 / 布局 / 事件圆点）全部**延后**发 —— 以前一上来就排 6 条命令，
        //   后端在主线程逐条处理（favorites 实测 4~7s）→ 图表一直「加载数据」✗
        this._deferCommands([
            ['account_kind', { page: id, symbol }, 0],
            ['trading_state', { symbol }, 0],
            ['alerts', {}, 260],
            ['favorites', {}, 400],
            ['templates', {}, 520],
            ['layouts', { local: false }, 640],
            ['info_symbol_events', { symbol, page: `chart:${symbol}` }, 800],
        ]);
        return id;
    }

    /**
     * 「＋ → 本地图表」：静态 CSV 图表（独立副本，不跟实时看盘共用 ✓）。
     *
     * ★ 本地图表可以**多开**：每个页面一个副本、一个策略（页面标签
     *   「本地图表1」「本地图表2」…，从 1 开始 ✓）。
     * * 带 `name`：已经在某个页面加载过这份 CSV → 直接激活那一页；
     * * 不带 `name`：复用现成的**空白**本地图表页，没有才新建；
     * * 要强制新建一个副本 → `newLocalChart()` ✓
     */
    openLocalChart(name = ''): string {
        if (name) {
            const existing = this._localPageByName(name);
            if (existing) {
                this.activate(existing);
                return existing;
            }
        } else {
            const blank = this._blankLocalPage();
            if (blank) {
                this.activate(blank);
                return blank;
            }
        }
        return this._createLocalChart(name);
    }

    /** 策略实验室：本地图表打开数据 + 编辑器打开生成策略 ✓ */
    openStrategyInLocalChart(path: string, name = ''): void {
        if (!path) {
            this.toast('warning', '策略文件路径为空');
            return;
        }
        const id = this.openLocalChart(name);
        const page = this.pages.get(id);
        if (page instanceof LocalChartPage) {
            page.openEditor();
            // 打开编辑器后让编辑器所在底部面板最大化 ✓
            page.toggleDockMaximize(true);
        }
        this.send('editor_open', { path });
    }

    /** 新建一个**本地图表副本**（标签「本地图表N」，从 1 开始 ✓） */
    newLocalChart(name = ''): string {
        return this._createLocalChart(name);
    }

    /**
     * 复制当前本地图表页：**同布局 + 同每格 CSV**，不带指标 / 策略 ✓
     *
     * A/B 对比用：复制一份后在新页上加另一个策略，两页各跑各的。
     */
    duplicateLocalChart(id = ''): string {
        const sourceId = id || this.activeId;
        const source = this.pages.get(sourceId);
        if (!(source instanceof LocalChartPage)) {
            this.toast('warning', '只有本地图表页可以复制');
            return '';
        }
        const names = source.cellNames;
        if (!names.some((name) => !!name)) {
            this.toast('warning', '这一页还没有选择本地数据，无法复制');
            return '';
        }
        const newId = this._createLocalChart('');
        const page = this.pages.get(newId);
        if (!(page instanceof LocalChartPage)) return newId;
        page.setLayoutSpec(source.layoutSpec, false);
        names.forEach((name, cell) => {
            if (name) this.send('local_load', { name, cell, page: newId });
            this.send('info_symbol_events', { symbol: name, page: newId });
        });
        this.toast('success', `已复制为 ${this.tabs.get(newId)?.label || ''}`);
        return newId;
    }

    /** 下一个可用的「本地图表N」编号（1 起；排除指标 / 策略图表页 ✓） */
    /**
     * 记住买卖盘总开关（`ticket_visible_on`）+ 通知后端按格订阅 / 退订 ✓
     *
     * 用户 2026-11-04：工具栏「买卖盘」是**唯一**开关，一次控制布局里所有格；
     * 打开时把每格的 `{cell, name}` 交给后端订阅该格合约的盘口 ✓
     */
    private _rememberTicket(visible: boolean,
                            cells: Array<{ cell: number; name: string }>,
                            pageId: string): void {
        this.ticketsOn = !!visible;
        this.send('set_setting', { key: 'ticket_visible_on', value: this.ticketsOn });
        this.send('book_watch', {
            page: pageId, visible: this.ticketsOn, cells: cells || [],
        });
    }

    private _nextLocalChartSeq(): number {
        const used = new Set<number>();
        for (const [id, tab] of this.tabs) {
            if (!id.startsWith('local:')) continue;      // 指标页是 `tv:…` ✓
            if (tab.kind !== 'local') continue;
            const page = this.pages.get(id) as unknown as {
                options?: { tvKey?: string } } | undefined;
            if (page?.options?.tvKey) continue;          // 指标 / 策略图表页 ✓
            const match = /^local:(\d+)$/.exec(id);
            if (match) used.add(Number(match[1]));
        }
        let seq = 1;
        while (used.has(seq)) seq += 1;
        return seq;
    }

    /** 已经加载了这份 CSV 的本地图表页（同一个 CSV 不重复开副本 ✓） */
    private _localPageByName(name: string): string {
        if (!name) return '';
        for (const [id, tab] of this.tabs) {
            if (tab.kind !== 'local') continue;
            const page = this.pages.get(id);
            if (page instanceof LocalChartPage
                    && page.cellNames.includes(name)) {
                return id;
            }
        }
        return '';
    }

    /** 取一个还没选 CSV 的本地图表页（避免点一次多一个空白页 ✓） */
    private _blankLocalPage(): string {
        for (const [id, tab] of this.tabs) {
            if (tab.kind !== 'local') continue;
            const page = this.pages.get(id);
            if (page instanceof LocalChartPage && !page.localDataName) return id;
        }
        return '';
    }

    /** 页面实例 → 页签 id（改标签用 ✓） */
    private _pageIdOf(page: unknown): string {
        if (!page) return '';
        for (const [id, item] of this.pages) {
            if (item === page) return id;
        }
        return '';
    }

    /** 本地图表页实例（按页签 id ✓） */
    private _localPageById(id: string): LocalChartPage | null {
        if (!id) return null;
        const page = this.pages.get(id);
        return page instanceof LocalChartPage ? page : null;
    }

    /** 本地图表页实例（按补丁里的 CSV 名路由 ✓） */
    private _localPagesFor(name: string): LocalChartPage[] {
        const all = [...this.pages.values()].filter(
            (page): page is LocalChartPage => page instanceof LocalChartPage);
        const exact = all.filter((page) => name
            && page.cellNames.includes(name));
        if (exact.length) return exact;
        // 名字对不上（空白页 / 旧补丁）→ 只有一个页面时退回它 ✓
        // （多开时不乱画到别的页面上 ✗）
        return all.length === 1 ? all : [];
    }

    private _createLocalChart(name = ''): string {
        if (this.tabs.size >= MAX_CHART_TABS + 1) {
            this.toast('warning',
                `最多同时打开 ${MAX_CHART_TABS} 个图表，请先关掉一些`);
            return '';
        }
        // ★ 编号 = 当前真正打开的本地图表里**最小的空闲序号**（1 起）：
        //   关掉全部本地图表后再新建，还是「本地图表1」（不再是 4 号 ✗）；
        //   「指标和策略」卡片打开的图表页（`tv:` / 带 `tvKey`）**不参与编号** ✓
        const seq = this._nextLocalChartSeq();
        const id = `local:${seq}`;
        const label = `本地图表${seq}`;
        // ⚠ App/AccountDock 在**构造期间**就会发 `account` 命令；这时闭包里的
        //   `page` 还在 TDZ（`Cannot access 'page' before initialization` ✗）。
        //   用 ref + 函数取当前数据名，构造完再赋值 ✓
        let pageRef: LocalChartPage | null = null;
        const currentSymbol = () => pageRef?.symbol || name;
        const page = new LocalChartPage({
            symbol: name || '',
            pageId: id,                     // ★ 补丁按页路由（多开本地图表 ✓）
            theme: this.theme,
            // 编辑器打开时问一次：LSP 就绪就用，否则静默降级 ✓
            lsp: () => this.lspInfo || undefined,
            cycle: 60,
            onCycleChange: () => undefined,      // 周期固定，禁用 ✓
            onChartTypeChange: (kind) => pageRef?.setChartType(kind),
            onIndicatorMenu: () => this.send('indicator_menu', {
                symbol: pageRef?.symbolForCell(pageRef.activeCellIndex)
                    || currentSymbol(), local: true,
            }),
            onCommand: (cmd, payload) => {
                // ★ 持仓 / 委托行右键（平 / 反手 / 全平 / 撤单）走的是真实
                //   交易通道的命令名（`position_action` / `order_action`）→
                //   本地图表必须转到 `local_account_action`，否则后端按
                //   真实账户处理 → 提示"交易未启用"（用户 2026-11-21 ✗）
                const localCmd = cmd === 'add_indicator'
                    ? 'local_add_indicator'
                    : (cmd === 'remove_indicator'
                        ? 'local_remove_indicator'
                        : (cmd === 'account_action'
                            || cmd === 'position_action'
                            || cmd === 'order_action'
                            ? 'local_account_action'
                            : (cmd === 'account' ? 'local_account' : cmd)));
                const body = (payload || {}) as Record<string, unknown>;
                const cell = Number(body.cell ?? pageRef?.activeCellIndex ?? 0);
                // ★ 指标命令按**格**取数据名：格 2 的 MA 不能用格 1 的 CSV 算
                //   （旧代码取 page.symbol，多布局下永远是第一格 ✗）
                const cellSymbol = pageRef?.symbolForCell(cell) || '';
                const indicatorCmd = cmd === 'add_indicator'
                    || cmd === 'remove_indicator';
                this.send(localCmd, {
                    ...body,
                    symbol: (indicatorCmd && cellSymbol)
                        ? cellSymbol : (body.symbol || currentSymbol()),
                    cell,
                    local: true,
                    // ★ 本页的页签 id：后端按「页 + 格」存指标 / 策略
                    //   （多开时两份副本加载同一份 CSV 也各自独立 ✓）
                    page: id,
                });
            },
            onAddIndicator: (key, params) => {
                const cell = pageRef?.activeCellIndex ?? 0;
                this.send('local_add_indicator', {
                    symbol: pageRef?.symbolForCell(cell) || currentSymbol(),
                    key, params: params || {},
                    cell,
                    local: true,
                    page: id,
                });
            },
            onToast: (level, text) => this.toast(level, text),
            onAiAnalyze: (request) => this.analyzeChartWithPi(request),
            favorites: this.favorites,
            strategyFavorites: this.strategyFavorites,
            onStrategy: (path, mode) => this.openStrategyLab(path, mode),
            onTicketAll: (visible, cells) =>
                this._rememberTicket(visible, cells, id),
            ticketVisibleOf: () => this.ticketsOn,
        });
        pageRef = page;
        page.element.style.display = 'none';
        this.stack.appendChild(page.element);
        this.pages.set(id, page);
        (page as unknown as {
            setChartConfig?: (values: Record<string, unknown>) => void;
        }).setChartConfig?.({ ...this.settingsValues });
        this._addTab({ id, label, kind: 'local' });
        this.activate(id);
        if (name) this.home?.recordRecent(name, name, 'local');
        page.applyTheme(this.theme);
        page.setSettings({ ...this.settingsValues });
        // ★ 先要数据（K 线），其余延后（和实时图表一致 ✓ v1.3.7-67）
        this.send('local_list', {});
        this.send('local_account', { symbol: name });
        if (name) this.send('local_load', { name, cell: 0, page: id });
        this._deferCommands([
            ['layouts', { local: true }, 0],
            ['favorites', {}, 200],
            ['templates', {}, 320],
            ['info_symbol_events', { symbol: name, page: id }, 480],
        ]);
        return id;
    }

    // ------------------------------------------------------------- strategy lab
    /** 编辑器「策略回测 / 参数优化」→ 独立策略 Tab（原本地图表保留）✓ */
    openStrategyLab(path: string,
                    mode: 'backtest' | 'optimize' = 'backtest'): string {
        const file = String(path || '');
        if (!file) return '';
        for (const page of this.strategyPages.values()) {
            if (page.file === file && page.mode === mode) {
                this.activate(page.id);
                return page.id;
            }
        }
        const id = `strategy:${mode}:${++this.strategySeq}`;
        // ★ 策略回测 / 优化的「原本地图表」：优先当前本地图表页，
        //   否则取任意一个（本地图表可多开 → 不再写死 `local:new` ✗）
        const anyLocal = [...this.tabs.values()].find(
            (tab) => tab.kind === 'local');
        const source = this.activeId.startsWith('local:')
            ? this.activeId
            : (anyLocal ? anyLocal.id : this.activeId);
        const name = file.replace(/^.*[\\/]/, '').replace(/\.py$/i, '') || '策略';
        const page = new StrategyLabPage({
            id, file, mode, theme: this.theme, sourceId: source,
            // ★ 「图表字体大小」设置已删除：字号用默认 13
            //   （整体放大靠「界面缩放」→ 所有像素一起缩放 ✓ 用户 2026-12-08）
            fontSize: 13,
            crosshairColor: String(this.settingsValues.chart_color_crosshair || ''),
            onCommand: (cmd, payload) => this.send(cmd, {
                ...(payload || {}), id,
            }),
            onExit: () => this.closeTab(id),
            onToast: (level, text) => this.toast(level, text),
            onWriteParams: (params) => {
                const sourcePage = this.pages.get(source);
                if (sourcePage instanceof LocalChartPage) {
                    sourcePage.openEditor();
                    sourcePage.editorPanel?.applyParams(file, params);
                } else {
                    this.toast('warning', '找不到原本地图表编辑器');
                }
            },
        });
        page.hide();
        this.strategyPages.set(id, page);
        this.strategySources.set(id, source);
        this.pages.set(id, page);
        this.stack.appendChild(page.element);
        this._addTab({
            id,
            label: `${mode === 'optimize' ? '优化' : '回测'}: ${name}`,
            kind: 'strategy',
        });
        this.activate(id);
        this.send('strategy_start', { id, file, mode });
        return id;
    }

    closeTab(id: string): void {
        if (id === HOME_TAB_ID) return;       // 首页固定，不可关闭 ✓
        const sourceTab = this.strategySources.get(id) || '';
        const page = this.pages.get(id);
        // ★ 任何一页的销毁逻辑抛错都**不能**阻止删页签 / 摘 DOM
        //   （用户 2026-11-08：新建的左右布局图表页关不掉 ✗）
        try {
            // ★ 关页 → 后端退订这一页所有格的买卖盘（省 5 档订阅 ✓）
            if (page instanceof ChartPage || page instanceof LocalChartPage) {
                this.send('book_watch', { page: id, clear: true });
            }
            if (page instanceof ChartPage) {
                // ★ 关页必须**无论 destroy 成功与否**都摘掉 DOM（用户 2026-11-08：
                //   新建的图表页关不掉，留一个空白页挡住其它页 ✗）
                try {
                    page.destroy();
                } catch (error) {
                    console.warn('[desk] 图表页销毁失败', error);
                }
                // ★ 同一合约开多页时，关掉其中一页**不能**让后端把订阅退掉
                //   （否则剩下那一页直接停更 ✗）
                const stillUsed = [...this.pages.entries()].some(
                    ([key, other]) => key !== id
                        && other instanceof ChartPage
                        && other.symbol === page.symbol);
                if (!stillUsed) {
                    this.send('close_chart', { symbol: page.symbol });
                }
            } else if (page instanceof LocalChartPage) {
                try {
                    page.destroy();
                } catch (error) {
                    console.warn('[desk] 本地图表销毁失败', error);
                }
            } else if (page instanceof StrategyLabPage) {
                this.send('strategy_cancel', { id });
                page.destroy();
                this.strategyPages.delete(id);
                this.strategySources.delete(id);
                // ★ 关掉回测 / 优化页 → 编辑器里的「策略回测 / 参数优化」要能再点 ✓
                this._refreshEditors();
            } else if (page instanceof SettingsPage) {
                this.settingsPage = null;
                this.settingsButton?.classList.remove('on');
            } else if (id === LOG_TAB_ID) {
                this.logPage = null;          // 关掉后重新打开会带最新缓冲 ✓
            } else if (id === WORKSPACE_TAB_ID) {
                this.workspacePage = null;
            } else if (id === REPLAY_LAB_TAB_ID) {
                this.replayLabPage = null;
            } else if (id === ALERT_CENTER_TAB_ID) {
                this.alertCenter = null;
            } else if (id === WORKBENCH_TAB_ID) {
                this.workbenchPage = null;
            } else if (id === RESEARCH_TAB_ID) {
                this.researchPage = null;
            } else if (id === LAB_TAB_ID) {
                this.labPage = null;
            } else if (id === DATAHUB_TAB_ID) {
                this.datahubPage = null;
            } else if (id === OPS_TAB_ID) {
                this.opsPage = null;
            } else if (id === INFO_TAB_ID) {
                this.infoPage = null;
            } else if (id === SYMBOL_INFO_TAB_ID) {
                this.symbolInfoPage = null;
            } else if (id === QUOTE_TAB_ID) {
                this.quoteRequested = false;
                this.quotePage = null;
                this.preview?.hide();
                this.preview?.element.remove();
                this.preview = null;
            }
        } catch (error) {
            console.warn('[desk] 关页出错（已强制清理）', id, error);
        }
        for (const [url, tabId] of [...this.webTabs]) {
            if (tabId === id) this.webTabs.delete(url);
        }
        page?.element.remove();
        this.pages.delete(id);
        this.tabs.delete(id);
        this.buttons.get(id)?.remove();
        this.buttons.delete(id);
        if (this.localCellsSyncedId === id) {
            // 关的是正在同步的本地图表页 → 通知后端清掉「第几格 → CSV」
            // （否则关完页后残留的格子映射会把补丁推到别的页 ✗）
            this.localCellsSyncedId = '';
            this.send('local_cells', { page: id, closed: true, cells: [] });
        }
        this.workspacePage?.refresh();          // 图表工作台列表跟着刷新 ✓
        if (this.activeId !== id) return;
        if (sourceTab && this.tabs.has(sourceTab)) {
            this.activate(sourceTab);
            return;
        }
        // ★ 关掉的是**当前页** → 跳它的「后一个」；它是最后一个就跳「前一个」
        //   （以前一律回首页，用户抱怨关一个就跑去首页 ✗）
        const order = [...this.tabs.keys()];
        const index = order.indexOf(id);
        const neighbour = order[index + 1] || order[index - 1] || '';
        if (neighbour && neighbour !== HOME_TAB_ID) {
            this.activate(neighbour);
            return;
        }
        if (this.tabs.has(HOME_TAB_ID)) {
            this.activate(HOME_TAB_ID);
            return;
        }
        const fallback = [...this.tabs.keys()].pop();
        if (fallback) this.activate(fallback);
        // ★ 所有页面都关掉了 → 回首页（没打开就直接打开 ✓）
        //   以前会再新建一个本地图表（关了图表 1 又出来图表 2 ✗）
        else this.openHome();
    }

    activate(id: string): void {
        if (!this.tabs.has(id)) return;
        closeMenu();
        if (id !== QUOTE_TAB_ID) this.preview?.hide();
        // ★ 离开报价页 → 可见范围为空 → 后端把股票订阅全退掉
        //   （富途正股额度只有 100，不退就会越滚越多 ✗）
        if (this.activeId === QUOTE_TAB_ID && id !== QUOTE_TAB_ID) {
            this.send('visible', { keys: [], hidden: true });
        }
        this.activeId = id;
        for (const [key, button] of this.buttons) {
            button.classList.toggle('on', key === id);
        }
        this._scrollTabIntoView(this.buttons.get(id));
        // 图表页：如果还没画过日历圆点 → 补一次（页面早开、日历后到 ✓）
        this._ensureCalendarForPage(id);
        // ★ 同一合约开多页时，后端补丁只喂**激活页**（见 `_chartPageFor`）→
        //   切过去要补一次快照，否则那一页是空的 / 停在旧数据上（用户实测 ✗）
        // ★ 不再「重开一次」兜底：同合约的行情补丁现在会**广播给每一页**
        //   （见 `_chartPagesFor`），不需要每次切页都重发 `open_chart`
        //   —— 以前那招会反复用**短帧**覆盖图表，表现为 K 线闪一下又没了 ✗
        // ★ 切到某一页（重新打开实时图表 / 本地图表）→ 它的编辑器补连 LSP
        //   （用户实测 2026-11-18：除第一个编辑器外都是「LSP 未启用」✗）
        try {
            const panel = (this.pages.get(id) as unknown as {
                editorPanel?: EditorPanelLike;
            } | undefined)?.editorPanel;
            panel?.refreshLsp?.(true);
        } catch { /* ignore */ }
        for (const [key, page] of this.pages) {
            if (page instanceof SettingsPage) {
                page.element.style.display = key === id ? 'flex' : 'none';
                continue;
            }
            try {
                if (key === id) page.show();
                else page.hide();
            } catch (error) {
                // 某一页 show/hide 抛错不能连累其它页（否则会“压住”界面 ✗）
                console.warn('[desk] 页面显隐失败', key, error);
                if (key !== id) page.element.style.display = 'none';
            }
        }
        // ★ 上报"哪些页面可见"：首页 / 报价页没打开时后端**不拉报价**
        //   （实盘 query_quotes 可能卡几秒，后台空转会把界面拖住 ✓）
        this.send('ui_state', {
            home: id === HOME_TAB_ID,
            quote: id === QUOTE_TAB_ID,
            chart: (this.tabs.get(id) || {} as { kind?: string }).kind === 'chart',
        });
        // ★ 首页可见性：不可见时后端停止刷新 home；避免离线时加载 ✓
        const homeVisible = id === HOME_TAB_ID;
        if (homeVisible !== this.homeActive) {
            this.homeActive = homeVisible;
            if (this.initialRouted) {
                this.send('home', { active: homeVisible });
            }
        }
        // ★ 用户要求（2026-11-21）：打开首页 / 从其它页面切回首页 → **刷新一次**
        //   事件日历；点右上角 ⟳ 也刷新；其它情况（后台节拍 / 补丁推送）不刷新 ✓
        if (id === HOME_TAB_ID) {
            this.send('home_calendar', {});
        }
        const page = this.pages.get(id);
        // 图表 / 本地图表 / PI 页都实现了 resize() → 切页时重新量一次 ✓
        const resizePage = (page as unknown as { resize?: () => void } | null)
            ?.resize;
        if (typeof resizePage === 'function') {
            try { resizePage.call(page); } catch { /* ignore */ }
        }
        // ★ 多开本地图表：切到某一页时把「第几格 → 哪个 CSV」报给后端，
        //   否则策略线 / 回放补丁会按上一页的格号推 ✗
        if (page instanceof LocalChartPage && this.localCellsSyncedId !== id) {
            this.localCellsSyncedId = id;
            this.send('local_cells', {
                page: id,
                cells: page.cellNames.filter((name) => !!name),
            });
        }
    }

    // ------------------------------------------------------------- quote page
    /** 左键气泡（首页 / 报价页共用；按需创建，**不**建报价页 ✓） */
    private _ensurePreview(): SymbolPreview {
        if (!this.preview) {
            this.preview = new SymbolPreview((symbol) => this.send(
                'open_chart', { symbol, cycle: undefined }));
            this.root.appendChild(this.preview.element);
        }
        return this.preview;
    }

    /** 行情报价 / 右键「加入自选」→ 加进某个分组（自选 / 自建分组 ✓） */
    addToWatchGroup(groupId: string, symbol: string): void {
        if (!symbol || !groupId) return;
        addToGroup(groupId, symbol);
        this.home?.refreshWatch();
        // 让后端补这些合约的报价（首页自选行才有价 ✓）
        const symbols = new Set<string>();
        for (const group of writableGroups()) {
            for (const item of groupSymbols(group.id)) symbols.add(item);
        }
        this._syncHomeSymbols();
        this.toast('success', `已加入自选：${symbol}`);
    }

    /**
     * 把「收藏 + 各分组手动加入」的合约同步给后端 ✓
     *
     * 后端会把它们并进首页自选，**每 2 秒跟着刷新**（迷你图 / 自选行实时 ✓）
     */
    private _syncHomeSymbols(): void {
        const symbols = new Set<string>(watchFavorites());
        for (const group of writableGroups()) {
            for (const item of groupSymbols(group.id)) symbols.add(item);
        }
        this.send('home_symbols', { symbols: [...symbols] });
        this.send('watch_set', watchSnapshot());     // ★ 顺便落盘 ✓
    }

    private _createQuotePage(): QuotePage {
        const page = new QuotePage({
            favorites: watchFavorites(),
            onToggleFavorite: (symbol) => {
                toggleWatchFavorite(symbol);
                this.home?.refreshWatch();
                this._syncHomeSymbols();
                return watchFavorites();
            },
            onRowClick: (key, row, at) => this.send('row_click', {
                symbol: key, name: row?.name, x: at.x, y: at.y,
            }),
            onRowDoubleClick: (key, row) => this.send('open_chart', {
                symbol: key, name: row?.name, cycle: undefined,
            }),
            onRowContext: (key, row, event) => this.send('context_menu', {
                symbol: key, name: row?.name,
                x: Math.round(event.clientX), y: Math.round(event.clientY),
            }),
            onFilterChange: (filter) => {
                // 换交易所 / 换类型 → 旧的那批股票立刻退订 ✓
                this.send('visible', { keys: [], hidden: true });
                this.send('filter', filter);
            },
            onVisibleChange: (keys) => this.send('visible', { keys }),
            onRefresh: () => this.send('reload_contracts', {}),
            onExportEmpty: () => this.toast('warning', '当前列表没有数据'),
            onGlobalSearch: (text) => this.send('symbol_search', { text }),
            onTickerSetting: (key, value) => this.send('set_setting', {
                key, value,
            }),
            onTickerRefresh: () => this.send('ticker_refresh', {}),
            onOpenSymbol: (symbol, name) => this.send('open_chart', {
                symbol, name,
            }),
            onExportHistory: () => this.send('exports', {}),
            onOpenExport: (path, folder) => this.send('open_export', {
                path, folder: !!folder,
            }),
            onExportRemove: (path) => this.send('export_remove', { path }),
            onExportClear: () => this.send('exports_clear', {}),
            onExportCsv: (filename, text) => {
                this.send('export_csv', { name: filename, text });
                return true;
            },
        });
        page.element.classList.add('on');
        this.stack.appendChild(page.element);
        this.pages.set(QUOTE_TAB_ID, page);
        this.quotePage = page;
        page.setSettings?.({ ...this.settingsValues });
        page.applyTheme(this.theme);          // ★ 报价页后建也要跟主题 ✓
        // 左键气泡（挂在 root 上：切换 tab 也保留倒计时 ✓）
        this._ensurePreview();
        return page;
    }

    private _rememberNames(rows: Array<Record<string, unknown>> | undefined):
        void {
        for (const row of rows || []) {
            const symbol = String(row?.symbol || '');
            const name = String(row?.name || '').trim();
            if (symbol && name) this.symbolNames.set(symbol, name);
        }
        // 已打开的实时图表也刷新一次水印（名称可能刚到 ✓）
        this.pages.forEach((page) => {
            if (page instanceof ChartPage) {
                (page as unknown as { refreshWatermark?: () => void })
                    .refreshWatermark?.();
            }
        });
    }

    // ------------------------------------------------------------- patches
    /** Single entry point used by every backend (`window.__desk.applyPatch`). */
    applyPatch(patch: Record<string, any>): void {
        if (!patch || typeof patch !== 'object') return;
        switch (patch.type) {
            case 'boot':
                this.autoHome = !!patch.home;
                // 编辑器要的 jedi LSP：启动时就拉起来（幂等、几十毫秒 ✓）
                this.send('lsp_start', {});
                if (patch.theme) this.applyTheme(patch.theme);
                // ★ 版本号来自后端（`minibt.__version__`）：
                //   以前前端写死 `1.3.3`（实际 1.4.0 ✗，用户 2026-12-08）
                if (patch.version) {
                    this.version = String(patch.version);
                    this.settingsPage?.setVersion(this.version);
                }
                if (patch.markets) {
                    this.markets = {
                        futures: !!patch.markets.futures,
                        stocks: !!patch.markets.stocks,
                        crypto: !!patch.markets.crypto,
                        crypto_detail: patch.markets.crypto_detail || {},
                        ctp: !!patch.markets.ctp,
                        xtp: !!patch.markets.xtp,
                        offline: !!patch.markets.offline,
                        no_service: !!patch.markets.no_service,
                    };
                    this.home?.setMarkets(this.markets);
                }
                // ★ title 是**窗口 / 浏览器标题**，不再拿来改「行情报价」
                //   页签（用户要求：标题栏 = minibt桌面端，页签仍是行情报价 ✓）
                if (patch.title) document.title = String(patch.title);
                this._routeInitial();
                // ★ 启动动画收尾：boot 补丁 = 后端已就绪 + 首页已选好 →
                //   下一帧淡出 `#desk-splash`（别关早了留白 ✗）
                this._dismissSplash();
                break;
            case 'session':
                this._restoreSession(patch);
                break;
            case 'markets': {
                // 登录成功 / 断线 → 数据源状态、首页、菜单立刻更新 ✓
                const markets = patch.markets || {};
                this.markets = {
                    futures: !!markets.futures,
                    stocks: !!markets.stocks,
                    crypto: !!markets.crypto,
                    crypto_detail: markets.crypto_detail || {},
                    ctp: !!markets.ctp,
                    xtp: !!markets.xtp,
                    offline: !!markets.offline,
                    no_service: !!markets.no_service,
                };
                this.home?.setMarkets(this.markets);
                this._setStatus();
                break;
            }
            case 'login': {
                // ★ 只在登录框**开着**时更新它（别被后台补丁弹出来 ✗）
                const dialog = this.login;
                if (!dialog) break;
                dialog.setTheme(this.theme);
                const kind = ((patch.kind === 'stocks'
                    || patch.kind === 'crypto' || patch.kind === 'ctp'
                    || patch.kind === 'xtp')
                    ? patch.kind : 'futures') as LoginKind;
                if (patch.saved) {
                    const saved = patch.saved as Record<string, any>;
                    if (Object.keys(saved).length) {
                        this.loginCache[kind] = { ...saved };
                    }
                    dialog.setSaved(kind, saved);
                }
                else dialog.setState(patch);
                break;
            }
            case 'categories':
                // ★ 市场 chips（期货 / 股票 / 加密货币）；**不是** markets
                //   （那个是行情源连接状态，见 `patch_markets` ✓）
                if (!this.quoteRequested) { this._queueQuote(patch); break; }
                this._ensureQuoteTab();
                this.quotePage?.setCategories(patch.items || [],
                                              patch.current);
                break;
            case 'types':
                if (!this.quoteRequested) { this._queueQuote(patch); break; }
                this._ensureQuoteTab();
                this.quotePage?.setTypes(patch.items || [], patch.current);
                break;
            case 'exchanges':
                if (!this.quoteRequested) { this._queueQuote(patch); break; }
                this._ensureQuoteTab();
                this.quotePage?.setExchanges(patch.items || [], patch.current);
                break;
            case 'option_mode':
                if (!this.quoteRequested) { this._queueQuote(patch); break; }
                this.quotePage?.setOptionMode(!!patch.on);
                break;
            case 'rows_loading': {
                if (!this.quoteRequested) { this._queueQuote(patch); break; }
                this._ensureQuoteTab();
                this.quotePage?.setLoading(true, String(patch.text || ''));
                break;
            }
            case 'rows':
                this._rememberNames(patch.rows);
                if (!this.quoteRequested) { this._queueQuote(patch); break; }
                if (patch.rows?.length) {
                    if (patch.replace === false) {
                        // chunked streaming of the first payload
                        this.quotePage?.appendRows(patch.rows);
                    } else {
                        this.quotePage?.setRows(patch.rows);
                    }
                } else if (patch.replace) {
                    this.quotePage?.setRows([]);
                }
                break;
            case 'rows_update':
                this._rememberNames(patch.rows);
                if (!this.quoteRequested) { this._queueQuote(patch); break; }
                if (patch.rows?.length) this.quotePage?.updateRows(patch.rows);
                break;
            case 'ticker':
                if (!this.quoteRequested) { this._queueQuote(patch); break; }
                if (patch.items?.length) this.quotePage?.setTicker(patch.items);
                break;
            case 'home':
                this.home?.setPayload(patch as never);
                break;
            case 'home_calendar':
                // ★ 首页「事件日历」：今天**还没发生**的财经事件（时间 / 事件 / 前值 ✓）
                this.home?.setCalendar(patch as never);
                break;
            case 'home_update':
                this.home?.setUpdate(patch as never);
                break;
            case 'home_account':
                this.homeAccount = (patch.account || {}) as Record<string, unknown>;
                this.home?.setAccount(patch.account as never);
                break;
            case 'watch': {
                applyWatchState({
                    favorites: (patch.favorites || []) as string[],
                    groups: (patch.groups || []) as never,
                    pins: (patch.pins || {}) as never,
                });
                this.quotePage?.setFavorites(watchFavorites());
                this.home?.refreshWatch();
                // ★ 启动时拿到「上次保存的收藏 / 分组」→ 告诉后端去拉报价
                //   （否则首页收藏行 / 迷你图一直是 `--` ✗）
                const symbols = new Set<string>(watchFavorites());
                for (const group of writableGroups()) {
                    for (const item of groupSymbols(group.id)) symbols.add(item);
                }
                if (symbols.size) {
                    this.send('home_symbols', { symbols: [...symbols] });
                }
                break;
            }
            case 'web_page':
                this.setWebPage(patch as never);
                break;
            case 'lsp': {
                const prevUrl = this.lspInfo?.url || '';
                this.lspInfo = patch.status === 'ready' && patch.url
                    ? {
                        url: String(patch.url),
                        root: String(patch.root || ''),
                        minibtPath: String(patch.minibt_path || ''),
                        sysPathCount: Number(patch.sys_path_count) || 0,
                    }
                    : null;
                this.lspStatus = String(patch.status || '');
                this.lspError = String(patch.error || '');
                // ★ LSP 晚到（启动时编辑器已经建好）→ 补连，否则状态栏永远
                //   「LSP 未启用」、补全 / 悬停全哑（用户实测 2026-11-18 ✗）
                if (this.lspInfo?.url) {
                    // 地址变了 = 后端 LSP 重启过 → 强制重连（旧 socket 已断 ✓）
                    const force = !!prevUrl && prevUrl !== this.lspInfo.url;
                    for (const panel of this._editorPanels()) {
                        try {
                            panel.refreshLsp?.(force);
                        } catch { /* ignore */ }
                    }
                }
                if (this.lspStatus === 'missing') {
                    this.toast('warning',
                               `编辑器智能提示不可用：${this.lspError}`,
                               [], undefined, 'top');
                }
                break;
            }
            case 'alert':            // 体检不通过 / 加到图表失败 → 弹窗提醒 ✓
                this.showAlert(patch as unknown as {
                    title?: string; message?: string; detail?: string;
                    level?: string;
                });
                break;
            case 'tv_list':
                this.tvPage?.setList(patch as never);
                break;
            case 'tv_snapshot':
                this.tvPage?.setSnapshot(patch as never);
                break;
            case 'tv_card_reload':
                // 单张卡片重载完成 → 换图 + 刷新列表（排序 / 计数不变 ✓）
                if (patch.ok) this.tvPage?.refresh();
                break;
            case 'tv_star': {
                const key = String(patch.key || '');
                const on = !!patch.on;
                // ★ 同步「指标和策略」图表页的 ⭐ 按钮 + 页签上的 ★ ✓
                for (const [pageId, page] of this.pages) {
                    const target = page as unknown as {
                        options?: { tvKey?: string };
                        setStarred?: (value: boolean) => void;
                    };
                    if (target?.options?.tvKey === key) {
                        target.setStarred?.(on);
                        this._setTabStar(pageId, on);
                    }
                }
                if (patch.query) break;          // 只读查询，不用刷新列表 ✓
                this.tvPage?.refresh();
                break;
            }
            case 'tv_group_add':
            case 'tv_group_remove':
                // 分组列表变了 → 下拉框 / 当前列表一起刷新 ✓
                this.tvPage?.setGroups(patch as never);
                break;
            case 'tv_source': {
                // 只读原始码 → 交给「指标图表页」的只读代码视图 ✓
                const page = this.pages.get(String(patch.page || ''))
                    || (this.pages.get(this.activeId) as unknown);
                (page as unknown as {
                    openReadonlySource?: (name: string, text: string) => void;
                } | null)?.openReadonlySource?.(
                    String(patch.name || patch.key || ''),
                    String(patch.source || ''));
                break;
            }
            case 'strategy_choice':
                // 文件里有多个 Strategy → 弹窗让用户选（以前默认第一个 ✗）
                this.showStrategyChoice(patch as unknown as Record<string, any>);
                break;
            case 'strategy_manage':
                // 「策略管理」弹窗：所有图表的策略 + 两个运行开关 ✓
                this.showStrategyManage(patch);
                break;
            case 'strategy_live': {
                // 策略实盘 / 模拟盘的运行状态（**可多个**：`items` 每个文件一条 ✓）
                const items = Array.isArray(patch.items) ? patch.items : [];
                const running = items.length
                    ? items.some((item: any) => !!item.running)
                    : !!patch.running;
                const count = items.filter((item: any) => !!item.running).length;
                this._forEditors((page) => (page as never as {
                    setStrategyLive?: (p: Record<string, any>) => void;
                }).setStrategyLive?.(patch));
                // ★ 启动失败（例如缺快期账号 / 缺实盘信息）→ 具体原因由编辑器
                //   面板的 toast 弹出，这里不再报“已停止”（会误导 ✗）
                if (String(patch.error || '')) break;
                this.toast(running ? 'success' : 'info',
                    running
                        ? `策略实盘运行中：${count} 个`
                        : '策略实盘已全部停止');
                break;
            }
            case 'strategy_reload': {
                // 指标参数改了 → 后端重建了 HTML → 让页面重新装载 iframe ✓
                const page = this.strategyPages.get(String(patch.id || ''));
                page?.reloadCharts?.();
                break;
            }
            case 'strategy_check':
                // 体检结果只有**本地图表**（回测 / 优化）用 → 显式窄化 ✓
                this._forEditors((page) => {
                    if (page instanceof LocalChartPage) {
                        page.setStrategyCheck?.(patch);
                    }
                });
                break;
            case 'editor_help':
                this._showEditorHelp(String(patch.text || ''));
                break;
            case 'home_main':
                this.home?.setMainRows(patch as never);
                break;
            case 'home_preview':
                this.home?.setPreviewBars(patch as never);
                break;
            case 'home_symbols':
                this.home?.setUpdate({ rows: patch.rows || [] } as never);
                break;
            case 'strategy_state': {
                const id = String(patch.id || '');
                const page = this.strategyPages.get(id);
                page?.setState(patch);
                // ★ 页签标题用**策略/指标类名**（"回测: 文件名" 不直观 ✗）
                const names = (patch.strategies || []) as Array<{ name?: string }>;
                const first = names.length ? String(names[0].name || '') : '';
                if (first) {
                    const tab = this.tabs.get(id);
                    const label = `${patch.mode === 'optimize' ? '优化' : '回测'}: ${first}`;
                    if (tab && tab.label !== label) {
                        tab.label = label;
                        const button = this.buttons.get(id);
                        const span = button?.querySelector('span');
                        if (span) span.textContent = label;
                    }
                }
                break;
            }
            case 'strategy_result': {
                const page = this.strategyPages.get(String(patch.id || ''));
                page?.setResult(patch as never);
                break;
            }
            case 'strategy_chart': {
                const page = this.strategyPages.get(String(patch.id || ''));
                page?.setChart(patch);
                break;
            }
            case 'strategy_chart_file': {
                const page = this.strategyPages.get(String(patch.id || ''));
                page?.setChartFile(patch);
                break;
            }
            case 'strategy_trades': {
                const page = this.strategyPages.get(String(patch.id || ''));
                page?.setTrades((patch.rows || []) as never);
                break;
            }
            case 'strategy_opt': {
                const page = this.strategyPages.get(String(patch.id || ''));
                page?.setOptimization(patch);
                break;
            }
            case 'strategy_error': {
                const page = this.strategyPages.get(String(patch.id || ''));
                page?.setError(String(patch.message || ''));
                break;
            }
            case 'strategy_progress': {
                const page = this.strategyPages.get(String(patch.id || ''));
                page?.setProgress(Number(patch.current) || 0,
                    Number(patch.total) || 0,
                    String(patch.text || ''));
                break;
            }
            case 'strategy_log': {
                // ★ 回测 / 优化后台日志不能丢：进全局日志页 + 缓冲 ✓
                const text = String(patch.line || patch.text || '');
                const ts = String(patch.ts || '');
                if (text) {
                    this.logBuffer.push({ text, level: 'info', ts });
                    if (this.logBuffer.length > LOG_BUFFER) {
                        this.logBuffer.splice(0,
                            this.logBuffer.length - LOG_BUFFER);
                    }
                    this.logPage?.append(text, 'info', ts);
                }
                break;
            }
            case 'open_tab': {
                // ★ 必须尊重 `page`：同一合约开多页时后端回的是**这一页**的 id
                //   （`chart:X~2`）。以前一律 `openChart(symbol)`（不带 forceNew）
                //   → 按 `chart:X` 去重 → 直接 `activate()` 了**第一页**
                //   ｜表现：点「＋ → 实时图表」建第二 / 第三个后，界面自动
                //   跳回第一个实时图表（用户 2026-11-20 ✗）
                const pageId = String((patch as { page?: string }).page || '');
                if (pageId && this.pages.has(pageId)) {
                    this.activate(pageId);       // 这页已经在了 → 只切过去 ✓
                    break;
                }
                const symbol = String(patch.symbol || '');
                const id = this.openChart(symbol, {
                    name: patch.name, cycle: patch.cycle,
                    forceNew: !!pageId,          // 带 page ⇒ 一定是"另一页" ✓
                });
                if (pageId && id && this.pages.has(id)) {
                    const page = this.pages.get(id);
                    if (page instanceof ChartPage) page.setPageId(pageId);
                }
                break;
            }
            case 'close_tab': {
                // ★ 同合约多页：`page` 精确关那一页（`chart:X~2`）；
                //   只给 `symbol` 时关它的**所有页**（后端 `_on_close_chart` 会
                //   逐页推 patch，这里收到就关 ✓）
                const pageId = String((patch as { page?: string }).page || '');
                if (pageId) {
                    if (this.tabs.has(pageId)) this.closeTab(pageId);
                    break;
                }
                const symbol = String(patch.symbol || '');
                if (!symbol) break;
                for (const id of [...this.tabs.keys()]) {
                    if (id === `chart:${symbol}`) this.closeTab(id);
                }
                break;
            }
            case 'kline': {
                // ★ 同一合约开多页 → **每页都要**（以前只喂激活页，
                //   另一页永远空白 / 停在旧数据 ✗）
                const bars = patch.bars || [];
                const symbol = String(patch.symbol || '');
                for (const page of this._pagesForPatch(patch, symbol)) {
                    if (!(page instanceof ChartPage)) continue;
                    // ★ 没带 `cell` 时按**该合约在这页布局里的格号**落位：
                    //   以前一律 `setBars()`（＝主图格 0）→ 多布局的第一页
                    //   格 0 是策略合约、又被另一页用的本合约 K 线覆盖
                    //   （用户 2026-11-20：第一页"多了一个 ad2612"，且随行情
                    //    一直存在 ✗）
                    let cell = Number(patch.cell ?? -1);
                    if (!(cell >= 0)) {
                        const at = page.cellIndexOf(symbol);
                        if (at > 0) {
                            cell = at;
                        } else if (at < 0 && page.cellCount > 1) {
                            // 多格但不含这个合约 → 这页**不显示**它，别塞进主图 ✗
                            continue;
                        }
                    }
                    if (cell >= 0) {
                        page.setCellBars(cell, bars,
                                         patch.replace !== false,
                                         Number(patch.cycle) || undefined);
                    } else {
                        page.setBars(bars, patch.replace !== false);
                    }
                }
                break;
            }
            case 'duplicate_local_chart': {
                const id = String((patch as { page?: string }).page || '');
                // 页面自己发来的（`page` = 页签 id）→ 复制那一页 ✓
                this.duplicateLocalChart(id && this.pages.has(id)
                    ? id : this.activeId);
                break;
            }
            case 'ui_action': {
                // ★ 后端（`Gui.Desk` / btplot / Bt）让前端**建页面**用的补丁：
                //   页面归前端所有，后端只能"请求"，不能自己建 ✓
                const action = String(patch.action || '');
                const name = String(patch.name || '');
                const file = String(patch.file || '');
                if (action === 'open_local_chart') {
                    // name 为空 = 空白本地图表页（Gui.Desk 策略会随后自动选 CSV）✓
                    this.openLocalChart(name);
                } else if (action === 'open_strategy_lab' && file) {
                    this.openStrategyLab(file,
                        patch.mode === 'optimize' ? 'optimize' : 'backtest');
                } else if (action === 'open_home') {
                    this.openHome();
                } else if (action === 'close_tabs') {
                    // ★ PI 工具：关闭页面 / 编辑器页签 / PI 会话 ✓
                    const kind = String(
                        (patch as { kind?: string }).kind || 'page');
                    const ids = (patch as { ids?: string[] }).ids || [];
                    const all = (patch as { all?: boolean }).all === true;
                    if (kind === 'page') {
                        const targets = all ? [...this.pages.keys()]
                            : ids;
                        for (const item of targets) this.closeTab(item);
                    } else if (kind === 'editor' || kind === 'pi') {
                        type EditorHost = {
                            editorPanel?: {
                                closeTabs?: (kind: string, ids: string[],
                                             all: boolean) => void;
                            };
                        };
                        const panel = (this.pages.get(this.activeId)
                            || null) as EditorHost | null;
                        const editor = panel?.editorPanel
                            || (this.pages.get(HOME_TAB_ID) as
                                EditorHost | null)?.editorPanel;
                        editor?.closeTabs?.(kind, ids, all);
                    }
                } else if (action === 'open_ui') {
                    // ★ PI 工具：打开日志 / 设置 / 命令面板 / 登录 … ✓
                    const target = String(
                        (patch as { target?: string }).target || 'settings');
                    if (target === 'logs') this.openLog();
                    else if (target === 'palette') this.openPalette();
                    else if (target === 'home') this.openHome();
                    else if (target === 'quote') this.openQuote();
                    else if (target === 'workspace') this.openWorkspace?.();
                    else if (target === 'research') this.openResearch();
                    else if (target === 'lab') this.openLab();
                    // ★ v1.3.7-83：四个扩展页都能从 PI 打开 ✓
                    else if (target === 'workbench') this.openWorkbench();
                    else if (target === 'datahub') this.openDataHub();
                    else if (target === 'ops') this.openOps();
                    else if (target === 'schedule') this.openSchedule();
                    else if (target === 'info') this.openInfo();
                    // ★ v1.3.8-5：PI 独立界面（对话 / 编辑代码）—— VS Code 扩展
                    //   用它把 PI 助手直接开在编辑器页签里 ✓
                    else if (target === 'pi') this.openPiWorkspace();
                    else if (target === 'login') {
                        const login = String(
                            (patch as { login?: string }).login
                            || 'futures');
                        this.openLogin(login as never);
                    } else {
                        const section = String(
                            (patch as { section?: string }).section || '');
                        this.openSettings(section || undefined);
                    }
                } else if (action === 'replay') {
                    // ★ PI 工具（desk_replay{local:true}）：本地图表进入回放 ✓
                    const pageId = String(
                        (patch as { page?: string }).page || '');
                    const local = pageId && this.pages.has(pageId)
                        ? this.pages.get(pageId)
                        : this._activeLocalPage();
                    (local as { toggleReplay?: () => void } | null)
                        ?.toggleReplay?.();
                } else if (action === 'book') {
                    // ★ PI 工具（desk_book{action:"open"}）：显示右侧二级报价面板
                    //   （以前只有后端订阅盘口，面板一直是隐藏的 → 看不到 ✗）
                    const pageId = String(
                        (patch as { page?: string }).page || '');
                    const target = pageId && this.pages.has(pageId)
                        ? this.pages.get(pageId)
                        : (this.pages.get(this.activeId) || null);
                    const on = (patch as { on?: boolean }).on;
                    const toggle = (target as {
                        toggleBook?: (visible?: boolean) => boolean;
                    } | null)?.toggleBook;
                    if (typeof toggle === 'function') {
                        const shown = toggle.call(target, on);
                        this.send('book_shown', {
                            page: pageId || this.activeId, on: shown,
                        });
                    } else {
                        this.send('book_shown', {
                            page: pageId || this.activeId, on: false,
                            error: '当前页没有二级报价面板（不是图表页）',
                        });
                    }
                } else if (action === 'draw_toolbox') {
                    // ★ PI 工具（desk_drawings{action:"toolbox"}）：等价右键「画线」
                    const pageId = String(
                        (patch as { page?: string }).page || '');
                    const target = (pageId && this.pages.has(pageId)
                        ? this.pages.get(pageId)
                        : (this._activeChartPage()
                            || this._activeLocalPage()));
                    type ToolBoxHost = {
                        setToolBox?: (on: boolean) => boolean;
                        toggleToolBox?: () => boolean;
                    };
                    const host = target as unknown as ToolBoxHost | null;
                    const want = (patch as { on?: boolean }).on;
                    try {
                        let shown = false;
                        if (typeof host?.setToolBox === 'function'
                            && want !== undefined) {
                            shown = !!host.setToolBox(!!want);
                        } else if (typeof host?.toggleToolBox === 'function') {
                            shown = !!host.toggleToolBox();
                        }
                        this.send('draw_toolbox', {
                            ok: typeof host?.toggleToolBox === 'function',
                            page: pageId || this.activeId, on: shown,
                            error: typeof host?.toggleToolBox === 'function'
                                ? '' : '当前页没有图表（先切到实时 / 本地图表）',
                        });
                    } catch (error) {
                        this.send('draw_toolbox', {
                            ok: false, page: pageId || this.activeId,
                            error: `前端切换画线工具箱失败：${String(error)}`,
                        });
                    }
                } else if (action === 'bars') {
                    // ★ PI 工具（desk_bars）：等价右键「全部K线 / 最新K线 N 根」
                    //   模型不用去改设置里的加载长度 ✓（用户 2026-11-08）
                    const pageId = String(
                        (patch as { page?: string }).page || '');
                    const wantLocal = (patch as { local?: boolean }).local
                        === true;
                    const target = (pageId && this.pages.has(pageId)
                        ? this.pages.get(pageId)
                        : (wantLocal ? this._activeLocalPage()
                            : (this._activeChartPage()
                                || this._activeLocalPage())));
                    type BarsHost = {
                        fitAllBars?: (cell?: number) => void;
                        showLastBars?: (count?: number,
                                        cell?: number) => void;
                        barsCount?: (cell?: number) => number;
                    };
                    const host = target as unknown as BarsHost | null;
                    const mode = String(
                        (patch as { mode?: string }).mode || 'last');
                    const count = Number(
                        (patch as { count?: number }).count || 300);
                    const rawCell = (patch as { cell?: number }).cell;
                    const cell = rawCell === undefined || rawCell === null
                        ? -1 : Number(rawCell);
                    try {
                        if (typeof host?.barsCount !== 'function') {
                            this.send('bars', {
                                ok: false, page: pageId || this.activeId,
                                error: '当前页没有图表（先切到实时 / 本地图表）',
                            });
                        } else {
                            if (mode === 'all') host.fitAllBars?.(cell);
                            else host.showLastBars?.(count, cell);
                            this.send('bars', {
                                ok: true,
                                page: pageId || this.activeId,
                                mode, count, cell,
                                bars: host.barsCount?.(cell) ?? 0,
                            });
                        }
                    } catch (error) {
                        this.send('bars', {
                            ok: false, page: pageId || this.activeId,
                            error: `前端缩放失败：${String(error)}`,
                        });
                    }
                } else if (action === 'screenshot') {
                    // ★ PI 工具（desk_screenshot）：让图表页截图并**把 dataURL 发回后端**
                    //   以前只调 `screenshot()`（那是「下载 PNG」）→ 后端永远等不到
                    //   → `截图超时（前端没响应）` ✗（用户 2026-11-08 实测）
                    const pageId = String(
                        (patch as { page?: string }).page || '');
                    const target = pageId && this.pages.has(pageId)
                        ? this.pages.get(pageId)
                        : (this.pages.get(this.activeId) || null);
                    const capture = (target as {
                        captureScreenshot?: (name?: string) => void;
                    } | null)?.captureScreenshot;
                    const download = (target as {
                        screenshot?: () => void;
                    } | null)?.screenshot;
                    const name = String(
                        (patch as { name?: string }).name || '');
                    try {
                        if (typeof capture === 'function') {
                            capture.call(target, name || undefined);
                        } else if (typeof download === 'function') {
                            download.call(target);
                        } else {
                            // 当前页没有图表（代码页 / 报价页）→ 立刻回空结果，
                            // 免得工具一直等到超时 ✓
                            this.send('screenshot', {
                                dataUrl: '',
                                error: '当前页没有图表（先切到实时 / 本地图表）',
                            });
                        }
                    } catch (error) {
                        this.send('screenshot', {
                            dataUrl: '',
                            error: `前端截图出错：${String(error)}`,
                        });
                    }
                }
                break;
            }
            case 'workbench':
                this.workbenchPage?.apply(patch);
                break;
            case 'pi_cleanup': {
                const removed = Number(
                    (patch as { removed?: number }).removed || 0);
                this.toast(removed ? 'success' : 'info',
                    removed ? `已清理 ${removed} 个重复 / 空会话`
                        : '没有需要清理的会话');
                break;
            }
            case 'ta_signals': {
                const pageId = String((patch as { page?: string }).page || '');
                const target = this.pages.get(pageId)
                    || this._activeChartPage() || this._activeLocalPage();
                (target as unknown as {
                    setTaSignal?: (data: Record<string, unknown>) => void;
                } | null)?.setTaSignal?.(patch as never);
                break;
            }
            case 'ta_snapshot':
            case 'ta_template':
            case 'ta_options': {
                this.symbolInfoPage?.apply(patch);
                break;
            }
            case 'info_symbol_events': {
                const pageId = String((patch as { page?: string }).page || '');
                const target = this.pages.get(pageId)
                    || this._activeChartPage() || this._activeLocalPage();
                (target as unknown as {
                    setSymbolEvents?: (rows: unknown[]) => void;
                } | null)?.setSymbolEvents?.(
                    ((patch as { items?: unknown[] }).items) || []);
                break;
            }
            case 'info_related': {
                this.infoPage?.apply(patch);
                break;
            }
            case 'pi_open_session': {
                // ★ v1.3.8-5：`desk_pi{action:"open"}` → 打开 PI 页并切到那个会话
                const id = String((patch as { id?: string }).id || '');
                if (id) {
                    const page = this.openPiWorkspace();
                    page.editorPanel.openPiSession(id);
                }
                break;
            }
            case 'ai_summary': {
                this.infoPage?.apply(patch);
                // 有会话 → 打开 PI 页看摘要（缓存 / 新生成都可以 ✓）
                const sessionId = String(
                    (patch as { session_id?: string }).session_id || '');
                if (sessionId) {
                    const page = this.openPiWorkspace();
                    page.editorPanel.openPiSession(sessionId);
                }
                break;
            }
            case 'info_macro': {
                this.infoPage?.apply(patch);
                break;
            }
            case 'info_symbol': {
                // 两个页面都可能用：标的资料页优先看 `page` 字段 ✓
                if (String((patch as { page?: string }).page || '')
                    === 'symbol-info:app') {
                    this.symbolInfoPage?.apply(patch);
                } else {
                    this.infoPage?.apply(patch);
                }
                break;
            }
            case 'info_news':
            case 'info_status': {
                if (String((patch as { page?: string }).page || '')
                    === 'symbol-info:app') {
                    this.symbolInfoPage?.apply(patch);
                }
                this.infoPage?.apply(patch);
                // 设置页「资讯数据源」也要看到状态 ✓
                if (patch.type === 'info_status') {
                    this.settingsPage?.setInfoStatus?.(patch);
                }
                break;
            }
            case 'info_calendar': {
                this.infoPage?.apply(patch);
                // ★ 首页「事件日历」用的是同一份数据（带 events 的补丁 ✓）
                const events = (patch as { events?: unknown }).events;
                if (Array.isArray(events) && events.length) {
                    this.home?.setEvents?.(events as never);
                }
                // 宏观日历**不上图**（用户 2026-11-08）：只有标的专属事件才打点 ✓
                break;
            }
            case 'research':
            case 'research_state':
            case 'research_progress':
            case 'research_result':
            case 'research_error':
                this.researchPage?.apply(patch);
                break;
            case 'lab':
                this.labPage?.apply(patch);
                break;
            case 'datahub':
            case 'datahub_progress':
            case 'datahub_quality':
            case 'datahub_result':
            case 'datahub_query':
                this.datahubPage?.apply(patch);
                break;
            case 'ops':
                this.opsPage?.apply(patch);
                // ★ v1.3.7-91：告警通道搬到设置页 → 它也从快照里拿一份 ✓
                this.settingsPage?.setNotify({
                    notify: (patch as { notify?: unknown }).notify || {},
                    alert_rules: (patch as { alert_rules?: unknown })
                        .alert_rules || [],
                    alert_settings: (patch as { alert_settings?: unknown })
                        .alert_settings || {},
                });
                if ((patch as { equity?: unknown }).equity) {
                    this.settingsPage?.setEquity({
                        stats: (patch as { equity?: unknown }).equity,
                    });
                }
                break;
            case 'ops_equity':
                this.settingsPage?.setEquity(patch);
                break;
            case 'ops_token':
            case 'ops_versions':
                this.opsPage?.apply(patch);
                break;
            case 'ops_notify':
                this.opsPage?.apply(patch);
                this.settingsPage?.setNotify({
                    notify: (patch as { notify?: unknown }).notify || {} });
                break;
            case 'ops_alert_log':
                this.alertLogPage?.apply(patch);
                break;
            case 'ops_alert_rules':
                this.settingsPage?.setNotify({
                    alert_rules: (patch as { rules?: unknown }).rules || [],
                    alert_settings: (patch as { settings?: unknown }).settings
                        || {},
                });
                break;
            // ★ v1.3.7-88：定时任务独立成页 —— 它的补丁只给 SchedulePage ✓
            case 'ops_tasks':
            case 'ops_catalog':
            case 'ops_task_output':
            case 'ops_task_export':
            case 'ops_task_import_result':
            case 'ops_holidays':
                this.schedulePage?.apply(patch);
                break;
            case 'preview': {
                const data = patch.data || {};
                if (!this.preview) this._ensurePreview();
                if (patch.hide) {
                    this.preview?.hide();
                } else {
                    this.preview?.show(data, Number(patch.x) || 0,
                                       Number(patch.y) || 0);
                }
                break;
            }
            case 'menu': {
                const items = (patch.items || []) as Array<Record<string, any>>;
                const symbol = String(patch.symbol || '');
                const mapped: Array<{
                    label: string; disabled?: boolean; separator?: boolean;
                    submenu?: MenuItem[];
                    run?: () => void;
                }> = items.map((item) => {
                    // ★ 支持**二级菜单**（「周期 ›」里列所有周期 ✓）
                    const sub = (item.submenu || []) as Array<
                        Record<string, any>>;
                    const entry: {
                        label: string; disabled?: boolean;
                        separator?: boolean; submenu?: MenuItem[];
                        run?: () => void;
                    } = {
                        label: String(item.label || ''),
                        disabled: !!item.disabled,
                        separator: !!item.separator,
                    };
                    if (sub.length) {
                        entry.submenu = sub.map((child) => ({
                            label: String(child.label || ''),
                            run: () => this.send('open_chart', {
                                symbol: patch.symbol,
                                name: patch.name,
                                cycle: child.cycle,
                            }),
                        }));
                    } else {
                        entry.run = () => this.send('open_chart', {
                            symbol: patch.symbol,
                            name: patch.name,
                            cycle: item.cycle,
                        });
                    }
                    return entry;
                });
                // ★ 右键「加入自选 ›」：子菜单 = 自选 + 用户自建的分组
                //   （黑色系 / 有色金属 / 股指期货 / 能源化工 已按用户要求删除 ✓）
                if (symbol) {
                    mapped.push({
                        label: isFavorite(symbol) ? '取消收藏' : '加入收藏',
                        separator: true,
                        run: () => {
                            toggleWatchFavorite(symbol);
                            this.quotePage?.setFavorites(watchFavorites());
                            this.home?.refreshWatch();
                            this._syncHomeSymbols();
                        },
                    }, {
                        label: '加入自选',
                        submenu: writableGroups().map((group) => ({
                            label: group.label,
                            run: () => this.addToWatchGroup(group.id, symbol),
                        })),
                    });
                }
                showMenu(Number(patch.x) || 0, Number(patch.y) || 0, mapped);
                break;
            }
            case 'close_menu':
                closeMenu();
                break;
            case 'settings': {
                const settings = (patch.settings || {}) as Record<string, unknown>;
                this.settingsValues = settings as SettingsValues;
                // ★ 悬浮球颜色（重启 / 别处改过 → 这里恢复 ✓）
                this.piFloat?.setBallColor(
                    String(settings.pi_float_color || ''));
                this._applySettings(settings);          // 缩放 / 主题色 / 图表项 ✓
                // ★ 买卖盘**每次启动 / 新开图表都从「关」开始**（用户 2026-11-05 ✓）
                this.ticketsOn = false;
                this.settingsPage?.setValues({
                    ...this.settingsValues, theme: this.theme,
                });
                // 用户刚才在输入 → setValues 只是记了「待重画」；这里补一次 ✓
                window.setTimeout(() => this.settingsPage?.repaint(), 400);
                this.quotePage?.setSettings?.(settings);
                this.pages.forEach((page) => {
                    if (page instanceof ChartPage
                        || page instanceof LocalChartPage) {
                        page.setSettings(settings);
                    }
                });
                break;
            }
            case 'ai_desk_settings': {
                // ★ PI 操控 desk 的开关（设置页）✓
                this.settingsValues = {
                    ...this.settingsValues,
                    ai_desk_allow: patch.allow !== false,
                    ai_desk_order: patch.order === true,
                } as SettingsValues;
                this.settingsPage?.setValues({
                    ...this.settingsValues, theme: this.theme,
                });
                break;
            }
            case 'ai_audit': {
                // ★ 审计日志 → 设置页显示 ✓
                this.settingsPage?.setAudit(
                    (patch.items || []) as Array<Record<string, unknown>>);
                break;
            }
            case 'sim_analysis': {
                // 设置页「模拟账户」：权益曲线 / 各品种盈亏 / 统计表 ✓
                this.settingsPage?.setSim(patch as never);
                break;
            }
            case 'book': {
                // ★ 多布局：后端按「页 + 格」推（每格自己的合约盘口 ✓）
                //   以前只会找 `chart:${symbol}` 那一页、而且页内只有一个节点
                //   → 多布局买卖盘完全不出现 / 本地图表只有格 1 有 ✗
                const target = patch.page
                    ? this.pages.get(String(patch.page))
                    : this.pages.get(`chart:${patch.symbol}`);
                if (target instanceof ChartPage
                    || target instanceof LocalChartPage) {
                    target.setBook(patch as never,
                                   typeof patch.cell === 'number'
                                       ? patch.cell : undefined);
                }
                break;
            }
            case 'order_detail': {
                // 改单弹窗：交给当前页的交易账户面板（预填原委托 ✓）
                const page = this.pages.get(this.activeId) as unknown as {
                    dock?: { openModifyOrder?: Function };
                } | undefined;
                page?.dock?.openModifyOrder?.(patch as never);
                break;
            }
            case 'position': {
                const sides = {
                    long: (patch.long ?? null) as never,
                    short: (patch.short ?? null) as never,
                };
                const symbol = String(patch.symbol || '');
                // ★ 本地模拟账户的持仓线：本地图表（`local:true`）和
                //   看盘窗口回放都会推这个补丁 ✓
                if (patch.local) {
                    const locals = [...this.pages.values()].filter(
                        (item): item is LocalChartPage =>
                            item instanceof LocalChartPage);
                    const matched = locals.filter(
                        (item) => item.localDataName === symbol);
                    for (const page of (matched.length ? matched : locals)) {
                        // ★ 带格子号 → 画到**那一格**（多布局各自持仓线 ✓）
                        (page as unknown as {
                            setPosition: (p: unknown, cell?: number) => void;
                        }).setPosition(sides, typeof patch.cell === 'number'
                            ? patch.cell : undefined);
                    }
                    break;
                }
                const page = this.pages.get(`chart:${symbol}`)
                    || this._chartPageFor(symbol);
                if (page instanceof ChartPage) {
                    // ★ 多布局：补丁没带 `cell` 时按**合约反查格号**
                    //   （第 2..N 格推的是该格自己的合约 → 不能一律画到第 1 格 ✗）
                    page.setPosition(sides,
                                     this._cellOfPatch(page, patch, symbol),
                                     String((patch as { cell_symbol?: string })
                                         .cell_symbol || symbol));
                }
                break;
            }
            case 'orders': {
                // ★ 挂单线：天勤模拟 → 看盘窗口；本地模拟 → 本地图表 ✓
                const items = (patch.items || []) as never;
                const symbol = String(patch.symbol || '');
                if (patch.local) {
                    const locals = [...this.pages.values()].filter(
                        (item): item is LocalChartPage =>
                            item instanceof LocalChartPage);
                    const matched = locals.filter(
                        (item) => item.localDataName === symbol);
                    for (const page of (matched.length ? matched : locals)) {
                        page.setOrders(items, typeof patch.cell === 'number'
                            ? patch.cell : 0);
                    }
                    break;
                }
                const page = this._chartPageFor(symbol);
                if (page instanceof ChartPage) {
                    // ★ v1.3.8-2：`patch.symbol` 只是"路由到哪一页"；
                    //   这一格的挂单**属于** `cell_symbol` —— 拿主 tab 名去做
                    //   归属校验会永远不匹配 → 空推送被丢 → 挂单线不消失 ✗
                    page.setOrders(items,
                                   this._cellOfPatch(page, patch, symbol),
                                   String((patch as { cell_symbol?: string })
                                       .cell_symbol || symbol));
                }
                break;
            }
            case 'account_kind': {
                // ★ 统一账户目录（快期模拟 / 富途模拟 / TqAccount）
                //   用户 2026-11-05：**首页 / 每个图表页各自独立**
                //   → 带 `page` 只更新那一页；不带 `page` 只更新首页 ✓
                const kindPage = String(
                    (patch as { page?: string }).page || '');
                this.accountKind = patch as never;
                if (!kindPage) {
                    this.home?.setAccount(this._accountKindAsHome() as never);
                    break;
                }
                const kindCell = (patch as { cell?: number }).cell;
                for (const [id, page] of this.pages) {
                    const dock = (page as unknown as {
                        dock?: { setAccountCatalog?: Function; cell?: number };
                        activeCellIndex?: number;
                    }).dock;
                    if (!dock?.setAccountCatalog) continue;
                    if (id !== kindPage
                        && (page as unknown as { options?: { pageId?: string } })
                            .options?.pageId !== kindPage) continue;
                    // ★ 多布局：别的格推来的目录**不能**改当前格的下拉框 ✓
                    if (!(patch as { force?: boolean }).force
                        && typeof kindCell === 'number'
                        && (page as unknown as { activeCellIndex?: number })
                            .activeCellIndex !== kindCell) continue;
                    dock.setAccountCatalog(patch as never);
                }
                break;
            }
            case 'account': {
                if (!patch.symbol) this.home?.setAccount(patch as never);
                const symbol = String(patch.symbol || '');
                // ★ 账户数据是**全局**的（切账户 / 每秒刷新）：
                //   · 没写 symbol → 所有图表页（实时 + 本地）都刷 ✓
                //   · 写了 symbol → 只刷那一页（`_chartPageFor` 找得到就刷）
                //   以前只喂 `ChartPage`（本地图表页被丢掉 → 切账户后面板不动 ✗）
                const kindOf = String((patch as { kind?: string }).kind || '');
                const applyTo = (page: unknown): void => {
                    // ⚠ `_chartPageFor()` 可能返回 **null**（多标签 / 本地页混开）：
                    //   以前这里 `(target as {...}).activeCellIndex` 直接取属性
                    //   → 每拍抛 `Cannot read properties of null (reading
                    //   'activeCellIndex')`，整个账户面板 / 持仓表都不渲染 ✗
                    //   （用户 2026-11-05 截图：交易账户空白 + 满屏 JS 报错）
                    if (!page) return;
                    const target = page as {
                        setAccount?: Function;
                        dock?: { setAccountCatalog?: Function };
                        symbol?: string;
                        cellSymbols?: string[];
                        activeCellIndex?: number;
                    };
                    // ★ 兜底：股票账户数据**不能**刷到期货页（反之亦然）——
                    //   连了富途后，期货图表页曾显示股票账户的资金 / 持仓 ✗
                    // ★ 多布局：`cell` 只喂**当前焦点格**（别格的账户数据丢弃 ✓）
                    const patchCell = (patch as { cell?: number }).cell;
                    const pageCell = target.activeCellIndex;
                    // ★ 用户**主动切换账户**推来的包带 `force` → 不看 cell，
                    //   否则"切了完全没反应"（用户实测 2026-11-18 ✗）
                    const forced = !!(patch as { force?: boolean }).force;
                    if (!forced && typeof patchCell === 'number'
                        && typeof pageCell === 'number'
                        && patchCell !== pageCell) return;
                    // 多布局：按**这一格的合约**判断品种（股票格 / 期货格混排 ✓）
                    const cellSymbols = target.cellSymbols;
                    const single = !cellSymbols || cellSymbols.length <= 1;
                    // ★ 单图：直接用账户补丁自己的合约（`cellSymbols` 可能还没更新）
                    const pageSymbol = String(
                        (single
                            ? String((patch as { symbol?: string }).symbol || '')
                            : (typeof patchCell === 'number'
                                && cellSymbols?.[patchCell]))
                        || target.symbol || '');
                    if (kindOf === 'stock' && pageSymbol
                        && !/^(SH|SZ|HK|US|JP|SSE|SZSE|BSE)\./i.test(pageSymbol)) {
                        return;
                    }
                    if (kindOf === 'futures' && pageSymbol
                        && /^(SH|SZ|HK|US|JP|SSE|SZSE|BSE)\./i.test(pageSymbol)) {
                        return;
                    }
                    target.setAccount?.(patch as never);
                    // ★ 每页的账户目录跟着这一页的 key（下拉框选项才不是空 ✓）
                    const key = String((patch as { key?: string }).key || '');
                    const items = (this.accountKind as unknown as {
                        items?: unknown[] })?.items;
                    if (key && items?.length) {
                        target.dock?.setAccountCatalog?.({
                            ...(this.accountKind as object),
                            active: key,
                        });
                    }
                };
                // ★ 本地图表页**只吃本地模拟账户**（`type: 'local_account'`）：
                //   真实 / 实盘账户补丁不能盖掉它的本地资金卡（用户 2026-11-05 ✓）
                const localOk = String((patch as { type?: string }).type || '')
                    === 'local_account';
                const applyToLocal = (page: unknown): void => {
                    // ★ 双向隔离（用户 2026-11-05 截图：实时图表页显示的是
                    //   本地模拟账户的 100,000，而下拉框写着「快期模拟」✗）：
                    //   · 本地图表页只吃 `local_account`
                    //   · 实时图表页**只吃真实 / 实盘账户**（`local_account`
                    //     补丁不能再盖到实时页上）
                    if (page instanceof LocalChartPage) {
                        if (localOk) applyTo(page);
                        return;
                    }
                    if (localOk) return;
                    applyTo(page);
                };
                if (!symbol) {
                    this.pages.forEach(applyToLocal);
                    break;
                }
                // ★ 补丁带了 `page`（真实页签 id）→ **就发给那一页**：
                //   同一合约开多页（`chart:X~2`）时按 symbol 找会发错页 ✗
                const patchPage = String(
                    (patch as { page?: string }).page || '');
                const pageById = patchPage
                    ? this.pages.get(patchPage) : undefined;
                if (pageById) {
                    applyToLocal(pageById);
                } else {
                    applyTo(this._chartPageFor(symbol));
                    applyToLocal(this._localPageFor(symbol));
                }
                console.info('[account] 补丁', {
                    symbol, page: patchPage,
                    cell: (patch as { cell?: number }).cell,
                    key: (patch as { key?: string }).key,
                    routed: pageById ? patchPage
                        : (this._pageIdOf(this._chartPageFor(symbol)) || ''),
                });
                break;
            }
            case 'log': {
                const text = String(patch.text || '');
                const level = String(patch.level || 'info');
                const ts = String(patch.ts || '');
                // ★ 所有日志：缓冲 + 独立日志页 + 底部面板（三处都有 ✓）
                this.logBuffer.push({ text, level, ts });
                if (this.logBuffer.length > LOG_BUFFER) {
                    this.logBuffer.splice(0,
                        this.logBuffer.length - LOG_BUFFER);
                }
                this.logPage?.append(text, level, ts);
                const page = this._chartPageFor(
                    String(patch.symbol || ''));
                if (page instanceof ChartPage) {
                    page.appendLog(text, level, ts);
                }
                for (const local of this.pages.values()) {
                    if (local instanceof LocalChartPage) local.appendLog(
                        text, level, ts);
                }
                break;
            }
            case 'table_rows': {
                // 表格跟随鼠标：后端按行重算后只更新 tbody ✓
                for (const page of this.pages.values()) {
                    (page as unknown as {
                        setTableRows?: (p: { key?: string;
                            rows?: string[][] }) => void;
                    }).setTableRows?.(patch as never);
                }
                break;
            }
            case 'local_replay_last': {
                // ★ 多周期回放：大周期格"正在合成那根"的指标值（后端重算 ✓）
                const pageId = String(patch.page || '');
                for (const page of this.pages.values()) {
                    if (!(page instanceof LocalChartPage)) continue;
                    if (pageId && this._pageIdOf(page) !== pageId) continue;
                    page.applyReplayLast(patch as never);
                }
                break;
            }
            case 'drawings': {
                // ★ 画线（`合约|周期` 一份）：实时 / 本地图表都可能用到 →
                //   广播给所有页面，由页面按 key 自己挑 ✓
                for (const page of this.pages.values()) {
                    if (page instanceof ChartPage
                        || page instanceof LocalChartPage) {
                        page.applyDrawings(patch as never);
                    }
                }
                break;
            }
            case 'indicator': {
                // ★ 多布局：补丁的 `symbol` 可能是**某一格的合约**（格子合约 ≠
                //   主 tab 名）→ 和 bars / positions 一样按布局反查页面，
                //   否则 `pages.get('chart:<格子合约>')` 找不到、整包丢掉 ✗
                for (const page of this._pagesForPatch(patch,
                                                       String(patch.symbol || ''))) {
                    if (!(page instanceof ChartPage)) continue;
                    page.setIndicators(patch as never);
                    // ★ 页签上显示当前页面的策略（`DCE.pp2609 · test` ✓）
                    if ('strategy' in patch) {
                        const id = this._pageIdOf(page);
                        if (id) {
                            this._syncTabStrategy(id,
                                String(patch.strategy || ''));
                        }
                    }
                }
                break;
            }
            case 'indicator_menu': {
                const incoming = (patch.items || []) as Array<Record<string, any>>;
                // ★ `open === false` = 后端**后台刷新**（启动时个人脚本扫完 /
                //   指标库建完的补推）→ 只缓存数据，**绝不弹菜单** ✗
                //   （用户 2026-12-09：启动后「搜索指标」面板自己弹出来）
                if (patch.open === false) {
                    this.indicatorMenuItems = incoming as never;
                    this.personalIndicators = incoming.filter(
                        (item) => String(item.key || '').startsWith('pi:')
                            || item.section === 'my_scripts'
                            || item.section === 'my_strategies') as never;
                    break;
                }
                // 编辑器保存后推的「个人指标」只是**刷新数据**，不该弹菜单 ✗
                if (patch.personal) {
                    this.personalIndicators = incoming as never;
                    break;
                }
                // 把之前存下的个人指标并进菜单（保存后不用重启就能加 ✓）
                const seen = new Set(incoming.map((item) => item.key));
                const items = incoming.concat(this.personalIndicators.filter(
                    (item) => !seen.has(item.key))) as Array<
                    Record<string, any>>;
                // 用户点「指标」拿到的那份 → 缓下来（下次点开也能秒出 ✓）
                this.indicatorMenuItems = items as never;
                const local = this._activeLocalPage();
                const page = this._activeChartPage();
                if (!local && !page) break;
                // ★「更多指标和策略」选择器开着时**别再弹下拉**（两个浮层叠着 ✗）
                //   用户 2026-12-09：有时点了 ＋ 之后「搜索指标」面板又冒出来
                if (local?.pickerVisible?.() || page?.pickerVisible?.()) break;
                const anchor = document.querySelector(
                    '.desk-chart-toolbar') as HTMLElement | null;
                const localCell = local?.activeCellIndex ?? 0;
                // ★ 实时图表也要带 `cell`：以前只给本地图表带 → 多布局下
                //   「指标」菜单永远加到第 1 格（其它格怎么点都加不进去 ✗）
                const chartCell = page?.activeCellIndex ?? 0;
                const target = local
                    ? local.symbolForCell(localCell)
                    : (patch.symbol || page?.symbol || '');
                const addCmd = local ? 'local_add_indicator' : 'add_indicator';
                const removeCmd = local ? 'local_remove_indicator'
                    : 'remove_indicator';
                openIndicatorMenu(anchor, items as never,
                    (key, params) => this.send(addCmd, {
                        symbol: target, key, params, local: !!local,
                        cell: local ? localCell : chartCell,
                    }),
                    {
                        onImport: (kind) => this.send('pick_personal', { kind }),
                        onManage: () => this.send('personal_menu', {}),
                        onClear: () => this.send(removeCmd, {
                            symbol: target, key: '*', local: !!local,
                            cell: local ? localCell : chartCell,
                        }),
                    });
                break;
            }
            // ---- 本地图表（静态 CSV + 本地模拟账户）----
            case 'tv_pinned': {
                // ★ 策略页固定合约 → 商品搜索框禁止切换（指标页为空 ✓）
                const pageId = String(patch.page || '');
                const pinned = ((patch.pinned || []) as unknown[])
                    .map((item) => String(item)).filter(Boolean);
                if (pageId) this.tvPinned.set(pageId, pinned);
                const target = this.pages.get(pageId);
                if (target instanceof LocalChartPage) {
                    target.setTvPinned(pinned);
                }
                break;
            }
            case 'local_data': {
                // ★ 记下**本地数据集**的名字：之后任何"打开这个名字"的入口
                //   都走本地图表（`openChart()` 里有拦截 ✓）
                this.localDataNames = new Set(
                    ((patch.items || []) as Array<Record<string, any>>)
                        .map((item) => String(item?.name || ''))
                        .filter(Boolean));
                for (const page of this.pages.values()) {
                    if (page instanceof LocalChartPage) {
                        page.setLocalData((patch.items || []) as never,
                                          (patch.folders || []) as never,
                                          (patch.tdx || {}) as never);
                    }
                }
                // ★ 离线启动：自动加载第一个内置 CSV（有数据才有意义 ✓）
                if (this.pendingLocalAutoLoad) {
                    this.pendingLocalAutoLoad = false;
                    const items = (patch.items || []) as Array<Record<string, any>>;
                    const first = items.find((item) => item.source === '内置')
                        || items[0];
                    const active = this._activeLocalPage();
                    if (first?.name && active) {
                        this.send('local_load', {
                            name: String(first.name), cell: 0,
                            page: this.activeId,
                        });
                    }
                }
                break;
            }
            case 'local_tdx': {
                for (const page of this.pages.values()) {
                    if (page instanceof LocalChartPage) {
                        page.setTdxList(patch as never);
                    }
                }
                break;
            }
            case 'local_kline': {
                const name = String(patch.name || '');
                // ★ 本地图表可多开：优先按补丁里的 `page`（= 发起加载的那一页，
                //   这时它还没加载过这份 CSV，按名字是找不到的 ✗）；
                //   没带 `page` 才按 CSV 名路由到所有正在显示它的页 ✓
                const target = this._localPageById(String(patch.page || ''));
                let pages = target ? [target] : this._localPagesFor(name);
                // ★ 虚拟数据名（多周期派生：`<CSV>#<周期>`）没有任何页"正在显示"
                //   它 → 按名字找不到页面，补丁会被丢掉 ✗ → 兜底给当前页 ✓
                if (!pages.length && !target) {
                    const active = this.pages.get(this.activeId);
                    if (active instanceof LocalChartPage) pages = [active];
                }
                for (const page of pages) page.setLocalBars(patch as never);
                if (name && pages.length) {
                    this.home?.recordRecent(name, name, 'local');
                }
                break;
            }
            case 'local_indicator': {
                const symbol = String(patch.symbol || '');
                const target = this._localPageById(String(patch.page || ''));
                let pages = target ? [target] : this._localPagesFor(symbol);
                // ★ 同上：虚拟多周期数据名找不到页面时兜底给当前页 ✓
                if (!pages.length && !target) {
                    const active = this.pages.get(this.activeId);
                    if (active instanceof LocalChartPage) pages = [active];
                }
                for (const page of pages) {
                    page.setCellLocalIndicators(
                        Number(patch.cell) || 0, patch as never);
                }
                // ★ 页签上显示这一页的策略（`本地图表1 · test` ✓）
                const strategy = patch.strategy as unknown;
                if (strategy !== undefined) {
                    const name = typeof strategy === 'string' ? strategy
                        : String((strategy as { name?: string } | null)?.name
                            || '');
                    for (const page of pages) {
                        this._syncTabStrategy(page.pageId, name);
                    }
                }
                break;
            }
            case 'local_account': {
                for (const page of this.pages.values()) {
                    if (page instanceof LocalChartPage) {
                        page.setLocalAccount(patch as never);
                    }
                }
                break;
            }
            case 'personal_menu':
                showPersonalManager(
                    (patch.items || []) as Array<{ category: string;
                        path: string; kind: string }>,
                    (category) => this.send('drop_personal', { category }));
                break;
            case 'symbol_search': {
                // 报价页搜索框也能用（「其他市场」列表 ✓）
                // 报价页搜索框的「其他市场」列表（不管当前在哪个 tab ✓）
                this.quotePage?.setGlobalResults((patch.items || []) as never);
                const page = this._activeChartPage();
                if (page) {
                    page.setSearchResults(
                        (patch.items || []) as never,
                        (patch.markets || []) as never,
                        String(patch.market || ''),
                        Number(patch.total || 0),
                        !!patch.loading);
                }
                break;
            }
            case 'fs_list':
                // ★ 「另存为」对话框的目录列表（任意目录 ✓）
                {
                    const page = (this.pages.get(this.activeId) || null) as
                        | ChartPage | LocalChartPage | null;
                    const owner = page?.editorPanel
                        || this._editorPanels()[0];
                    (owner as unknown as {
                        setSaveList?: (payload: unknown) => void;
                    } | undefined)?.setSaveList?.(patch);
                }
                break;
            case 'editor_files':
            case 'editor_file':
            case 'editor_saved':
            case 'editor_check':
            case 'explorer':
            case 'explorer_op':
            case 'explorer_personal':
            case 'editor_formatted':
            case 'editor_formatted_range':
            case 'debug_state':
            case 'terminal_output':
            case 'repl_result':
            case 'editor_deleted':
            {
                // 看盘窗口 / 本地图表 / **PI 独立界面**都有编辑器 ✓
                const page = (this.pages.get(this.activeId) || null) as
                    | ChartPage | LocalChartPage | null;
                const panel = page?.editorPanel
                    || this._editorPanels()[0];
                if (!panel) break;
                if (patch.type === 'editor_files') {
                    // 老补丁（个人指标 / 策略两栏）已被资源管理器取代 → 忽略 ✓
                    break;
                } else if (patch.type === 'editor_file') {
                    panel.setFile?.((patch.file || {}) as never);
                } else if (patch.type === 'editor_saved') {
                    // ★ 「另存」：临时页签换成真实路径（之后就是普通覆盖保存 ✓）
                    const from = String((patch as { from?: string }).from || '');
                    const to = String(patch.path || '');
                    if (from && to && from !== to) {
                        panel.adoptPath?.(from, to,
                                          String(patch.text || ''));
                    }
                    panel.markSaved?.(to);
                    if (typeof patch.text === 'string') {
                        panel.setFormatted?.(String(patch.path || ''),
                                           String(patch.text), 'save');
                    }
                } else if (patch.type === 'editor_check') {
                    panel.setCheck?.(String(patch.path || ''),
                                   (patch.result || {}) as never);
                } else if (patch.type === 'explorer') {
                    panel.setExplorer?.(patch as never);
                } else if (patch.type === 'explorer_personal') {
                    panel.setPersonalKind?.((patch.kind || '') as never);
                } else if (patch.type === 'editor_formatted') {
                    panel.setFormatted?.(String(patch.path || ''),
                                       String(patch.text || ''),
                                       String(patch.tool || 'basic'));
                } else if (patch.type === 'editor_formatted_range') {
                    panel.setFormattedRange?.(String(patch.path || ''),
                                            String(patch.text || ''));
                } else if (patch.type === 'debug_state') {
                    panel.setDebugState?.(patch as never);
                } else if (patch.type === 'terminal_output') {
                    panel.setTerminalOutput?.(String(patch.text || ''));
                } else if (patch.type === 'repl_result') {
                    panel.setReplResult?.(String(patch.output || ''),
                                        patch.ok === false ? 'error' : '');
                } else if (patch.type === 'editor_deleted') {
                    panel.remove?.(String(patch.path || ''));
                }
            }
            case 'pi_status':
                this._piVersion = String(
                    (patch as { piVersion?: string }).piVersion || '');
            case 'ai_files':
            case 'pi_sessions':
            case 'pi_session':
            case 'pi_history':
            case 'pi_event':
            case 'pi_models':
            case 'pi_skills':
            case 'pi_skills_search':
            case 'pi_skills_install':
            case 'pi_deleted':
            case 'pi_imported': {
                // ★ PI 助手：所有带编辑器的页面都收（图表页 + PI 独立界面 ✓）
                for (const panel of this._editorPanels()) {
                    panel.piOnPatch?.(patch);
                }
                this.piFloat?.piOnPatch(patch);
                break;
            }
            case 'ai_ping': {
                // 模型对话框里的「测试连接」用 ✓
                for (const panel of this._editorPanels()) {
                    panel.piPingResult?.(patch);
                }
                if (patch.ok) {
                    this.toast('success',
                        `PI 连接正常（${String(patch.model || '')} · `
                        + `${Number(patch.ms || 0)} ms）`);
                } else {
                    this.toast('warning',
                        `PI 连接失败：${String(patch.error || '')}`);
                }
                break;
            }
            case 'ai_insert_code': {
                const page = (this.pages.get(this.activeId) || null) as
                    | ChartPage | LocalChartPage | null;
                page?.editorPanel?.insertAtCursor(String(patch.code || ''));
                break;
            }
            case 'ask_folder': {
                // ★ 选择目录一律走**系统**对话框（后端 `choose_directory`）：
                //   这里只在极端情况下（没 GUI / 没 tkinter）提示，不再让用户
                //   手输路径（用户要求 ✓）
                this.toast('warning',
                    '当前环境没有系统文件夹对话框：请用桌面版，'
                    + '或把目录放到默认位置（设置 → 本地文件）');
                break;
            }
            case 'history_bars': {
                const page = this._activeChartPage();
                page?.prependHistory((patch.bars || []) as never,
                                     !!patch.exhausted);
                break;
            }
            case 'sprite': {
                // 键盘精灵的搜索结果（空格键 → 指标 / 策略 / 合约 / 股票 ✓）
                const page = this._activeChartPage();
                const local = this._activeLocalPage();
                const hint = String(patch.text || '')
                    ? `共 ${Number(patch.total || 0)} 项 · `
                      + '↑↓ 选择 · Enter 确认 · Esc 关闭'
                    : '↑↓ 选择 · Enter 确认 · Esc 关闭';
                if (local) {
                    local.setSpriteResults((patch.items || []) as never, hint);
                } else if (page) {
                    page.setSpriteResults((patch.items || []) as never, hint);
                }
                break;
            }
            case 'default_realtime': {
                // 「＋ → 实时图表」：天勤连接后默认打开主力 / 上期所第一个合约；
                // 未连接时后端返回空 symbol → 空白图表 + 商品搜索 ✓
                if (!this.pendingRealtime) break;
                this.pendingRealtime = false;
                const symbol = String(patch.symbol || '');
                if (symbol) {
                    this.openChart(symbol, {
                        name: String(patch.name || '实时图表'),
                        forceNew: this.pendingRealtimeNew,
                    });
                } else {
                    this._openBlankChartFallback(this.pendingRealtimeNew);
                }
                break;
            }
            case 'symbol_index': {
                // 全市场索引建好了 → 让搜索框显示 chips（几万个合约 ✓）
                const page = this._activeChartPage();
                if (page) {
                    page.setSearchMarkets((patch.markets || []) as never,
                                          Number(patch.count || 0));
                }
                break;
            }
            case 'switch_symbol': {
                // ★ 多布局：只换**某一格**的合约（商品搜索 / 键盘精灵 ✓）
                if (typeof patch.cell === 'number') {
                    const page = this._chartPageFor(String(patch.old || ''));

                    if (page instanceof ChartPage) {
                        page.setCellSymbol(Number(patch.cell),
                                           String(patch.new || ''),
                                           String(patch.name || ''));
                    }
                    break;
                }
                this._renameChart(String(patch.old || ''),
                                  String(patch.new || ''),
                                  String(patch.name || ''));
                break;
            }
            case 'favorites': {
                if (patch.kind === 'strategy') {
                    this.strategyFavorites = (patch.items || []) as never;
                } else {
                    this.favorites = (patch.items || []) as never;
                }
                const strategies = (patch.strategies || []) as never;
                void strategies;
                for (const page of this.pages.values()) {
                    if (page instanceof ChartPage ||
                        page instanceof LocalChartPage) {
                        page.setFavorites(this.favorites,
                                          this.strategyFavorites);
                    }
                }
                break;
            }
            case 'indicator_picker': {
                const page = this._activeChartPage();
                const local = this._activeLocalPage();
                if (local) local.setPicker(patch as never);
                else if (page) page.setPicker(patch as never);
                break;
            }
            case 'templates': {
                // ★ 右键「我的模板」在**任意**图表页都要能列出模板 →
                //   下发给所有图表 / 本地图表页（列表很小，无压力 ✓）
                const rows = (patch.items || []) as never;
                for (const page of this.pages.values()) {
                    if (page instanceof ChartPage
                            || page instanceof LocalChartPage) {
                        page.setTemplates(rows);
                    }
                }
                break;
            }
            case 'layout': {
                if (patch.local) {
                    const local = this._activeLocalPage();
                    if (local) local.applyLayout(patch as never);
                    break;
                }
                for (const page of this._pagesForPatch(patch,
                                                       String(patch.symbol || ''))) {
                    if (page instanceof ChartPage) {
                        page.applyLayout(patch as never);
                    }
                }
                break;
            }
            case 'layouts': {
                // ★ 本地 / 实时布局分开：按 patch.local 路由，不能用
                //   “当前激活页”判断（切换 tab 时会把另一边的列表写进来 ✗）
                if (patch.local) {
                    const local = this._activeLocalPage();
                    if (local) {
                        local.setLayouts((patch.items || []) as never,
                                         String(patch.exportText || ''));
                    }
                } else {
                    const page = this._activeChartPage();
                    if (page) {
                        page.setLayouts((patch.items || []) as never,
                                        String(patch.exportText || ''));
                    }
                }
                break;
            }
            case 'replay': {
                const page = this._chartPageFor(String(patch.symbol || ''));
                if (page instanceof ChartPage) page.setReplay(patch as never);
                break;
            }
            case 'cycle': {
                // ★ 后端拒绝换周期时（有策略 / 取不到数据）推这个补丁 →
                //   工具栏**退回原周期**（用 `adoptCellCycle`：只改显示、不回传 ✗）
                const symbol = String(patch.symbol || '');
                const cycle = Number(patch.cycle) || 0;
                const cell = Number(patch.cell ?? 0) || 0;
                if (cycle > 0) {
                    for (const page of this._chartPagesFor(symbol)) {
                        page.adoptCellCycle(cell, cycle);
                    }
                }
                break;
            }
            case 'chart_type': {
                const page = this.pages.get(`chart:${patch.symbol}`);
                if (page instanceof ChartPage) page.setChartType(
                    String(patch.kind || 'candle'));
                break;
            }
            case 'alerts': {
                const items = (patch.items || []) as never;
                this.alertCenter?.setAlerts(items);
                const symbol = String(patch.symbol || '');
                const page = this._chartPageFor(symbol);
                if (page instanceof ChartPage) page.setAlerts(items);
                // ★ 本地图表的预警是**页面自己管**的（本地数据没有行情源，
                //   触发也在前端判定）→ 不再把实时页的预警灌进去 ✗
                //   （以前会把别的页的预警显示到本地图表上，点删除还会删错 ✓）
                break;
            }
            case 'alert_fired': {
                // ★ 价格按**合约小数位**显示（`decimals` 由后端 price_tick 推 ✓）
                const account = String(patch.account || '');
                const where = String(patch.account_label || '') || '当前账户';
                const text = `${patch.symbol} 触发预警 `
                    + `${fmtPrice(patch.price, patch.decimals)}`
                    + `（最新 ${fmtPrice(patch.last, patch.decimals)}）`
                    + `
触发账户：${where}` + `
→ 下单？`;
                if (!window.confirm(text)) break;
                if (account === 'local') {
                    // 本地图表 = 本地模拟账户（`local_sim` 记账，不动真账户 ✓）
                    const side = String(patch.action || 'buy');
                    this.send('local_order', {
                        symbol: patch.symbol,
                        side: side === 'close' ? 'sell' : side,
                        offset: side === 'close' ? 'close' : 'open',
                        volume: patch.qty || 1, qty: patch.qty || 1,
                        price: patch.price,
                        label: '预警触发',
                    });
                    break;
                }
                this.send('place_order', {
                    symbol: patch.symbol, side: patch.action || 'buy',
                    volume: patch.qty || 1, price: patch.price,
                    // ★ 必须带上「创建预警那一页 / 那一格」的账户 ✓
                    account, page: patch.page || '',
                    cell: patch.cell,
                    offset: String(patch.action || '') === 'close'
                        ? 'close' : 'open',
                });
                break;
            }
            case 'theme':
                if (patch.theme) this.applyTheme(patch.theme);
                break;
            case 'trading': {
                for (const page of this.pages.values()) {
                    if (page instanceof ChartPage) {
                        page.setTrading(!!patch.enabled, !!patch.real);
                    }
                }
                break;
            }
            case 'toast':
                this.toast(String(patch.level || 'info'),
                           String(patch.text || ''),
                           patch.actions as ToastAction[] | undefined,
                           patch.detail ? String(patch.detail) : undefined);
                break;
            case 'exports': {
                const items = (patch.items || []) as ExportItem[];
                this.exportHistory = items;
                this.quotePage?.setExports(items);
                for (const page of this.pages.values()) {
                    if (page instanceof ChartPage) page.setExports(items);
                }
                // ★ 「查看最近导出」按钮点了 → 列表回来了，弹菜单 ✓
                if (this.exportsAnchor) {
                    const anchor = this.exportsAnchor;
                    this.exportsAnchor = null;
                    this._renderExportsMenu(anchor);
                }
                break;
            }
            case 'status':
                this.serverStatus = String(patch.text || '');
                this.status.textContent = this.serverStatus;
                break;
            default:
                // unknown patches are ignored on purpose (forward compatible)
                break;
        }
        this._setStatus();
    }

    /** 「最近导出」菜单的锚点（等 `exports` 补丁回来再弹 ✓） */
    private exportsAnchor: HTMLElement | null = null;

    /**
     * 设置页「查看最近导出」→ 弹一份**可操作的**菜单 ✓
     *
     * 用户 2026-12-08：这个按钮以前只发 `exports` 命令，后端把列表推回来
     * 却没有任何界面用它 → 点了"没反应" ✗。现在先拉一次最新列表，补丁回来
     * 后在按钮下方弹出：每个文件「打开」/「打开文件夹」+ 清空记录。
     */
    openExportsMenu(anchor: HTMLElement): void {
        this.exportsAnchor = anchor;
        this.send('exports', {});
    }

    /** `exports` 补丁到了 → 把菜单画出来（`openExportsMenu()` 触发的）✓ */
    private _renderExportsMenu(anchor: HTMLElement): void {
        const items = this.exportHistory || [];
        const rows: MenuItem[] = [];
        if (!items.length) {
            rows.push({ label: '还没有导出过文件', disabled: true });
        } else {
            rows.push({ label: '最近导出（点一条打开）', disabled: true,
                        separator: true });
            for (const item of items.slice(0, 12)) {
                const path = String(item.path || '');
                const name = String(item.name || path.split(/[\/]/).pop()
                    || path);
                rows.push({
                    label: name,
                    run: () => this.send('open_export', { path }),
                });
            }
            rows.push({ label: '打开导出文件夹', separator: true,
                        run: () => this.send('open_export', {
                            path: String(items[0].path || ''), folder: true }) });
            rows.push({ label: '清空导出历史（文件保留）',
                        run: () => this.send('exports_clear', {}) });
        }
        showMenuBelow(anchor, rows);
    }

    /** 最近导出的文件（后端 `exports` 补丁；供外部 SDK 读 ✓） */
    get exports(): ExportItem[] {
        return this.exportHistory;
    }

    toast(level: string, text: string, actions?: ToastAction[],
          detail?: string, placement: 'bottom' | 'top' = 'bottom'): void {
        const box = document.createElement('div');
        // `top` = 顶部中间（体检 / 校验类提示用 ✓）
        box.className = `desk-toast ${level}${placement === 'top' ? ' top' : ''}`;
        const line = document.createElement('div');
        line.className = 'desk-toast-text';
        line.textContent = text;
        if (detail) {
            line.title = detail;                 // 完整路径（小字 / 悬浮 ✓）
            box.title = detail;
        }
        box.appendChild(line);
        // ★ 有按钮 → 整块可点（容器默认 `pointer-events: none` 不挡图表 ✓）
        if (actions && actions.length) box.classList.add('actionable');
        for (const action of actions || []) {
            const button = document.createElement('button');
            button.className = 'desk-toast-action';
            button.textContent = action.label;
            button.title = action.payload?.path
                ? String(action.payload.path) : action.label;
            button.addEventListener('click', () => {
                this.send(action.cmd, action.payload || {});
                box.remove();
            });
            box.appendChild(button);
        }
        this.root.appendChild(box);
        window.setTimeout(() => box.classList.add('on'), 10);
        // 有按钮 → 多留一会（够点 ✓）
        const ttl = actions && actions.length ? 9000 : 4000;
        window.setTimeout(() => {
            box.classList.remove('on');
            window.setTimeout(() => box.remove(), 250);
        }, ttl);
    }

    toggleTheme(): void {
        this.applyTheme(this.theme === 'light' ? 'dark' : 'light');
        this.send('set_theme', { theme: this.theme });
    }

    /** 启动动画（`desk.html` 内联脚本）已经判定出来的主题 ✓ */
    private _splashTheme(): 'light' | 'dark' | null {
        try {
            const value = document.documentElement.getAttribute(
                'data-splash-theme');
            return value === 'light' || value === 'dark' ? value : null;
        } catch {
            return null;
        }
    }

    private _readTheme(): 'light' | 'dark' | null {
        try {
            const value = window.localStorage.getItem(THEME_KEY);
            return value === 'light' || value === 'dark' ? value : null;
        } catch {
            return null;
        }
    }

    /** 代理页里点链接：`postMessage` 回来 → 用同一个 tab 继续代理 ✓ */
    private _installWebNav(): void {
        window.addEventListener('message', (event) => {
            const data = (event.data || {}) as Record<string, unknown>;
            const target = String(data.__deskWebNav || '');
            if (!target) return;
            // ★ 只接受 desk 自己网页 tab 里的 iframe —— 外部页面 / 任意
            //   `window.postMessage` 不能借这里让后端抓任意 URL ✓
            const frames = Array.from(this.root.querySelectorAll(
                'iframe.desk-web-frame')) as HTMLIFrameElement[];
            if (!frames.some((frame) => frame.contentWindow === event.source)) {
                return;
            }
            this.openWebPage(target);
        });
    }

    /** 网页页签：`url → tab id`（同一个网址只开一个 ✓） */
    private readonly webTabs = new Map<string, string>();
    private webSeq = 0;
    /** 官网固定用这一个 tab（点几次都只有一个 ✓） */
    private static readonly SITE_TAB_ID = 'web:site';
    private static readonly SITE_HOSTS = ['minibt.cn', 'www.minibt.cn'];

    /**
     * 拦截页面里所有 `http(s)` 链接（**悬停文档里的网址**也在内 ✓）：
     * 直接 `preventDefault`，改成在顶栏开一个新 tab 用 iframe 打开。
     *
     * 不拦的话 webview 会**整个导航走**，再也回不到 desk 界面 ✗
     */
    private _installLinkGuard(): void {
        const open = (url: string) => this.openWebPage(url);
        document.addEventListener('click', (event) => {
            const target = event.target as HTMLElement | null;
            const anchor = target?.closest?.('a[href]') as HTMLAnchorElement
                | null;
            if (!anchor) return;
            const href = String(anchor.getAttribute('href') || '');
            if (!/^https?:\/\//i.test(href)) return;   // 站内锚点 / 自定义协议放过
            event.preventDefault();
            event.stopPropagation();
            open(href);
        }, true);
        // 中键 / Ctrl+点击 / 拖拽 也不会把页面导航走 ✓
        document.addEventListener('mousedown', (event) => {
            const anchor = (event.target as HTMLElement | null)
                ?.closest?.('a[href]') as HTMLAnchorElement | null;
            if (!anchor) return;
            const href = String(anchor.getAttribute('href') || '');
            if (!/^https?:\/\//i.test(href)) return;
            if (event.button === 1 || event.ctrlKey || event.metaKey) {
                event.preventDefault();
                open(href);
            }
        }, true);
    }

    /** 在顶栏开一个网页 tab（iframe 加载；加载不了可以用「系统浏览器」兜底 ✓） */
    /**
     * 在**顶栏**开一个网页 tab（iframe）；同一个网址只开一个，官网固定一个 ✓
     *
     * 内容由**后端抓取**（`web_page` 命令）后塞进 `srcdoc` —— 直接
     * `<iframe src>` 会被站点的 `X-Frame-Options` / CDN 的「禁止嵌入」拦掉 ✗
     */
    openWebPage(rawUrl: string): string {
        const url = String(rawUrl || '').trim();
        if (!/^https?:\/\//i.test(url)) return '';
        let host = '';
        try {
            host = new URL(url).host.toLowerCase();
        } catch {
            host = '';
        }
        const bare = host.replace(/^www\./, '');
        const isSite = DeskApp.SITE_HOSTS.includes(host) || bare === 'minibt.cn';
        let id: string;
        if (isSite) {
            // ★ 官网：**有且只有一个 tab**，再点只是把地址换过去 ✓
            id = DeskApp.SITE_TAB_ID;
            if (!this.tabs.has(id)) this._createWebTab(url, host, id);
        } else {
            const existing = this.webTabs.get(url);
            if (existing && this.tabs.has(existing)) {
                this.activate(existing);
                return existing;
            }
            id = `web:${++this.webSeq}`;
            this._createWebTab(url, host, id);
        }
        this.webTabs.set(url, id);
        // Qt 壳有 `deskweb://` 代理（剥掉 X-Frame-Options）→ **直接加载整页** ✓
        const proxy = (window as unknown as { __deskWebProxy?: boolean })
            .__deskWebProxy;
        if (proxy) {
            const page = (this.pages.get(id) as unknown as
                { element: HTMLElement } | undefined)?.element;
            if (page) {
                page.dataset.webUrl = url;
                const hint = page.querySelector('.desk-web-hint') as
                    HTMLElement | null;
                if (hint) hint.style.display = 'none';
                let local = url;
                try {
                    const parsed = new URL(url);
                    local = `deskweb://${parsed.host}${parsed.pathname}`
                        + `${parsed.search}`;
                } catch {
                    local = url;
                }
                const frame = page.querySelector('iframe') as
                    HTMLIFrameElement | null;
                if (frame) {
                    frame.removeAttribute('srcdoc');
                    frame.style.display = '';
                    frame.src = local;
                }
                const label = page.querySelector('.desk-web-url') as
                    HTMLElement | null;
                if (label) {
                    label.textContent = url;
                    label.title = url;
                }
            }
            this.activate(id);
            return id;
        }
        this._loadWebPage(id, url);
        this.activate(id);
        return id;
    }

    /** 真正建一个网页 tab 的骨架（内容稍后由 `_loadWebPage` 填 ✓） */
    private _createWebTab(url: string, host: string, id: string): string {
        this.webTabs.set(url, id);
        const isSite = DeskApp.SITE_HOSTS.includes(host)
            || host.replace(/^www\./, '') === 'minibt.cn';
        const label = isSite ? '官网' : (host || url);
        const page = document.createElement('div');
        page.className = 'desk-web-page';
        page.dataset.webUrl = url;
        const safeUrl = escapeHtml(url);
        const safeLabel = escapeHtml(label);
        page.innerHTML = `
            <div class="desk-web-bar">
                <span class="desk-web-title" title="${safeUrl}">${safeLabel}</span>
                <span class="desk-web-url" title="${safeUrl}">正在加载…</span>
                <button class="desk-btn desk-btn-sm" data-web-reload
                    title="重新加载">重新加载</button>
                <button class="desk-btn desk-btn-sm" data-web-external
                    title="用系统浏览器打开（网页禁止被嵌入时用 ✓）">系统浏览器</button>
            </div>
            <div class="desk-web-body">
                <div class="desk-web-hint">正在抓取页面…</div>
                <iframe class="desk-web-frame" style="display:none"></iframe>
            </div>`;
        page.querySelector('[data-web-reload]')?.addEventListener('click', () => {
            const target = String(page.dataset.webUrl || url);
            const proxy = (window as unknown as { __deskWebProxy?: boolean })
                .__deskWebProxy;
            const frame = page.querySelector('iframe') as
                HTMLIFrameElement | null;
            if (proxy && frame) {
                frame.src = frame.src;               // 直接 reload ✓
                return;
            }
            this._loadWebPage(id, target);
        });
        page.querySelector('[data-web-external]')
            ?.addEventListener('click', () => this.send('open_url', {
                url: String(page.dataset.webUrl || url),
            }));
        page.style.display = 'none';
        this.stack.appendChild(page);
        // `activate()` 调的是 `page.show()/hide()` → 包一层最小页面对象 ✓
        const wrapper = {
            element: page,
            show: () => { page.style.display = 'flex'; },
            hide: () => { page.style.display = 'none'; },
        };
        this.pages.set(id, wrapper as never);
        this._addTab({ id, label, kind: 'web' });
        return id;
    }

    /** 让后端抓 HTML → `srcdoc` 显示（不再被 `X-Frame-Options` 拦 ✓） */
    private _loadWebPage(id: string, url: string): void {
        const page = (this.pages.get(id) as unknown as
            { element: HTMLElement } | undefined)?.element;
        if (!page) return;
        page.dataset.webUrl = url;
        const frame = page.querySelector('iframe') as HTMLIFrameElement | null;
        const hint = page.querySelector('.desk-web-hint') as HTMLElement | null;
        const urlLabel = page.querySelector('.desk-web-url') as HTMLElement
            | null;
        if (urlLabel) {
            urlLabel.textContent = url;
            urlLabel.title = url;
        }
        if (frame) {
            frame.style.display = 'none';
            frame.removeAttribute('srcdoc');
            frame.removeAttribute('src');
        }
        if (hint) {
            hint.style.display = '';
            hint.textContent = '正在抓取页面…';
        }
        this.send('web_page', { url, id });
    }

    /** 后端抓好了：塞进 iframe（失败就去掉提示，让用户点「系统浏览器」） */
    setWebPage(patch: Record<string, any>): void {
        const id = String(patch.id || '');
        const page = (this.pages.get(id) as unknown as
            { element: HTMLElement } | undefined)?.element;
        if (!page) return;
        const frame = page.querySelector('iframe') as HTMLIFrameElement | null;
        const hint = page.querySelector('.desk-web-hint') as HTMLElement | null;
        const urlLabel = page.querySelector('.desk-web-url') as HTMLElement
            | null;
        const finalUrl = String(patch.final || patch.url || '');
        if (urlLabel && finalUrl) {
            urlLabel.textContent = finalUrl;
            urlLabel.title = finalUrl;
        }
        if (patch.ok && frame) {
            page.dataset.webUrl = finalUrl || page.dataset.webUrl || '';
            if (hint) hint.style.display = 'none';
            frame.style.display = '';
            frame.srcdoc = String(patch.html || '');
            return;
        }
        const reason = String(patch.error || '抓取失败');
        if (hint) {
            hint.style.display = '';
            hint.textContent = `这个页面抓不下来（${reason}）—— 点右上角「系统浏览器」打开`;
        }
        this.toast('warning', `网页加载失败：${reason}`, [], undefined, 'top');
    }

    private _installShortcuts(): void {
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                closeMenu();
                this.preview?.hide();
                return;
            }
            const mod = event.ctrlKey || event.metaKey;
            // ★ 全局命令面板：`Ctrl/⌘ + P`
            //   以前是 `Ctrl+K`，而编辑器的「注释」是 VS Code 同款的
            //   `Ctrl+K Ctrl+C` 两段式 → 第一段就被命令面板吃掉了
            //   （在编辑器里按注释会弹出面板 ✗）。`preventDefault()` 同时
            //   抵掉浏览器的 `Ctrl+P` 打印对话框 ✓
            if (mod && !event.altKey && !event.shiftKey
                && (event.key === 'p' || event.key === 'P')) {
                event.preventDefault();
                this.openPalette();
                return;
            }
            if (mod && (event.key === 'w' || event.key === 'W')) {
                if (this.activeId !== HOME_TAB_ID) {
                    event.preventDefault();
                    this.closeTab(this.activeId);
                }
                return;
            }
            if (event.key === 'F10') {
                // ★ 用户 2026-11-08：F10 = 当前图表的**标的资讯**（同 A 股软件 ✓）
                // ★ 用户 2026-11-25：本地图表用不到「资讯 / 财务」→ F10 在本地
                //   图表页**不可用**（实时图表保持正常 ✓）
                if (this._activeLocalPage()) return;
                event.preventDefault();
                this._openSymbolInfoFromChart();
                return;
            }
            if (event.key === 'F1') {
                // ★ AI 悬浮窗：**F1**（用户 2026-11-08 —— `Ctrl+Alt+A` 被微信
                //   截图快捷键抢走了，按了没反应 ✗）
                event.preventDefault();
                if (this.piFloat) this.piFloat.toggle();
                else this.openPiFloat();
                return;
            }
            if (mod && event.key === 'Tab') {
                const ids = [...this.tabs.keys()];
                if (ids.length < 2) return;
                event.preventDefault();
                const index = ids.indexOf(this.activeId);
                this.activate(ids[(index + 1) % ids.length]);
            }
        });
    }

    applyTheme(theme: 'light' | 'dark'): void {
        this.theme = theme;
        this.logo.innerHTML = deskLogo(theme);
        this.home?.applyTheme(theme);
        this.quotePage?.applyTheme(theme);
        this.logPage?.setTheme(theme);
        this.settingsPage?.setTheme?.(theme);
        this.palette?.applyTheme(theme);
        // ★ 不要再写页面白名单了：以前漏了 `PiPage`（PI 独立界面的代码页）
        //   → 切浅色主题时那边的 CodeMirror 还是黑的（用户 2026-11-08 实测 ✗）。
        //   现在按「有没有 applyTheme」鸭子类型统一调用，以后新页面自动跟随 ✓
        for (const page of this.pages.values()) {
            const apply = (page as unknown as {
                applyTheme?: (value: 'light' | 'dark') => void;
            }).applyTheme;
            if (typeof apply !== 'function') continue;
            try {
                apply.call(page, theme);
            } catch (error) {
                // 单个页面出错不影响其它页面切主题 ✓
                console.warn('applyTheme failed', error);
            }
        }
        if (this.tvPage) this.tvPage.applyTheme(theme);
        this.piFloat?.setTheme(theme);
        this.root.classList.toggle('theme-light', theme === 'light');
        this.root.classList.toggle('theme-dark', theme !== 'light');
        document.body.classList.toggle('theme-light', theme === 'light');
        document.body.classList.toggle('theme-dark', theme !== 'light');
        // 切主题后 body 的 CSS 变量会重新生效 → 把用户主题色再压回去 ✓
        this._applyAccent(this.accent);
        // ★ 启动动画有**深色 / 浅色两套**：主题一确定就同步过去
        //   （Qt 壳的 `__deskConfig` 是页面加载后才注入 → 这里兜住 ✓）
        try {
            (globalThis as unknown as {
                __deskSplashTheme?: (theme: string) => void,
            }).__deskSplashTheme?.(theme);
        } catch {
            /* 启动动画已经收场 → 忽略 */
        }
        // ★ 设置页「应用主题」下拉**就地**同步（不重画整页）：
        //   以前只在 `settings` 补丁里同步，而下拉有焦点时那次重画会被跳过 →
        //   下拉显示旧值，再选同一个值浏览器不触发 change → "没反应" ✗
        //   （用户 2026-12-08）
        try {
            this.settingsValues = {
                ...this.settingsValues, app_theme: theme, theme,
            };
            this.settingsPage?.syncTheme(theme);
        } catch {
            /* 设置页还没建好 / 已销毁 → 忽略 ✓ */
        }
        try {
            window.localStorage.setItem(THEME_KEY, theme);
        } catch {
            /* 隐私模式忽略 */
        }
    }

    /** 看盘 tab 换合约：tab / page / button 的 key 一起换 ✓ */
    private _renameChart(oldSymbol: string, newSymbol: string,
                         name = ''): void {
        if (!oldSymbol || !newSymbol || oldSymbol === newSymbol) return;
        const page = this._chartPageFor(oldSymbol);
        if (!(page instanceof ChartPage)) return;
        const oldId = this._pageIdOf(page) || `chart:${oldSymbol}`;
        // ★ 重复页（`chart:X~2`）切合约后也要**唯一**的 key（别撞主页 ✗）
        const newId = this._uniqueChartId(`chart:${newSymbol}`);
        // 切换合约：先把旧指标的线 / 副图 / 图例清干净，
        // 后端随后推的 indicator 补丁按新合约重建（否则旧的线会留在图上 ✗）
        page.resetIndicators();
        page.resetForSymbol();
        // ★ 页签 id 必须**先**定好再改合约：
        //   `setSymbol()` 里会 `setCellSymbol()` / `resetForSymbol()` 等，
        //   某些分支会 `_syncLayoutToBackend()` —— 那时 pageId 若还是
        //   `chart:<新合约>`（不带 `~N`）就会把**这一页的布局**写进第一页，
        //   于是第一页格 2 变成了这一页的合约（用户 2026-11-20 实测 ✗）
        page.setPageId(newId);
        page.setSymbol(newSymbol, name);
        // ★ 格 1 的合约也要一起换（`cellSymbols` / 交易标的 / 画线键）：
        //   以前只调 `setSymbol()`（只改标题）→ 键盘精灵切合约后
        //   **交易账户的交易页 / 画线** 还挂在旧合约上 ✗（用户实测 2026-11-03）
        page.setCellSymbol(0, newSymbol, name);
        this.send('focus_chart', { symbol: newSymbol });

        this.pages.delete(oldId);
        this.pages.set(newId, page);
        const tab = this.tabs.get(oldId);
        if (tab) {
            this.tabs.delete(oldId);
            tab.id = newId;
            tab.symbol = newSymbol;
            tab.label = newSymbol;
            // ★ `baseLabel` 也要换：策略名后缀 / 主题刷新时是
            //   `baseLabel + 后缀` 拼回去的 → 不改的话标签会被拼回旧合约 ✗
            tab.baseLabel = newSymbol;
            this.tabs.set(newId, tab);
        }
        const button = this.buttons.get(oldId);
        if (button) {
            button.dataset.id = newId;
            const label = button.firstElementChild;
            if (label) label.textContent = newSymbol;
            this.buttons.delete(oldId);
            this.buttons.set(newId, button);
        }
        if (this.activeId === oldId) {
            this.activeId = newId;
            for (const [key, item] of this.buttons) {
                item.classList.toggle('on', key === newId);
            }
        }
        this._setStatus();
    }

    /** 把时间区间广播给其它图表 tab（不同周期也对得上 ✓） */
    private _broadcastRange(sourceId: string, from: number, to: number): void {
        if (this._rangeLock) return;
        this._rangeLock = true;
        try {
            for (const [id, page] of this.pages) {
                if (id === sourceId) continue;
                if (page instanceof ChartPage) page.applyTimeRange(from, to);
            }
        } finally {
            this._rangeLock = false;
        }
    }

    private _rangeLock = false;

    private _activeChartPage(): ChartPage | null {
        const page = this.pages.get(this.activeId);
        return page instanceof ChartPage ? page : null;
    }

    /** 按补丁里的 symbol 找**精确**图页；旧合约的迟到补丁绝不落到新合约 ✓ */
    /**
     * 补丁对应哪一格：优先用后端给的 `cell`，没有就按**合约反查** ✓
     *
     * 多布局里第 2..N 格的持仓 / 挂单补丁带的是**该格自己的合约**（和主 tab
     * 不同），没带 `cell` 时以前一律画到第 1 格 → 右图永远看不到自己的持仓线 ✗
     */
    private _cellOfPatch(page: ChartPage, patch: Record<string, unknown>,
                         symbol: string): number {
        if (typeof patch.cell === 'number') {
            return Math.max(0, Number(patch.cell));
        }
        return Math.max(0, page.cellIndexOf(symbol));
    }

    /**
     * 「按合约」找**所有**实时图表页（同一合约可以开多页 ✓）
     *
     * 后端行情补丁（kline / book / position / trading_state / …）只带 `symbol`
     * → 以前只喂「激活页」，同合约的**另一页**永远收不到（表现为：切过去是
     * 空的 / 停在旧数据 / 只有 2 根 K 线 ✗）。现在广播给每一页 ✓
     */
    private _chartPagesFor(symbol: string): ChartPage[] {
        const text = String(symbol || '');
        const out: ChartPage[] = [];
        for (const page of this.pages.values()) {
            if (!(page instanceof ChartPage)) continue;
            if (!text || page.symbol === text
                || page.cellIndexOf(text) >= 0) {
                out.push(page);
            }
        }
        return out;
    }

    /** 补丁按 `page`（页签 id）精确路由；没有 `page` 才按合约广播 ✓ */
    private _pagesForPatch(patch: Record<string, unknown>,
                           symbol: string): ChartPage[] {
        const pageId = String(patch.page || '');
        if (pageId) {
            const page = this.pages.get(pageId);
            if (page instanceof ChartPage) return [page];
            // ★ 兜底：页注册的 key 和 `pageId` 短暂不一致时（`open_tab`
            //   刚建页 / `setPageId()` 刚落）按页面自己的 `pageId` 再找一遍，
            //   否则补丁被**静默丢弃**（图表一片空白，很难排查 ✗）
            for (const item of this.pages.values()) {
                if (item instanceof ChartPage && item.pageId === pageId) {
                    return [item];
                }
            }
            return [];
        }
        return this._chartPagesFor(symbol);
    }

    /** 同一合约可以开多页：`chart:X` / `chart:X~2` / `chart:X~3`… ✓ */
    private _uniqueChartId(base: string): string {
        if (!this.tabs.has(base)) return base;
        for (let seq = 2; seq < 100; seq += 1) {
            const id = `${base}~${seq}`;
            if (!this.tabs.has(id)) return id;
        }
        return `${base}~${Date.now()}`;
    }

    private _chartPageFor(symbol: string): ChartPage | null {
        const active = this._activeChartPage();
        // ★ 同一合约开多页（`chart:X` / `chart:X~2`）→ 补丁优先给**激活页**
        if (active && (!symbol || active.symbol === symbol)) return active;
        const exact = this.pages.get(`chart:${symbol}`);
        if (exact instanceof ChartPage) return exact;
        if (!symbol) return active;
        // 再按 `symbol` 找一遍（重复页的 key 带 `~N`，exact 查不到 ✓）
        const sameSymbol = [...this.pages.values()].filter(
            (page): page is ChartPage => page instanceof ChartPage
                && page.symbol === symbol);
        if (sameSymbol.length) return sameSymbol[0];
        // ★ 多布局：第 2..N 格的补丁带的是**该格自己的合约**，而页面 key 是
        //   主 tab 合约 → 以前这里返回 null，整个补丁被丢掉（右图没有持仓线 ✗）。
        //   再按「哪一页的布局里有这个合约」找一遍（优先当前页 ✓）
        const matched = [...this.pages.values()].filter(
            (page): page is ChartPage => page instanceof ChartPage
                && page.cellIndexOf(symbol) >= 0);
        return matched.find((page) => page === active) || matched[0] || null;
    }

    /** 按「格数据名 / 页签 symbol」找本地图表页（账户补丁路由用 ✓） */
    private _localPageFor(symbol: string): LocalChartPage | null {
        const text = String(symbol || '');
        if (!text) return this._activeLocalPage();
        const direct = this.pages.get(`local:${text}`);
        if (direct instanceof LocalChartPage) return direct;
        for (const page of this.pages.values()) {
            if (!(page instanceof LocalChartPage)) continue;
            if (page.symbol === text) return page;
            if (page.cellNames.some((name) => name === text)) return page;
        }
        return null;
    }

    private _activeLocalPage(): LocalChartPage | null {
        const page = this.pages.get(this.activeId);
        return page instanceof LocalChartPage ? page : null;
    }

    get activePageId(): string { return this.activeId; }

    private _setStatus(): void {
        const page = this.pages.get(this.activeId);
        const transport = this.transport;
        const detail = page instanceof ChartPage ? ` · ${page.symbol}` : '';
        const base = this.serverStatus
            ? `${this.serverStatus} · ${transport.kind}`
            : transport.kind;
        this.status.textContent = `${base}${detail}`;
    }
}

/**
 * 价格 → 文本：按合约小数位 + 千分位（预警弹窗 / 日志用 ✓）
 */
export function fmtPrice(value: unknown, decimals?: unknown): string {
    const number = Number(value);
    if (value === null || value === undefined || !Number.isFinite(number)) {
        return '--';
    }
    const places = Number(decimals);
    const digits = Number.isFinite(places)
        ? Math.max(0, Math.min(6, Math.round(places))) : 2;
    return number.toLocaleString('en-US', {
        minimumFractionDigits: digits, maximumFractionDigits: digits,
    });
}

/** Register the app for the backend: `window.__desk.applyPatch(...)`. */
export function registerDesk(app: DeskApp): DeskApp {
    (window as any).__desk = app;
    return app;
}

export { MockTransport };
