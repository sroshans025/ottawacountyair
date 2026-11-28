/* Chart.js integration: theme-aware defaults and a registry that rebuilds charts on theme change. */

import { fmtShort, fmtDate } from "./format.js";

const registry = new Map(); // canvas id -> { chart, build }

export function palette() {
    const s = getComputedStyle(document.documentElement);
    const v = (name) => s.getPropertyValue(name).trim();
    return {
        text: v("--ink"), ink: v("--ink"), muted: v("--muted"), rule: v("--rule"),
        surface: v("--paper"), obs: v("--line-obs"), fc: v("--line-fc"), band: v("--band"),
        grid: v("--rule"),
    };
}

export function alpha(hex, a) {
    const m = hex.replace("#", "");
    const n = parseInt(m.length === 3 ? m.split("").map((c) => c + c).join("") : m, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function applyDefaults() {
    const p = palette();
    const C = window.Chart;
    C.defaults.font.family = getComputedStyle(document.body).fontFamily;
    C.defaults.font.size = 12.5;
    C.defaults.color = p.muted;
    C.defaults.borderColor = p.grid;
    C.defaults.maintainAspectRatio = false;
    C.defaults.animation.duration = 0; // static, print-like charts
    C.defaults.transitions.active.animation.duration = 0;
    C.defaults.plugins.legend.labels.pointStyle = "rect";
    Object.assign(C.defaults.plugins.tooltip, {
        backgroundColor: p.surface, titleColor: p.text, bodyColor: p.text, borderColor: p.ink,
        borderWidth: 1, padding: 10, cornerRadius: 0, boxPadding: 4, usePointStyle: true,
        boxWidth: 8, boxHeight: 8,
        titleFont: { weight: "700" },
    });
    C.defaults.plugins.legend.display = false;
}

/** Create (or replace) a chart on a canvas. `build()` returns a Chart.js config. */
export function chart(canvasId, build) {
    if (!window.Chart) return null;
    applyDefaults();
    const canvas = document.getElementById(canvasId);
    if (!canvas) return null;
    registry.get(canvasId)?.chart.destroy();
    const instance = new window.Chart(canvas, build(palette()));
    registry.set(canvasId, { chart: instance, build });
    return instance;
}

export function rebuildAll() {
    if (!window.Chart) return;
    applyDefaults();
    for (const [id, entry] of registry) {
        const canvas = document.getElementById(id);
        if (!canvas) continue;
        entry.chart.destroy();
        entry.chart = new window.Chart(canvas, entry.build(palette()));
    }
}

export function dateAxis(dates, { maxTicks = 8 } = {}) {
    return {
        grid: { display: false },
        ticks: {
            maxTicksLimit: maxTicks, maxRotation: 0, autoSkipPadding: 12,
            callback(value) { return fmtShort(dates[value]); },
        },
    };
}

export function valueAxis(p, extra = {}) {
    return {
        beginAtZero: true,
        grid: { color: p.grid, drawTicks: false, lineWidth: 0.8 },
        border: { display: false },
        ticks: { padding: 8, precision: 0 },
        ...extra,
    };
}

export const tooltipDateTitle = (dates) => (items) => (items.length ? fmtDate(dates[items[0].dataIndex]) : "");
