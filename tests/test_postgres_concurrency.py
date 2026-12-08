"""PostgreSQL concurrency smoke tests for the statements used by checkout."""
from concurrent.futures import ThreadPoolExecutor
import os
import uuid

import pytest
from sqlalchemy import create_engine, text


pytestmark = pytest.mark.postgres


@pytest.fixture(scope="module")
def engine():
    url = os.environ.get("TEST_POSTGRES_URL")
    if not url:
        pytest.skip("TEST_POSTGRES_URL is not configured")
    engine = create_engine(url, pool_size=32, max_overflow=0, pool_pre_ping=True)
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except Exception as exc:
        engine.dispose()
        pytest.skip(f"PostgreSQL is unavailable: {type(exc).__name__}")
    yield engine
    engine.dispose()


def _table(prefix):
    return f"test_{prefix}_{uuid.uuid4().hex[:16]}"


def test_concurrent_buyers_never_oversell_last_stock(engine):
    table = _table("stock")
    with engine.begin() as connection:
        connection.execute(text(f'CREATE TABLE "{table}" (id INTEGER PRIMARY KEY, stock INTEGER NOT NULL)'))
        connection.execute(text(f'INSERT INTO "{table}" VALUES (1, 7)'))

    def buy(_):
        with engine.begin() as connection:
            return connection.execute(text(
                f'UPDATE "{table}" SET stock = stock - 1 WHERE id = 1 AND stock >= 1'
            )).rowcount

    try:
        with ThreadPoolExecutor(max_workers=35) as pool:
            results = list(pool.map(buy, range(35)))
        assert sum(results) == 7
        with engine.connect() as connection:
            assert connection.execute(text(f'SELECT stock FROM "{table}"')).scalar_one() == 0
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP TABLE IF EXISTS "{table}"'))


def test_concurrent_idempotency_key_is_unique(engine):
    table = _table("idem")
    with engine.begin() as connection:
        connection.execute(text(f'CREATE TABLE "{table}" (id BIGSERIAL PRIMARY KEY, key VARCHAR(64) UNIQUE)'))

    def submit(_):
        try:
            with engine.begin() as connection:
                connection.execute(text(f'INSERT INTO "{table}" (key) VALUES (:key)'), {"key": "same-checkout-key"})
            return 1
        except Exception:
            return 0

    try:
        with ThreadPoolExecutor(max_workers=30) as pool:
            assert sum(pool.map(submit, range(30))) == 1
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP TABLE IF EXISTS "{table}"'))


def test_concurrent_coupon_claims_respect_limit(engine):
    table = _table("coupon")
    with engine.begin() as connection:
        connection.execute(text(f'CREATE TABLE "{table}" (id INTEGER PRIMARY KEY, used INTEGER NOT NULL)'))
        connection.execute(text(f'INSERT INTO "{table}" VALUES (1, 0)'))

    def claim(_):
        with engine.begin() as connection:
            return connection.execute(text(
                f'UPDATE "{table}" SET used = used + 1 WHERE id = 1 AND used < 9'
            )).rowcount

    try:
        with ThreadPoolExecutor(max_workers=30) as pool:
            assert sum(pool.map(claim, range(30))) == 9
        with engine.connect() as connection:
            assert connection.execute(text(f'SELECT used FROM "{table}"')).scalar_one() == 9
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP TABLE IF EXISTS "{table}"'))


def test_overlapping_item_updates_lock_in_sorted_order(engine):
    table = _table("items")
    with engine.begin() as connection:
        connection.execute(text(f'CREATE TABLE "{table}" (id INTEGER PRIMARY KEY, stock INTEGER NOT NULL)'))
        connection.execute(text(f'INSERT INTO "{table}" VALUES (1, 100), (2, 100)'))

    def buy(_):
        with engine.begin() as connection:
            for item_id in sorted((1, 2)):
                connection.execute(text(
                    f'UPDATE "{table}" SET stock = stock - 1 WHERE id = :id AND stock > 0'
                ), {"id": item_id})

    try:
        with ThreadPoolExecutor(max_workers=30) as pool:
            list(pool.map(buy, range(30)))
        with engine.connect() as connection:
            assert connection.execute(text(f'SELECT SUM(stock) FROM "{table}"')).scalar_one() == 140
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP TABLE IF EXISTS "{table}"'))
