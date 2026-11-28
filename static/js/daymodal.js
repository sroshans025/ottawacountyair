/* "Day details" dialog shared by the History table and the Insights calendar. */

import { getJSON } from "./api.js";
import { MONTHS_LONG, advice, category, chip, fmtDateLong, html, num, parseDate, raw } from "./format.js";
import { getSettings } from "./store.js";
import { $, setupDialog } from "./ui.js";

let dialog;

async function monthlyMeans() {
    const ins = await getJSON("insights");
    return Object.fromEntries(ins.monthly.map((m) => [m.month, m.mean]));
}

export async function openDay(iso, row = null) {
    dialog ||= setupDialog($("#dayModal"));
    const body = $("#dayModalBody");
    $("#dayModalTitle").textContent = fmtDateLong(iso);
    body.innerHTML = '<div class="state"><p class="muted">Loading…</p></div>';
    dialog.open();
    try {
        if (!row) {
            const res = await getJSON("history", { start: iso, end: iso, page_size: 1 });
            row = res.items[0];
        }
        if (!row) {
            body.innerHTML = '<div class="state"><h3>No reading for this day</h3><p>The monitors did not report an AQI on this date.</p></div>';
            return;
        }
        const means = await monthlyMeans().catch(() => ({}));
        const month = parseDate(iso).getMonth() + 1;
        const mean = means[month];
        const diff = mean != null ? row.aqi - mean : null;
        const cat = category(row.category);
        const sensitive = getSettings().sensitive;
        body.innerHTML = html`
            <div class="detail-hero" data-cat="${cat.key}">
                <span class="detail-hero__num">${row.aqi}</span>
                <div>${raw(chip(cat.key, { large: true }))}<p class="muted small">Overall AQI · set by ${row.pollutant || "unknown pollutant"}</p></div>
            </div>
            <dl class="detail-grid">
                <div><dt>PM2.5 index</dt><dd>${num(row.pm25)}</dd></div>
                <div><dt>Ozone index</dt><dd>${num(row.ozone)}</dd></div>
                <div><dt>PM10 index</dt><dd>${num(row.pm10)}</dd></div>
            </dl>
            ${diff != null ? raw(html`<p class="detail-note">${diff === 0 ? "Exactly" : `${num(Math.abs(diff), 1)} points ${diff > 0 ? "above" : "below"}`} the ${MONTHS_LONG[month - 1]} average of ${num(mean, 1)}.</p>`) : ""}
            <p class="detail-note">${advice(cat, sensitive)}</p>
            <p class="detail-note small">Monitor ${row.site_id || "n/a"}${row.site_name ? ` (${row.site_name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())})` : ""} · source ${row.source || "n/a"}</p>`;
    } catch (err) {
        body.innerHTML = html`<div class="state"><h3>We couldn't load this day</h3><p>${err.message}</p></div>`;
    }
}
