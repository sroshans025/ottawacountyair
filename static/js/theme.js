/* Applies the saved colour theme before first paint to avoid a flash. */
(function () {
    var theme = "system";
    try {
        var saved = JSON.parse(localStorage.getItem("ottawaCountyAir.settings") || localStorage.getItem("airPredictor.settings") || "{}");
        if (saved && /^(system|light|dark)$/.test(saved.theme)) theme = saved.theme;
    } catch (e) { /* storage unavailable or corrupt: fall back to system */ }
    if (theme === "system") {
        theme = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    document.documentElement.setAttribute("data-theme", theme);
})();
