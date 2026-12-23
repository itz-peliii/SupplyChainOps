import re
from pathlib import Path

from sqlalchemy import inspect
from sqlalchemy.engine import Connection, Engine

from database import Base, engine as default_engine
import models


MIGRATIONS_DIR = Path(__file__).parent / "migrations"
BOOTSTRAP_MODELS = (
    models.Supplier,
    models.Product,
    models.Inventory,
    models.Sale,
    models.ExecutionLog,
)
MIGRATED_MODELS = (
    models.ExecutionLog,
    models.AgentRun,
    models.CustomerOrder,
    models.CustomerOrderItem,
    models.InventoryReservation,
    models.PurchaseOrder,
    models.PurchaseOrderItem,
    models.GoodsReceipt,
    models.GoodsReceiptItem,
    models.StockMovement,
)
_ADD_COLUMN = re.compile(
    r"^ALTER\s+TABLE\s+(?P<table>[A-Za-z_]\w*)\s+"
    r"ADD\s+COLUMN\s+(?P<column>[A-Za-z_]\w*)\b",
    re.IGNORECASE,
)


class MigrationError(RuntimeError):
    pass


def migrate(target_engine: Engine | None = None) -> int:
    """Create missing tables, apply pending additive migrations, and record version."""
    target_engine = default_engine if target_engine is None else target_engine
    if target_engine.dialect.name != "sqlite":
        raise MigrationError("Mekanisme migrasi ini hanya mendukung SQLite.")

    migrations = _migration_files()
    versions = [version for version, _ in migrations]
    with target_engine.connect() as connection:
        connection.exec_driver_sql("BEGIN IMMEDIATE")
        try:
            current_version = connection.exec_driver_sql(
                "PRAGMA user_version"
            ).scalar_one()
            latest_version = max(versions, default=0)
            if current_version > latest_version:
                raise MigrationError(
                    f"Database memakai versi migrasi {current_version}, "
                    f"lebih baru dari versi yang didukung {latest_version}."
                )
            if current_version and current_version not in versions:
                raise MigrationError(
                    f"PRAGMA user_version={current_version} tidak dikenal; "
                    "migrasi dihentikan tanpa mengubah skema."
                )

            _validate_existing_agent_runs(connection)
            _validate_existing_workflow_tables(connection)
            Base.metadata.create_all(
                bind=connection,
                tables=[model.__table__ for model in BOOTSTRAP_MODELS],
            )

            for version, migration_path in migrations:
                if version <= current_version:
                    continue
                _apply_sql_migration(connection, migration_path)
                connection.exec_driver_sql(f"PRAGMA user_version = {version}")
                current_version = version

            _validate_migrated_tables(connection)
            connection.commit()
            return current_version
        except Exception:
            connection.rollback()
            raise


def _migration_files() -> list[tuple[int, Path]]:
    migrations = []
    for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
        prefix = path.name.split("_", maxsplit=1)[0]
        if not prefix.isdecimal():
            raise MigrationError(
                f"Nama migrasi {path.name} harus diawali versi numerik."
            )
        migrations.append((int(prefix), path))
    versions = [version for version, _ in migrations]
    if len(versions) != len(set(versions)):
        raise MigrationError("Versi migrasi duplikat ditemukan.")
    return migrations


def _validate_existing_agent_runs(connection: Connection) -> None:
    if "agent_runs" not in inspect(connection).get_table_names():
        return
    expected = {column.name for column in models.AgentRun.__table__.columns}
    existing = {
        column["name"]
        for column in inspect(connection).get_columns("agent_runs")
    }
    missing = sorted(expected - existing)
    if missing:
        raise MigrationError(
            "Tabel agent_runs yang sudah ada tidak lengkap "
            f"(kolom hilang: {', '.join(missing)}). "
            "Migrasi dihentikan agar data approval lama tidak ditafsirkan "
            "atau diubah secara otomatis."
        )


def _validate_existing_workflow_tables(connection: Connection) -> None:
    existing_tables = set(inspect(connection).get_table_names())
    workflow_models = MIGRATED_MODELS[2:]
    for model in workflow_models:
        table_name = model.__tablename__
        if table_name not in existing_tables:
            continue
        expected = {column.name for column in model.__table__.columns}
        existing = {
            column["name"]
            for column in inspect(connection).get_columns(table_name)
        }
        missing = sorted(expected - existing)
        if missing:
            raise MigrationError(
                f"Tabel {table_name} yang sudah ada tidak lengkap "
                f"(kolom hilang: {', '.join(missing)}). "
                "Migrasi dihentikan tanpa mengubah tabel atau datanya."
            )


def _apply_sql_migration(connection: Connection, path: Path) -> None:
    for statement in path.read_text(encoding="utf-8").split(";"):
        statement = statement.strip()
        if not statement:
            continue

        match = _ADD_COLUMN.match(statement)
        if match:
            table = match.group("table")
            column = match.group("column")
            if table not in inspect(connection).get_table_names():
                raise MigrationError(
                    f"Migrasi {path.name} memerlukan tabel {table}, "
                    "tetapi tabel itu tidak ada."
                )
            existing_columns = {
                item["name"].lower()
                for item in inspect(connection).get_columns(table)
            }
            if column.lower() in existing_columns:
                continue
        elif statement.upper().startswith("ALTER TABLE"):
            raise MigrationError(
                f"Migrasi {path.name} memuat ALTER TABLE yang tidak "
                "didukung mekanisme idempoten."
            )

        try:
            connection.exec_driver_sql(statement)
        except Exception as exc:
            raise MigrationError(
                f"Migrasi {path.name} gagal pada statement "
                f"{statement.splitlines()[0]!r}: {exc}"
            ) from exc


def _validate_migrated_tables(connection: Connection) -> None:
    inspector = inspect(connection)
    for model in MIGRATED_MODELS:
        table_name = model.__tablename__
        if table_name not in inspector.get_table_names():
            raise MigrationError(
                f"Tabel {table_name} tidak tersedia setelah migrasi."
            )
        expected = {column.name for column in model.__table__.columns}
        existing = {
            column["name"]
            for column in inspector.get_columns(table_name)
        }
        missing = sorted(expected - existing)
        if missing:
            raise MigrationError(
                f"Tabel {table_name} tidak lengkap setelah migrasi "
                f"(kolom hilang: {', '.join(missing)})."
            )


if __name__ == "__main__":
    print(f"Database dimigrasikan ke versi {migrate()}.")
