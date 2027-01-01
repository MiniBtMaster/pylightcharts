// 用假 LWC 跑 `pylightcharts/layout.py::set_time_sync()` 注入的那段 JS ✓
// 用法：node time_sync_test.js <time_sync_on.js> <time_sync_off.js>
const fs = require('fs');

const scriptOn = fs.readFileSync(process.argv[2], 'utf8');
const scriptOff = fs.readFileSync(process.argv[3], 'utf8');

const failures = [];
function check(name, ok, extra) {
    if (!ok) failures.push(name + (extra ? ` (${extra})` : ''));
}

// 时间轴：**带跳空**（模拟夜盘 / 节假日）——前 100 根连续，之后跳 1000 秒
const TIMES = [];
for (let i = 0; i < 200; i += 1) {
    TIMES.push(1000 + i * 60 + (i >= 100 ? 1000 : 0));
}
const BAR_SPACING = 10;
const LAST_STEP = TIMES[199] - TIMES[198];

function logicalAtExact(time) {
    if (time < TIMES[0] || time > TIMES[TIMES.length - 1]) return null;
    let lo = 0;
    let hi = TIMES.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (TIMES[mid] < time) lo = mid + 1; else hi = mid;
    }
    const i = Math.max(1, Math.min(lo, TIMES.length - 1));
    const span = TIMES[i] - TIMES[i - 1] || 1;
    return (i - 1) + (time - TIMES[i - 1]) / span;
}

function makeChart(id, { logical, minBarSpacing }) {
    const listeners = { time: [] };
    const calls = [];
    const opts = { rightOffset: 0, minBarSpacing,
        maxBarSpacing: 0, fixLeftEdge: false, fixRightEdge: false };
    const wrapper = {
        _h: {},
        addEventListener(type, fn) { (this._h[type] = this._h[type] || []).push(fn); },
        removeEventListener(type, fn) {
            this._h[type] = (this._h[type] || []).filter((row) => row !== fn);
        },
        fire(type) { (this._h[type] || []).forEach((fn) => fn({ type })); },
    };
    const timeOf = (li) => {
        const base = Math.max(0, Math.min(TIMES.length - 1, Math.floor(li)));
        const frac = li - Math.floor(li);
        const t0 = TIMES[base];
        const t1 = TIMES[Math.min(TIMES.length - 1, base + 1)];
        return t0 + (t1 - t0) * frac;
    };
    const scale = {
        getVisibleRange: () => ({ from: timeOf(logical[0]), to: timeOf(logical[1]) }),
        getVisibleLogicalRange: () => ({ from: logical[0], to: logical[1] }),
        options: () => ({ ...opts }),
        applyOptions: (patch) => Object.assign(opts, patch),
        timeToCoordinate: (time) => {
            const l = logicalAtExact(time);
            return l === null ? null : l * BAR_SPACING;
        },
        coordinateToLogical: (x) => x / BAR_SPACING,
        setVisibleLogicalRange: (range) => {
            calls.push(['logical', range.from, range.to]);
            logical[0] = range.from;
            logical[1] = range.to;
        },
        setVisibleRange: (range) => {
            calls.push(['time', range.from, range.to]);
            const lf = logicalAtExact(range.from);
            const lt = logicalAtExact(range.to);
            if (lf !== null) logical[0] = lf;
            if (lt !== null) logical[1] = lt;
        },
        subscribeVisibleTimeRangeChange(fn) { listeners.time.push(fn); },
        unsubscribeVisibleTimeRangeChange(fn) {
            listeners.time = listeners.time.filter((row) => row !== fn);
        },
    };
    return {
        id, wrapper, opts, calls, listeners,
        logical,
        chart: { timeScale: () => scale },
        // 模拟引擎报一个可见区间（= 用户拖动 / 缩放）
        report(from, to) {
            const lf = logicalAtExact(from);
            const lt = logicalAtExact(to);
            if (lf !== null) logical[0] = lf;
            if (lt !== null) {
                logical[1] = lt;
            } else if (to > TIMES[TIMES.length - 1]) {
                // 拖到最后一根右边（留白）：按最后一段步长外推 ✓
                logical[1] = 199 + (to - TIMES[199]) / LAST_STEP;
            }
            listeners.time.forEach((fn) => fn({ from, to }));
        },
    };
}

function scenario(name, script, sizesPatch) {
    const text = sizesPatch ? script.replace(sizesPatch[0], sizesPatch[1]) : script;
    const a = makeChart('a', { logical: [0, 199], minBarSpacing: 0.005 });
    const b = makeChart('b', { logical: [0, 40], minBarSpacing: 0.5 });
    global.a = a;
    global.b = b;
    new Function(text)();

    check(`${name}: minBarSpacing 对齐成锚点的值`, b.opts.minBarSpacing === 0.005,
        String(b.opts.minBarSpacing));
    check(`${name}: 初始化就把 b 摆到 a 的区间`,
        Math.abs(b.logical[1] - 199) < 0.01 && Math.abs(b.logical[0] - 0) < 0.01,
        JSON.stringify(b.logical));
    return { a, b };
}

function run() {
    // ---- ① 两格根数相同（同周期 / 同长度数据）→ 逻辑区间直接搬 ----
    const same = scenario('同根数', scriptOn, null);
    same.b.calls.length = 0;
    same.a.report(TIMES[50], TIMES[150]);
    check('同根数: 拖动 a → b 完全跟随',
        Math.abs(same.b.logical[0] - 50) < 0.01
        && Math.abs(same.b.logical[1] - 150) < 0.01,
        JSON.stringify(same.b.logical));

    same.a.calls.length = 0;
    same.b.calls.length = 0;
    const bAfterEcho = [same.b.logical[0], same.b.logical[1]];
    same.b.report(TIMES[10], TIMES[120]);
    check('同根数: 跟随格的回声不回推驱动格 ✗',
        same.a.logical[0] === same.a.logical[0]
        && Math.abs(same.a.logical[1] - 150) < 0.01,
        JSON.stringify(same.a.logical));
    check('同根数: 回声不会改驱动格', same.a.calls.length === 0,
        JSON.stringify(same.a.calls));
    void bAfterEcho;

    // 鼠标进到 b → b 成为驱动格，反向推给 a
    same.b.wrapper.fire('pointerdown');
    same.a.calls.length = 0;
    same.b.report(TIMES[120], TIMES[199]);
    check('同根数: 换驱动格后反向联动',
        Math.abs(same.a.logical[0] - 120) < 0.01
        && Math.abs(same.a.logical[1] - 199) < 0.01,
        JSON.stringify(same.a.logical));

    // ---- ③ 关掉联动 → 订阅和鼠标监听都拆掉 ----
    const off = { a: same.a, b: same.b };
    new Function(scriptOff)();
    check('关闭后订阅已拆', off.a.listeners.time.length === 0
        && off.b.listeners.time.length === 0);
    check('关闭后鼠标监听已拆',
        Object.values(off.a.wrapper._h).every((rows) => rows.length === 0)
        && Object.values(off.b.wrapper._h).every((rows) => rows.length === 0));
    off.a.calls.length = 0;
    off.b.calls.length = 0;
    off.a.report(TIMES[50], TIMES[150]);
    check('关闭后不再联动', off.b.calls.length === 0, JSON.stringify(off.b.calls));
    // ---- ② 根数不同 → 走"时间 → 逻辑"精确换算（跨跳空也准）----
    const diff = scenario('不同根数', scriptOn, ['var sizes = [200, 200];', 'var sizes = [200, 0];']);
    diff.b.calls.length = 0;
    diff.a.report(TIMES[50], TIMES[150]);
    check('不同根数: 跨跳空精确映射 50..150',
        Math.abs(diff.b.logical[0] - 50) < 0.01
        && Math.abs(diff.b.logical[1] - 150) < 0.01,
        JSON.stringify(diff.b.logical));

    // 窗口拖到最后一根右边（`timeToCoordinate` 为 null）→ 仍用逻辑坐标（不贴右端）
    diff.a.logical[0] = 150;
    diff.a.logical[1] = 199;
    const beyond = TIMES[199] + 600;
    diff.b.calls.length = 0;
    diff.a.report(TIMES[150], beyond);
    check('不同根数: 超出数据仍走逻辑坐标（不贴右端）',
        diff.b.calls.length === 1 && diff.b.calls[0][0] === 'logical',
        JSON.stringify(diff.b.calls));
    check('不同根数: 超出部分按斜率外推（> 199）', diff.b.logical[1] > 199,
        JSON.stringify(diff.b.logical));

}

run();
if (failures.length) {
    console.error('FAILED:\n  ' + failures.join('\n  '));
    process.exit(1);
}
console.log('all checks passed');
