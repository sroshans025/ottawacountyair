import { getJSON } from "../api.js";
import { chart, dateAxis, tooltipDateTitle, valueAxis } from "../charts.js";
import { CATEGORIES, advice, category, chip, fmtDate, fmtDateLong, fmtDow, fmtShort, fmtWeekday, html, num, raw } from "../format.js";
import { getSettings, onSettingsChange, updateSettings } from "../store.js";
import { $, errorBlock, segmented } from "../ui.js";

const BAR_MAX = 300; // the scale bar covers 0–300; higher values pin to the end
let data = null;
let loaded = false;
let dismissedAlert = false;

export async function show() {
    if (loaded) return;
    loaded = true;
    segmented($("#ovWindow"), (v) => updateSettings({ overviewWindow: Number(v) })).set(getSettings().overviewWindow, true);
    onSettingsChange((s, prev) => {
        if (!data) return;
        if (s.overviewWindow !== prev.overviewWindow || s.threshold !== prev.threshold) renderChart();
        if (s.sensitive !== prev.sensitive) renderLede();
        if (s.threshold !== prev.threshold) { dismissedAlert = false; renderAlert(); renderWeek(); }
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
        renderLede();
        renderWeek();
        renderFigures();
        renderChart();
        renderScale();
        renderAlert();
    } catch (err) {
        loaded = false;
        $("#ledeHeadline").textContent = "The forecast is unavailable right now.";
        errorBlock($("#kpis"), err, () => { load(); });
        throw err;
    }
}

/* ------------------------------------------------------------------ lede */
function renderLede() {
    const next = data.forecast.forecast.items[0];
    const cat = category(next.category);
    const latest = data.summary.latest;
    const aqi = Math.round(next.aqi);
    const lo = Math.round(next.lower), hi = Math.round(next.upper);

    $("#ledeDate").textContent = `Forecast for ${fmtDateLong(next.date)} · Miami, Okla.`;
    $("#ledeHeadline").innerHTML = html`Air quality is expected to be <span class="cat" data-cat="${cat.key}">${cat.label.toLowerCase()}</span> on ${fmtWeekday(next.date)}.`;

    const loCat = category(lo), hiCat = category(hi);
    const spread = loCat.key === hiCat.key
        ? `Even at the ends of the likely range (${lo} to ${hi}) it stays ${cat.label.toLowerCase()}.`
        : `The likely range runs from ${lo} (${loCat.label.toLowerCase()}) to ${hi} (${hiCat.label.toLowerCase()}).`;
    $("#ledeDek").textContent =
        `The model forecasts an AQI of ${aqi}, after ${latest.aqi} on ${fmtShort(latest.date)}, the last day with a reading. ${spread}`;

    const adviceEl = $("#ledeAdvice");
    adviceEl.dataset.cat = cat.key;
    adviceEl.innerHTML = html`<strong>${getSettings().sensitive ? "For sensitive groups:" : "What it means:"}</strong> ${advice(cat, getSettings().sensitive)}`;

    renderBar(next);
}

function renderBar(next) {
    const pct = (v) => `${Math.min(100, (Math.max(0, v) / BAR_MAX) * 100)}%`;
    const bar = $("#ledeBar");
    bar.textContent = "";
    const track = document.createElement("div");
    track.className = "aqi-bar__track";
    CATEGORIES.filter((c) => c.low < BAR_MAX).forEach((c) => {
        const seg = document.createElement("div");
        seg.className = "aqi-bar__seg";
        seg.style.setProperty("--c", c.color);
        seg.style.width = `${((Math.min(c.high, BAR_MAX) - c.low + 1) / (BAR_MAX + 1)) * 100}%`;
        track.append(seg);
    });
    const range = document.createElement("div");
    range.className = "aqi-bar__range";
    range.style.left = pct(next.lower);
    range.style.width = `calc(${pct(next.upper)} - ${pct(next.lower)})`;
    const marker = document.createElement("div");
    marker.className = "aqi-bar__marker";
    marker.style.left = pct(next.aqi);
    marker.dataset.label = String(Math.round(next.aqi));
    const ticks = document.createElement("div");
    ticks.className = "aqi-bar__ticks";
    [0, 50, 100, 150, 200, 300].forEach((t) => {
        const span = document.createElement("span");
        span.textContent = String(t);
        span.style.left = pct(t);
        ticks.append(span);
    });
    bar.append(track, range, marker);
    // A single tick row sits directly after the bar; replace it on re-render.
    if (bar.nextElementSibling?.classList.contains("aqi-bar__ticks")) bar.nextElementSibling.remove();
    bar.after(ticks);
}

/* ------------------------------------------------------------------ week table */
function renderWeek() {
    const threshold = getSettings().threshold;
    $("#weekTable tbody").innerHTML = data.forecast.forecast.items.map((it) => html`
        <tr class="${it.aqi >= threshold ? "is-alert" : ""}">
            <td>${it.horizon === 1 ? `${fmtDow(it.date)} (next)` : fmtDow(it.date)} <span class="range">${fmtShort(it.date)}</span></td>
            <td class="num">${Math.round(it.aqi)}<span class="range">${Math.round(it.lower)}–${Math.round(it.upper)}</span></td>
            <td>${raw(chip(it.category, { short: true }))}</td>
        </tr>`).join("");
}

/* ------------------------------------------------------------------ figures */
function sparkline(points) {
    const w = 200, h = 30, vals = points.map((p) => p.aqi);
    const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
    const d = vals.map((v, i) => `${i ? "L" : "M"}${((i / (vals.length - 1)) * w).toFixed(1)} ${(h - 2 - ((v - min) / span) * (h - 4)).toFixed(1)}`).join(" ");
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`;
}

function renderFigures() {
    const s = data.summary;
    const change = s.change_30_pct;
    const trend = change == null ? "" : change > 0
        ? html`<span class="up">up ${num(Math.abs(change), 1)}%</span> on the previous 30 days`
        : html`<span class="down">down ${num(Math.abs(change), 1)}%</span> on the previous 30 days`;
    const usg = s.unhealthy_sensitive_days_365;

    $("#kpis").innerHTML = [
        html`<div class="figure">
            <div class="figure__label">Last reading</div>
            <div class="figure__value">${s.latest.aqi}<small>AQI</small></div>
            <div class="figure__note">${raw(chip(s.latest.category, { short: true }))} · ${fmtDate(s.latest.date)}, mostly ${s.latest.pollutant || "n/a"}</div>
        </div>`,
        html`<div class="figure">
            <div class="figure__label">30-day average</div>
            <div class="figure__value">${num(s.avg_30, 0)}<small>AQI</small></div>
            ${raw(sparkline(s.recent))}
            <div class="figure__note">${raw(trend)}</div>
        </div>`,
        html`<div class="figure">
            <div class="figure__label">Good days, past year</div>
            <div class="figure__value">${num(s.good_days_pct_365, 0)}<small>%</small></div>
            <div class="figure__note">${usg} day${usg === 1 ? "" : "s"} were unhealthy for sensitive groups or worse</div>
        </div>`,
        html`<div class="figure">
            <div class="figure__label">Main pollutant, past year</div>
            <div class="figure__value">${s.dominant_pollutant_365 || "—"}</div>
            <div class="figure__note">Set the AQI on ${num(s.dominant_pollutant_share_365, 0)}% of days. Worst day on record: ${s.record.aqi}, ${fmtDate(s.record.date)}.</div>
        </div>`,
    ].join("");
}

/* ------------------------------------------------------------------ chart */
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
                { label: "high", data: [...pad, last, ...items.map((i) => i.upper)], borderWidth: 0, pointRadius: 0, fill: false },
                { label: "low", data: [...pad, last, ...items.map((i) => i.lower)], borderWidth: 0, pointRadius: 0, fill: "-1", backgroundColor: p.band },
                {
                    label: "Observed", data: [...hAqi, ...Array(items.length).fill(null)], borderColor: p.obs, borderWidth: 1.6,
                    pointRadius: 0, pointHoverRadius: 4, pointBackgroundColor: p.obs, tension: 0,
                },
                {
                    label: "Forecast", data: [...pad, last, ...items.map((i) => i.aqi)], borderColor: p.fc, borderWidth: 2,
                    borderDash: [5, 4], pointRadius: dates.map((_, i) => (i >= hDates.length ? 3 : 0)),
                    pointBackgroundColor: p.fc, pointBorderWidth: 0, pointHoverRadius: 5, tension: 0,
                },
                ...(showThreshold ? [{
                    label: "Your warning level", data: dates.map(() => threshold), borderColor: p.muted,
                    borderWidth: 1, borderDash: [2, 3], pointRadius: 0, pointHoverRadius: 0, fill: false,
                }] : []),
            ],
        },
        options: {
            interaction: { mode: "index", intersect: false },
            scales: { x: dateAxis(dates, { maxTicks: 9 }), y: valueAxis(p, { suggestedMax: Math.ceil(maxVal / 10) * 10 + 10 }) },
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
                                return ` Forecast ${Math.round(it.aqi)} (likely ${Math.round(it.lower)}–${Math.round(it.upper)})`;
                            }
                            return ` ${ctx.dataset.label}: ${Math.round(ctx.raw)}`;
                        },
                    },
                },
            },
        },
    }));
}

/* ------------------------------------------------------------------ AQI reference table */
function renderScale() {
    const current = data.forecast.forecast.items[0].category;
    $("#aqiScale").innerHTML = `<thead><tr><th>AQI</th><th>Category</th><th>What it means</th></tr></thead><tbody>` +
        CATEGORIES.map((c) => html`
        <tr class="${c.key === current ? "is-current" : ""}" data-cat="${c.key}">
            <td class="range">${c.low}–${c.key === "hazardous" ? "500" : c.high}</td>
            <td>${raw(chip(c.key))}${c.key === current ? raw(' <span class="muted small">· next-day forecast</span>') : ""}</td>
            <td>${c.general || ""}</td>
        </tr>`).join("") + "</tbody>";
}

/* ------------------------------------------------------------------ warning note */
function renderAlert() {
    const el = $("#alertBanner");
    if (dismissedAlert) { el.hidden = true; return; }
    const threshold = getSettings().threshold;
    const items = data.forecast.forecast.items;
    const hits = items.filter((i) => i.aqi >= threshold);
    const possible = items.filter((i) => i.aqi < threshold && i.upper >= threshold);
    let body;
    if (hits.length) {
        el.dataset.cat = "usg";
        body = html`<div><strong>${hits.length} of the next 7 days ${hits.length > 1 ? "are" : "is"} forecast at or above your warning level of ${threshold}.</strong>
            <span class="small">${hits.map((h) => `${fmtDow(h.date)} ${fmtShort(h.date)} (${Math.round(h.aqi)})`).join(", ")}</span></div>`;
    } else if (possible.length) {
        el.dataset.cat = "moderate";
        body = html`<div><strong>Your warning level of ${threshold} is within the likely range on ${possible.length} of the next 7 days.</strong>
            <span class="small">The most likely values stay below it.</span></div>`;
    } else {
        el.dataset.cat = "good";
        body = html`<div><strong>No day in the next week is expected to reach your warning level of ${threshold}.</strong>
            <span class="small">You can change it in Preferences.</span></div>`;
    }
    el.innerHTML = body + '<button type="button" class="textbtn">Hide</button>';
    el.querySelector(".textbtn").addEventListener("click", () => { dismissedAlert = true; el.hidden = true; });
    el.hidden = false;
}
