/* User preferences persisted in localStorage, with change notifications. */

const KEY = "ottawaCountyAir.settings";
const LEGACY_KEY = "airPredictor.settings";
try {
    if (!localStorage.getItem(KEY) && localStorage.getItem(LEGACY_KEY)) {
        localStorage.setItem(KEY, localStorage.getItem(LEGACY_KEY));
    }
    localStorage.removeItem(LEGACY_KEY);
} catch { /* storage unavailable */ }

export const DEFAULTS = Object.freeze({
    theme: "system",      // system | light | dark
    sensitive: false,     // show sensitive-group guidance
    threshold: 101,       // forecast alert threshold (AQI)
    horizon: 7,           // default forecast length
    overviewWindow: 30,   // history days on the overview chart
});

const listeners = new Set();

function sanitize(raw) {
    const s = { ...DEFAULTS };
    if (!raw || typeof raw !== "object") return s;
    if (["system", "light", "dark"].includes(raw.theme)) s.theme = raw.theme;
    if (typeof raw.sensitive === "boolean") s.sensitive = raw.sensitive;
    const t = Number(raw.threshold);
    if (Number.isInteger(t) && t >= 25 && t <= 300) s.threshold = t;
    if ([7, 10, 14].includes(Number(raw.horizon))) s.horizon = Number(raw.horizon);
    if ([30, 90, 180].includes(Number(raw.overviewWindow))) s.overviewWindow = Number(raw.overviewWindow);
    return s;
}

let state = (() => {
    try { return sanitize(JSON.parse(localStorage.getItem(KEY) || "{}")); }
    catch { return { ...DEFAULTS }; }
})();

export function getSettings() { return state; }

export function updateSettings(patch) {
    const prev = state;
    state = sanitize({ ...state, ...patch });
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode */ }
    listeners.forEach((fn) => fn(state, prev));
    return state;
}

export function resetSettings() { return updateSettings({ ...DEFAULTS }); }

export function onSettingsChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function resolvedTheme(theme = state.theme) {
    if (theme !== "system") return theme;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme() {
    document.documentElement.setAttribute("data-theme", resolvedTheme());
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", resolvedTheme() === "light" ? "#f6f3ec" : "#171612");
}
