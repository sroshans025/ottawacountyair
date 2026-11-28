/* Thin fetch wrapper: JSON parsing, uniform errors, in-memory caching, abort support. */

const cache = new Map();

export class ApiError extends Error {
    constructor(message, status = 0) {
        super(message);
        this.status = status;
    }
}

export function buildQuery(params = {}) {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
        if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) return;
        q.set(k, Array.isArray(v) ? v.join(",") : String(v));
    });
    const s = q.toString();
    return s ? `?${s}` : "";
}

export async function getJSON(path, params, { signal, useCache = true } = {}) {
    const url = `/api/${path}${buildQuery(params)}`;
    if (useCache && cache.has(url)) return cache.get(url);

    let res;
    try {
        res = await fetch(url, { signal, headers: { Accept: "application/json" } });
    } catch (err) {
        if (err.name === "AbortError") throw err;
        throw new ApiError("Can't reach the server. Check your connection and try again.");
    }
    let body = null;
    try { body = await res.json(); } catch { /* non-JSON error page */ }
    if (!res.ok) {
        const message = body?.error?.message || `Request failed (${res.status}).`;
        throw new ApiError(message, res.status);
    }
    if (useCache) cache.set(url, body);
    return body;
}

export function exportUrl(name, params) {
    return `/api/export/${name}${buildQuery(params)}`;
}
