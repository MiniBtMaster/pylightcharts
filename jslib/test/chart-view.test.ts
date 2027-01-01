import { describe, expect, it } from 'vitest';
import {
    chartBackgroundOptions, crosshairModeValue, defaultChartView,
    normalizeChartView,
} from '../src/desk/chart-view';
import { chartPalette } from '../src/desk/theme';

describe('chart view settings', () => {
    it('normalizes defaults and invalid values', () => {
        expect(defaultChartView().crosshair).toBe('normal');
        expect(defaultChartView().tooltip).toBe(false);
        const view = normalizeChartView({
            crosshair: 'magnet-ohlc', tooltip: true,
            background: {mode: 'gradient', color1: '#ff0000',
                color2: '#00ff00', opacity: 2},
        });
        expect(view.crosshair).toBe('magnet-ohlc');
        expect(view.tooltip).toBe(true);
        expect(view.background.opacity).toBe(1);
    });

    it('maps crosshair modes to LWC values', () => {
        expect(crosshairModeValue('normal')).toBe(0);
        expect(crosshairModeValue('magnet')).toBe(1);
        expect(crosshairModeValue('hidden')).toBe(2);
        expect(crosshairModeValue('magnet-ohlc')).toBe(3);
    });

    it('builds solid / gradient background with opacity', () => {
        const solid = chartBackgroundOptions(normalizeChartView({
            background: {mode: 'solid', color1: '#ff0000', opacity: .2},
        }), 'dark') as Record<string, unknown>;
        expect(solid.type).toBe('solid');
        expect(solid.color).toBe('rgba(255,0,0,0.2)');
        const gradient = chartBackgroundOptions(normalizeChartView({
            background: {mode: 'gradient', color1: '#ff0000',
                color2: '#0000ff', opacity: .5},
        }), 'dark') as Record<string, unknown>;
        expect(gradient.type).toBe('gradient');
        expect(gradient.topColor).toBe('rgba(255,0,0,0.5)');
        expect(gradient.bottomColor).toBe('rgba(0,0,255,0.5)');
    });

    it('新的「默认」背景：按应用主题固定浅 / 深，不跟随系统', () => {
        const view = normalizeChartView({
            background: {mode: 'default'},
        });
        expect(view.background.mode).toBe('default');
        const darkBg = chartPalette('dark').background;
        const lightBg = chartPalette('light').background;
        for (const setting of ['graphite', 'dark', 'nord']) {
            expect(chartBackgroundOptions(view, 'graphite', setting)).toEqual({
                type: 0, color: darkBg,
            });
        }
        for (const setting of ['light', 'solarized-light', 'custom', 'system']) {
            expect(chartBackgroundOptions(view, 'graphite', setting)).toEqual({
                type: 0, color: lightBg,
            });
        }
    });
});
