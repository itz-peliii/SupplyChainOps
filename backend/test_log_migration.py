from pathlib import Path

from sqlalchemy import create_engine, inspect


def test_run_metadata_migration_preserves_existing_execution_logs():
    migration_path = (
        Path(__file__).parent
        / "migrations"
        / "20261223_add_run_metadata_to_execution_logs.sql"
    )
    migration_sql = migration_path.read_text(encoding="utf-8")
    engine = create_engine("sqlite:///:memory:")

    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE execution_logs ("
            "id INTEGER PRIMARY KEY, task TEXT, step_no INTEGER, "
            "tool_name TEXT, input_json TEXT, output_json TEXT, created_at TEXT)"
        )
        connection.exec_driver_sql(
            "INSERT INTO execution_logs (id, task) VALUES (1, 'existing task')"
        )
        for statement in migration_sql.split(";"):
            if statement.strip():
                connection.exec_driver_sql(statement)
        existing_row = connection.exec_driver_sql(
            "SELECT task, run_id, status FROM execution_logs WHERE id = 1"
        ).one()

    columns = {column["name"] for column in inspect(engine).get_columns("execution_logs")}
    assert columns >= {"run_id", "status"}
    assert tuple(existing_row) == ("existing task", None, "ok")
