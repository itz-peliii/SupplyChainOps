ALTER TABLE execution_logs ADD COLUMN run_id VARCHAR;
ALTER TABLE execution_logs ADD COLUMN status VARCHAR NOT NULL DEFAULT 'ok';
CREATE INDEX IF NOT EXISTS ix_execution_logs_run_id ON execution_logs (run_id);
