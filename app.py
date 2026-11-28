"""Flask entry point (also used by Vercel's Python runtime, which imports `app`)."""

from __future__ import annotations

import hashlib
import logging
import os

from flask import Flask, jsonify, render_template, request
from werkzeug.exceptions import HTTPException

from airrisk.api import bp as api_bp

CSP = "; ".join([
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
])


def create_app() -> Flask:
    logging.basicConfig(
        level=os.environ.get("LOG_LEVEL", "INFO"),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    app = Flask(__name__)
    app.config.update(
        JSON_SORT_KEYS=False,
        SEND_FILE_MAX_AGE_DEFAULT=60 * 60 * 24 * 7,
    )
    app.json.sort_keys = False
    app.register_blueprint(api_bp)

    asset_versions: dict[str, str] = {}

    @app.template_global()
    def asset(filename: str) -> str:
        """Static URL with a content hash so long cache lifetimes stay safe across deploys."""
        if filename not in asset_versions:
            path = os.path.join(app.static_folder, filename)
            try:
                with open(path, "rb") as fh:
                    asset_versions[filename] = hashlib.sha1(fh.read()).hexdigest()[:10]
            except OSError:
                asset_versions[filename] = "0"
        return f"/static/{filename}?v={asset_versions[filename]}"

    @app.get("/")
    def home():
        return render_template("index.html")

    @app.after_request
    def headers(resp):
        resp.headers.setdefault("Content-Security-Policy", CSP)
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        resp.headers.setdefault("X-Frame-Options", "DENY")
        resp.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if request.path.startswith("/api/") and resp.status_code == 200:
            # Data only changes on redeploy; let the CDN cache it.
            resp.headers["Cache-Control"] = "public, max-age=300, s-maxage=3600"
        return resp

    @app.errorhandler(HTTPException)
    def http_error(err: HTTPException):
        if request.path.startswith("/api/"):
            return jsonify({"error": {"code": err.name.lower().replace(" ", "_"), "message": err.description}}), err.code
        if err.code == 404:
            return render_template("404.html"), 404
        return err

    @app.errorhandler(Exception)
    def unhandled(err: Exception):
        app.logger.exception("Unhandled error on %s", request.path)
        if request.path.startswith("/api/"):
            return jsonify({"error": {"code": "internal_error", "message": "Something went wrong on our side. Please try again."}}), 500
        return render_template("404.html", server_error=True), 500

    return app


app = create_app()

if __name__ == "__main__":
    app.run(debug=os.environ.get("FLASK_DEBUG") == "1", port=int(os.environ.get("PORT", 5000)))
