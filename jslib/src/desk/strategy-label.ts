/**
 * 左上角「策略」标签（与 TradingView 指标标签同一套视觉 / 悬停交互 ✓）。
 *
 * 未悬停：策略 + 策略名称 + 各注册指标名称（固定，不显示数值）
 * 悬停：保留策略 + 策略名称，指标名称区替换为 5 个无边框图标按钮：
 *   显示/隐藏全部注册指标、设置菜单、新K线next、运行next、删除
 */
import { EYE_CLOSED, EYE_OPEN, GEAR } from '../general/legend';
import { ICON_PLAY, ICON_STEP, ICON_TRASH } from './icons';
import { setHtmlIfChanged, setText } from './schedule-frame';

export interface StrategyLabelLine {
    cell: number;
    item: {
        key: string;
        label?: string;
        kind?: string;
        color?: string;
        lineWidth?: number;
        lineStyle?: number;
        priceLine?: boolean;
        priceLabel?: boolean;
        crosshairMarker?: boolean;
        visible?: boolean;
        [key: string]: unknown;
    };
}

export interface StrategyLabelIndicator {
    name: string;
    label: string;
    lines: StrategyLabelLine[];
}

export interface StrategyLabelModel {
    owner: string;
    name: string;
    path: string;
    overlay: boolean;
    overlayKey?: string;
    row: Record<string, any> | null;
    indicators: StrategyLabelIndicator[];
    lineKeys: StrategyLabelLine[];
    allHidden: boolean;
    params: Record<string, unknown>;
    paramMeta: Record<string, any>;
    /** 该策略/叠加是否有注册指标可设置 ✓ */
    hasIndicators: boolean;
}

export interface StrategyLabelCallbacks {
    onToggleVisible: (model: StrategyLabelModel, show: boolean) => void;
    onSettings: (model: StrategyLabelModel, anchor: HTMLElement) => void;
    onToggleNext: (model: StrategyLabelModel,
                   key: 'next_on_new_bar' | 'run_next',
                   value: boolean) => void;
    onDelete: (model: StrategyLabelModel) => void;
}

function iconSvg(body: string): string {
    return `<svg width="13" height="13" viewBox="0 0 24 24" `
        + `aria-hidden="true">${body}</svg>`;
}

function smallIcon(svg: string): string {
    return String(svg || '').replace(/width="14" height="14"/,
        'width="13" height="13"');
}

function strategySignature(model: StrategyLabelModel): string {
    const row = model.row || {};
    return [
        model.owner, model.name, model.overlay ? '1' : '0',
        model.overlayKey || '', model.allHidden ? '1' : '0',
        row.next_on_new_bar === false ? '0' : '1',
        row.run_next === false ? '0' : '1',
        model.indicators.map((item) => `${item.name}:${item.label || ''}`)
            .join(','),
        model.lineKeys.map((entry) => entry.item.key).join(','),
    ].join('|');
}

function buildRow(model: StrategyLabelModel): HTMLDivElement {
    const row = model.row || {};
    const overlay = !!model.overlay;
    const nextOn = row.next_on_new_bar !== false;
    const runOn = row.run_next !== false;
    const el = document.createElement('div');
    el.className = 'desk-legend-row desk-legend-strategy'
        + (overlay ? ' desk-legend-strategy-overlay' : '');
    el.dataset.strategyOwner = model.owner;
    el.dataset.strategyOverlay = overlay ? '1' : '0';
    if (model.overlayKey) el.dataset.strategyKey = model.overlayKey;
    el.title = overlay
        ? `只读叠加策略：${model.name}`
        : `策略：${model.name}`;
    const prefix = document.createElement('span');
    prefix.className = 'desk-strategy-prefix';
    prefix.textContent = '策略';
    const name = document.createElement('span');
    name.className = 'desk-strategy-name';
    name.textContent = model.name || '策略';
    const indicators = document.createElement('span');
    indicators.className = 'desk-strategy-indicators';
    if (model.indicators.length) {
        for (const item of model.indicators) {
            const chip = document.createElement('span');
            chip.className = 'desk-strategy-ind';
            chip.textContent = item.label || item.name;
            indicators.appendChild(chip);
        }
    }
    const actions = document.createElement('span');
    actions.className = 'desk-strategy-actions';
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'desk-legend-icon desk-strategy-eye'
        + (model.allHidden ? ' off' : '');
    eye.title = model.allHidden ? '显示策略全部注册指标'
        : '隐藏策略全部注册指标';
    eye.innerHTML = iconSvg(model.allHidden ? EYE_CLOSED : EYE_OPEN);
    eye.disabled = !model.lineKeys.length;
    const gear = document.createElement('button');
    gear.type = 'button';
    gear.className = 'desk-legend-icon desk-strategy-gear';
    gear.title = '策略设置（参数设置 / 注册指标样式）';
    gear.innerHTML = iconSvg(GEAR);
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'desk-legend-icon desk-strategy-next-new'
        + (nextOn && !overlay ? ' on' : '');
    next.innerHTML = smallIcon(ICON_STEP);
    next.title = overlay
        ? '只读叠加：不运行 next（只算指标线）'
        : `新K线next：${nextOn ? '开启' : '关闭'}`;
    next.disabled = overlay;
    const run = document.createElement('button');
    run.type = 'button';
    run.className = 'desk-legend-icon desk-strategy-run-next'
        + (runOn && !overlay ? ' on' : '');
    run.innerHTML = smallIcon(ICON_PLAY);
    run.title = overlay
        ? '只读叠加：不运行 next（只算指标线）'
        : `运行next：${runOn ? '开启' : '关闭'}`;
    run.disabled = overlay;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'desk-legend-icon desk-strategy-delete';
    del.innerHTML = smallIcon(ICON_TRASH);
    del.title = overlay
        ? '删除这个只读叠加（需确认；不含交易、不影响策略 / 指标）'
        : '删除这个策略（需确认；指标保留）';
    actions.append(eye, gear, next, run, del);
    el.append(prefix, name, indicators, actions);

    eye.addEventListener('click', (event) => {
        event.stopPropagation();
        callbacksFor(el)?.onToggleVisible(model, !!model.allHidden);
    });
    gear.addEventListener('click', (event) => {
        event.stopPropagation();
        callbacksFor(el)?.onSettings(model, gear);
    });
    next.addEventListener('click', (event) => {
        event.stopPropagation();
        callbacksFor(el)?.onToggleNext(model, 'next_on_new_bar', !nextOn);
    });
    run.addEventListener('click', (event) => {
        event.stopPropagation();
        callbacksFor(el)?.onToggleNext(model, 'run_next', !runOn);
    });
    del.addEventListener('click', (event) => {
        event.stopPropagation();
        callbacksFor(el)?.onDelete(model);
    });
    return el;
}

const callbackMap = new WeakMap<HTMLElement, StrategyLabelCallbacks>();

function callbacksFor(el: HTMLElement): StrategyLabelCallbacks | undefined {
    return callbackMap.get(el);
}

function updateRow(el: HTMLElement, model: StrategyLabelModel,
                  callbacks: StrategyLabelCallbacks): void {
    const sig = strategySignature(model);
    if (el.dataset.strategySig !== sig) {
        el.dataset.strategySig = sig;
        el.dataset.strategyOwner = model.owner;
        el.dataset.strategyOverlay = model.overlay ? '1' : '0';
        if (model.overlayKey) el.dataset.strategyKey = model.overlayKey;
        el.title = model.overlay
            ? `只读叠加策略：${model.name}`
            : `策略：${model.name}`;
        setText(el.querySelector('.desk-strategy-prefix') as HTMLElement,
            '策略');
        setText(el.querySelector('.desk-strategy-name') as HTMLElement,
            model.name || '策略');
        const host = el.querySelector('.desk-strategy-indicators');
        if (host) {
            host.textContent = '';
            for (const item of model.indicators) {
                const chip = document.createElement('span');
                chip.className = 'desk-strategy-ind';
                chip.textContent = item.label || item.name;
                host.appendChild(chip);
            }
        }
    }
    callbackMap.set(el, callbacks);
    const eye = el.querySelector('.desk-strategy-eye') as HTMLButtonElement | null;
    if (eye) {
        eye.classList.toggle('off', model.allHidden);
        setHtmlIfChanged(eye, iconSvg(model.allHidden ? EYE_CLOSED : EYE_OPEN));
        eye.title = model.allHidden ? '显示策略全部注册指标'
            : '隐藏策略全部注册指标';
        eye.disabled = !model.lineKeys.length;
    }
    const row = model.row || {};
    const overlay = !!model.overlay;
    const nextOn = row.next_on_new_bar !== false;
    const runOn = row.run_next !== false;
    const next = el.querySelector('.desk-strategy-next-new') as
        HTMLButtonElement | null;
    if (next) {
        next.classList.toggle('on', nextOn && !overlay);
        next.disabled = overlay;
        next.title = overlay
            ? '只读叠加：不运行 next（只算指标线）'
            : `新K线next：${nextOn ? '开启' : '关闭'}`;
    }
    const run = el.querySelector('.desk-strategy-run-next') as
        HTMLButtonElement | null;
    if (run) {
        run.classList.toggle('on', runOn && !overlay);
        run.disabled = overlay;
        run.title = overlay
            ? '只读叠加：不运行 next（只算指标线）'
            : `运行next：${runOn ? '开启' : '关闭'}`;
    }
}

/** 渲染 / 更新策略标签（保留在 legend host 最前面；指标行仍由指标标签渲染）✓ */
function hasClass(node: any, name: string): boolean {
    if (!node) return false;
    if (node.classList?.contains?.(name)) return true;
    return String(node.className || '').split(/\s+/).includes(name);
}

export function renderStrategyLegend(
        host: HTMLElement, models: StrategyLabelModel[],
        callbacks: StrategyLabelCallbacks): void {
    const list = Array.isArray(models) ? models : [];
    const existing = Array.from(host.children).filter((node) =>
        hasClass(node, 'desk-legend-strategy')
    ) as HTMLElement[];
    if (!list.length) {
        for (const row of existing) row.remove();
        host.dataset.strategySignature = '';
        return;
    }
    const signature = list.map((model) => strategySignature(model)).join('||');
    if (host.dataset.strategySignature === signature
            && existing.length === list.length) {
        list.forEach((model, index) => {
            const row = existing[index];
            if (row) updateRow(row, model, callbacks);
        });
        return;
    }
    host.dataset.strategySignature = signature;
    for (const row of existing) row.remove();
    const anchor = host.firstChild;
    list.forEach((model) => {
        const row = buildRow(model);
        callbackMap.set(row, callbacks);
        row.dataset.strategySig = strategySignature(model);
        host.insertBefore(row, anchor);
    });
}
