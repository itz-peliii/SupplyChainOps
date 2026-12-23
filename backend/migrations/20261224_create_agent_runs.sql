CREATE TABLE IF NOT EXISTS agent_runs (
    run_id VARCHAR NOT NULL PRIMARY KEY,
    task TEXT NOT NULL,
    status VARCHAR NOT NULL,
    trace_json TEXT NOT NULL,
    pending_action_json TEXT,
    result_json TEXT,
    expires_at DATETIME,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_agent_runs_status ON agent_runs (status);
CREATE INDEX IF NOT EXISTS ix_agent_runs_expires_at ON agent_runs (expires_at);
