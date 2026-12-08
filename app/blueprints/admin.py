from datetime import datetime, timedelta
from urllib.parse import urlsplit

from flask import Blueprint, current_app, flash, redirect, render_template, request, session, url_for
from flask_login import current_user, login_required, login_user, logout_user

from app.extensions import db, limiter
from app.auth import decrypt_totp_secret, encrypt_totp_secret, verify_totp
from app.models import AdminUser

admin_bp = Blueprint("admin", __name__)


def _is_safe_relative_redirect(target):
    if not target or "\\" in target or any(ord(char) < 32 for char in target):
        return False
    parsed = urlsplit(target)
    return (
        not parsed.scheme
        and not parsed.netloc
        and parsed.path.startswith("/")
        and not parsed.path.startswith("//")
    )


@admin_bp.route("/login", methods=["GET", "POST"])
@limiter.limit("5 per minute", methods=["POST"])
def login():
    if current_user.is_authenticated:
        return redirect(url_for("admin.dashboard"))

    if request.method == "POST":
        username = request.form.get("username", "").strip()
        password = request.form.get("password", "")
        otp_code = request.form.get("otp_code", "").strip()
        user = AdminUser.query.filter_by(username=username).first()
        password_valid = user and user.check_password(password)
        totp_secret = decrypt_totp_secret(user.totp_secret_encrypted, current_app.config["SECRET_KEY"]) if user else None
        legacy_secret = current_app.config.get("ADMIN_TOTP_SECRET")
        if not totp_secret:
            totp_secret = legacy_secret
        second_factor_required = current_app.config.get("IS_PRODUCTION", False) or bool(totp_secret)
        second_factor_valid = (not second_factor_required) or verify_totp(totp_secret, otp_code)

        if user and user.locked_until and user.locked_until > datetime.utcnow():
            flash("This account is temporarily locked. Please try again later.", "error")
        elif password_valid and second_factor_valid:
            if user and not user.totp_secret_encrypted and legacy_secret:
                user.totp_secret_encrypted = encrypt_totp_secret(legacy_secret, current_app.config["SECRET_KEY"])
            user.failed_login_attempts = 0
            user.locked_until = None
            user.invalidate_sessions()
            db.session.commit()
            login_user(user)
            session.permanent = True
            session["admin_session_version"] = user.session_version
            session["admin_last_activity"] = datetime.utcnow().timestamp()
            next_url = request.args.get("next", "")
            if not _is_safe_relative_redirect(next_url):
                next_url = url_for("admin.dashboard")
            return redirect(next_url)
        else:
            if user:
                user.failed_login_attempts = (user.failed_login_attempts or 0) + 1
                if user.failed_login_attempts >= current_app.config["ADMIN_MAX_LOGIN_FAILURES"]:
                    user.locked_until = datetime.utcnow() + timedelta(minutes=15)
                db.session.commit()
            flash("Invalid username or password.", "error")

    return render_template("admin/login.html")


@admin_bp.route("/logout")
@login_required
def logout():
    logout_user()
    session.clear()
    return redirect(url_for("admin.login"))


@admin_bp.route("/logout-everywhere", methods=["POST"])
@login_required
def logout_everywhere():
    current_user.invalidate_sessions()
    db.session.commit()
    logout_user()
    session.clear()
    return redirect(url_for("admin.login"))


@admin_bp.route("/")
@login_required
def dashboard():
    active_tab = "menu" if current_user.is_menu_admin else "dashboard"
    return render_template("admin/dashboard.html", active_tab=active_tab)
