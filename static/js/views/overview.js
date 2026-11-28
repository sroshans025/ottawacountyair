import { getJSON } from "../api.js";
import { alpha, chart, dateAxis, tooltipDateTitle, valueAxis } from "../charts.js";
import { CATEGORIES, advice, category, chip, fmtDate, fmtDateLong, fmtDow, fmtShort, html, num, raw } from "../format.js";
import { getSettings, onSettingsChange, updateSettings } from "../store.js";
import { $, animateNumber, errorBlock, segmented } from "../ui.js";

const GAUGE_LEN = 252;
let data = null;      // { summary, forecast }
let loaded = false;
let dismissedAlert = false;

export async function show() {
    if (loaded) return;
    loaded = true;
    segmented($("#ovWindow"), (v) => updateSettings({ overviewWindow: Number(v) })).set(getSettings().overviewWindow, true);
    onSettingsChange((s, prev) => {
        if (!data) return;
        if (s.overviewWindow !== prev.overviewWindow || s.threshold !== prev.threshold) renderChart();
        if (s.sensitive !== prev.sensitive) renderNextDay();
        if (s.threshold !== prev.threshold) { dismissedAlert = false; renderAlert(); renderDays(); }
    });
    await load();
}

async function load() {
    try {
        const [summary, forecast] = await Promise.all([
            getJSON("summary"),
            getJSON("forecast", { days: 7, history: 180 }),
        ]);
        data = { summary, forecast };
        renderNextDay();
        renderKpis();
        renderChart();
        renderDays();
        renderScale();
        renderAlert();
    } catch (err) {
        loaded = false;
        errorBlock($("#kpis"), err, () => { load(); });
        $("#nextDayCategory").textContent = "Unavailable";
        $("#nextDayAqi").textContent = "--";
        throw err;
    }
}

function renderNextDay() {
    const next = data.forecast.forecast.items[0];
    const cat = category(next.category);
    const aqiEl = $("#nextDayAqi");
    aqiEl.classList.remove("skeleton-text");
    animateNumber(aqiEl, next.aqi, { digits: 0 });
    $("#nextDayDate").textContent = fmtDateLong(next.date);
    const chipEl = $("#nextDayCategory");
    chipEl.dataset.cat = cat.key;
    chipEl.textContent = cat.label;
    $("#nextDayRange").textContent = `Likely between ${Math.round(next.lower)} and ${Math.round(next.upper)}`;
    $("#nextDayAdvice").textContent = advice(cat, getSettings().sensitive);
    const arc = $("#gaugeArc");
    arc.style.stroke = cat.color;
    requestAnimationFrame(() => {
        arc.style.strokeDashoffset = String(GAUGE_LEN * (1 - Math.min(next.aqi, 300) / 300));
    });
}

function sparkline(points) {
    const w = 200, h = 36, vals = points.map((p) => p.aqi);
    const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
    const xy = vals.map((v, i) => [(i / (vals.length - 1)) * w, h - 3 - ((v - min) / span) * (h - 6)]);
    const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path class="area" d="${line} L${w} ${h} L0 ${h}Z"/><path d="${line}"/></svg>`;
}

function renderKpis() {
    const s = data.summary;
    const latest = s.latest;
    const change = s.change_30_pct;
    const trend = change == null ? "" : change > 0
        ? html`<span class="trend trend--up">▲ ${num(Math.abs(change), 1)}%</span>`
        : html`<span class="trend trend--down">▼ ${num(Math.abs(change), 1)}%</span>`;
    const usg = s.unhealthy_sensitive_days_365;

    $("#kpis").innerHTML = [
        html`<div class="kpi">
            <span class="kpi__label">Latest reading</span>
            <span class="kpi__value">${latest.aqi}<small>AQI</small></span>
            <span class="kpi__foot">${raw(chip(latest.category, { short: true }))} ${fmtDate(latest.date)} · ${latest.pollutant || "n/a"}</span>
        </div>`,
        html`<div class="kpi">
            <span class="kpi__label">30-day average</span>
            <span class="kpi__value">${num(s.avg_30, 1)}<small>AQI</small></span>
            ${raw(sparkline(s.recent))}
            <span class="kpi__foot">${raw(trend)} vs previous 30 days</span>
        </div>`,
        html`<div class="kpi">
            <span class="kpi__label">Good-air days · last 12 months</span>
            <span class="kpi__value">${num(s.good_days_pct_365, 0)}<small>%</small></span>
            <span class="kpi__foot">${usg} day${usg === 1 ? "" : "s"} unhealthy for sensitive groups or worse</span>
        </div>`,
        html`<div class="kpi">
            <span class="kpi__label">Main pollutant · last 12 months</span>
            <span class="kpi__value">${s.dominant_pollutant_365 || "—"}</span>
            <span class="kpi__foot">Set the AQI on ${num(s.dominant_pollutant_share_365, 0)}% of days · record ${s.record.aqi} on ${fmtShort(s.record.date)}, ${s.record.date.slice(0, 4)}</span>
        </div>`,
    ].join("");
}

function renderChart() {
    const { historical, forecast, interval_level: level } = data.forecast;
    const windowDays = getSettings().overviewWindow;
    const threshold = getSettings().threshold;
    $("#ovIntervalLabel").textContent = `${Math.round(level * 100)}%`;
    const hDates = historical.dates.slice(-windowDays);
    const hAqi = historical.aqi.slice(-windowDays);
    const items = forecast.items;
    const dates = [...hDates, ...items.map((i) => i.date)];
    const pad = Array(hDates.length - 1).fill(null);
    const last = hAqi[hAqi.length - 1];
    const maxVal = Math.max(...hAqi, ...items.map((i) => i.upper));
    const showThreshold = threshold <= maxVal * 1.35;

    chart("overviewChart", (p) => ({
        type: "line",
        data: {
            labels: dates,
            datasets: [
                { label: "Range high", data: [...pad, last, ...items.map((i) => i.upper)], borderWidth: 0, pointRadius: 0, fill: false },
                { label: "Range low", data: [...pad, last, ...items.map((i) => i.lower)], borderWidth: 0, pointRadius: 0, fill: "-1", backgroundColor: alpha(p.cyan, 0.16) },
                {
                    label: "Observed", data: [...hAqi, ...Array(items.length).fill(null)], borderColor: p.muted, borderWidth: 2,
                    pointRadius: windowDays <= 30 ? 2.5 : 0, pointHoverRadius: 5, pointBackgroundColor: p.muted, tension: 0.3,
                },
                {
                    label: "Forecast", data: [...pad, last, ...items.map((i) => i.aqi)], borderColor: p.cyan, borderWidth: 2.5,
                    borderDash: [6, 5], pointRadius: dates.map((_, i) => (i >= hDates.length ? 4 : 0)), pointBackgroundColor: p.surface,
                    pointBorderColor: p.cyan, pointBorderWidth: 2, pointHoverRadius: 6, tension: 0.3,
                },
                ...(showThreshold ? [{
                    label: "Your alert level", data: dates.map(() => threshold), borderColor: alpha("#f08a32", 0.8),
                    borderWidth: 1.5, borderDash: [3, 4], pointRadius: 0, pointHoverRadius: 0, fill: false,
                }] : []),
            ],
        },
        options: {
            interaction: { mode: "index", intersect: false },
            elements: { point: { hitRadius: 8 } },
            scales: { x: dateAxis(dates, { maxTicks: 9 }), y: valueAxis(p, { suggestedMax: Math.ceil(maxVal / 10) * 10 + 10 }) },
            plugins: {
                tooltip: {
                    callbacks: {
                        title: tooltipDateTitle(dates),
                        label(ctx) {
                            if (ctx.raw == null) return null;
                            const idx = ctx.dataIndex - hDates.length;
                            if (ctx.dataset.label === "Forecast" && idx >= 0) {
                                const it = items[idx];
                                return ` Forecast ${Math.round(it.aqi)} (range ${Math.round(it.lower)}–${Math.round(it.upper)})`;
                            }
                            if (ctx.dataset.label.startsWith("Range") || (ctx.dataset.label === "Forecast" && idx < 0)) return null;
                            return ` ${ctx.dataset.label}: ${Math.round(ctx.raw)}`;
                        },
                    },
                },
            },
        },
    }));
}

function renderDays() {
    const threshold = getSettings().threshold;
    $("#dayStrip").innerHTML = data.forecast.forecast.items.map((it) => {
        const cat = category(it.category);
        const alert = it.aqi >= threshold;
        return html`<div class="day${alert ? " is-alert" : ""}" data-cat="${cat.key}" title="${cat.label}">
            <span class="day__dow">${it.horizon === 1 ? "Next day" : fmtDow(it.date)}</span>
            <span class="day__date">${fmtShort(it.date)}</span>
            <span class="day__aqi">${Math.round(it.aqi)}</span>
            ${raw(chip(cat.key, { short: true }))}
            <span class="day__range">${Math.round(it.lower)}–${Math.round(it.upper)}</span>
        </div>`;
    }).join("");
}

function renderScale() {
    const current = data.forecast.forecast.items[0].category;
    $("#aqiScale").innerHTML = CATEGORIES.map((c) => html`
        <div class="scale__item${c.key === current ? " is-current" : ""}" data-cat="${c.key}">
            <div class="scale__range">${c.low}–${c.key === "hazardous" ? "500" : c.high}</div>
            <div class="scale__label">${c.label}</div>
            <div class="scale__text">${c.general || ""}</div>
        </div>`).join("");
}

function renderAlert() {
    const el = $("#alertBanner");
    if (dismissedAlert) { el.hidden = true; return; }
    const threshold = getSettings().threshold;
    const items = data.forecast.forecast.items;
    const hits = items.filter((i) => i.aqi >= threshold);
    const possible = items.filter((i) => i.aqi < threshold && i.upper >= threshold);
    const icon = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>';
    const calmIcon = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
    let body;
    el.classList.toggle("is-calm", !hits.length && !possible.length);
    if (hits.length) {
        body = html`${raw(icon)}<div><strong>${hits.length} day${hits.length > 1 ? "s" : ""} forecast at or above your alert level (AQI ${threshold})</strong>
            <span class="muted small">${hits.map((h) => `${fmtDow(h.date)} ${fmtShort(h.date)} (${Math.round(h.aqi)})`).join(" · ")}</span></div>`;
    } else if (possible.length) {
        body = html`${raw(icon)}<div><strong>Your alert level (AQI ${threshold}) is within the likely range on ${possible.length} day${possible.length > 1 ? "s" : ""}</strong>
            <span class="muted small">Most likely values stay below it. Check back before planning strenuous outdoor activity.</span></div>`;
    } else {
        body = html`${raw(calmIcon)}<div><strong>No day in the next week is expected to reach your alert level (AQI ${threshold}).</strong>
            <span class="muted small">Change the alert level in Preferences.</span></div>`;
    }
    el.innerHTML = body + '<button type="button" class="icon-btn alert-banner__close" aria-label="Dismiss"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>';
    el.querySelector(".alert-banner__close").addEventListener("click", () => { dismissedAlert = true; el.hidden = true; });
    el.hidden = false;
}
