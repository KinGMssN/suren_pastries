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
    assert (ROOT / ".python-version").read_text(encoding="utf-8").strip() == "3.12"
    assert (ROOT / "public" / "static" / "css" / "main.css").is_file()
    assert "gunicorn" not in (ROOT / "requirements.txt").read_text(encoding="utf-8")
    assert not (ROOT / "Procfile").exists()
    assert not (ROOT / "runtime.txt").exists()


def test_static_assets_remain_available_to_local_flask_development(client):
    subprocess.run(
        [sys.executable, "scripts/build_static_assets.py"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    response = client.get("/static/css/main.css")

    assert response.status_code == 200
    assert response.mimetype == "text/css"
    assert response.headers["Cache-Control"] == (
        "public, max-age=31536000, immutable"
    )
    html = client.get("/home").get_data(as_text=True)
    assert "?v=" not in html
    hashed_assets = re.findall(r"/static/[^\s\"']+\.[a-f0-9]{16}\.css", html)
    assert hashed_assets
    assert client.get(hashed_assets[0]).status_code == 200


def test_build_hashed_assets_and_all_rendered_static_urls_resolve(client):
    result = subprocess.run(
        [sys.executable, "scripts/build_static_assets.py"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    assert "Built " in result.stdout
    paths = ("/", "/home", "/menu", "/customized-cake", "/about",
             "/privacy", "/refund-policy", "/terms", "/cookies",
             "/cart", "/login", "/signup", "/account", "/delivery")
    for page in paths:
        response = client.get(page)
        assert response.status_code == 200, f"page {page} did not render"
        html = response.get_data(as_text=True)
        for url in re.findall(r"(?:src|href)=[\"'](/static/[^\"']+)[\"']", html):
            relative = urlsplit(url).path.removeprefix("/static/")
            assert (ROOT / "public" / "static" / Path(*relative.split("/"))).is_file(), (
                f"{page} references missing static asset {url}"
            )


def test_missing_manifest_falls_back_to_plain_static_url(client, monkeypatch):
    from app import _static_manifest

    _static_manifest.cache_clear()
    manifest = ROOT / "public" / "static" / "manifest.json"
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
