from datetime import datetime, timedelta

from werkzeug.security import check_password_hash

from app.blueprints import api as api_module
from app.extensions import db
from app.models import DeliveryAuthChallenge, DeliveryPerson


def test_delivery_registration_login_and_single_use_code(app, client, monkeypatch):
    sent = {}
    monkeypatch.setattr(api_module, "_send_delivery_otp_sms", lambda phone, code, purpose: sent.update(phone=phone, code=code, purpose=purpose) or True)

    requested = client.post("/api/delivery/register/request-otp", json={"phone": "+91 98765 43210"})
    assert requested.status_code == 200
    assert sent["purpose"] == "register"
    assert sent["phone"] == "9876543210"
    assert sent["code"] not in requested.get_data(as_text=True)
    with app.app_context():
        assert DeliveryPerson.query.filter_by(phone="9876543210").count() == 0
        challenge = DeliveryAuthChallenge.query.filter_by(phone="9876543210", purpose="register").one()
        assert challenge.otp_hash != sent["code"]
        assert check_password_hash(challenge.otp_hash, sent["code"])
        assert challenge.expires_at <= datetime.utcnow() + timedelta(minutes=5)

    wrong = client.post("/api/delivery/register/verify-otp", json={"phone": "9876543210", "code": "000000"})
    assert wrong.status_code == 400
    verified = client.post("/api/delivery/register/verify-otp", json={"phone": "9876543210", "code": sent["code"]})
    assert verified.status_code == 200
    token = verified.get_json()["verification_token"]
    assert client.post("/api/delivery/register/verify-otp", json={"phone": "9876543210", "code": sent["code"]}).status_code == 400

    mismatch = client.post("/api/delivery/register/complete", json={
        "phone": "9876543210", "verification_token": token,
        "password": "route88", "confirm_password": "route99",
    })
    assert mismatch.status_code == 400
    invalid_length = client.post("/api/delivery/register/complete", json={
        "phone": "9876543210", "verification_token": token,
        "password": "longer-than-eight", "confirm_password": "longer-than-eight",
    })
    assert invalid_length.status_code == 400
    created = client.post("/api/delivery/register/complete", json={
        "phone": "9876543210", "verification_token": token,
        "password": "route88", "confirm_password": "route88",
    })
    assert created.status_code == 201
    assert client.post("/api/delivery/register/complete", json={
        "phone": "9876543210", "verification_token": token,
        "password": "route88", "confirm_password": "route88",
    }).status_code == 400

    with app.app_context():
        person = DeliveryPerson.query.filter_by(phone="9876543210").one()
        assert person.active is True
        assert person.phone_verified is True
        assert person.check_password("route88")
    assert client.post("/api/delivery/login", json={"phone": "9876543210", "password": "wrong88"}).status_code == 401
    assert client.post("/api/delivery/login", json={"phone": "9876543210", "password": "route88"}).status_code == 200
    assert client.get("/api/delivery/orders").status_code == 200
    assert client.post("/api/delivery/logout").status_code == 200
    assert client.get("/api/delivery/orders").status_code == 401


def test_delivery_password_reset_invalidates_password_and_existing_sessions(app, client, monkeypatch):
    sent = {}
    monkeypatch.setattr(api_module, "_send_delivery_otp_sms", lambda phone, code, purpose: sent.update(phone=phone, code=code, purpose=purpose) or True)
    with app.app_context():
        person = DeliveryPerson(name="Existing Courier", phone="9123456780", active=True)
        person.set_password("legacy-password-remains-compatible")
        db.session.add(person)
        db.session.commit()
        person_id = person.id

    old_session_client = app.test_client()
    old_session_client.environ_base["HTTP_ORIGIN"] = "http://localhost"
    assert old_session_client.post("/api/delivery/login", json={
        "phone": "9123456780", "password": "legacy-password-remains-compatible",
    }).status_code == 200
    assert client.post("/api/delivery/login", json={
        "phone": "9123456780", "password": "legacy-password-remains-compatible",
    }).status_code == 200

    requested = client.post("/api/delivery/password-reset/request-otp", json={"phone": "9123456780"})
    assert requested.status_code == 200
    assert sent["purpose"] == "reset"
    verified = client.post("/api/delivery/password-reset/verify-otp", json={
        "phone": "9123456780", "code": sent["code"],
    })
    token = verified.get_json()["verification_token"]
    reset = client.post("/api/delivery/password-reset/complete", json={
        "phone": "9123456780", "verification_token": token,
        "password": "new888", "confirm_password": "new888",
    })
    assert reset.status_code == 200
    assert client.get("/api/delivery/orders").status_code == 401
    assert old_session_client.get("/api/delivery/orders").status_code == 401
    assert client.post("/api/delivery/login", json={
        "phone": "9123456780", "password": "legacy-password-remains-compatible",
    }).status_code == 401
    assert client.post("/api/delivery/login", json={
        "phone": "9123456780", "password": "new888",
    }).status_code == 200
    with app.app_context():
        assert db.session.get(DeliveryPerson, person_id).check_password("new888")


def test_delivery_otp_expiration_attempt_limit_resend_and_duplicate_phone(app, client, monkeypatch):
    sent = {}
    monkeypatch.setattr(api_module, "_send_delivery_otp_sms", lambda phone, code, purpose: sent.update(phone=phone, code=code, purpose=purpose) or True)
    phone = "9011111111"
    assert client.post("/api/delivery/register/request-otp", json={"phone": phone}).status_code == 200
    assert client.post("/api/delivery/register/request-otp", json={"phone": phone}).status_code == 429
    with app.app_context():
        challenge = DeliveryAuthChallenge.query.filter_by(phone=phone, purpose="register").one()
        challenge.expires_at = datetime.utcnow() - timedelta(seconds=1)
        db.session.commit()
    assert client.post("/api/delivery/register/verify-otp", json={"phone": phone, "code": sent["code"]}).status_code == 400

    with app.app_context():
        challenge = DeliveryAuthChallenge.query.filter_by(phone=phone, purpose="register").one()
        challenge.sent_at = datetime.utcnow() - timedelta(seconds=61)
        db.session.commit()
    assert client.post("/api/delivery/register/request-otp", json={"phone": phone}).status_code == 200
    code = sent["code"]
    for _ in range(api_module.DELIVERY_OTP_MAX_ATTEMPTS):
        assert client.post("/api/delivery/register/verify-otp", json={"phone": phone, "code": "999999"}).status_code == 400
    assert client.post("/api/delivery/register/verify-otp", json={"phone": phone, "code": code}).status_code == 400

    with app.app_context():
        challenge = DeliveryAuthChallenge.query.filter_by(phone=phone, purpose="register").one()
        challenge.sent_at = datetime.utcnow() - timedelta(seconds=61)
        db.session.commit()
    assert client.post("/api/delivery/register/request-otp", json={"phone": phone}).status_code == 200
    with app.app_context():
        challenge = DeliveryAuthChallenge.query.filter_by(phone=phone, purpose="register").one()
        challenge.sent_at = datetime.utcnow() - timedelta(seconds=61)
        db.session.commit()
    assert client.post("/api/delivery/register/request-otp", json={"phone": phone}).status_code == 200
    with app.app_context():
        challenge = DeliveryAuthChallenge.query.filter_by(phone=phone, purpose="register").one()
        challenge.sent_at = datetime.utcnow() - timedelta(seconds=61)
        db.session.commit()
    assert client.post("/api/delivery/register/request-otp", json={"phone": phone}).status_code == 200
    with app.app_context():
        challenge = DeliveryAuthChallenge.query.filter_by(phone=phone, purpose="register").one()
        challenge.sent_at = datetime.utcnow() - timedelta(seconds=61)
        db.session.commit()
    assert client.post("/api/delivery/register/request-otp", json={"phone": phone}).status_code == 429

    with app.app_context():
        person = DeliveryPerson(name="Duplicate", phone="9022222222", active=True)
        person.set_password("pass88")
        db.session.add(person)
        db.session.commit()
    assert client.post("/api/delivery/register/request-otp", json={"phone": "9022222222"}).status_code == 409


def test_delivery_sms_failure_is_reported_and_does_not_leave_valid_code(client, app, monkeypatch):
    monkeypatch.setattr(api_module, "_send_delivery_otp_sms", lambda *_args: False)
    response = client.post("/api/delivery/register/request-otp", json={"phone": "9033333333"})
    assert response.status_code == 503
    assert "could not deliver" in response.get_json()["error"]
    with app.app_context():
        challenge = DeliveryAuthChallenge.query.filter_by(phone="9033333333", purpose="register").one()
        assert challenge.otp_hash is None
