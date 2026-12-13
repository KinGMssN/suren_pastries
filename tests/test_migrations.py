from sqlalchemy import inspect, text

from app import create_app
from app.extensions import db
from migrations.runner import _add_sizes_addons_and_order_snapshots, _remove_admin_totp_secret, upgrade
from app.models import AdminUser, Addon, Category, MenuItem, MenuItemSize, Order, OrderItem

from conftest import TestConfig


def test_app_factory_does_not_create_or_migrate_database_tables():
    application = create_app(TestConfig)
    with application.app_context():
        assert inspect(db.engine).get_table_names() == []


def test_versioned_migrations_create_schema_and_are_idempotent(app):
    with app.app_context():
        assert upgrade() == [
            "create_base_schema",
            "add_auth_checkout_and_inventory_columns",
            "add_order_payment_columns",
            "add_custom_cake_order_details",
            "add_customer_password_column",
            "add_dashboard_export_tracking",
            "add_performance_indexes",
            "add_menu_sizes_addons_and_order_snapshots",
            "add_numeric_money_and_active_order_constraint",
            "add_payment_webhook_event_deduplication",
            "add_per_user_admin_totp_secret",
            "remove_admin_totp_secret",
            "add_delivery_partner_authentication",
            "add_order_delivery_address_id",
        ]
        assert upgrade() == []
        versions = db.session.execute(
            text("SELECT version FROM schema_migrations ORDER BY version")
        ).scalars().all()
        assert versions == [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]
        assert "delivery_address_id" in {
            column["name"] for column in inspect(db.engine).get_columns("orders")
        }
        assert {"delivery_auth_challenges"} <= set(inspect(db.engine).get_table_names())
        assert "totp_secret_encrypted" not in {
            column["name"] for column in inspect(db.engine).get_columns("admin_users")
        }
        assert "stock_quantity" in {
            column["name"] for column in inspect(db.engine).get_columns("menu_items")
        }
        assert "idempotency_key" in {
            column["name"] for column in inspect(db.engine).get_columns("orders")
        }
        assert {
            "payment_status",
            "razorpay_order_id",
            "razorpay_payment_id",
            "custom_cake_details",
            "quote_confirmed",
            "updated_at",
        } <= {
            column["name"] for column in inspect(db.engine).get_columns("orders")
        }
        assert "dashboard_export_logs" in inspect(db.engine).get_table_names()
        expected_indexes = {
            "menu_items": {"ix_menu_items_category_id", "ix_menu_items_available_special"},
            "orders": {
                "ix_orders_customer_id",
                "ix_orders_status_created_at",
                "ix_orders_created_at",
                "ix_orders_customer_phone",
            },
            "audit_logs": {"ix_audit_logs_created_at"},
        }
        for table_name, expected_names in expected_indexes.items():
            actual_names = {
                index["name"] for index in inspect(db.engine).get_indexes(table_name)
            }
            assert expected_names <= actual_names


def test_column_migration_upgrades_legacy_tables(app):
    with app.app_context():
        db.drop_all()
        with db.engine.begin() as connection:
            for table in (
                "admin_users",
                "customers",
                "delivery_people",
                "orders",
                "menu_items",
            ):
                connection.execute(text(
                    f'CREATE TABLE "{table}" (id INTEGER PRIMARY KEY)'
                ))

        assert upgrade() == [
            "create_base_schema",
            "add_auth_checkout_and_inventory_columns",
            "add_order_payment_columns",
            "add_custom_cake_order_details",
            "add_customer_password_column",
            "add_dashboard_export_tracking",
            "add_performance_indexes",
            "add_menu_sizes_addons_and_order_snapshots",
            "add_numeric_money_and_active_order_constraint",
            "add_payment_webhook_event_deduplication",
            "add_per_user_admin_totp_secret",
            "remove_admin_totp_secret",
            "add_delivery_partner_authentication",
            "add_order_delivery_address_id",
        ]
        inspector = inspect(db.engine)
        expected = {
            "admin_users": {
                "role",
                "failed_login_attempts",
                "locked_until",
                "session_version",
            },
            "customers": {"otp_hash", "otp_expires_at", "otp_attempts", "password_hash"},
            "delivery_people": {"phone", "password_hash", "phone_verified", "session_version"},
            "orders": {"idempotency_key"},
            "menu_items": {"stock_quantity"},
        }
        for table, columns in expected.items():
            actual = {column["name"] for column in inspector.get_columns(table)}
            assert columns <= actual
        assert "totp_secret_encrypted" not in {
            column["name"] for column in inspector.get_columns("admin_users")
        }
        assert {
            "payment_status",
            "razorpay_order_id",
            "razorpay_payment_id",
            "custom_cake_details",
            "quote_confirmed",
            "updated_at",
        } <= {
            column["name"] for column in inspector.get_columns("orders")
        }
        assert any(
            index.get("unique")
            and index.get("column_names") == ["idempotency_key"]
            for index in inspector.get_indexes("orders")
        )


def test_totp_column_removal_preserves_admin_account_data(app):
    with app.app_context():
        admin = AdminUser(username="preserved-admin", role="menu_admin")
        admin.set_password("a-preserved-password")
        db.session.add(admin)
        db.session.commit()
        with db.engine.begin() as connection:
            connection.execute(text(
                'ALTER TABLE "admin_users" ADD COLUMN "totp_secret_encrypted" TEXT NULL'
            ))
            connection.execute(text(
                'UPDATE "admin_users" SET "totp_secret_encrypted" = :secret WHERE username = :username'
            ), {"secret": "obsolete-encrypted-value", "username": "preserved-admin"})
            _remove_admin_totp_secret(connection)

        db.session.expire_all()
        preserved = AdminUser.query.filter_by(username="preserved-admin").one()
        assert preserved.role == "menu_admin"
        assert preserved.check_password("a-preserved-password")
        assert "totp_secret_encrypted" not in {
            column["name"] for column in inspect(db.engine).get_columns("admin_users")
        }


def test_legacy_variant_migration_preserves_order_foreign_keys_and_builds_options(app):
    from app.models import CategoryAddon, MenuItemAddon
    with app.app_context():
        db.drop_all()
        db.create_all()
        for model in (CategoryAddon, MenuItemAddon, MenuItemSize, Addon):
            model.__table__.drop(db.engine, checkfirst=True)
        category = Category(name="Legacy pizza")
        db.session.add(category); db.session.flush()
        small = MenuItem(name="Legacy Pizza (Small)", price=100, category_id=category.id)
        large = MenuItem(name="Legacy Pizza (Large)", price=200, category_id=category.id)
        extra_small = MenuItem(name="Legacy Pizza (Small) + Extra Cheese", price=130, category_id=category.id)
        extra_large = MenuItem(name="Legacy Pizza (Large) + Extra Cheese", price=230, category_id=category.id)
        db.session.add_all([small, large, extra_small, extra_large]); db.session.flush()
        order = Order(order_number="SPLEGACY", status="delivered", subtotal=200, total=200)
        db.session.add(order); db.session.flush()
        old_line = OrderItem(order_id=order.id, menu_item_id=large.id, name=large.name, price=200, qty=1)
        db.session.add(old_line); db.session.flush()
        large_id, line_id = large.id, old_line.id
        db.session.commit()
        with db.engine.begin() as connection:
            _add_sizes_addons_and_order_snapshots(connection)
        db.session.expire_all()
        sizes = MenuItemSize.query.filter_by(menu_item_id=small.id).order_by(MenuItemSize.display_order).all()
        assert [(size.name, size.price) for size in sizes] == [("Small", 100), ("Large", 200)]
        assert MenuItem.query.get(large_id).is_available is False
        addon = Addon.query.filter_by(name="Extra Cheese").one()
        assert addon.price == 30
        saved_line = db.session.get(OrderItem, line_id)
        assert saved_line.menu_item_id == large_id
        assert saved_line.name == "Legacy Pizza (Large)"
        assert saved_line.price == 200
