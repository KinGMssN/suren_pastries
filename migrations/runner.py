from datetime import datetime
from decimal import Decimal

from sqlalchemy import Column, DateTime, Integer, MetaData, String, Table, inspect, text
import re

from app.extensions import db


_migration_metadata = MetaData()
_schema_migrations = Table(
    "schema_migrations",
    _migration_metadata,
    Column("version", Integer, primary_key=True),
    Column("name", String(120), nullable=False),
    Column("applied_at", DateTime, nullable=False),
)

_ADDITIONAL_COLUMNS = {
    "admin_users": {
        "role": "VARCHAR(30) NOT NULL DEFAULT 'super_admin'",
        "failed_login_attempts": "INTEGER NOT NULL DEFAULT 0",
        "locked_until": "TIMESTAMP NULL",
        "session_version": "INTEGER NOT NULL DEFAULT 0",
    },
    "customers": {
        "otp_hash": "VARCHAR(255) NULL",
        "otp_expires_at": "TIMESTAMP NULL",
        "otp_attempts": "INTEGER NOT NULL DEFAULT 0",
    },
    "delivery_people": {
        "password_hash": "VARCHAR(255) NULL",
    },
    "orders": {
        "idempotency_key": "VARCHAR(64) NULL",
    },
    "menu_items": {
        "stock_quantity": "INTEGER NULL",
    },
}


def _create_base_schema():
    db.create_all()


def _add_model_columns(connection):
    inspector = inspect(connection)
    existing_tables = set(inspector.get_table_names())
    for table_name, columns in _ADDITIONAL_COLUMNS.items():
        if table_name not in existing_tables:
            raise RuntimeError(
                f"Cannot migrate missing table {table_name!r}; base schema migration failed."
            )
        existing_columns = {
            column["name"] for column in inspector.get_columns(table_name)
        }
        for column_name, definition in columns.items():
            if column_name in existing_columns:
                continue
            connection.execute(text(
                f'ALTER TABLE "{table_name}" ADD COLUMN "{column_name}" {definition}'
            ))
            existing_columns.add(column_name)

    has_unique_idempotency_key = any(
        index.get("unique")
        and index.get("column_names") == ["idempotency_key"]
        for index in inspector.get_indexes("orders")
    ) or any(
        constraint.get("column_names") == ["idempotency_key"]
        for constraint in inspector.get_unique_constraints("orders")
    )
    if not has_unique_idempotency_key:
        connection.execute(text(
            "CREATE UNIQUE INDEX uq_orders_idempotency_key "
            "ON orders (idempotency_key)"
        ))


def _add_order_payment_columns(connection):
    inspector = inspect(connection)
    if "orders" not in set(inspector.get_table_names()):
        raise RuntimeError(
            "Cannot migrate missing table 'orders'; base schema migration failed."
        )
    existing_columns = {
        column["name"] for column in inspector.get_columns("orders")
    }
    columns = {
        "payment_status": "VARCHAR(20) NOT NULL DEFAULT 'not_required'",
        "razorpay_order_id": "VARCHAR(80) NULL",
        "razorpay_payment_id": "VARCHAR(80) NULL",
    }
    for column_name, definition in columns.items():
        if column_name in existing_columns:
            continue
        connection.execute(text(
            f'ALTER TABLE "orders" ADD COLUMN "{column_name}" {definition}'
        ))


def _add_custom_cake_columns(connection):
    inspector = inspect(connection)
    if "orders" not in set(inspector.get_table_names()):
        raise RuntimeError(
            "Cannot migrate missing table 'orders'; base schema migration failed."
        )
    existing_columns = {
        column["name"] for column in inspector.get_columns("orders")
    }
    columns = {
        "custom_cake_details": "TEXT NULL",
        "quote_confirmed": "BOOLEAN NOT NULL DEFAULT FALSE",
    }
    for column_name, definition in columns.items():
        if column_name in existing_columns:
            continue
        connection.execute(text(
            f'ALTER TABLE "orders" ADD COLUMN "{column_name}" {definition}'
        ))


def _add_customer_password_column(connection):
    inspector = inspect(connection)
    if "customers" not in set(inspector.get_table_names()):
        raise RuntimeError(
            "Cannot migrate missing table 'customers'; base schema migration failed."
        )
    existing_columns = {
        column["name"] for column in inspector.get_columns("customers")
    }
    if "password_hash" not in existing_columns:
        connection.execute(text(
            'ALTER TABLE "customers" ADD COLUMN "password_hash" VARCHAR(255) NULL'
        ))


def _add_dashboard_export_tracking(connection):
    inspector = inspect(connection)
    if "orders" not in set(inspector.get_table_names()):
        raise RuntimeError(
            "Cannot migrate missing table 'orders'; base schema migration failed."
        )
    existing_columns = {
        column["name"] for column in inspector.get_columns("orders")
    }
    if "updated_at" not in existing_columns:
        connection.execute(text(
            'ALTER TABLE "orders" ADD COLUMN "updated_at" TIMESTAMP NULL'
        ))
        existing_columns.add("updated_at")
    if "created_at" in existing_columns:
        connection.execute(text(
            "UPDATE orders SET updated_at = created_at WHERE updated_at IS NULL"
        ))
    from app.models import DashboardExportLog

    DashboardExportLog.__table__.create(connection, checkfirst=True)


def _add_performance_indexes(connection):
    indexes = (
        ("ix_menu_items_category_id", "menu_items", "category_id"),
        ("ix_menu_items_available_special", "menu_items", "is_available, is_special"),
        ("ix_categories_sort_order", "categories", "sort_order"),
        ("ix_orders_customer_id", "orders", "customer_id"),
        ("ix_orders_delivery_person_id", "orders", "delivery_person_id"),
        ("ix_orders_customer_phone", "orders", "customer_phone"),
        ("ix_orders_status_created_at", "orders", "status, created_at"),
        ("ix_orders_created_at", "orders", "created_at"),
        ("ix_order_items_order_id", "order_items", "order_id"),
        ("ix_order_items_menu_item_id", "order_items", "menu_item_id"),
        ("ix_customer_addresses_customer_id", "customer_addresses", "customer_id"),
        ("ix_audit_logs_admin_user_id", "audit_logs", "admin_user_id"),
        ("ix_audit_logs_created_at", "audit_logs", "created_at"),
        ("ix_deleted_records_deleted_by_user_id", "deleted_records", "deleted_by_user_id"),
    )
    existing_tables = set(inspect(connection).get_table_names())
    for name, table_name, columns in indexes:
        if table_name not in existing_tables:
            raise RuntimeError(
                f"Cannot index missing table {table_name!r}; base schema migration failed."
            )
        existing_columns = {
            column["name"] for column in inspect(connection).get_columns(table_name)
        }
        if not set(columns.replace(" ", "").split(",")).issubset(existing_columns):
            continue
        if name not in {
            index["name"] for index in inspect(connection).get_indexes(table_name)
        }:
            connection.execute(text(
                f"CREATE INDEX {name} ON {table_name} ({columns})"
            ))


def _add_sizes_addons_and_order_snapshots(connection):
    from app.models import Addon, CategoryAddon, MenuItemAddon, MenuItemSize, OrderItem

    for model in (MenuItemSize, Addon, MenuItemAddon, CategoryAddon):
        model.__table__.create(connection, checkfirst=True)
    inspector = inspect(connection)
    existing = {column["name"] for column in inspector.get_columns("order_items")}
    for name, definition in {
        "size_name": "VARCHAR(60) NULL",
        "size_price": "NUMERIC(10, 2) NULL",
        "addons": "JSON NULL",
    }.items():
        if name not in existing:
            connection.execute(text(f'ALTER TABLE order_items ADD COLUMN "{name}" {definition}'))
    if not {"name", "price", "category_id", "is_available"} <= {
        column["name"] for column in inspect(connection).get_columns("menu_items")
    }:
        return
    # Existing variant rows remain in place so historical OrderItem foreign keys
    # and old order snapshots remain valid. Only canonical rows are made visible.
    rows = connection.execute(text(
        "SELECT m.id, m.name, m.price, m.category_id FROM menu_items m ORDER BY m.id"
    )).mappings().all()
    grouped = {}
    for row in rows:
        name = row["name"].strip()
        addon_match = re.match(r"^(.*?) \+ (Extra Cheese|Schezwan)$", name, re.I)
        suffix_addon = addon_match.group(2).title() if addon_match else None
        without_addon = addon_match.group(1) if addon_match else name
        size_match = re.match(r"^(.*?) \(([^()]*)\)$", without_addon)
        size_name = size_match.group(2).strip() if size_match else None
        base_name = size_match.group(1).strip() if size_match else without_addon.strip()
        key = (row["category_id"], base_name.casefold())
        grouped.setdefault(key, {"name": base_name, "category_id": row["category_id"], "plain": [], "sizes": [], "addons": []})
        entry = (row, size_name)
        if suffix_addon:
            grouped[key]["addons"].append((row, size_name, suffix_addon))
        elif size_name:
            grouped[key]["sizes"].append(entry)
        else:
            grouped[key]["plain"].append(row)

    for group in grouped.values():
        size_rows = sorted(group["sizes"], key=lambda pair: (Decimal(str(pair[0]["price"])), pair[0]["id"]))
        canonical = group["plain"][0] if group["plain"] else (size_rows[0][0] if size_rows else None)
        if canonical is None:
            continue
        item_id = canonical["id"]
        if group["plain"]:
            connection.execute(text("UPDATE menu_items SET name=:name WHERE id=:id"), {"name": group["name"], "id": item_id})
        elif size_rows:
            connection.execute(text("UPDATE menu_items SET name=:name, price=:price WHERE id=:id"), {"name": group["name"], "price": size_rows[0][0]["price"], "id": item_id})
        size_ids = {}
        for order, (legacy, label) in enumerate(size_rows):
            is_default = order == 0
            result = connection.execute(MenuItemSize.__table__.insert().values(
                menu_item_id=item_id, name=label, price=legacy["price"],
                is_default=is_default, display_order=order, is_available=True,
            ))
            size_ids[legacy["id"]] = result.inserted_primary_key[0]
            if legacy["id"] != item_id:
                connection.execute(text("UPDATE menu_items SET is_available=FALSE WHERE id=:id"), {"id": legacy["id"]})
        for legacy, _label in group["sizes"]:
            if legacy["id"] != item_id:
                connection.execute(text("UPDATE menu_items SET is_available=FALSE WHERE id=:id"), {"id": legacy["id"]})
        for legacy, label, addon_name in group["addons"]:
            matching_size = next((sid for sid, pair in zip(size_ids.values(), size_rows) if pair[1] == label), None) if label else None
            base_price = next((pair[0]["price"] for pair in size_rows if pair[1] == label), None) if label else (canonical["price"] if group["plain"] else None)
            if base_price is None:
                continue
            addon_price = Decimal(str(legacy["price"])) - Decimal(str(base_price))
            addon = connection.execute(text("SELECT id FROM addons WHERE name=:name"), {"name": addon_name}).first()
            if addon:
                addon_id = addon[0]
            else:
                addon_id = connection.execute(Addon.__table__.insert().values(
                    name=addon_name, price=addon_price, is_available=True, display_order=0
                )).inserted_primary_key[0]
            connection.execute(MenuItemAddon.__table__.insert().values(
                menu_item_id=item_id, addon_id=addon_id, size_id=matching_size,
                price=addon_price,
            ))
            connection.execute(text("UPDATE menu_items SET is_available=FALSE WHERE id=:id"), {"id": legacy["id"]})

    # Convert old line snapshots without changing their historical name/price.
    connection.execute(text("UPDATE order_items SET addons='[]' WHERE addons IS NULL"))


def _add_concurrency_guarantees(connection):
    dialect = connection.dialect.name
    if dialect == "postgresql":
        for table_name, columns in {
            "menu_items": ("price",),
            "orders": ("subtotal", "delivery_fee", "tax", "discount", "total"),
            "order_items": ("price",),
        }.items():
            for column_name in columns:
                connection.execute(text(
                    f'ALTER TABLE "{table_name}" ALTER COLUMN "{column_name}" '
                    f'TYPE NUMERIC(10, 2) USING "{column_name}"::numeric(10, 2)'
                ))
        connection.execute(text(
            'ALTER TABLE "orders" ALTER COLUMN "order_number" TYPE VARCHAR(40)'
        ))
    order_columns = {column["name"] for column in inspect(connection).get_columns("orders")}
    if not {"customer_id", "status"} <= order_columns:
        return
    duplicate = connection.execute(text(
        "SELECT customer_id FROM orders WHERE customer_id IS NOT NULL "
        "AND status IN ('pending','accepted','preparing','ready') "
        "GROUP BY customer_id HAVING COUNT(*) > 1 LIMIT 1"
    )).first()
    if duplicate:
        raise RuntimeError(
            "Cannot add the active-order constraint: a customer already has multiple active orders. "
            "Resolve those records before applying migration 9."
        )
    existing = {index["name"] for index in inspect(connection).get_indexes("orders")}
    if "uq_orders_one_active_per_customer" not in existing:
        connection.execute(text(
            "CREATE UNIQUE INDEX uq_orders_one_active_per_customer ON orders (customer_id) "
            "WHERE customer_id IS NOT NULL AND status IN ('pending','accepted','preparing','ready')"
        ))


def _add_payment_webhook_events(connection):
    from app.models import PaymentWebhookEvent
    PaymentWebhookEvent.__table__.create(connection, checkfirst=True)


def _add_admin_totp_secret(connection):
    columns = {column["name"] for column in inspect(connection).get_columns("admin_users")}
    if "totp_secret_encrypted" not in columns:
        connection.execute(text(
            'ALTER TABLE "admin_users" ADD COLUMN "totp_secret_encrypted" TEXT NULL'
        ))


def _remove_admin_totp_secret(connection):
    columns = {column["name"] for column in inspect(connection).get_columns("admin_users")}
    if "totp_secret_encrypted" in columns:
        connection.execute(text(
            'ALTER TABLE "admin_users" DROP COLUMN "totp_secret_encrypted"'
        ))


def _add_delivery_authentication(connection):
    inspector = inspect(connection)
    tables = set(inspector.get_table_names())
    if "delivery_people" not in tables:
        raise RuntimeError("Cannot add delivery authentication fields before delivery_people exists.")
    columns = {column["name"] for column in inspector.get_columns("delivery_people")}
    additions = {
        "phone": "VARCHAR(20) NULL",
        "phone_verified": "BOOLEAN NOT NULL DEFAULT FALSE",
        "session_version": "INTEGER NOT NULL DEFAULT 0",
    }
    for name, definition in additions.items():
        if name not in columns:
            connection.execute(text(
                f'ALTER TABLE "delivery_people" ADD COLUMN "{name}" {definition}'
            ))
    from app.models import DeliveryAuthChallenge
    DeliveryAuthChallenge.__table__.create(connection, checkfirst=True)


def _add_order_delivery_address_id(connection):
    inspector = inspect(connection)
    if "orders" not in set(inspector.get_table_names()):
        raise RuntimeError("Cannot add order address snapshots before orders exists.")
    columns = {column["name"] for column in inspector.get_columns("orders")}
    if "delivery_address_id" not in columns:
        connection.execute(text(
            'ALTER TABLE "orders" ADD COLUMN "delivery_address_id" INTEGER NULL'
        ))


_MIGRATIONS = (
    (1, "create_base_schema", _create_base_schema),
    (2, "add_auth_checkout_and_inventory_columns", _add_model_columns),
    (3, "add_order_payment_columns", _add_order_payment_columns),
    (4, "add_custom_cake_order_details", _add_custom_cake_columns),
    (5, "add_customer_password_column", _add_customer_password_column),
    (6, "add_dashboard_export_tracking", _add_dashboard_export_tracking),
    (7, "add_performance_indexes", _add_performance_indexes),
    (8, "add_menu_sizes_addons_and_order_snapshots", _add_sizes_addons_and_order_snapshots),
    (9, "add_numeric_money_and_active_order_constraint", _add_concurrency_guarantees),
    (10, "add_payment_webhook_event_deduplication", _add_payment_webhook_events),
    # Migration 11 is retained for historical upgrades; migration 12 removes
    # that now-obsolete, nullable field without touching admin or business data.
    (11, "add_per_user_admin_totp_secret", _add_admin_totp_secret),
    (12, "remove_admin_totp_secret", _remove_admin_totp_secret),
    (13, "add_delivery_partner_authentication", _add_delivery_authentication),
    (14, "add_order_delivery_address_id", _add_order_delivery_address_id),
)


def upgrade():
    _migration_metadata.create_all(bind=db.engine, checkfirst=True)
    with db.engine.connect() as connection:
        versions = set(connection.execute(
            _schema_migrations.select().with_only_columns(_schema_migrations.c.version)
        ).scalars())

    applied = []
    for version, name, migration in _MIGRATIONS:
        if version in versions:
            continue
        if version == 1:
            migration()
        else:
            with db.engine.begin() as connection:
                migration(connection)
        with db.engine.begin() as connection:
            connection.execute(
                _schema_migrations.insert().values(
                    version=version,
                    name=name,
                    applied_at=datetime.utcnow(),
                )
            )
        applied.append(name)
    return applied
