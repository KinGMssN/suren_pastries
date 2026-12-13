import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]


def test_compose_requires_local_database_credentials_and_loopback_binding():
    compose = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
    assert '${POSTGRES_USER:?Set POSTGRES_USER in .env}' in compose
    assert '${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD in .env}' in compose
    assert '${POSTGRES_DB:?Set POSTGRES_DB in .env}' in compose
    assert '"127.0.0.1:${POSTGRES_PORT:-5432}:5432"' in compose
    assert "suren_user" not in compose
    assert "suren_pass" not in compose


def test_environment_example_lists_only_configuration_placeholders():
    example = (ROOT / ".env.example").read_text(encoding="utf-8")
    assert "DATABASE_URL=" in example
    assert "SECRET_KEY=" in example
    assert "POSTGRES_USER=" in example
    assert "POSTGRES_PASSWORD=" in example
    assert "POSTGRES_DB=suren_pastries" in example
    assert "POSTGRES_PORT=5432" in example
    assert ".env" in (ROOT / ".gitignore").read_text(encoding="utf-8")


def test_vercel_deployment_uses_wsgi_and_publishes_static_assets():
    vercel = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
    assert "wsgi.py" in vercel["functions"]
    assert "buildCommand" in vercel
    assert "rewrites" not in vercel
    assert (ROOT / ".python-version").read_text(encoding="utf-8").strip() == "3.12"
    assert (ROOT / "app" / "static" / "css" / "main.css").is_file()
    assert "gunicorn" not in (ROOT / "requirements.txt").read_text(encoding="utf-8")
    assert not (ROOT / "Procfile").exists()
    assert not (ROOT / "runtime.txt").exists()


def test_all_static_assets_resolve_with_and_without_fingerprints(app, client):
    subprocess.run(
        [sys.executable, "build_static_assets.py"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    static_root = ROOT / "app" / "static"
    asset_paths = [
        path.relative_to(static_root).as_posix()
        for path in static_root.rglob("*")
        if path.is_file() and not re.search(r"\.[a-f0-9]{16}\.[^.]+$", path.name)
    ]
    assert asset_paths
    from flask import url_for
    with app.test_request_context():
        fingerprinted_urls = [url_for("static", filename=path) for path in asset_paths]
    for asset_path, fingerprinted_url in zip(asset_paths, fingerprinted_urls):
        response = client.get(fingerprinted_url)
        assert response.status_code == 200, fingerprinted_url
        assert response.headers["Cache-Control"] == "public, max-age=31536000, immutable"
        response = client.get(f"/static/{asset_path}")
        assert response.status_code == 200, asset_path
        assert (ROOT / "public" / "static" / Path(*asset_path.split("/"))).is_file()

    html = client.get("/home").get_data(as_text=True)
    assert "?v=" not in html
    hashed_assets = re.findall(r"/static/[^\s\"']+\.[a-f0-9]{16}\.css", html)
    assert hashed_assets
    assert all(client.get(asset_url).status_code == 200 for asset_url in hashed_assets)


def test_all_rendered_static_urls_resolve_to_files(client):
    result = subprocess.run(
        [sys.executable, "build_static_assets.py"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    assert "Built " in result.stdout
    paths = ("/", "/home", "/menu", "/customized-cake", "/about",
             "/privacy", "/refund-policy", "/terms", "/cookies",
             "/cart", "/login", "/signup", "/sso-callback", "/account", "/delivery")
    for page in paths:
        response = client.get(page)
        assert response.status_code == 200, f"page {page} did not render"
        html = response.get_data(as_text=True)
        for url in re.findall(r"(?:src|href)=[\"'](/static/[^\"']+)[\"']", html):
            relative = urlsplit(url).path.removeprefix("/static/")
            assert (ROOT / "public" / "static" / Path(*relative.split("/"))).is_file(), (
                f"{page} references missing static asset {url}"
            )


def test_missing_manifest_falls_back_to_plain_static_url(client):
    from app import _static_manifest

    _static_manifest.cache_clear()
    manifest = ROOT / "app" / "static" / "manifest.json"
    backup = manifest.read_bytes() if manifest.exists() else None
    try:
        manifest.unlink(missing_ok=True)
        _static_manifest.cache_clear()
        html = client.get("/home").get_data(as_text=True)
        assert "/static/css/main.css" in html
        assert not re.search(r"/static/[^\s\"']+\.[a-f0-9]{16}\.css", html)
    finally:
        if backup is not None:
            manifest.write_bytes(backup)
        _static_manifest.cache_clear()


def test_vercel_requires_external_postgresql():
    environment = os.environ.copy()
    environment["VERCEL"] = "1"
    environment["SECRET_KEY"] = "test-secret-key-with-at-least-32-bytes"
    environment["DATABASE_URL"] = "sqlite:///local.db"

    result = subprocess.run(
        [sys.executable, "-c", "import config"],
        cwd=ROOT,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode != 0
    assert "DATABASE_URL must use PostgreSQL on Vercel." in result.stderr


def _config_import(database_url):
    environment = os.environ.copy()
    for key in ("DATABASE_URL", "VERCEL", "FLASK_ENV", "SECRET_KEY", "REDIS_URL",
                "IMAGE_STORAGE", "DATABASE_POOLER_MODE", "DB_POOL_MODE"):
        environment.pop(key, None)
    environment.update({
        "VERCEL": "1",
        "SECRET_KEY": "test-secret-key-with-at-least-32-bytes",
        "REDIS_URL": "redis://localhost:6379/0",
        "IMAGE_STORAGE": "vercel-blob",
    })
    if database_url is not None:
        environment["DATABASE_URL"] = database_url
    return subprocess.run(
        [sys.executable, "-c", "import config; print(config.Config.SQLALCHEMY_DATABASE_URI); print(config.Config.DATABASE_POOLER_MODE); print(config.Config.SQLALCHEMY_ENGINE_OPTIONS)"],
        cwd=ROOT, env=environment, capture_output=True, text=True, check=False,
    )


def test_vercel_missing_database_url_has_actionable_error():
    result = _config_import(None)
    assert result.returncode != 0
    assert "DATABASE_URL must be configured in production." in result.stderr
    assert "Traceback" in result.stderr


def test_vercel_rejects_invalid_database_url_without_echoing_it():
    result = _config_import("not a url with secret")
    assert result.returncode != 0
    assert "DATABASE_URL is invalid" in result.stderr
    assert "secret" not in result.stderr


def test_supabase_transaction_pooler_normalizes_url_and_disables_prepare():
    result = _config_import(
        "postgres://postgres.projectref:p%40ss%3Aword@aws-0-region.pooler.supabase.com:6543/postgres"
    )
    assert result.returncode == 0, result.stderr
    assert "postgresql+psycopg://postgres.projectref:p%40ss%3Aword@" in result.stdout
    assert "transaction" in result.stdout
    assert "'prepare_threshold': None" in result.stdout
    assert "'poolclass': <class 'sqlalchemy.pool.impl.NullPool'>" in result.stdout


def test_vercel_accepts_postgresql_driver_url_and_keeps_null_pool():
    result = _config_import(
        "postgresql+psycopg://postgres:encoded%40password@db.example.test:5432/postgres"
    )
    assert result.returncode == 0, result.stderr
    assert "'poolclass': <class 'sqlalchemy.pool.impl.NullPool'>" in result.stdout


def test_production_requires_redis_configuration():
    environment = os.environ.copy()
    environment.update({
        "VERCEL": "1",
        "SECRET_KEY": "test-secret-key-with-at-least-32-bytes",
        "DATABASE_URL": "postgresql://postgres:pw@db.example.test:5432/postgres",
        "IMAGE_STORAGE": "vercel-blob",
    })
    environment.pop("REDIS_URL", None)
    result = subprocess.run(
        [sys.executable, "-c", "import config"], cwd=ROOT, env=environment,
        capture_output=True, text=True, check=False,
    )
    assert result.returncode != 0
    assert "REDIS_URL must be configured for production rate limiting." in result.stderr


def test_public_home_and_menu_report_database_outage_without_traceback(app, client):
    from sqlalchemy import event
    from sqlalchemy.exc import OperationalError
    from app.extensions import db

    engine = db.engine

    def unavailable(_conn, _cursor, statement, parameters, _context, _many):
        raise OperationalError(statement, parameters, Exception("database unavailable"))

    event.listen(engine, "before_cursor_execute", unavailable)
    try:
        home = client.get("/home")
        assert home.status_code == 503
        assert "database unavailable" not in home.get_data(as_text=True)
        menu = client.get("/api/menu")
        assert menu.status_code == 503
        assert menu.json["error"] == "Menu data is temporarily unavailable."
    finally:
        event.remove(engine, "before_cursor_execute", unavailable)
