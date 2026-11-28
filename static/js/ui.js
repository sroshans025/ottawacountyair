/* Reusable UI behaviours: toasts, dialogs, segmented controls, dropdowns, states. */

import { html } from "./format.js";

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function debounce(fn, ms = 300) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/* ---------------------------------------------------------------- toasts */
export function toast(message, type = "info", { timeout = 4200 } = {}) {
    const root = $("#toasts");
    const el = document.createElement("div");
    el.className = `toast toast--${type}`;
    el.setAttribute("role", type === "error" ? "alert" : "status");
    el.innerHTML = html`<span class="toast__dot"></span><div>${message}</div>`;
    root.appendChild(el);
    const remove = () => {
        el.classList.add("is-leaving");
        el.addEventListener("animationend", () => el.remove(), { once: true });
        setTimeout(() => el.remove(), 400);
    };
    setTimeout(remove, timeout);
    el.addEventListener("click", remove);
}

/* ---------------------------------------------------------------- dialogs */
export function setupDialog(dialog) {
    dialog.addEventListener("click", (e) => {
        if (e.target === dialog || e.target.closest("[data-close]")) dialog.close();
    });
    return {
        open() { if (!dialog.open) dialog.showModal(); },
        close() { dialog.close(); },
    };
}

/* ---------------------------------------------------------------- segmented */
export function segmented(root, onChange) {
    const buttons = $$("button", root);
    const set = (value, silent = false) => {
        buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === String(value))));
        if (!silent) onChange(value);
    };
    root.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-value]");
        if (btn && btn.getAttribute("aria-pressed") !== "true") set(btn.dataset.value);
    });
    return { set };
}

/* ---------------------------------------------------------------- multi-select dropdown */
export function multiSelect(root, options, { allLabel, onChange }) {
    const toggle = $(".dropdown__toggle", root);
    const menu = $(".dropdown__menu", root);
    const valueEl = toggle.querySelector("span");
    menu.innerHTML = options.map((o) => html`
        <label><input type="checkbox" value="${o.value}"><i class="sw" data-cat="${o.value}"></i>${o.label}</label>`).join("")
        + `<div class="dropdown__foot"><button type="button" class="btn btn--text" data-act="clear">Clear</button><button type="button" class="btn btn--text" data-act="done">Done</button></div>`;
    const boxes = $$("input", menu);

    const selected = () => boxes.filter((b) => b.checked).map((b) => b.value);
    const render = () => {
        const sel = selected();
        valueEl.textContent = !sel.length ? allLabel
            : sel.length === 1 ? options.find((o) => o.value === sel[0]).label
            : `${sel.length} selected`;
    };
    const open = (state) => {
        menu.hidden = !state;
        toggle.setAttribute("aria-expanded", String(state));
        if (state) boxes[0]?.focus();
    };

    toggle.addEventListener("click", () => open(menu.hidden));
    menu.addEventListener("change", () => { render(); onChange(selected()); });
    menu.addEventListener("click", (e) => {
        const act = e.target.closest("[data-act]")?.dataset.act;
        if (act === "clear") { boxes.forEach((b) => (b.checked = false)); render(); onChange([]); }
        if (act === "done") { open(false); toggle.focus(); }
    });
    document.addEventListener("click", (e) => { if (!root.contains(e.target)) open(false); });
    root.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { open(false); toggle.focus(); } });

    return {
        set(values) { boxes.forEach((b) => (b.checked = values.includes(b.value))); render(); },
        get: selected,
    };
}

/* ---------------------------------------------------------------- numbers */
export function animateNumber(el, to, { digits = 0, duration = 900 } = {}) {
    if (to == null || Number.isNaN(to)) { el.textContent = "—"; return; }
    if (reduceMotion) { el.textContent = to.toFixed(digits); return; }
    const from = Number(el.dataset.value || 0);
    const start = performance.now();
    el.dataset.value = to;
    const step = (now) => {
        const p = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - p, 3);
        el.textContent = (from + (to - from) * eased).toFixed(digits);
        if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
}

/* ---------------------------------------------------------------- states */
export function stateHTML(kind, { title, message, retry = false } = {}) {
    const img = kind === "error" ? "error.svg" : "empty.svg";
    return html`
        <img src="/static/img/${img}" alt="" width="180" height="130" loading="lazy">
        <h3>${title}</h3>
        <p>${message}</p>
        ${retry ? { __raw: true, value: '<button type="button" class="btn btn--ghost" data-retry>Try again</button>' } : ""}`;
}

export function errorBlock(container, err, onRetry) {
    container.innerHTML = `<div class="state">${stateHTML("error", {
        title: "We couldn't load this",
        message: err?.message || "Something went wrong.",
        retry: Boolean(onRetry),
    })}</div>`;
    container.querySelector("[data-retry]")?.addEventListener("click", onRetry);
}

/** Swap images that fail to load for a neutral placeholder. */
export function guardImages(root = document) {
    $$("img", root).forEach((img) => {
        const fail = () => {
            if (img.dataset.failed) return;
            img.dataset.failed = "1";
            const box = document.createElement("div");
            box.className = "img-fallback";
            box.textContent = img.alt || "";
            box.setAttribute("role", "img");
            box.setAttribute("aria-label", img.alt || "Image unavailable");
            img.replaceWith(box);
        };
        if (img.complete && img.naturalWidth === 0 && img.src) fail();
        else img.addEventListener("error", fail, { once: true });
    });
}
