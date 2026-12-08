import os
from datetime import timedelta
from pathlib import Path
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError
from urllib.parse import urlsplit

from dotenv import load_dotenv
from sqlalchemy.pool import NullPool

basedir = os.path.abspath(os.path.dirname(__file__))
load_dotenv(os.path.join(basedir, ".env"))


def _database_uri(raw_url, *, production, is_vercel):
    """Validate and normalize the configured SQLAlchemy URL without logging it."""
    if not raw_url:
        if production:
            raise RuntimeError("DATABASE_URL must be configured in production.")
        return "sqlite:///" + (Path(basedir) / "local.db").as_posix()
    try:
        parsed = make_url(raw_url)
    except (ArgumentError, TypeError, ValueError):
        raise RuntimeError("DATABASE_URL is invalid; check its scheme and URL encoding.") from None
    if parsed.drivername == "postgres":
        parsed = parsed.set(drivername="postgresql+psycopg")
    elif parsed.drivername == "postgresql":
        parsed = parsed.set(drivername="postgresql+psycopg")
    elif parsed.drivername not in {"postgresql+psycopg", "sqlite", "sqlite+pysqlite"}:
        raise RuntimeError("DATABASE_URL must use PostgreSQL (psycopg) or local SQLite.")
    if (production or is_vercel) and not parsed.drivername.startswith("postgresql+"):
        raise RuntimeError("DATABASE_URL must use PostgreSQL on Vercel.")
    if parsed.drivername.startswith("postgresql+") and (not parsed.host or not parsed.database):
        raise RuntimeError("DATABASE_URL must include a PostgreSQL host and database name.")
    return parsed.render_as_string(hide_password=False)


class Config:
    IS_VERCEL = bool(os.environ.get("VERCEL"))
    IS_PRODUCTION = IS_VERCEL or os.environ.get("FLASK_ENV") == "production"
    SECRET_KEY = os.environ.get("SECRET_KEY")
    if IS_PRODUCTION and (
        not SECRET_KEY or len(SECRET_KEY.encode("utf-8")) < 32
    ):
        raise RuntimeError(
            "SECRET_KEY must be configured with at least 32 bytes in production."
        )
    SECRET_KEY = SECRET_KEY or os.urandom(32)

    # SQLAlchemy's psycopg3 dialect is explicit so existing deployment URLs
    # without a driver suffix continue to work after the driver migration.
    database_url = _database_uri(
        os.environ.get("DATABASE_URL"), production=IS_PRODUCTION, is_vercel=IS_VERCEL
    )
    SQLALCHEMY_DATABASE_URI = database_url
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    DB_POOL_MODE = os.environ.get("DB_POOL_MODE", "null" if IS_VERCEL else "queue").lower()
    _database_port = make_url(database_url).port
    _transaction_pooler_default = bool(
        IS_VERCEL and _database_port == 6543
    )
    DATABASE_POOLER_MODE = os.environ.get(
        "DATABASE_POOLER_MODE",
        "transaction" if _transaction_pooler_default else "session",
    ).lower()
    if DATABASE_POOLER_MODE not in {"session", "transaction"}:
        raise RuntimeError("DATABASE_POOLER_MODE must be 'session' or 'transaction'.")
    if _transaction_pooler_default and DATABASE_POOLER_MODE != "transaction":
        raise RuntimeError(
            "DATABASE_POOLER_MODE must be 'transaction' for PostgreSQL port 6543."
        )
    if DB_POOL_MODE not in {"null", "queue"}:
        raise RuntimeError("DB_POOL_MODE must be 'null' or 'queue'.")
    if IS_VERCEL and DB_POOL_MODE != "null":
        raise RuntimeError("DB_POOL_MODE must be 'null' on Vercel serverless.")
    if SQLALCHEMY_DATABASE_URI.startswith("postgresql+psycopg://"):
        pool_settings = {"pool_pre_ping": True}
        if DB_POOL_MODE == "null":
            pool_settings["poolclass"] = NullPool
        else:
            pool_settings.update({
                "pool_size": int(os.environ.get("DB_POOL_SIZE", "5")),
                "max_overflow": int(os.environ.get("DB_MAX_OVERFLOW", "5")),
                "pool_recycle": int(os.environ.get("DB_POOL_RECYCLE", "1800")),
            })
        # Prepared statements are disabled with transaction poolers (PgBouncer,
        # Neon, Supabase) because connections can change between transactions.
        pool_settings["connect_args"] = {
            "prepare_threshold": None if DATABASE_POOLER_MODE == "transaction" else 5,
        }
        SQLALCHEMY_ENGINE_OPTIONS = pool_settings

    REDIS_URL = os.environ.get("REDIS_URL", "")
    if IS_PRODUCTION and not REDIS_URL:
        raise RuntimeError("REDIS_URL must be configured for production rate limiting.")
    RATELIMIT_STORAGE_URI = REDIS_URL or "memory://"
    RATELIMIT_SWALLOW_ERRORS = False
    RATELIMIT_IN_MEMORY_FALLBACK_ENABLED = bool(REDIS_URL)
    PERF_LOG = os.environ.get("PERF_LOG") == "1"
    PERF_SLOW_QUERY_MS = float(os.environ.get("PERF_SLOW_QUERY_MS", "100"))

    ADMIN_USERNAME = os.environ.get("ADMIN_USERNAME", "admin")
    ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD")
    SUBADMIN_USERNAME = os.environ.get("SUBADMIN_USERNAME", "")
    SUBADMIN_PASSWORD = os.environ.get("SUBADMIN_PASSWORD", "")

    # Falls back to localhost for local development.
    FRONTEND_ORIGIN = os.environ.get("FRONTEND_ORIGIN", "http://localhost:5000")
    PUBLIC_SITE_URL = os.environ.get("PUBLIC_SITE_URL", "").strip().rstrip("/")
    if PUBLIC_SITE_URL:
        public_site = urlsplit(PUBLIC_SITE_URL)
        if (
            public_site.scheme not in {"http", "https"}
            or not public_site.netloc
            or public_site.path
            or public_site.query
            or public_site.fragment
            or public_site.username
            or public_site.password
        ):
            raise RuntimeError(
                "PUBLIC_SITE_URL must be an absolute site origin without a path."
            )

    # Production deployments use HTTPS; local development can use plain HTTP.
    SESSION_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_SECURE = IS_PRODUCTION
    REMEMBER_COOKIE_SAMESITE = SESSION_COOKIE_SAMESITE
    REMEMBER_COOKIE_SECURE = SESSION_COOKIE_SECURE
    PERMANENT_SESSION_LIFETIME = timedelta(minutes=30)
    ADMIN_SESSION_IDLE_TIMEOUT = timedelta(minutes=int(os.environ.get("ADMIN_SESSION_IDLE_MINUTES", "30")))
    ADMIN_MAX_LOGIN_FAILURES = int(os.environ.get("ADMIN_MAX_LOGIN_FAILURES", "6"))
    ADMIN_RESET_KEY = os.environ.get("ADMIN_RESET_KEY", "")
    ADMIN_TOTP_SECRET = os.environ.get("ADMIN_TOTP_SECRET", "")
    RAZORPAY_KEY_ID = os.environ.get("RAZORPAY_KEY_ID", "")
    RAZORPAY_KEY_SECRET = os.environ.get("RAZORPAY_KEY_SECRET", "")
    RAZORPAY_WEBHOOK_SECRET = os.environ.get("RAZORPAY_WEBHOOK_SECRET", "")
    RAZORPAY_TIMEOUT_SECONDS = float(os.environ.get("RAZORPAY_TIMEOUT_SECONDS", "10"))
    AUTO_ACCEPT_ORDERS = os.environ.get("AUTO_ACCEPT_ORDERS", "0").lower() in {"1", "true", "yes"}
    CRON_SECRET = os.environ.get("CRON_SECRET", "")
    IMAGE_STORAGE = os.environ.get("IMAGE_STORAGE", "local").lower()
    IMAGE_STORAGE_DIR = os.environ.get("IMAGE_STORAGE_DIR", "public/uploads")
    VERCEL_BLOB_READ_WRITE_TOKEN = os.environ.get("VERCEL_BLOB_READ_WRITE_TOKEN", "")
    if IS_PRODUCTION and IMAGE_STORAGE == "local":
        raise RuntimeError("Production requires IMAGE_STORAGE=vercel-blob; local filesystem uploads are not persistent.")
    SENTRY_DSN = os.environ.get("SENTRY_DSN", "")
    CAPTCHA_ENABLED = os.environ.get("CAPTCHA_ENABLED", "0").lower() in {"1", "true", "yes"}
    TURNSTILE_SITE_KEY = os.environ.get("TURNSTILE_SITE_KEY", "")
    TURNSTILE_SECRET_KEY = os.environ.get("TURNSTILE_SECRET_KEY", "")
    TURNSTILE_TIMEOUT_SECONDS = float(os.environ.get("TURNSTILE_TIMEOUT_SECONDS", "5"))
    PASSWORD_RESET_SMS_ACCOUNT_SID = os.environ.get("PASSWORD_RESET_SMS_ACCOUNT_SID", "")
    PASSWORD_RESET_SMS_AUTH_TOKEN = os.environ.get("PASSWORD_RESET_SMS_AUTH_TOKEN", "")
    PASSWORD_RESET_SMS_FROM = os.environ.get("PASSWORD_RESET_SMS_FROM", "")
    PASSWORD_RESET_SMS_TIMEOUT_SECONDS = float(os.environ.get("PASSWORD_RESET_SMS_TIMEOUT_SECONDS", "5"))
    if CAPTCHA_ENABLED and (not TURNSTILE_SITE_KEY or not TURNSTILE_SECRET_KEY):
        raise RuntimeError("CAPTCHA_ENABLED requires TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY.")

    # Business rules (also editable at runtime via the Admin > Content tab,
    # these are just the fallback defaults used to first seed the database)
    FREE_DELIVERY_THRESHOLD = 499
    DELIVERY_FEE = 40
    TAX_RATE = 0.05
