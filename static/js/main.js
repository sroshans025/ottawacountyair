/* App bootstrap: hash router, global controls, preferences dialog. */

import { getJSON } from "./api.js";
import { rebuildAll } from "./charts.js";
import { fmtDate, setCategoryMeta } from "./format.js";
import { applyTheme, getSettings, onSettingsChange, resetSettings, resolvedTheme, updateSettings } from "./store.js";
import { $, $$, guardImages, setupDialog, toast } from "./ui.js";
import * as overview from "./views/overview.js";
import * as forecast from "./views/forecast.js";
import * as historyView from "./views/history.js";
import * as insights from "./views/insights.js";

const VIEWS = {
    overview: { mod: overview, title: "Overview" },
    forecast: { mod: forecast, title: "Forecast" },
    history: { mod: historyView, title: "History" },
    insights: { mod: insights, title: "Insights" },
    about: { mod: null, title: "About" },
};
const BASE_TITLE = "Air Predictor in Miami";

let meta = null;
let metaPromise = null;

function loadMeta() {
    metaPromise ||= getJSON("meta").then((m) => {
        meta = m;
        setCategoryMeta(m.categories);
        const pill = $("#dataStatus");
        pill.classList.add("is-ok");
        pill.querySelector(".status-pill__text").textContent = `Data through ${fmtDate(m.data_range.end)}`;
        $("#aboutEnd").textContent = fmtDate(m.data_range.end);
        $("#heroLocation").textContent = `${m.location.city}, Oklahoma · ${m.data_range.days.toLocaleString("en-US")} daily readings since ${m.data_range.start.slice(0, 4)}`;
        return m;
    }).catch((err) => {
        metaPromise = null;
        const pill = $("#dataStatus");
        pill.classList.add("is-error");
        pill.querySelector(".status-pill__text").textContent = "Data unavailable";
        throw err;
    });
    return metaPromise;
}

/* ------------------------------------------------------------------ router */
function parseHash() {
    const h = location.hash.replace(/^#\/?/, "");
    const [path, query = ""] = h.split("?");
    const name = VIEWS[path] ? path : "overview";
    return { name, params: new URLSearchParams(query) };
}

async function route() {
    const { name, params } = parseHash();
    $$(".view").forEach((v) => { v.hidden = v.dataset.view !== name; });
    $$(".tab").forEach((t) => (t.dataset.route === name ? t.setAttribute("aria-current", "page") : t.removeAttribute("aria-current")));
    document.title = name === "overview" ? `${BASE_TITLE} · Daily AQI forecast & history` : `${VIEWS[name].title} · ${BASE_TITLE}`;
    const view = VIEWS[name].mod;
    if (!view) return;
    try {
        const m = await loadMeta();
        await view.show(params, m);
    } catch (err) {
        if (err?.name !== "AbortError") toast(err?.message || "Something went wrong loading this page.", "error");
    }
}

let lastRoute = null;
window.addEventListener("hashchange", () => {
    const { name } = parseHash();
    const changedView = name !== lastRoute;
    lastRoute = name;
    route();
    if (changedView) {
        window.scrollTo({ top: 0 });
        $("#main").focus({ preventScroll: true });
    }
});

/* ------------------------------------------------------------------ theme */
$("#themeToggle").addEventListener("click", () => {
    const next = resolvedTheme() === "dark" ? "light" : "dark";
    updateSettings({ theme: next });
    toast(`Switched to ${next} theme`, "info", { timeout: 1800 });
});
window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
    if (getSettings().theme === "system") { applyTheme(); rebuildAll(); }
});
onSettingsChange((s, prev) => {
    if (s.theme !== prev.theme) { applyTheme(); rebuildAll(); }
});

/* ------------------------------------------------------------------ preferences dialog */
const settingsDialog = setupDialog($("#settingsModal"));
const form = $("#settingsForm");

function fillSettings() {
    const s = getSettings();
    form.elements.theme.value = s.theme;
    form.elements.sensitive.checked = s.sensitive;
    form.elements.threshold.value = s.threshold;
    form.elements.horizon.value = String(s.horizon);
    showFieldError("threshold", "");
}

function showFieldError(name, msg) {
    const input = form.elements[name];
    const el = form.querySelector(`[data-error-for="${name}"]`);
    input.setAttribute("aria-invalid", String(Boolean(msg)));
    el.textContent = msg;
    el.hidden = !msg;
}

function validateThreshold() {
    const raw = form.elements.threshold.value.trim();
    const v = Number(raw);
    if (!raw) return "Enter an AQI value.";
    if (!Number.isInteger(v)) return "Use a whole number.";
    if (v < 25 || v > 300) return "Choose a value between 25 and 300.";
    return "";
}

$("#openSettings").addEventListener("click", () => { fillSettings(); settingsDialog.open(); });
form.elements.threshold.addEventListener("input", () => showFieldError("threshold", validateThreshold()));
form.addEventListener("submit", (e) => {
    e.preventDefault();
    const err = validateThreshold();
    if (err) { showFieldError("threshold", err); form.elements.threshold.focus(); return; }
    updateSettings({
        theme: form.elements.theme.value,
        sensitive: form.elements.sensitive.checked,
        threshold: Number(form.elements.threshold.value),
        horizon: Number(form.elements.horizon.value),
    });
    settingsDialog.close();
    toast("Preferences saved", "success");
});
$("#settingsReset").addEventListener("click", () => {
    resetSettings();
    fillSettings();
    toast("Preferences restored to defaults", "info");
});

/* ------------------------------------------------------------------ start */
guardImages();
applyTheme();
lastRoute = parseHash().name;
route();
// Warm the metadata and model in the background so other tabs open instantly.
loadMeta().then(() => getJSON("model")).catch(() => {});
