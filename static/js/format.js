/* Formatting, escaping and AQI category helpers shared by every view. */

export const CATEGORIES = [
    { key: "good", label: "Good", low: 0, high: 50, color: "#2fb67c" },
    { key: "moderate", label: "Moderate", low: 51, high: 100, color: "#e0b62b" },
    { key: "usg", label: "Unhealthy for Sensitive Groups", short: "Sensitive groups", low: 101, high: 150, color: "#f08a32" },
    { key: "unhealthy", label: "Unhealthy", low: 151, high: 200, color: "#e5484d" },
    { key: "very_unhealthy", label: "Very Unhealthy", low: 201, high: 300, color: "#9b59b6" },
    { key: "hazardous", label: "Hazardous", low: 301, high: 500, color: "#8e2c48" },
];
const BY_KEY = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));

/** Merge server-provided category metadata (guidance text) into the local table. */
export function setCategoryMeta(list = []) {
    list.forEach((c) => { if (BY_KEY[c.key]) Object.assign(BY_KEY[c.key], c); });
}

export function category(keyOrAqi) {
    if (typeof keyOrAqi === "string") return BY_KEY[keyOrAqi];
    if (keyOrAqi == null || Number.isNaN(keyOrAqi)) return null;
    const v = Math.round(keyOrAqi);
    return CATEGORIES.find((c) => v <= c.high) || CATEGORIES[CATEGORIES.length - 1];
}

export function advice(cat, sensitive) {
    if (!cat) return "";
    return sensitive ? (cat.sensitive || cat.general || "") : (cat.general || "");
}

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ESC[ch]);
}

/** Tagged template that escapes every interpolated value unless wrapped in raw(). */
export function html(strings, ...values) {
    return strings.reduce((out, s, i) => {
        if (i >= values.length) return out + s;
        const v = values[i];
        const text = v && v.__raw ? v.value : Array.isArray(v) ? v.map((x) => (x && x.__raw ? x.value : esc(x))).join("") : esc(v);
        return out + s + text;
    }, "");
}
export const raw = (value) => ({ __raw: true, value: String(value) });

/** Parse YYYY-MM-DD as a local calendar date (avoids timezone shifts). */
export function parseDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
}
export function isoDate(d) {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const fmtCache = {};
function fmt(opts) {
    const key = JSON.stringify(opts);
    return (fmtCache[key] ||= new Intl.DateTimeFormat("en-US", opts));
}
export const fmtDate = (iso) => fmt({ month: "short", day: "numeric", year: "numeric" }).format(parseDate(iso));
export const fmtDateLong = (iso) => fmt({ weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(parseDate(iso));
export const fmtShort = (iso) => fmt({ month: "short", day: "numeric" }).format(parseDate(iso));
export const fmtDow = (iso) => fmt({ weekday: "short" }).format(parseDate(iso));
export const fmtWeekday = (iso) => fmt({ weekday: "long" }).format(parseDate(iso));
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const WEEKDAYS_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const num = (v, digits = 0) => (v == null ? "—" : Number(v).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits }));

export function chip(key, { large = false, short = false } = {}) {
    const c = category(key);
    if (!c) return "";
    return html`<span class="chip${large ? " chip--lg" : ""}" data-cat="${c.key}">${short && c.short ? c.short : c.label}</span>`;
}
