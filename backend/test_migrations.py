import re

import pytest
from sqlalchemy import create_engine, inspect

from migrate import MigrationError, migrate
import models


LATEST_VERSION = 20261225
ORDER_MODELS = (
    models.CustomerOrder,
    models.CustomerOrderItem,
    models.InventoryReservation,
    models.PurchaseOrder,
    models.PurchaseOrderItem,
    models.GoodsReceipt,
    models.GoodsReceiptItem,
    models.StockMovement,
)


def _migration_version(connection):
    return connection.exec_driver_sql("PRAGMA user_version").scalar_one()


def test_new_database_gets_schema_and_version_and_can_be_migrated_again():
    engine = create_engine("sqlite:///:memory:")

    assert migrate(engine) == LATEST_VERSION
    expected_tables = set(models.Base.metadata.tables)
    inspector = inspect(engine)
    assert expected_tables <= set(inspector.get_table_names())
    assert {
        column["name"] for column in inspector.get_columns("execution_logs")
    } >= {"run_id", "status"}
    assert {
        column["name"] for column in inspector.get_columns("agent_runs")
    } == {column.name for column in models.AgentRun.__table__.columns}

    with engine.connect() as connection:
        assert _migration_version(connection) == LATEST_VERSION

    columns_before = {
        table: [column["name"] for column in inspect(engine).get_columns(table)]
        for table in ("execution_logs", "agent_runs")
    }
    assert migrate(engine) == LATEST_VERSION
    columns_after = {
        table: [column["name"] for column in inspect(engine).get_columns(table)]
        for table in ("execution_logs", "agent_runs")
    }
    assert columns_after == columns_before
    engine.dispose()


def test_order_schema_created_by_migration_matches_sqlalchemy_metadata():
    engine = create_engine("sqlite:///:memory:")
    assert migrate(engine) == LATEST_VERSION
    inspector = inspect(engine)

    for model in ORDER_MODELS:
        table_name = model.__tablename__
        expected_columns = {
            column.name: column for column in model.__table__.columns
        }
        actual_columns = {
            column["name"]: column
            for column in inspector.get_columns(table_name)
        }
        assert set(actual_columns) == set(expected_columns)
        for name, column in expected_columns.items():
            assert str(actual_columns[name]["type"]).upper() == str(
                column.type
            ).upper()
            assert actual_columns[name]["nullable"] == column.nullable

        expected_foreign_keys = {
            (
                tuple(element.parent.name for element in constraint.elements),
                constraint.referred_table.name,
                tuple(element.column.name for element in constraint.elements),
            )
            for constraint in model.__table__.foreign_key_constraints
        }
        actual_foreign_keys = {
            (
                tuple(key["constrained_columns"]),
                key["referred_table"],
                tuple(key["referred_columns"]),
            )
            for key in inspector.get_foreign_keys(table_name)
        }
        assert actual_foreign_keys == expected_foreign_keys

        expected_checks = {
            constraint.name: re.sub(
                r"\s+", " ", str(constraint.sqltext)
            ).strip().lower()
            for constraint in model.__table__.constraints
            if constraint.__class__.__name__ == "CheckConstraint"
        }
        actual_checks = {
            constraint["name"]: re.sub(
                r"\s+", " ", constraint["sqltext"]
            ).strip().lower()
            for constraint in inspector.get_check_constraints(table_name)
        }
        assert actual_checks == expected_checks

        expected_indexes = {
            index.name: tuple(column.name for column in index.columns)
            for index in model.__table__.indexes
        }
        actual_indexes = {
            index["name"]: tuple(index["column_names"])
            for index in inspector.get_indexes(table_name)
        }
        assert all(
            actual_indexes.get(name) == columns
            for name, columns in expected_indexes.items()
        )

    assert inspector.get_unique_constraints("inventory") == []
    engine.dispose()


def test_legacy_database_keeps_rows_and_tables_while_migrating():
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE execution_logs ("
            "id INTEGER PRIMARY KEY, task TEXT, step_no INTEGER, "
            "tool_name TEXT, input_json TEXT, output_json TEXT, created_at TEXT)"
        )
        connection.exec_driver_sql(
            "INSERT INTO execution_logs (id, task) VALUES (7, 'keep this log')"
        )
        connection.exec_driver_sql(
            "CREATE TABLE legacy_notes (id INTEGER PRIMARY KEY, note TEXT)"
        )
        connection.exec_driver_sql(
            "INSERT INTO legacy_notes (id, note) VALUES (1, 'keep this table')"
        )
        connection.exec_driver_sql(
            "CREATE TABLE suppliers ("
            "id INTEGER PRIMARY KEY, name VARCHAR NOT NULL, "
            "lead_time_days INTEGER NOT NULL, contact VARCHAR)"
        )
        connection.exec_driver_sql(
            "CREATE TABLE products ("
            "id INTEGER PRIMARY KEY, sku VARCHAR UNIQUE NOT NULL, "
            "name VARCHAR NOT NULL, price FLOAT NOT NULL, "
            "supplier_id INTEGER REFERENCES suppliers(id))"
        )
        connection.exec_driver_sql(
            "CREATE TABLE inventory ("
            "id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL "
            "REFERENCES products(id), warehouse VARCHAR NOT NULL, "
            "current_stock INTEGER NOT NULL, min_stock INTEGER NOT NULL)"
        )
        connection.exec_driver_sql(
            "INSERT INTO suppliers VALUES (1, 'Supplier', 7, NULL)"
        )
        connection.exec_driver_sql(
            "INSERT INTO products VALUES (1, 'A1', 'Item', 1.0, 1)"
        )
        connection.exec_driver_sql(
            "INSERT INTO inventory VALUES "
            "(1, 1, 'Main', 5, 2), (2, 1, 'Main', 8, 2)"
        )
        connection.exec_driver_sql("PRAGMA user_version = 0")

    assert migrate(engine) == LATEST_VERSION

    with engine.connect() as connection:
        log = connection.exec_driver_sql(
            "SELECT task, run_id, status FROM execution_logs WHERE id = 7"
        ).one()
        note = connection.exec_driver_sql(
            "SELECT note FROM legacy_notes WHERE id = 1"
        ).scalar_one()
        inventory_rows = connection.exec_driver_sql(
            "SELECT id, current_stock FROM inventory "
            "WHERE product_id = 1 AND warehouse = 'Main' ORDER BY id"
        ).all()
        assert _migration_version(connection) == LATEST_VERSION
    assert tuple(log) == ("keep this log", None, "ok")
    assert note == "keep this table"
    assert [tuple(row) for row in inventory_rows] == [(1, 5), (2, 8)]
    assert "legacy_notes" in inspect(engine).get_table_names()
    assert inspect(engine).get_unique_constraints("inventory") == []
    engine.dispose()


@pytest.mark.parametrize(
    ("existing_column", "existing_value", "expected_row"),
    [
        ("run_id VARCHAR", "run-legacy", ("run-legacy", "ok")),
        ("status VARCHAR DEFAULT 'ok'", "failed", (None, "failed")),
    ],
)
def test_unversioned_partially_migrated_logs_add_only_missing_column(
    existing_column, existing_value, expected_row
):
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE execution_logs ("
            "id INTEGER PRIMARY KEY, task TEXT, step_no INTEGER, "
            "tool_name TEXT, input_json TEXT, output_json TEXT, "
            "created_at TEXT, "
            f"{existing_column})"
        )
        column_name = existing_column.split()[0]
        connection.exec_driver_sql(
            f"INSERT INTO execution_logs (id, task, {column_name}) "
            "VALUES (1, 'partial', ?)",
            (existing_value,),
        )
        connection.exec_driver_sql("PRAGMA user_version = 0")

    assert migrate(engine) == LATEST_VERSION

    with engine.connect() as connection:
        row = connection.exec_driver_sql(
            "SELECT run_id, status FROM execution_logs WHERE id = 1"
        ).one()
        assert _migration_version(connection) == LATEST_VERSION
    assert tuple(row) == expected_row
    columns = [
        column["name"]
        for column in inspect(engine).get_columns("execution_logs")
    ]
    assert columns.count("run_id") == 1
    assert columns.count("status") == 1
    engine.dispose()


def test_previous_version_marker_applies_only_remaining_migrations():
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE execution_logs ("
            "id INTEGER PRIMARY KEY, task TEXT, step_no INTEGER, "
            "tool_name TEXT, input_json TEXT, output_json TEXT, "
            "created_at TEXT, run_id VARCHAR, "
            "status VARCHAR NOT NULL DEFAULT 'ok')"
        )
        connection.exec_driver_sql(
            "INSERT INTO execution_logs (id, task, run_id, status) "
            "VALUES (3, 'already migrated', 'run-3', 'failed')"
        )
        connection.exec_driver_sql("PRAGMA user_version = 20261223")

    assert migrate(engine) == LATEST_VERSION

    with engine.connect() as connection:
        row = connection.exec_driver_sql(
            "SELECT task, run_id, status FROM execution_logs WHERE id = 3"
        ).one()
        assert _migration_version(connection) == LATEST_VERSION
    assert tuple(row) == ("already migrated", "run-3", "failed")
    engine.dispose()


def test_incomplete_existing_agent_runs_stops_without_changing_data():
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE agent_runs (run_id VARCHAR PRIMARY KEY, task TEXT)"
        )
        connection.exec_driver_sql(
            "INSERT INTO agent_runs (run_id, task) VALUES ('old-run', 'keep')"
        )
        connection.exec_driver_sql("PRAGMA user_version = 0")

    with pytest.raises(MigrationError, match="agent_runs.*tidak lengkap"):
        migrate(engine)

    with engine.connect() as connection:
        row = connection.exec_driver_sql(
            "SELECT run_id, task FROM agent_runs"
        ).one()
        assert _migration_version(connection) == 0
    assert tuple(row) == ("old-run", "keep")
    assert inspect(engine).get_table_names() == ["agent_runs"]
    engine.dispose()


def test_unknown_version_marker_stops_before_changing_schema_or_data():
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE legacy_notes (id INTEGER PRIMARY KEY, note TEXT)"
        )
        connection.exec_driver_sql(
            "INSERT INTO legacy_notes (id, note) VALUES (1, 'keep')"
        )
        connection.exec_driver_sql("PRAGMA user_version = 20261222")

    with pytest.raises(MigrationError, match="user_version=20261222 tidak dikenal"):
        migrate(engine)

    with engine.connect() as connection:
        note = connection.exec_driver_sql(
            "SELECT note FROM legacy_notes WHERE id = 1"
        ).scalar_one()
        assert _migration_version(connection) == 20261222
    assert note == "keep"
    assert inspect(engine).get_table_names() == ["legacy_notes"]
    engine.dispose()


def test_incomplete_preexisting_order_table_stops_without_changes():
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE customer_orders (id INTEGER PRIMARY KEY)"
        )
        connection.exec_driver_sql(
            "INSERT INTO customer_orders (id) VALUES (9)"
        )
        connection.exec_driver_sql("PRAGMA user_version = 0")

    with pytest.raises(MigrationError, match="customer_orders.*tidak lengkap"):
        migrate(engine)

    with engine.connect() as connection:
        row = connection.exec_driver_sql(
            "SELECT id FROM customer_orders"
        ).scalar_one()
        assert _migration_version(connection) == 0
    assert row == 9
    assert inspect(engine).get_table_names() == ["customer_orders"]
    engine.dispose()
