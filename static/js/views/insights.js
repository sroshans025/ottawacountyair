import { getJSON } from "../api.js";
import { chart, valueAxis } from "../charts.js";
import { openDay } from "../daymodal.js";
import { CATEGORIES, MONTHS, MONTHS_LONG, WEEKDAYS, WEEKDAYS_LONG, category, fmtDate, html, num } from "../format.js";
import { $, errorBlock, segmented } from "../ui.js";

const POLLUTANT_COLORS = { "PM2.5": "#1d4e89", Ozone: "#2e8b57", PM10: "#b5651d" };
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

    const items = [
        [`${MONTHS_LONG[worst.month - 1]} has the worst air on average.`,
            `Its average AQI is ${num(worst.mean, 0)}. ${MONTHS_LONG[best.month - 1]} is the cleanest month at ${num(best.mean, 0)}.`],
        [delta == null ? "Annual averages have held steady." : `The yearly average is ${delta > 0 ? "up" : "down"} ${num(Math.abs(delta), 0)} points since ${first.year}.`,
            delta == null ? "" : `It went from ${num(first.mean, 0)} in ${first.year} to ${num(last.mean, 0)} in ${last.year}, the last complete year.`],
        [`${totalUsg} days have gone above 100 since 2021.`,
            `That is the point where sensitive groups should cut back outdoors. ${MONTHS_LONG[usgMonth.month - 1]} has had the most of them (${usgMonth.unhealthy_sensitive_days}).`],
        [`The day of the week barely matters.`,
            `${WEEKDAYS_LONG[wk[0].i]}s average ${num(wk[0].v, 0)} and ${WEEKDAYS_LONG[wk[wk.length - 1].i]}s ${num(wk[wk.length - 1].v, 0)}, the cleanest and worst.`],
    ];
    $("#takeaways").innerHTML = items.map(([title, text]) => html`<li><div><strong>${title}</strong><p>${text}</p></div></li>`).join("");
}

function renderCharts(ins) {
    chart("monthlyChart", (p) => ({
        type: "bar",
        data: {
            labels: ins.monthly.map((m) => MONTHS[m.month - 1]),
            datasets: [{ data: ins.monthly.map((m) => m.mean), backgroundColor: ins.monthly.map((m) => category(m.mean).color), borderRadius: 0, maxBarThickness: 30 }],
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
            datasets: CATEGORIES.map((c) => ({ label: c.label, data: ins.yearly.map((y) => y.categories[c.key]), backgroundColor: c.color, borderRadius: 0, maxBarThickness: 40 }))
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
            datasets: pollutants.map((name) => ({ label: name, data: ins.yearly.map((y) => y.pollutants[name]), backgroundColor: POLLUTANT_COLORS[name] || p.faint, borderRadius: 0, maxBarThickness: 40 })),
        },
        options: {
            indexAxis: "y",
            scales: { x: valueAxis(p, { stacked: true }), y: { stacked: true, grid: { display: false } } },
            plugins: { legend: { display: true, position: "bottom", labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, padding: 14 } }, tooltip: { mode: "index", intersect: false } },
        },
    }));

    chart("weekdayChart", (p) => ({
        type: "bar",
        data: { labels: WEEKDAYS, datasets: [{ data: ins.weekday, backgroundColor: p.ink, hoverBackgroundColor: p.fc, borderRadius: 0, maxBarThickness: 30 }] },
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
