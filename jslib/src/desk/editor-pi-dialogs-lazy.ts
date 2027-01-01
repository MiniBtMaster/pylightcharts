/**
 * PI 模型 / 技能对话框懒加载代理（desk-editor-pi-dialogs.js）✓
 *
 * `PiModelsDialog` / `PiSkillsDialog` 只有用户点开「模型 / 技能」才需要，
 * 从 editor-panel 大包里拆出（第 52 轮）；构造前排队属性 / 方法调用，
 * chunk 到达后按原顺序回放 ✓
 */
import { loadPageBundle } from './lazy-page';

interface PiDialogBundle {
    PiModelsDialog?: new (...args: any[]) => any;
    PiSkillsDialog?: new (...args: any[]) => any;
}

declare global {
    interface Window {
        DeskEditorPiDialogs?: PiDialogBundle;
    }
}

const METHOD_NAMES: Record<string, Set<string>> = {
    PiModelsDialog: new Set([
        'open', 'close', 'setData', 'setOffline', 'setPing',
    ]),
    PiSkillsDialog: new Set([
        'open', 'close', 'setSkills', 'setSearch', 'search',
    ]),
};

function loadPiDialogs(): Promise<PiDialogBundle> {
    return loadPageBundle<PiDialogBundle>(
        'editor-pi-dialogs', 'desk-editor-pi-dialogs.js',
        'DeskEditorPiDialogs');
}

function lazyPiDialogClass(
    className: keyof typeof METHOD_NAMES,
): new (...args: any[]) => any {
    const methods = METHOD_NAMES[className];
    const Ctor: any = function (this: any, ...args: any[]) {
        let real: any = null;
        const ops: Array<(target: any) => void> = [];
        const proxy: any = new Proxy({}, {
            get(_target, prop) {
                if (real) {
                    const value = real[prop];
                    return typeof value === 'function'
                        ? value.bind(real) : value;
                }
                if (prop === 'then') return undefined;
                if (prop === 'visible') return false;
                if (typeof prop === 'string' && methods.has(prop)) {
                    return (...methodArgs: any[]) => {
                        if (real) return real[prop](...methodArgs);
                        ops.push((target) => target[prop](...methodArgs));
                        return undefined;
                    };
                }
                return undefined;
            },
            set(_target, prop, value) {
                if (real) {
                    real[prop] = value;
                    return true;
                }
                ops.push((target) => { target[prop] = value; });
                return true;
            },
            has(_target, prop) {
                if (real) return prop in real;
                return typeof prop === 'string' && methods.has(prop);
            },
        });
        const finish = (C: new (...a: any[]) => any): void => {
            try {
                real = new C(...args);
            } catch (error) {
                console.warn(`[desk] PI 对话框 ${className} 初始化失败`, error);
                return;
            }
            const queued = ops.splice(0);
            for (const op of queued) {
                try { op(real); } catch (error) {
                    console.warn(`[desk] ${className} 排队操作失败`, error);
                }
            }
        };
        const current = (typeof window !== 'undefined'
            ? (window as unknown as {
                DeskEditorPiDialogs?: PiDialogBundle }).DeskEditorPiDialogs
            : undefined) as Record<string, unknown> | undefined;
        const loaded = current?.[String(className)];
        if (typeof loaded === 'function') {
            finish(loaded as new (...a: any[]) => any);
            return proxy;
        }
        void loadPiDialogs().then((bundle) => {
            const C = (bundle as Record<string, unknown> | undefined)
                ?.[String(className)] as
                | (new (...a: any[]) => any) | undefined;
            if (typeof C !== 'function') return;
            finish(C);
        }).catch((error) => {
            console.warn('[desk] PI 对话框 chunk 加载失败', error);
        });
        return proxy;
    };
    Object.defineProperty(Ctor, 'name', { value: className });
    return Ctor as new (...args: any[]) => any;
}

export type PiModelsDialog = any;
export const PiModelsDialog = lazyPiDialogClass('PiModelsDialog');
export type PiSkillsDialog = any;
export const PiSkillsDialog = lazyPiDialogClass('PiSkillsDialog');
