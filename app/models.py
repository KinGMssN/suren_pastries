import json
import secrets
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP

from flask_login import UserMixin
from werkzeug.security import check_password_hash, generate_password_hash
from sqlalchemy import Numeric, UniqueConstraint

from app.extensions import db


class AdminUser(UserMixin, db.Model):
    __tablename__ = "admin_users"

    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(80), unique=True, nullable=False)
    password_hash = db.Column(db.String(255), nullable=False)
    role = db.Column(db.String(30), nullable=False, default="super_admin")
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    failed_login_attempts = db.Column(db.Integer, nullable=False, default=0)
    locked_until = db.Column(db.DateTime, nullable=True)
    session_version = db.Column(db.Integer, nullable=False, default=0)

    @property
    def is_menu_admin(self):
        return self.role == "menu_admin"

    def set_password(self, raw_password: str) -> None:
        self.password_hash = generate_password_hash(raw_password)

    def check_password(self, raw_password: str) -> bool:
        return check_password_hash(self.password_hash, raw_password)

    def invalidate_sessions(self):
        self.session_version = (self.session_version or 0) + 1


class Category(db.Model):
    __tablename__ = "categories"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(80), unique=True, nullable=False)
    sort_order = db.Column(db.Integer, default=0)

    items = db.relationship(
        "MenuItem", backref="category", lazy=True, cascade="all, delete-orphan"
    )
    addon_mappings = db.relationship("CategoryAddon", lazy="selectin", cascade="all, delete-orphan")

    def __repr__(self):
        return f"<Category {self.name}>"


class MenuItem(db.Model):
    __tablename__ = "menu_items"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(120), nullable=False)
    description = db.Column(db.String(300), default="")
    price = db.Column(Numeric(10, 2), nullable=False)  # rupees; Decimal throughout
    emoji = db.Column(db.String(10), default="🍽️")
    tag = db.Column(db.String(40), default="")
    stock_quantity = db.Column(db.Integer, nullable=True)  # NULL denotes unlimited stock.
    is_available = db.Column(db.Boolean, default=True, nullable=False)  # hidden from menu entirely when False
    in_stock = db.Column(db.Boolean, default=True, nullable=False)      # shown but not orderable when False
    is_special = db.Column(db.Boolean, default=False, nullable=False)   # featured on landing page "Chef's specials"
    image_data = db.Column(db.Text, nullable=True)  # base64 data URI (data:image/png;base64,...), overrides emoji when set
    category_id = db.Column(db.Integer, db.ForeignKey("categories.id"), nullable=False)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    addon_mappings = db.relationship("MenuItemAddon", lazy="selectin", cascade="all, delete-orphan")

    def to_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "desc": self.description,
            "price": self.price,
            "emoji": self.emoji,
            "image": self.image_data or None,
            "tag": self.tag or None,
            "category": self.category.name if self.category else None,
            "is_available": self.is_available,
            "in_stock": self.in_stock and (
                self.stock_quantity is None or self.stock_quantity > 0
            ),
            "is_special": self.is_special,
        }


class MenuItemSize(db.Model):
    __tablename__ = "menu_item_sizes"

    id = db.Column(db.Integer, primary_key=True)
    menu_item_id = db.Column(db.Integer, db.ForeignKey("menu_items.id"), nullable=False, index=True)
    name = db.Column(db.String(60), nullable=False)
    price = db.Column(Numeric(10, 2), nullable=False)
    is_default = db.Column(db.Boolean, nullable=False, default=False)
    display_order = db.Column(db.Integer, nullable=False, default=0)
    is_available = db.Column(db.Boolean, nullable=False, default=True)
    menu_item = db.relationship("MenuItem", backref=db.backref("sizes", lazy="selectin", cascade="all, delete-orphan"))


class Addon(db.Model):
    __tablename__ = "addons"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(80), nullable=False, unique=True)
    price = db.Column(Numeric(10, 2), nullable=False)
    is_available = db.Column(db.Boolean, nullable=False, default=True)
    display_order = db.Column(db.Integer, nullable=False, default=0)


class MenuItemAddon(db.Model):
    __tablename__ = "menu_item_addons"

    id = db.Column(db.Integer, primary_key=True)
    menu_item_id = db.Column(db.Integer, db.ForeignKey("menu_items.id"), nullable=False, index=True)
    addon_id = db.Column(db.Integer, db.ForeignKey("addons.id"), nullable=False, index=True)
    size_id = db.Column(db.Integer, db.ForeignKey("menu_item_sizes.id"), nullable=True, index=True)
    price = db.Column(Numeric(10, 2), nullable=True)
    addon = db.relationship("Addon")


class CategoryAddon(db.Model):
    __tablename__ = "category_addons"

    id = db.Column(db.Integer, primary_key=True)
    category_id = db.Column(db.Integer, db.ForeignKey("categories.id"), nullable=False, index=True)
    addon_id = db.Column(db.Integer, db.ForeignKey("addons.id"), nullable=False, index=True)
    price = db.Column(Numeric(10, 2), nullable=True)
    addon = db.relationship("Addon")


class TeamMember(db.Model):
    __tablename__ = "team_members"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(120), nullable=False)
    role = db.Column(db.String(120), default="")
    avatar_emoji = db.Column(db.String(10), default="👤")
    photo_data = db.Column(db.Text, nullable=True)  # base64 data URI, overrides avatar_emoji when set
    sort_order = db.Column(db.Integer, default=0)

    def to_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "role": self.role,
            "avatar": self.avatar_emoji,
            "photo": self.photo_data or None,
        }


class Coupon(db.Model):
    __tablename__ = "coupons"

    id = db.Column(db.Integer, primary_key=True)
    code = db.Column(db.String(30), unique=True, nullable=False)
    description = db.Column(db.String(200), default="")
    discount_type = db.Column(db.String(10), default="percent")  # percent | flat
    value = db.Column(db.Integer, nullable=False)  # % or rupees, depending on type
    max_uses = db.Column(db.Integer, nullable=True)  # None = unlimited
    uses = db.Column(db.Integer, default=0)
    expires_at = db.Column(db.DateTime, nullable=True)
    active = db.Column(db.Boolean, default=True)

    def is_valid(self):
        if not self.active:
            return False
        if self.expires_at and self.expires_at < datetime.utcnow():
            return False
        if self.max_uses is not None and self.uses >= self.max_uses:
            return False
        return True

    def compute_discount(self, subtotal: int) -> int:
        if self.discount_type == "percent":
            amount = Decimal(subtotal) * Decimal(self.value) / Decimal(100)
            return int(amount.quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        return min(self.value, subtotal)


class Customer(db.Model):
    __tablename__ = "customers"

    id = db.Column(db.Integer, primary_key=True)
    phone = db.Column(db.String(20), unique=True, nullable=False)
    name = db.Column(db.String(120), default="")
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    password_hash = db.Column(db.String(255), nullable=True)
    otp_hash = db.Column(db.String(255), nullable=True)
    otp_expires_at = db.Column(db.DateTime, nullable=True)
    otp_attempts = db.Column(db.Integer, nullable=False, default=0)

    addresses = db.relationship(
        "CustomerAddress", backref="customer", lazy=True, cascade="all, delete-orphan"
    )
    orders = db.relationship("Order", backref="customer", lazy=True)

    def set_password(self, raw_password: str) -> None:
        self.password_hash = generate_password_hash(raw_password)

    def check_password(self, raw_password: str) -> bool:
        return bool(self.password_hash) and check_password_hash(
            self.password_hash, raw_password
        )

    def to_dict(self, include_addresses=True):
        d = {"id": self.id, "phone": self.phone, "name": self.name}
        if include_addresses:
            d["addresses"] = [a.to_dict() for a in self.addresses]
        return d


class AuditLog(db.Model):
    __tablename__ = "audit_logs"

    id = db.Column(db.Integer, primary_key=True)
    admin_user_id = db.Column(db.Integer, db.ForeignKey("admin_users.id"), nullable=True)
    username = db.Column(db.String(80), nullable=False)
    method = db.Column(db.String(10), nullable=False)
    path = db.Column(db.String(255), nullable=False)
    status_code = db.Column(db.Integer, nullable=False)
    created_at = db.Column(db.DateTime, default=datetime.utcnow, nullable=False)


class DeletedRecord(db.Model):
    __tablename__ = "deleted_records"

    id = db.Column(db.Integer, primary_key=True)
    table_name = db.Column(db.String(80), nullable=False, index=True)
    original_id = db.Column(db.Integer, nullable=False, index=True)
    record_data = db.Column(db.JSON, nullable=False)
    deleted_by_user_id = db.Column(db.Integer, db.ForeignKey("admin_users.id"), nullable=True)
    deleted_by_username = db.Column(db.String(80), nullable=True)
    deleted_at = db.Column(db.DateTime, default=datetime.utcnow, nullable=False, index=True)


class CustomerAddress(db.Model):
    __tablename__ = "customer_addresses"

    id = db.Column(db.Integer, primary_key=True)
    customer_id = db.Column(db.Integer, db.ForeignKey("customers.id"), nullable=False)
    label = db.Column(db.String(40), default="Home")  # e.g. Home, Work
    address_line = db.Column(db.String(300), nullable=False)
    city = db.Column(db.String(80), default="")
    pincode = db.Column(db.String(12), default="")
    is_default = db.Column(db.Boolean, default=False)

    def to_dict(self):
        return {
            "id": self.id,
            "label": self.label,
            "address_line": self.address_line,
            "city": self.city,
            "pincode": self.pincode,
            "is_default": self.is_default,
        }


class DeliveryPerson(db.Model):
    __tablename__ = "delivery_people"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(120), nullable=False)
    phone = db.Column(db.String(20), default="")
    password_hash = db.Column(db.String(255), nullable=True)
    active = db.Column(db.Boolean, default=True)
    phone_verified = db.Column(db.Boolean, nullable=False, default=False)
    session_version = db.Column(db.Integer, nullable=False, default=0)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    def set_password(self, raw_password: str) -> None:
        self.password_hash = generate_password_hash(raw_password)

    def check_password(self, raw_password: str) -> bool:
        return bool(self.password_hash) and check_password_hash(self.password_hash, raw_password)

    def to_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "phone": self.phone,
            "active": self.active,
            "phone_verified": self.phone_verified,
            "registered": bool(self.password_hash),
        }


class DeliveryAuthChallenge(db.Model):
    __tablename__ = "delivery_auth_challenges"
    __table_args__ = (
        UniqueConstraint("phone", "purpose", name="uq_delivery_auth_challenge_phone_purpose"),
    )

    id = db.Column(db.Integer, primary_key=True)
    phone = db.Column(db.String(20), nullable=False)
    purpose = db.Column(db.String(20), nullable=False)
    otp_hash = db.Column(db.String(255), nullable=True)
    expires_at = db.Column(db.DateTime, nullable=True)
    attempts = db.Column(db.Integer, nullable=False, default=0)
    sent_at = db.Column(db.DateTime, nullable=True)
    window_started_at = db.Column(db.DateTime, nullable=True)
    request_count = db.Column(db.Integer, nullable=False, default=0)
    verification_token_hash = db.Column(db.String(255), nullable=True)
    token_expires_at = db.Column(db.DateTime, nullable=True)


ORDER_STATUSES = ["pending", "accepted", "preparing", "ready", "delivered", "rejected"]
ORDER_CHANNELS = ["whatsapp", "online", "cod"]


class Order(db.Model):
    __tablename__ = "orders"

    id = db.Column(db.Integer, primary_key=True)
    order_number = db.Column(db.String(40), unique=True, nullable=False)
    idempotency_key = db.Column(db.String(64), unique=True, nullable=True)
    customer_name = db.Column(db.String(120), default="Guest")
    customer_phone = db.Column(db.String(30), default="")
    customer_id = db.Column(db.Integer, db.ForeignKey("customers.id"), nullable=True)
    channel = db.Column(db.String(20), default="whatsapp")
    status = db.Column(db.String(20), default="pending")
    payment_status = db.Column(db.String(20), default="not_required")
    razorpay_order_id = db.Column(db.String(80), nullable=True)
    razorpay_payment_id = db.Column(db.String(80), nullable=True)
    custom_cake_details = db.Column(db.Text, nullable=True)
    quote_confirmed = db.Column(db.Boolean, nullable=False, default=False)

    delivery_address = db.Column(db.String(300), default="")
    delivery_city = db.Column(db.String(80), default="")
    delivery_pincode = db.Column(db.String(12), default="")
    delivery_address_id = db.Column(db.Integer, nullable=True)

    delivery_person_id = db.Column(db.Integer, db.ForeignKey("delivery_people.id"), nullable=True)
    delivered_at = db.Column(db.DateTime, nullable=True)
    cod_collected = db.Column(db.Boolean, default=False)  # only meaningful when channel == "cod"

    subtotal = db.Column(Numeric(10, 2), default=0)
    delivery_fee = db.Column(Numeric(10, 2), default=0)
    tax = db.Column(Numeric(10, 2), default=0)
    discount = db.Column(Numeric(10, 2), default=0)
    total = db.Column(Numeric(10, 2), default=0)
    coupon_code = db.Column(db.String(30), nullable=True)

    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    updated_at = db.Column(
        db.DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    items = db.relationship(
        "OrderItem", backref="order", lazy=True, cascade="all, delete-orphan"
    )
    delivery_person = db.relationship("DeliveryPerson", backref="orders", lazy=True)

    @staticmethod
    def generate_order_number():
        return "SP" + secrets.token_hex(16).upper()
    
    def item_count(self):
        return sum(i.qty for i in self.items)

    def to_dict(self):
        def amount(value):
            value = Decimal(value or 0)
            return int(value) if value == value.to_integral_value() else str(value)
        cake_details = (
            json.loads(self.custom_cake_details)
            if self.custom_cake_details else None
        )
        if cake_details:
            has_reference_image = bool(cake_details.pop("reference_image", None))
            if has_reference_image:
                cake_details["has_reference_image"] = True
        return {
            "id": self.id,
            "order_number": self.order_number,
            "customer_name": self.customer_name,
            "customer_phone": self.customer_phone,
            "channel": self.channel,
            "status": self.status,
            "payment_status": self.payment_status,
            "custom_cake_details": cake_details,
            "quote_confirmed": self.quote_confirmed,
            "subtotal": amount(self.subtotal),
            "delivery_fee": amount(self.delivery_fee),
            "tax": amount(self.tax),
            "discount": amount(self.discount),
            "total": amount(self.total),
            "item_count": self.item_count(),
            "created_at": self.created_at.strftime("%d %b %Y, %I:%M %p"),
            "updated_at": (
                self.updated_at.strftime("%d %b %Y, %I:%M %p")
                if self.updated_at else None
            ),
            "delivery_address": self.delivery_address,
            "delivery_city": self.delivery_city,
            "delivery_pincode": self.delivery_pincode,
            "delivery_address_id": self.delivery_address_id,
            "delivery_person": self.delivery_person.name if self.delivery_person else None,
            "delivery_person_id": self.delivery_person_id,
            "delivered_at": self.delivered_at.strftime("%d %b %Y, %I:%M %p") if self.delivered_at else None,
            "cod_collected": self.cod_collected,
        }


class DashboardExportLog(db.Model):
    __tablename__ = "dashboard_export_logs"

    id = db.Column(db.Integer, primary_key=True)
    downloaded_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    admin_username = db.Column(db.String(80), nullable=False)


class PaymentWebhookEvent(db.Model):
    __tablename__ = "payment_webhook_events"

    id = db.Column(db.Integer, primary_key=True)
    event_id = db.Column(db.String(120), nullable=False, unique=True)
    event_type = db.Column(db.String(40), nullable=False)
    received_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)


class OrderItem(db.Model):
    __tablename__ = "order_items"

    id = db.Column(db.Integer, primary_key=True)
    order_id = db.Column(db.Integer, db.ForeignKey("orders.id"), nullable=False)
    menu_item_id = db.Column(db.Integer, db.ForeignKey("menu_items.id"), nullable=True)
    name = db.Column(db.String(120), nullable=False)  # snapshot at time of order
    price = db.Column(Numeric(10, 2), nullable=False)  # snapshot of base/size price
    size_name = db.Column(db.String(60), nullable=True)
    size_price = db.Column(Numeric(10, 2), nullable=True)
    addons = db.Column(db.JSON, nullable=False, default=list)
    emoji = db.Column(db.String(10), default="🍽️")
    qty = db.Column(db.Integer, default=1)

    @property
    def display_name(self):
        name = self.name + (f" ({self.size_name})" if self.size_name else "")
        addon_names = [entry.get("name") for entry in (self.addons or []) if entry.get("name")]
        if addon_names:
            name += " + " + ", ".join(addon_names)
        return name


class SiteContent(db.Model):
    """Simple key/value store so any text on the public site can be edited
    from the Admin > Content tab without touching code."""

    __tablename__ = "site_content"

    key = db.Column(db.String(80), primary_key=True)
    value = db.Column(db.Text, default="")

    @staticmethod
    def get(key, default=""):
        row = SiteContent.query.get(key)
        return row.value if row else default

    @staticmethod
    def set(key, value):
        row = SiteContent.query.get(key)
        if row:
            row.value = value
        else:
            row = SiteContent(key=key, value=value)
            db.session.add(row)
