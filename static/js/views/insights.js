import { getJSON } from "../api.js";
import { alpha, chart, valueAxis } from "../charts.js";
import { openDay } from "../daymodal.js";
import { CATEGORIES, MONTHS, MONTHS_LONG, WEEKDAYS, WEEKDAYS_LONG, category, fmtDate, html, num, raw } from "../format.js";
import { $, errorBlock, segmented } from "../ui.js";

const POLLUTANT_COLORS = { "PM2.5": "#3cc8f2", Ozone: "#a78bfa", PM10: "#f5a524" };
let loaded = false;
let yearSeg;

export async function show() {
    if (loaded) return;
    loaded = true;
    try {
        const ins = await getJSON("insights");
        renderTakeaways(ins);
        renderCharts(ins);
        setupCalendar(ins);
    } catch (err) {
        loaded = false;
        errorBlock($("#takeaways"), err, () => show());
        throw err;
    }
}

function renderTakeaways(ins) {
    const byMean = [...ins.monthly].sort((a, b) => b.mean - a.mean);
    const worst = byMean[0], best = byMean[byMean.length - 1];
    const fullYears = ins.yearly.filter((y) => y.days >= 360);
    const first = fullYears[0], last = fullYears[fullYears.length - 1];
    const delta = last && first && last !== first ? last.mean - first.mean : null;
    const usgMonth = [...ins.monthly].sort((a, b) => b.unhealthy_sensitive_days - a.unhealthy_sensitive_days)[0];
    const totalUsg = ins.monthly.reduce((s, m) => s + m.unhealthy_sensitive_days, 0);
    const wk = ins.weekday.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);

    const icon = (d) => `<span class="takeaway__icon"><svg class="i" viewBox="0 0 24 24" aria-hidden="true">${d}</svg></span>`;
    const items = [
        [icon('<path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2"/><circle cx="12" cy="12" r="4"/>'),
            `${MONTHS_LONG[worst.month - 1]} is the haziest month`, `Average AQI ${num(worst.mean, 1)}, vs ${num(best.mean, 1)} in ${MONTHS_LONG[best.month - 1]}, the cleanest.`],
        [icon('<path d="M3 3v18h18"/><path d="m7 14 4-4 4 4 5-6"/>'),
            delta == null ? "Stable year to year" : `${delta > 0 ? "Up" : "Down"} ${num(Math.abs(delta), 1)} points since ${first.year}`,
            delta == null ? "" : `Annual average went from ${num(first.mean, 1)} in ${first.year} to ${num(last.mean, 1)} in ${last.year}.`],
        [icon('<path d="M12 9v4M12 17h.01"/><circle cx="12" cy="12" r="9"/>'),
            `${totalUsg} days above AQI 100`, `${MONTHS_LONG[usgMonth.month - 1]} had the most (${usgMonth.unhealthy_sensitive_days}), across all years.`],
        [icon('<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>'),
            `${WEEKDAYS_LONG[wk[0].i]}s are cleanest`, `Average ${num(wk[0].v, 1)} vs ${num(wk[wk.length - 1].v, 1)} on ${WEEKDAYS_LONG[wk[wk.length - 1].i]}s, a small weekly cycle.`],
    ];
    $("#takeaways").innerHTML = items.map(([ic, title, text]) => html`<div class="takeaway">${raw(ic)}<div><strong>${title}</strong><p>${text}</p></div></div>`).join("");
}

function renderCharts(ins) {
    chart("monthlyChart", (p) => ({
        type: "bar",
        data: {
            labels: ins.monthly.map((m) => MONTHS[m.month - 1]),
            datasets: [{ data: ins.monthly.map((m) => m.mean), backgroundColor: ins.monthly.map((m) => alpha(category(m.mean).color, 0.75)), borderRadius: 6, maxBarThickness: 34 }],
        },
        options: {
            scales: { x: { grid: { display: false } }, y: valueAxis(p) },
            plugins: { tooltip: { callbacks: {
                title: (items) => MONTHS_LONG[ins.monthly[items[0].dataIndex].month - 1],
                label: (ctx) => { const m = ins.monthly[ctx.dataIndex]; return [` Average ${m.mean}`, ` Highest ${m.max}`, ` Days above 100: ${m.unhealthy_sensitive_days}`]; },
            } } },
        },
    }));

    chart("yearlyChart", (p) => ({
        type: "bar",
        data: {
            labels: ins.yearly.map((y) => (y.days < 360 ? `${y.year}*` : String(y.year))),
            datasets: CATEGORIES.map((c) => ({ label: c.label, data: ins.yearly.map((y) => y.categories[c.key]), backgroundColor: c.color, borderRadius: 3, maxBarThickness: 46 }))
                .filter((ds) => ds.data.some((v) => v > 0)),
        },
        options: {
            scales: { x: { stacked: true, grid: { display: false } }, y: valueAxis(p, { stacked: true }) },
            plugins: {
                legend: { display: true, position: "bottom", labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, padding: 14 } },
                tooltip: { mode: "index", intersect: false, filter: (ctx) => ctx.raw > 0, callbacks: { footer: (items) => (ins.yearly[items[0].dataIndex].days < 360 ? "* partial year" : "") } },
            },
        },
    }));

    const pollutants = Object.keys(ins.yearly[0].pollutants);
    chart("pollutantChart", (p) => ({
        type: "bar",
        data: {
            labels: ins.yearly.map((y) => String(y.year)),
            datasets: pollutants.map((name) => ({ label: name, data: ins.yearly.map((y) => y.pollutants[name]), backgroundColor: POLLUTANT_COLORS[name] || p.faint, borderRadius: 3, maxBarThickness: 46 })),
        },
        options: {
            indexAxis: "y",
            scales: { x: valueAxis(p, { stacked: true }), y: { stacked: true, grid: { display: false } } },
            plugins: { legend: { display: true, position: "bottom", labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, padding: 14 } }, tooltip: { mode: "index", intersect: false } },
        },
    }));

    chart("weekdayChart", (p) => ({
        type: "bar",
        data: { labels: WEEKDAYS, datasets: [{ data: ins.weekday, backgroundColor: alpha(p.cyan, 0.55), hoverBackgroundColor: p.cyan, borderRadius: 6, maxBarThickness: 34 }] },
        options: {
            scales: { x: { grid: { display: false } }, y: valueAxis(p, { beginAtZero: false, suggestedMin: Math.floor(Math.min(...ins.weekday) - 4) }) },
            plugins: { tooltip: { callbacks: { label: (ctx) => ` Average AQI ${ctx.raw}` } } },
        },
    }));
}

/* ------------------------------------------------------------------ calendar heatmap */
function setupCalendar(ins) {
    const root = $("#calYears");
    root.innerHTML = ins.years.map((y) => html`<button type="button" data-value="${y}" aria-pressed="false">${y}</button>`).join("");
    yearSeg = segmented(root, async (y) => {
        try {
            const data = await getJSON("insights", { year: y });
            renderCalendar(data.calendar);
        } catch (err) {
            errorBlock($("#calendar"), err);
        }
    });
    yearSeg.set(ins.calendar.year, true);
    renderCalendar(ins.calendar);

    const legend = $("#calLegend");
    legend.textContent = "";
    CATEGORIES.forEach((c) => {
        const span = document.createElement("span");
        const sw = document.createElement("i");
        sw.style.setProperty("--c", c.color);
        span.append(sw, c.label);
        legend.append(span);
    });
}

function renderCalendar(cal) {
    const el = $("#calendar");
    el.textContent = "";
    const byDate = new Map(cal.days.map((d) => [d.date, d]));
    const start = new Date(cal.year, 0, 1);
    const offset = (start.getDay() + 6) % 7; // Monday = 0
    const cells = [];
    let lastMonth = -1;
    for (let d = new Date(start); d.getFullYear() === cal.year; d.setDate(d.getDate() + 1)) {
        const dayIndex = Math.round((d - start) / 86400000) + offset;
        const col = Math.floor(dayIndex / 7) + 1;
        const row = (dayIndex % 7) + 2;
        if (d.getMonth() !== lastMonth) {
            lastMonth = d.getMonth();
            const label = document.createElement("span");
            label.className = "calendar__month";
            label.textContent = MONTHS[lastMonth];
            label.style.gridColumn = `${col} / span 3`;
            el.append(label);
        }
        const iso = `${cal.year}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const rec = byDate.get(iso);
        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = "calendar__cell";
        cell.style.gridColumn = String(col);
        cell.style.gridRow = String(row);
        cell.tabIndex = -1;
        if (rec) {
            const c = category(rec.category);
            cell.style.setProperty("--c", c.color);
            cell.title = `${fmtDate(iso)} · AQI ${rec.aqi} · ${c.label}`;
            cell.setAttribute("aria-label", cell.title);
            cell.dataset.date = iso;
        } else {
            cell.classList.add("is-empty");
            cell.title = `${fmtDate(iso)} · no reading`;
            cell.setAttribute("aria-label", cell.title);
            cell.disabled = true;
        }
        cells.push(cell);
        el.append(cell);
    }
    const focusable = cells.filter((c) => c.dataset.date);
    if (focusable.length) focusable[focusable.length - 1].tabIndex = 0;

    el.onclick = (e) => { const c = e.target.closest(".calendar__cell[data-date]"); if (c) openDay(c.dataset.date); };
    el.onkeydown = (e) => {
        const idx = cells.indexOf(document.activeElement);
        if (idx < 0) return;
        const step = { ArrowRight: 7, ArrowLeft: -7, ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        let next = idx + step;
        while (cells[next] && cells[next].disabled) next += step > 0 ? 1 : -1;
        if (!cells[next]) return;
        cells[idx].tabIndex = -1;
        cells[next].tabIndex = 0;
        cells[next].focus();
    };
}
