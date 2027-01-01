import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StubElement, installDom } from './dom';
import { setAppLanguage } from '../src/desk/app-language';
import {
    THEME_OPTIONS, normalizeThemeSetting, pickerPalette, resolveTheme,
    themeOptionLabel,
} from '../src/desk/theme';

function walk(node: any, out: any[] = []): any[] {
    if (!node || typeof node !== 'object') return out;
    out.push(node);
    for (const child of node.children || []) walk(child, out);
    return out;
}

describe('自定义应用主题 + 强调色表面层 ✓', () => {
    let previousLang: string | undefined;
    beforeEach(() => {
        installDom();
        (StubElement.prototype as any).getContext = () => null;
        previousLang = (globalThis as any).__deskI18nState?.lang;
    });
    afterEach(() => {
        if (previousLang === undefined) delete (globalThis as any).__deskI18nState?.lang;
        else setAppLanguage(previousLang);
    });

    it('应用主题新增「自定义」，规范化 / 解析 / 标签正常', () => {
        expect(THEME_OPTIONS.map((item) => item.id)).toContain('custom');
        expect(normalizeThemeSetting('custom')).toBe('custom');
        expect(resolveTheme('custom', true)).toBe('graphite');
        expect(resolveTheme('custom', false)).toBe('graphite');
        setAppLanguage('zh');
        expect(themeOptionLabel('custom')).toBe('自定义');
        setAppLanguage('en');
        expect(themeOptionLabel('custom')).toBe('Custom');
    });

    it('仅选择「自定义」应用主题时，底色 / 强调色 / 强调色透明度控件才可用', async () => {
        const { SettingsPage } = await import('../src/desk/settings-page');
        const build = (theme: string) => {
            const page = new SettingsPage({
                theme: 'dark', version: '1.4.2',
                values: {
                    app_theme: theme, theme: theme,
                    theme_bg: '#55FF00', theme_surface_accent: '#C6E0C0',
                    theme_surface_accent_opacity: 80,
                },
                onSetting: () => undefined,
                onCommand: () => undefined,
            });
            page.show('personal');
            return page;
        };
        const presetPage = build('solarized-light');
        const all = walk(presetPage.element);
        const selects = all.filter((el) => String(el.tagName).toLowerCase() === 'select');
        const themeSelect = selects.find((el) => (el.children || [])
            .some((opt: any) => opt.value === 'custom'));
        expect(themeSelect).toBeTruthy();
        const selected = (themeSelect.children || [])
            .find((opt: any) => opt.selected === true);
        expect(selected?.value).toBe('solarized-light');
        const colors = all.filter((el) => String(el.tagName).toLowerCase() === 'input'
            && el.type === 'color');
        // 底色 + 强调色两个取色器在预置主题下禁用（主题色取色器仍可用）✓
        expect(colors.filter((el) => el.disabled === true).length).toBe(2);
        expect(colors.some((el) => el.disabled === false)).toBe(true);
        const ranges = all.filter((el) => String(el.tagName).toLowerCase() === 'input'
            && el.type === 'range');
        expect(ranges.length).toBe(3);
        // 强调色透明度在预设主题下同样可用（底色透明度也一直可用）✓
        expect(ranges.filter((el) => el.disabled === true).length).toBe(0);
        expect(ranges.some((el) => el.value === '80' && el.disabled === false)).toBe(true);

        const customPage = build('custom');
        const customAll = walk(customPage.element);
        const customColors = customAll.filter((el) => String(el.tagName).toLowerCase() === 'input'
            && el.type === 'color');
        expect(customColors.filter((el) => el.disabled === true).length).toBe(0);
        expect(customColors.some((el) => el.title === '自定义底色' && !el.disabled)).toBe(true);
        expect(customColors.some((el) => el.title === '自定义强调色' && !el.disabled)).toBe(true);
        // 自定义主题下拖条可用，且值保留（不回弹）✓
        const customRanges = customAll.filter((el) => String(el.tagName).toLowerCase() === 'input'
            && el.type === 'range');
        expect(customRanges.some((el) => el.value === '80' && el.disabled === false)).toBe(true);
        expect(customRanges.some((el) => el.disabled === true)).toBe(false);
    });

    it('我的主题：保存四个自定义旋钮；套用时应用主题下拉切到「自定义」✓', async () => {
        const { SettingsPage } = await import('../src/desk/settings-page');
        const calls: Array<[string, unknown]> = [];
        const page = new SettingsPage({
            theme: 'graphite', version: '1.4.2',
            values: {
                app_theme: 'custom', theme: 'custom',
                theme_bg: '#101820', theme_contrast: 65,
                theme_accent: '#FF8800', theme_surface_accent: '#3355AA',
                theme_surface_accent_opacity: 55,
                theme_presets: [],
            },
            onSetting: (key: string, value: unknown) => calls.push([key, value]),
            onCommand: () => undefined,
        });
        page.show('personal');
        const clickButton = (text: string) => {
            const btn = walk(page.element).find((el) =>
                String(el.tagName).toLowerCase() === 'button'
                && el.textContent === text);
            expect(btn, text).toBeTruthy();
            btn.dispatch('click');
        };
        const nameInput = walk(page.element).find((el) =>
            String(el.tagName).toLowerCase() === 'input'
            && el.placeholder === '主题名称');
        expect(nameInput).toBeTruthy();
        nameInput.value = '暗夜蓝';
        clickButton('保存当前配色');
        const savedCall = calls.find(([key]) => key === 'theme_presets');
        expect(savedCall).toBeTruthy();
        const saved = (savedCall![1] as Array<Record<string, unknown>>)[0];
        expect(saved.name).toBe('暗夜蓝');
        expect(saved.background).toBe('#101820');
        expect(saved.contrast).toBe(65);
        expect(saved.accent).toBe('#FF8800');
        expect(saved.surface_accent).toBe('#3355AA');
        expect(saved.surface_accent_opacity).toBe(55);
        // ★ 保存后下拉框立即出现并选中刚保存的主题（不用整页重画）✓
        const savedSelect = walk(page.element).find((el) =>
            String(el.tagName).toLowerCase() === 'select'
            && (el.children || []).some((opt: any) => opt.value === '暗夜蓝'));
        expect(savedSelect).toBeTruthy();
        expect(savedSelect.value).toBe('暗夜蓝');
        expect((savedCall![1] as Array<Record<string, unknown>>).length).toBe(1);
        expect(nameInput.value).toBe('');

        // 预设主题下「我的主题」仍可用；选择后先加载旋钮，最后切自定义 ✓
        calls.length = 0;
        const applyPage = new SettingsPage({
            theme: 'solarized-light', version: '1.4.2',
            values: {
                app_theme: 'solarized-light', theme: 'solarized-light',
                theme_presets: [{
                    name: '暗夜', theme: 'nord',
                    background: '#101820', accent: '#FF8800',
                    contrast: 65, surface_accent: '#3355AA',
                    surface_accent_opacity: 55,
                }],
            },
            onSetting: (key: string, value: unknown) => calls.push([key, value]),
            onCommand: () => undefined,
        });
        applyPage.show('personal');
        const presetSelect = walk(applyPage.element).find((el) =>
            String(el.tagName).toLowerCase() === 'select'
            && (el.children || []).some((opt: any) => opt.value === '暗夜'));
        expect(presetSelect).toBeTruthy();
        presetSelect.value = '暗夜';
        presetSelect.dispatch('change');
        expect(calls).toEqual([
            ['theme_bg', '#101820'],
            ['theme_surface_accent', '#3355AA'],
            ['theme_surface_accent_opacity', 55],
            ['theme_accent', '#FF8800'],
            ['theme_contrast', 65],
            ['app_theme', 'custom'],
        ]);
    });

    it('设置页：底色透明度在底色下方，滑条松手后不因主题同步重画而回弹，中英词典已更名', async () => {
        const { SettingsPage } = await import('../src/desk/settings-page');
        const { SETTINGS_EN } = await import('../src/desk/i18n/settings-dict');
        const calls: Array<[string, unknown]> = [];
        const page = new SettingsPage({
            theme: 'graphite', version: '1.4.2',
            values: {
                app_theme: 'custom', theme: 'custom',
                theme_bg: '#101418', theme_contrast: 50,
                theme_surface_accent: '#2962FF',
                theme_surface_accent_opacity: 60,
                theme_accent_opacity: 30,
            },
            onSetting: (key: string, value: unknown) => calls.push([key, value]),
            onCommand: () => undefined,
        });
        page.show('personal');
        const all = walk(page.element);
        const names = all
            .filter((el) => el.className === 'desk-settings-name')
            .map((el) => el.textContent);
        const bgAt = names.indexOf('底色');
        const opacityAt = names.indexOf('底色透明度');
        const accentAt = names.indexOf('强调色');
        expect(bgAt).toBeGreaterThanOrEqual(0);
        expect(opacityAt).toBe(bgAt + 1);
        expect(accentAt).toBe(opacityAt + 1);
        expect(names).not.toContain('对比度');

        const ranges = all.filter((el) => String(el.tagName).toLowerCase() === 'input'
            && el.type === 'range');
        const contrastInput = ranges.find((el) => String(el.value) === '50');
        expect(contrastInput).toBeTruthy();
        contrastInput.value = '80';
        contrastInput.dispatch('change');
        expect(calls).toContainEqual(['theme_contrast', 80]);
        // 应用主题的 effective id 没变 → setTheme 不得整页重画把滑条重建回旧值 ✓
        page.setTheme('graphite');
        expect(walk(page.element)).toContain(contrastInput);
        expect(contrastInput.value).toBe('80');

        expect(SETTINGS_EN['底色透明度']).toBe('Background Color Opacity');
        expect(SETTINGS_EN['对比度']).toBeUndefined();
    });

    it('图表专用浮层 pickerPalette：自定义主题主表面跟随强调色，预设主题保持原色', () => {
        const g = globalThis as any;
        const original = g.getComputedStyle;
        const base = { bg: '#161a20', text: '#d8d9db', accent: '#2962ff' };
        try {
            g.getComputedStyle = () => ({
                getPropertyValue: (name: string) =>
                    name === '--desk-surface-accent-bg' ? 'rgb(10, 20, 30)' : '',
            });
            expect(pickerPalette('dark', base).bg).toBe('rgb(10, 20, 30)');
            // 非背景色键保持原值 ✓
            expect(pickerPalette('dark', base).accent).toBe('#2962ff');
            g.getComputedStyle = () => ({ getPropertyValue: () => '' });
            expect(pickerPalette('dark', base).bg).toBe('#161a20');
        } finally {
            g.getComputedStyle = original;
        }
    });
});
