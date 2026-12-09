"""Render the Flask page templates to static files for Cloudflare Pages.

The build uses an isolated in-memory SQLite database. It never connects to the
configured production database and never reads customer/account rows.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import shutil
import sys
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
sys.path.insert(0, str(ROOT))

# Set these before importing Config/app: Config reads DATABASE_URL at import
# time, and this build must never inherit a developer's production DB URL.
os.environ["DATABASE_URL"] = "sqlite://"
os.environ["VERCEL"] = ""
os.environ["FLASK_ENV"] = ""
os.environ["SENTRY_DSN"] = ""

from app import create_app  # noqa: E402
from app.extensions import db  # noqa: E402
from app.menu_data import MENU_DATA, TEAM_DATA  # noqa: E402
from app.models import (  # noqa: E402
    AdminUser,
    Category,
    MenuItem,
    SiteContent,
    TeamMember,
)
from config import Config  # noqa: E402
from scripts.seed import DEFAULT_CONTENT  # noqa: E402


class PagesBuildConfig(Config):
    SQLALCHEMY_DATABASE_URI = "sqlite://"
    STATIC_URL_FINGERPRINTING = False
    SECRET_KEY = "static-build-only-not-a-runtime-secret"
    WTF_CSRF_ENABLED = False
    CAPTCHA_ENABLED = False
    FRONTEND_ORIGIN = "http://localhost"
    RATELIMIT_STORAGE_URI = "memory://"
    RATELIMIT_ENABLED = False
    PERF_LOG = False


PUBLIC_PAGES = {
    "/": "index.html",
    "/home": "home.html",
    "/menu": "menu.html",
    "/customized-cake": "customized-cake.html",
    "/about": "about.html",
    "/privacy": "privacy.html",
    "/refund-policy": "refund-policy.html",
    "/terms": "terms.html",
    "/cookies": "cookies.html",
    "/cart": "cart.html",
    "/login": "login.html",
    "/signup": "signup.html",
    "/account": "account.html",
    "/delivery": "delivery.html",
    "/admin/login": "admin/login.html",
}


def seed_public_catalog() -> int:
    """Seed only public, repo-owned data needed by template rendering."""
    count = 0
    for category_order, (category_name, items) in enumerate(MENU_DATA.items()):
        category = Category(name=category_name, sort_order=category_order)
        db.session.add(category)
        db.session.flush()
        for source in items:
            row = dict(source)
            row.pop("sizes", None)
            row.pop("addons", None)
            # Uploaded database images are intentionally never included in the
            # build database. Static repo assets are copied separately below.
            row["image_data"] = None
            db.session.add(MenuItem(category_id=category.id, **row))
            count += 1

    for position, member in enumerate(TEAM_DATA):
        row = dict(member)
        row["photo_data"] = None
        db.session.add(TeamMember(sort_order=position, **row))

    db.session.add_all(
        [SiteContent(key=key, value=value) for key, value in DEFAULT_CONTENT.items()]
    )
    return count


def to_paise(value) -> int:
    return int((Decimal(str(value)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def write_public_seed() -> None:
    """Emit repository-owned menu/content only for the authenticated admin seeder."""
    category_id = item_id = size_id = addon_id = 0
    addon_by_name = {}
    categories = []
    for sort_order, (category_name, source_items) in enumerate(MENU_DATA.items()):
        category_id += 1
        category = {
            "legacyId": category_id,
            "name": str(category_name)[:80],
            "sortOrder": sort_order,
            "items": [],
        }
        for source in source_items:
            item_id += 1
            sizes = []
            for order, size in enumerate(source.get("sizes", [])):
                size_id += 1
                sizes.append({
                    "legacyId": size_id,
                    "name": str(size.get("name", ""))[:60],
                    "pricePaise": to_paise(size.get("price", 0)),
                    "isDefault": bool(size.get("is_default", False)),
                    "displayOrder": int(size.get("display_order", order)),
                })
            addons = []
            for order, addon in enumerate(source.get("addons", [])):
                name = str(addon.get("name", ""))[:80]
                if name not in addon_by_name:
                    addon_id += 1
                    addon_by_name[name] = {
                        "legacyId": addon_id,
                        "name": name,
                        "pricePaise": to_paise(addon.get("price", 0)),
                        "displayOrder": order,
                    }
                record = dict(addon_by_name[name])
                record["sizePrices"] = {str(size["legacyId"]): record["pricePaise"] for size in sizes}
                addons.append(record)
            category["items"].append({
                "legacyId": item_id,
                "name": str(source.get("name", ""))[:120],
                "description": str(source.get("description", ""))[:300],
                "pricePaise": to_paise(source.get("price", 0)),
                "emoji": str(source.get("emoji", "🥘"))[:10],
                "tag": str(source.get("tag", ""))[:40],
                "sizes": sizes,
                "addons": addons,
            })
        categories.append(category)
    payload = {
        "categories": categories,
        "team": [
            {"name": str(row.get("name", ""))[:120], "role": str(row.get("role", ""))[:120],
             "avatarEmoji": str(row.get("avatar_emoji", "👤"))[:10], "sortOrder": order}
            for order, row in enumerate(TEAM_DATA)
        ],
        "siteContent": {str(key): str(value) for key, value in DEFAULT_CONTENT.items()},
        "coupons": [
            {"code": "SUREN20", "description": "20% off your order", "discountType": "percent", "value": 20},
            {"code": "FLAT50", "description": "₹50 off your order", "discountType": "flat", "value": 50},
        ],
    }
    (DIST / "public-seed.json").write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )


def install_static_routes(app) -> None:
    """Add template-only routes for the static admin/delivery shells."""

    @app.get("/__pages_admin_dashboard")
    def pages_admin_dashboard():
        from flask import render_template
        from flask_login import current_user

        if not current_user.is_authenticated:
            return "Unauthorized", 401
        return render_template(
            "admin/dashboard.html",
            active_tab="menu" if current_user.is_menu_admin else "dashboard",
        )


def write_config() -> None:
    config = {
        "environment": os.environ.get("APP_ENV", "staging"),
        "convexUrl": os.environ.get("CONVEX_URL", "").strip(),
        "convexSiteUrl": os.environ.get("CONVEX_SITE_URL", "").strip(),
        "clerkPublishableKey": os.environ.get("CLERK_PUBLISHABLE_KEY", "").strip(),
        "publicSiteUrl": os.environ.get("PUBLIC_SITE_URL", "").strip(),
    }
    # Escape HTML-significant characters so this JSON remains inert if a
    # public value is ever reflected into the generated script.
    payload = json.dumps(config, ensure_ascii=True).replace("<", "\\u003c")
    (DIST / "config.js").write_text(
        f"window.SUREN_CONFIG = Object.freeze({payload});\n", encoding="utf-8"
    )


def csp_for_pages() -> str:
    inline_hashes: set[str] = set()
    inline_script = re.compile(
        r"<script\b(?![^>]*\bsrc\s*=)[^>]*>(.*?)</script\s*>",
        flags=re.IGNORECASE | re.DOTALL,
    )
    for html_path in DIST.rglob("*.html"):
        html = html_path.read_text(encoding="utf-8")
        for match in inline_script.finditer(html):
            code = match.group(1).encode("utf-8")
            digest = base64.b64encode(hashlib.sha256(code).digest()).decode("ascii")
            inline_hashes.add(f"'sha256-{digest}'")

    scripts = " ".join(sorted(inline_hashes))
    return (
        "default-src 'self'; "
        f"script-src 'self' {scripts} https://checkout.razorpay.com "
        "https://challenges.cloudflare.com https://*.protect.clerk.com; "
        "connect-src 'self' https://*.convex.site https://*.convex.cloud "
        "https://*.clerk.accounts.dev https://api.razorpay.com "
        "https://*.protect.clerk.com:* https://clerk-telemetry.com "
        "https://*.clerk-telemetry.com https://lumberjack.razorpay.com "
        "https://challenges.cloudflare.com; "
        "img-src 'self' data: blob: https://*.convex.cloud https://img.clerk.com; "
        "font-src 'self' data:; "
        "style-src 'self' 'unsafe-inline'; "
        "frame-src https://checkout.razorpay.com https://api.razorpay.com "
        "https://challenges.cloudflare.com https://*.clerk.accounts.dev "
        "https://*.protect.clerk.com; "
        "worker-src 'self' blob:; "
        "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; "
        "form-action 'self' https://*.clerk.accounts.dev"
    )


def write_headers() -> None:
    production = os.environ.get("APP_ENV", "staging").lower() == "production"
    robots = "index, follow" if production else "noindex, nofollow, noarchive"
    csp = csp_for_pages()
    if len(csp) > 1950:
        raise RuntimeError("Generated CSP exceeds Cloudflare Pages header line limits.")

    lines = [
        "/*",
        "  X-Content-Type-Options: nosniff",
        "  Referrer-Policy: strict-origin-when-cross-origin",
        "  X-Frame-Options: DENY",
        "  Permissions-Policy: camera=(), microphone=(), geolocation=()",
        f"  X-Robots-Tag: {robots}",
        f"  Content-Security-Policy: {csp}",
        "",
        "/static/*",
        "  Cache-Control: public, max-age=3600, must-revalidate",
        "",
        "/config.js",
        "  Cache-Control: no-store",
        "",
    ]
    (DIST / "_headers").write_text("\n".join(lines), encoding="utf-8")


def write_redirects() -> None:
    redirects = [
        "/home /home.html 200",
        "/menu /menu.html 200",
        "/customized-cake /customized-cake.html 200",
        "/about /about.html 200",
        "/privacy /privacy.html 200",
        "/refund-policy /refund-policy.html 200",
        "/terms /terms.html 200",
        "/cookies /cookies.html 200",
        "/cart /cart.html 200",
        "/login /login.html 200",
        "/signup /signup.html 200",
        "/account /account.html 200",
        "/delivery /delivery.html 200",
        "/admin /admin/index.html 200",
        "/admin/ /admin/index.html 200",
        "/admin/login /admin/login.html 200",
        "/track/* /track.html 200",
        "/delivery/order/* /delivery_order.html 200",
    ]
    (DIST / "_redirects").write_text("\n".join(redirects) + "\n", encoding="utf-8")


def ignore_generated_static(_directory: str, filenames: list[str]) -> set[str]:
    return {
        name for name in filenames
        if name == "manifest.json" or re.search(r"\.[a-f0-9]{16}\.[^.]+$", name)
    }


def write_robots() -> None:
    production = os.environ.get("APP_ENV", "staging").lower() == "production"
    if not production:
        body = "User-agent: *\nDisallow: /\n"
    else:
        public_url = os.environ.get("PUBLIC_SITE_URL", "").strip().rstrip("/")
        body = "User-agent: *\nAllow: /\nDisallow: /account\nDisallow: /cart\n"
        body += "Disallow: /delivery\nDisallow: /login\nDisallow: /signup\nDisallow: /track/\n"
        if public_url:
            body += f"Sitemap: {public_url}/sitemap.xml\n"
    (DIST / "robots.txt").write_text(body, encoding="utf-8")


def main() -> None:
    if DIST.exists():
        shutil.rmtree(DIST)
    DIST.mkdir(parents=True)

    app = create_app(PagesBuildConfig)
    app.testing = True
    app.config["WTF_CSRF_ENABLED"] = False
    app.jinja_env.globals["static_pages_build"] = True
    install_static_routes(app)

    with app.app_context():
        db.create_all()
        catalog_count = seed_public_catalog()
        build_admin = AdminUser(
            username="Static Build", password_hash="not-a-login-credential"
        )
        db.session.add(build_admin)
        db.session.commit()
        build_admin_id = build_admin.id

    client = app.test_client()
    rendered: dict[str, bytes] = {}
    for route, relative_path in PUBLIC_PAGES.items():
        response = client.get(route)
        if response.status_code != 200:
            raise RuntimeError(f"Static page render failed for {route}: {response.status_code}")
        rendered[relative_path] = response.data

    with client.session_transaction() as session:
        session["_user_id"] = str(build_admin_id)
        session["_fresh"] = True
        session["admin_session_version"] = 0
    admin_response = client.get("/__pages_admin_dashboard")
    if admin_response.status_code != 200:
        raise RuntimeError("Static admin page render failed.")
    rendered["admin/index.html"] = admin_response.data

    for route, relative_path in (
        ("/track/SPSTATICBUILD", "track.html"),
        ("/delivery/order/1", "delivery_order.html"),
    ):
        response = client.get(route)
        if response.status_code != 200:
            raise RuntimeError(f"Static route render failed for {route}: {response.status_code}")
        rendered[relative_path] = response.data

    for relative_path, html_bytes in rendered.items():
        destination = DIST / relative_path
        destination.parent.mkdir(parents=True, exist_ok=True)
        html = html_bytes.decode("utf-8")
        html = re.sub(r'\snonce="[^"]*"', "", html)
        if relative_path == "track.html":
            html = html.replace('data-order-number="SPSTATICBUILD"', 'data-order-number=""')
            html = html.replace("Order SPSTATICBUILD", "Order")
        elif relative_path == "delivery_order.html":
            html = html.replace('data-order-id="1"', 'data-order-id=""')
        tail = (
            '<script src="/config.js"></script>\n'
            '<script src="/static/js/pages-runtime.js"></script>\n'
        )
        if "</body>" in html:
            html = html.replace("</body>", f"{tail}</body>", 1)
        destination.write_text(html, encoding="utf-8")

    shutil.copytree(
        ROOT / "app" / "static", DIST / "static", dirs_exist_ok=True,
        ignore=ignore_generated_static,
    )
    for script_name in ("admin.js", "delivery.js", "track.js"):
        shutil.copyfile(ROOT / "static-pages" / "js" / script_name, DIST / "static" / "js" / script_name)
    # Do not copy public/uploads: it may contain prior customer cake-reference
    # images. Static output includes only checked-in UI assets and repo-owned
    # catalog/content, never account, order, or uploaded image data.
    write_public_seed()
    write_config()
    write_robots()
    write_redirects()
    write_headers()
    print(f"Rendered {len(rendered)} static pages and {catalog_count} public catalog items.")


if __name__ == "__main__":
    main()
