from flask import url_for

from app.extensions import db
from app.models import AdminUser, Customer


def _create_admin(username="password-only-admin", password="valid-admin-password"):
    admin = AdminUser(username=username, role="super_admin")
    admin.set_password(password)
    db.session.add(admin)
    db.session.commit()
    return admin


def test_admin_login_uses_username_and_password_only_in_production(app, client):
    with app.app_context():
        _create_admin()
    app.config["IS_PRODUCTION"] = True

    page = client.get("/admin/login")
    assert page.status_code == 200
    assert b'name="username"' in page.data
    assert b'name="password"' in page.data
    assert b'Back to Home' in page.data
    with app.test_request_context():
        home_url = url_for("main.home")
    assert f'href="{home_url}"'.encode() in page.data
    assert b"Authenticator" not in page.data
    assert b"otp_code" not in page.data

    response = client.post(
        "/admin/login",
        data={"username": "password-only-admin", "password": "valid-admin-password"},
    )
    assert response.status_code == 302
    assert response.headers["Location"].endswith("/admin/")
    assert client.get("/admin/").status_code == 200

    logout = client.get("/admin/logout")
    assert logout.status_code == 302
    assert client.get("/admin/").headers["Location"].endswith("/admin/login?next=%2Fadmin%2F")


def test_admin_login_rejects_invalid_password_and_keeps_lockout(app, client):
    with app.app_context():
        _create_admin()

    response = client.post(
        "/admin/login",
        data={"username": "password-only-admin", "password": "wrong-password"},
    )
    assert response.status_code == 200
    assert b"Invalid username or password." in response.data
    with app.app_context():
        admin = AdminUser.query.filter_by(username="password-only-admin").one()
        assert admin.failed_login_attempts == 1


def test_json_admin_login_also_requires_only_password(app, client):
    with app.app_context():
        _create_admin(username="json-admin")

    success = client.post(
        "/api/auth/login",
        json={"username": "json-admin", "password": "valid-admin-password"},
    )
    assert success.status_code == 200
    assert success.get_json()["ok"] is True
    assert client.get("/api/auth/me").get_json()["authenticated"] is True

    logout = client.post("/api/auth/logout")
    assert logout.status_code == 200
    assert client.get("/api/auth/me").get_json()["authenticated"] is False


def test_customer_session_cannot_access_admin_portal(app, client):
    with app.app_context():
        customer = Customer(phone="1234567890", name="Customer")
        customer.set_password("customer-password")
        db.session.add(customer)
        db.session.commit()

    assert client.post(
        "/api/customer/login",
        json={"phone": "1234567890", "password": "customer-password"},
    ).status_code == 200
    response = client.get("/admin/")
    assert response.status_code == 302
    assert "/admin/login" in response.headers["Location"]
