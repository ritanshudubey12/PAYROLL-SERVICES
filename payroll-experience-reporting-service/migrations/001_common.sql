CREATE FUNCTION scoped_table(name TEXT, cols TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('CREATE TABLE %I (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id BIGINT NOT NULL CHECK (tenant_id > 0),
    organization_id BIGINT NOT NULL CHECK (organization_id > 0),
    created_by BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ,
    version BIGINT NOT NULL DEFAULT 1,
    %s)', name, cols);
  EXECUTE format('CREATE INDEX ON %I (tenant_id, organization_id, id)', name);
END $$;

SELECT scoped_table('audit_logs', 'action TEXT NOT NULL, entity TEXT NOT NULL, entity_id BIGINT, request_id TEXT');
SELECT scoped_table('outbox_events', 'event_type TEXT NOT NULL, aggregate_id BIGINT, request_id TEXT, payload JSONB NOT NULL, published_at TIMESTAMPTZ');

CREATE TABLE idempotency_keys (
  tenant_id BIGINT NOT NULL, organization_id BIGINT NOT NULL, caller TEXT NOT NULL,
  operation TEXT NOT NULL, idem_key TEXT NOT NULL, request_hash TEXT NOT NULL,
  response_status INT, response_body JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, organization_id, caller, operation, idem_key));
