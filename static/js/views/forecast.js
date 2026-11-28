import { exportUrl, getJSON } from "../api.js";
import { alpha, chart, dateAxis, tooltipDateTitle, valueAxis } from "../charts.js";
import { advice, category, chip, fmtDate, fmtDow, fmtShort, html, num, raw } from "../format.js";
import { getSettings, onSettingsChange } from "../store.js";
import { $, errorBlock, segmented } from "../ui.js";

let loaded = false;
let horizon = 7;
let seg;
let lastForecast = null;

export async function show() {
    if (!loaded) {
        loaded = true;
        horizon = getSettings().horizon;
        seg = segmented($("#fcHorizon"), (v) => { horizon = Number(v); loadForecast(); });
        seg.set(horizon, true);
        onSettingsChange((s, prev) => {
            if (s.horizon !== prev.horizon) { horizon = s.horizon; seg.set(horizon, true); loadForecast(); }
            else if (s.sensitive !== prev.sensitive && lastForecast) renderTable(lastForecast);
        });
        loadModel();
    }
    await loadForecast();
}

async function loadForecast() {
    $("#fcExport").href = exportUrl("forecast.csv", { days: horizon });
    const tbody = $("#forecastTable tbody");
    tbody.innerHTML = Array.from({ length: Math.min(horizon, 7) }, () =>
        `<tr class="skeleton-row">${"<td><span></span></td>".repeat(6)}</tr>`).join("");
    try {
        const fc = await getJSON("forecast", { days: horizon, history: 60 });
        lastForecast = fc;
        $("#fcSubtitle").textContent =
            `Issued from the last observation on ${fmtDate(fc.issued_from)}. Shaded band shows the ${Math.round(fc.interval_level * 100)}% likely range.`;
        renderChart(fc);
        renderTable(fc);
    } catch (err) {
        errorBlock(tbody.closest(".table-wrap"), err, () => location.reload());
        throw err;
    }
}

function renderChart(fc) {
    const hDates = fc.historical.dates, hAqi = fc.historical.aqi, items = fc.forecast.items;
    const dates = [...hDates, ...items.map((i) => i.date)];
    const pad = Array(hDates.length - 1).fill(null);
    const last = hAqi[hAqi.length - 1];
    chart("forecastChart", (p) => ({
        type: "line",
        data: {
            labels: dates,
            datasets: [
                { label: "high", data: [...pad, last, ...items.map((i) => i.upper)], pointRadius: 0, borderWidth: 0, fill: false },
                { label: "low", data: [...pad, last, ...items.map((i) => i.lower)], pointRadius: 0, borderWidth: 0, fill: "-1", backgroundColor: alpha(p.cyan, 0.16) },
                { label: "Observed", data: [...hAqi, ...items.map(() => null)], borderColor: p.muted, borderWidth: 2, pointRadius: 0, tension: 0.3 },
                {
                    label: "Forecast", data: [...pad, last, ...items.map((i) => i.aqi)], borderColor: p.cyan, borderWidth: 2.5, borderDash: [6, 5],
                    tension: 0.3, pointRadius: dates.map((_, i) => (i >= hDates.length ? 4 : 0)), pointBackgroundColor: p.surface,
                    pointBorderColor: items.length ? [...pad.map(() => p.cyan), p.cyan, ...items.map((i) => category(i.category).color)] : p.cyan,
                    pointBorderWidth: 2.5,
                },
            ],
        },
        options: {
            interaction: { mode: "index", intersect: false },
            scales: { x: dateAxis(dates, { maxTicks: 10 }), y: valueAxis(p) },
            plugins: {
                tooltip: {
                    filter: (ctx) => ctx.raw != null && !["high", "low"].includes(ctx.dataset.label)
                        && !(ctx.dataset.label === "Forecast" && ctx.dataIndex < hDates.length),
                    callbacks: {
                        title: tooltipDateTitle(dates),
                        label(ctx) {
                            const idx = ctx.dataIndex - hDates.length;
                            if (ctx.dataset.label === "Forecast" && idx >= 0) {
                                const it = items[idx];
                                return ` Forecast ${Math.round(it.aqi)} · range ${Math.round(it.lower)}–${Math.round(it.upper)}`;
                            }
                            return ` Observed ${ctx.raw}`;
                        },
                    },
                },
            },
        },
    }));
}

function renderTable(fc) {
    const sensitive = getSettings().sensitive;
    const threshold = getSettings().threshold;
    $("#fcTableNote").textContent = sensitive ? "Guidance for sensitive groups" : "General guidance";
    $("#forecastTable tbody").innerHTML = fc.forecast.items.map((it) => {
        const cat = category(it.category);
        return html`<tr>
            <td class="strong">${fmtDow(it.date)}, ${fmtShort(it.date)}</td>
            <td class="num muted">+${it.horizon}</td>
            <td class="num strong">${Math.round(it.aqi)}${it.aqi >= threshold ? raw(' <span class="chip" data-cat="usg" title="At or above your alert level">alert</span>') : ""}</td>
            <td class="muted">${Math.round(it.lower)} – ${Math.round(it.upper)}</td>
            <td>${raw(chip(cat.key))}</td>
            <td class="wrap hide-sm">${advice(cat, sensitive)}</td>
        </tr>`;
    }).join("");
}

async function loadModel() {
    try {
        const m = await getJSON("model");
        const e = m.evaluation;
        $("#evalWindow").textContent = `Tested on ${fmtShort(e.holdout_start)} – ${fmtDate(e.holdout_end)}`;
        const rows = [
            { label: "This model", value: e.model.mae, accent: true },
            { label: "Same as yesterday", value: e.baselines.persistence.mae },
            { label: "Last-7-day average", value: e.baselines.weekly_mean.mae },
        ];
        const max = Math.max(...rows.map((r) => r.value));
        $("#evalBars").innerHTML = `<p class="muted small">Average next-day error in AQI points (lower is better)</p>` + rows.map((r) => html`
            <div class="bar__row">
                <span>${r.label}</span>
                <div class="bar__track"><div class="bar__fill${r.accent ? " bar__fill--accent" : ""}" data-w="${(100 * r.value) / max}"></div></div>
                <span class="bar__val">${num(r.value, 1)}</span>
            </div>`).join("");
        const imp = e.improvement_vs_persistence_pct;
        $("#evalFacts").innerHTML = html`
            <div><dt>vs. “same as yesterday”</dt><dd>${imp > 0 ? "−" : "+"}${num(Math.abs(imp), 1)}% error</dd></div>
            <div><dt>Range hit rate</dt><dd>${num(e.interval_coverage * 100, 0)}% <span class="muted small">(target ${num(e.interval_level * 100, 0)}%)</span></dd></div>
            <div><dt>Days tested</dt><dd>${e.holdout_days}</dd></div>`;

        const maxImp = Math.max(...m.feature_importance.map((f) => f.importance));
        $("#importance").innerHTML = m.feature_importance.map((f) => html`
            <div class="bar__row">
                <span>${f.feature}</span>
                <div class="bar__track"><div class="bar__fill bar__fill--accent" data-w="${(100 * f.importance) / maxImp}"></div></div>
                <span class="bar__val">${num(f.importance * 100, 0)}%</span>
            </div>`).join("");
        requestAnimationFrame(() => document.querySelectorAll("#view-forecast .bar__fill").forEach((b) => { b.style.width = `${b.dataset.w}%`; }));

        const labels = e.horizon_mae.map((_, i) => `Day ${i + 1}`);
        chart("horizonChart", (p) => ({
            type: "bar",
            data: { labels, datasets: [{ data: e.horizon_mae, backgroundColor: alpha(p.cyan, 0.55), hoverBackgroundColor: p.cyan, borderRadius: 6, maxBarThickness: 26 }] },
            options: {
                scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 8 } }, y: valueAxis(p) },
                plugins: { tooltip: { callbacks: { label: (ctx) => ` Average error ${ctx.raw.toFixed(1)} AQI` } } },
            },
        }));
    } catch (err) {
        errorBlock($("#evalBars"), err, () => loadModel());
    }
}
