import { exportUrl, getJSON } from "../api.js";
import { chart, dateAxis, tooltipDateTitle, valueAxis } from "../charts.js";
import { openDay } from "../daymodal.js";
import { CATEGORIES, category, chip, fmtDate, fmtDow, html, isoDate, num, parseDate, raw } from "../format.js";
import { $, $$, debounce, errorBlock, multiSelect, stateHTML, toast } from "../ui.js";

const DEFAULT = { q: "", preset: "365d", start: "", end: "", category: [], pollutant: "", sort: "date", order: "desc", page: 1, page_size: 25 };
const SERIES_COLORS = { pm25: "#3cc8f2", ozone: "#a78bfa", pm10: "#f5a524" };

let meta = null;
let state = { ...DEFAULT };
let ready = false;
let catSelect;
let rows = [];
let seriesData = null;
let tableReq = 0;
let seriesKey = "";

export async function show(params, m) {
    meta = m;
    if (!ready) setup();
    state = fromParams(params);
    syncForm();
    await refresh();
}

/* ------------------------------------------------------------------ state <-> URL */
function fromParams(params) {
    const s = { ...DEFAULT, category: [] };
    if (params.get("q")) s.q = params.get("q").slice(0, 50);
    if (params.get("preset")) s.preset = params.get("preset");
    if (params.get("start")) s.start = params.get("start");
    if (params.get("end")) s.end = params.get("end");
    if (params.get("category")) s.category = params.get("category").split(",").filter((c) => category(c));
    if (params.get("pollutant") && meta.pollutants.includes(params.get("pollutant"))) s.pollutant = params.get("pollutant");
    if (["date", "aqi", "pm25", "ozone", "pm10"].includes(params.get("sort"))) s.sort = params.get("sort");
    if (["asc", "desc"].includes(params.get("order"))) s.order = params.get("order");
    const page = parseInt(params.get("page"), 10);
    if (page > 0) s.page = page;
    const size = parseInt(params.get("page_size"), 10);
    if ([10, 25, 50, 100].includes(size)) s.page_size = size;
    if (s.preset !== "custom") Object.assign(s, presetRange(s.preset));
    return s;
}

function writeUrl() {
    const p = new URLSearchParams();
    Object.entries(state).forEach(([k, v]) => {
        const d = DEFAULT[k];
        if (Array.isArray(v) ? v.length : v !== d && v !== "") {
            if ((k === "start" || k === "end") && state.preset !== "custom") return;
            p.set(k, Array.isArray(v) ? v.join(",") : v);
        }
    });
    const qs = p.toString();
    history.replaceState(null, "", `#/history${qs ? `?${qs}` : ""}`);
}

function presetRange(preset) {
    const end = parseDate(meta.data_range.end);
    const back = (days) => { const d = new Date(end); d.setDate(d.getDate() - days + 1); return isoDate(d); };
    if (preset === "all") return { start: meta.data_range.start, end: meta.data_range.end };
    if (/^\d+d$/.test(preset)) return { start: back(parseInt(preset, 10)), end: meta.data_range.end };
    if (/^\d{4}$/.test(preset)) {
        const y = preset;
        return { start: `${y}-01-01` < meta.data_range.start ? meta.data_range.start : `${y}-01-01`, end: `${y}-12-31` > meta.data_range.end ? meta.data_range.end : `${y}-12-31` };
    }
    return { start: state.start, end: state.end };
}

/* ------------------------------------------------------------------ setup */
function setup() {
    ready = true;
    const presets = [["30d", "Last 30 days"], ["90d", "Last 90 days"], ["365d", "Last 12 months"], ["all", "All data"],
        ...meta.years.slice().reverse().map((y) => [String(y), String(y)]), ["custom", "Custom range"]];
    $("#hiPreset").innerHTML = presets.map(([v, l]) => html`<option value="${v}">${l}</option>`).join("");
    $("#hiPollutant").insertAdjacentHTML("beforeend", meta.pollutants.map((p) => html`<option value="${p}">${p}</option>`).join(""));
    ["#hiStart", "#hiEnd"].forEach((s) => { $(s).min = meta.data_range.start; $(s).max = meta.data_range.end; });

    catSelect = multiSelect($("#hiCategory"), CATEGORIES.map((c) => ({ value: c.key, label: c.label })), {
        allLabel: "All categories",
        onChange: (values) => change({ category: values }),
    });

    $("#hiSearch").addEventListener("input", debounce((e) => change({ q: e.target.value.trim() }), 350));
    $("#hiPreset").addEventListener("change", (e) => {
        const preset = e.target.value;
        change(preset === "custom" ? { preset } : { preset, ...presetRange(preset) });
    });
    ["#hiStart", "#hiEnd"].forEach((sel) => $(sel).addEventListener("change", () => {
        change({ preset: "custom", start: $("#hiStart").value, end: $("#hiEnd").value });
    }));
    $("#hiPollutant").addEventListener("change", (e) => change({ pollutant: e.target.value }));
    $("#hiReset").addEventListener("click", () => {
        state = { ...DEFAULT, category: [], ...presetRange(DEFAULT.preset) };
        syncForm();
        refresh();
        toast("Filters reset", "info", { timeout: 2000 });
    });
    $("#historyFilters").addEventListener("submit", (e) => e.preventDefault());

    $$("#historyTable .sort").forEach((btn) => btn.addEventListener("click", () => {
        const key = btn.dataset.sort;
        const order = state.sort === key ? (state.order === "desc" ? "asc" : "desc") : "desc";
        change({ sort: key, order }, { keepPage: false });
    }));
    $("#hiPageSize").addEventListener("change", (e) => change({ page_size: Number(e.target.value) }));
    $("#hiPrev").addEventListener("click", () => change({ page: state.page - 1 }, { keepPage: true }));
    $("#hiNext").addEventListener("click", () => change({ page: state.page + 1 }, { keepPage: true }));

    const tbody = $("#historyTable tbody");
    const openRow = (tr) => { const r = rows[Number(tr.dataset.i)]; if (r) openDay(r.date, r); };
    tbody.addEventListener("click", (e) => { const tr = e.target.closest("tr[data-i]"); if (tr) openRow(tr); });
    tbody.addEventListener("keydown", (e) => {
        if ((e.key === "Enter" || e.key === " ") && e.target.matches("tr[data-i]")) { e.preventDefault(); openRow(e.target); }
    });
    $("#hiSeriesToggles").addEventListener("change", () => seriesData && renderChart());
}

function syncForm() {
    $("#hiSearch").value = state.q;
    $("#hiPreset").value = state.preset;
    $("#hiStart").value = state.start;
    $("#hiEnd").value = state.end;
    $("#hiPollutant").value = state.pollutant;
    $("#hiPageSize").value = String(state.page_size);
    catSelect.set(state.category);
}

function validate() {
    const err = $("#hiError");
    const s = $("#hiStart"), e = $("#hiEnd");
    let msg = "";
    const { start, end } = meta.data_range;
    if (state.start && (state.start < start || state.start > end)) msg = `"From" must be between ${fmtDate(start)} and ${fmtDate(end)}.`;
    else if (state.end && (state.end < start || state.end > end)) msg = `"To" must be between ${fmtDate(start)} and ${fmtDate(end)}.`;
    else if (state.start && state.end && state.start > state.end) msg = `"From" must be on or before "To".`;
    s.setAttribute("aria-invalid", String(Boolean(msg) && (state.start > state.end || state.start < start || state.start > end)));
    e.setAttribute("aria-invalid", String(Boolean(msg) && (state.start > state.end || state.end < start || state.end > end)));
    err.textContent = msg;
    err.hidden = !msg;
    return !msg;
}

function change(patch, { keepPage = false } = {}) {
    // Include whatever is in the search box right now, so a pending (debounced)
    // search isn't lost when another filter changes first.
    state = { ...state, q: $("#hiSearch").value.trim().slice(0, 50), ...patch };
    if (!keepPage) state.page = 1;
    syncForm();
    refresh();
}

/* ------------------------------------------------------------------ data */
function filters() {
    return { q: state.q, start: state.start, end: state.end, category: state.category, pollutant: state.pollutant };
}

async function refresh() {
    if (!validate()) return;
    writeUrl();
    $("#hiExport").href = exportUrl("history.csv", { ...filters(), sort: state.sort, order: state.order });
    const key = JSON.stringify(filters());
    await Promise.all([loadTable(), key !== seriesKey ? loadSeries(key) : null]);
}

async function loadTable() {
    const req = ++tableReq;
    const tbody = $("#historyTable tbody");
    const stateEl = $("#hiState");
    tbody.innerHTML = Array.from({ length: 8 }, () => `<tr class="skeleton-row">${"<td><span></span></td>".repeat(8)}</tr>`).join("");
    $$("#historyTable .sort").forEach((b) => b.setAttribute("aria-sort", b.dataset.sort === state.sort ? (state.order === "asc" ? "ascending" : "descending") : "none"));
    try {
        const res = await getJSON("history", { ...filters(), sort: state.sort, order: state.order, page: state.page, page_size: state.page_size });
        if (req !== tableReq) return; // a newer request superseded this one
        rows = res.items;
        state.page = res.page;
        renderStats(res.stats);
        if (!res.total) {
            tbody.innerHTML = "";
            stateEl.innerHTML = stateHTML("empty", { title: "No days match these filters", message: "Try widening the period, clearing the category filter or changing your search." });
            stateEl.hidden = false;
        } else {
            stateEl.hidden = true;
            tbody.innerHTML = rows.map((r, i) => {
                const cat = category(r.category);
                return html`<tr data-i="${i}" tabindex="0" aria-label="${fmtDate(r.date)}: AQI ${r.aqi}, ${cat.label}">
                    <td class="strong">${fmtDate(r.date)} <span class="muted small">${fmtDow(r.date)}</span></td>
                    <td class="num strong">${r.aqi}</td>
                    <td>${raw(chip(r.category, { short: true }))}</td>
                    <td>${r.pollutant || "—"}</td>
                    <td class="num hide-sm">${num(r.pm25)}</td>
                    <td class="num hide-sm">${num(r.ozone)}</td>
                    <td class="num hide-sm">${num(r.pm10)}</td>
                    <td class="hide-md muted">${r.site_id || "—"}</td>
                </tr>`;
            }).join("");
        }
        const from = res.total ? (res.page - 1) * res.page_size + 1 : 0;
        const to = Math.min(res.total, res.page * res.page_size);
        $("#hiPageInfo").textContent = `Showing ${num(from)}–${num(to)} of ${num(res.total)} days`;
        $("#hiPageNum").textContent = `${res.page} / ${res.total_pages}`;
        $("#hiPrev").disabled = res.page <= 1;
        $("#hiNext").disabled = res.page >= res.total_pages;
        writeUrl();
    } catch (err) {
        if (req !== tableReq) return;
        tbody.innerHTML = "";
        stateEl.hidden = false;
        errorBlock(stateEl, err, () => loadTable());
        toast(err.message, "error");
    }
}

function renderStats(s) {
    const cells = [
        ["Days matched", num(s.count)],
        ["Average AQI", num(s.mean, 1)],
        ["Highest AQI", s.max == null ? "—" : num(s.max)],
        ["Days above 100", num(s.unhealthy_sensitive_days)],
    ];
    $("#hiStats").innerHTML = cells.map(([l, v]) => html`<div class="stat"><div class="stat__label">${l}</div><div class="stat__value">${v}</div></div>`).join("");
}

async function loadSeries(key) {
    seriesKey = key;
    try {
        const data = await getJSON("series", filters());
        if (key !== seriesKey) return;
        seriesData = data;
        renderChart();
    } catch (err) {
        seriesKey = "";
        toast(`Chart unavailable: ${err.message}`, "error");
    }
}

function renderChart() {
    const d = seriesData;
    const extra = $$("#hiSeriesToggles input:checked").map((i) => i.value);
    const dense = d.dates.length > 120;
    chart("historyChart", (p) => ({
        type: "line",
        data: {
            labels: d.dates,
            datasets: [
                {
                    label: "Overall AQI", data: d.aqi, borderColor: p.accent, borderWidth: dense ? 1.4 : 2, tension: 0.25,
                    pointRadius: dense ? 0 : 2.5, pointHoverRadius: 5,
                    pointBackgroundColor: d.aqi.map((v) => category(v).color), pointBorderWidth: 0,
                },
                ...extra.map((k) => ({
                    label: { pm25: "PM2.5", ozone: "Ozone", pm10: "PM10" }[k], data: d[k], borderColor: SERIES_COLORS[k],
                    borderWidth: 1.4, pointRadius: 0, tension: 0.25, spanGaps: true,
                })),
            ],
        },
        options: {
            interaction: { mode: "index", intersect: false },
            scales: { x: dateAxis(d.dates, { maxTicks: 10 }), y: valueAxis(p) },
            plugins: {
                legend: { display: extra.length > 0, position: "top", align: "end", labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true } },
                tooltip: { callbacks: { title: tooltipDateTitle(d.dates) } },
            },
            onClick: (_, els) => { if (els.length) openDay(d.dates[els[0].index]); },
        },
    }));
}
