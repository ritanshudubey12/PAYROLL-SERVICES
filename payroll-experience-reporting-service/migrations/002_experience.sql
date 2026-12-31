SELECT scoped_table('document_templates', 'name TEXT NOT NULL, status TEXT NOT NULL, UNIQUE (tenant_id, organization_id, name)');
SELECT scoped_table('template_versions', 'template_id BIGINT NOT NULL, version_no INT NOT NULL, title TEXT NOT NULL, footer TEXT, UNIQUE (tenant_id, organization_id, template_id, version_no)');
SELECT scoped_table('payslips', 'employee_id BIGINT NOT NULL, payroll_result_id BIGINT NOT NULL, payroll_run_id BIGINT NOT NULL, period_start DATE NOT NULL, period_end DATE NOT NULL, currency CHAR(3) NOT NULL, status TEXT NOT NULL, published_version_id BIGINT, UNIQUE (tenant_id, organization_id, payroll_result_id)');
SELECT scoped_table('payslip_versions', 'payslip_id BIGINT NOT NULL, version_no INT NOT NULL, template_version_id BIGINT NOT NULL, snapshot JSONB NOT NULL, file_id BIGINT NOT NULL, reason TEXT, UNIQUE (tenant_id, organization_id, payslip_id, version_no)');
SELECT scoped_table('document_files', 'storage_key TEXT NOT NULL, file_name TEXT NOT NULL, content_type TEXT NOT NULL, size_bytes INT NOT NULL, checksum TEXT NOT NULL');
SELECT scoped_table('document_access_logs', 'file_id BIGINT NOT NULL, request_id TEXT');
SELECT scoped_table('jobs', 'job_type TEXT NOT NULL, status TEXT NOT NULL, payload JSONB NOT NULL, result JSONB, error TEXT');
SELECT scoped_table('payment_projections', 'employee_id BIGINT NOT NULL, payroll_run_id BIGINT NOT NULL, status TEXT NOT NULL, amount NUMERIC(20,4) NOT NULL, masked_reference TEXT, occurred_at TIMESTAMPTZ NOT NULL, UNIQUE (tenant_id, organization_id, payroll_run_id, employee_id)');
SELECT scoped_table('inbox_events', 'producer TEXT NOT NULL, event_id TEXT NOT NULL, event_type TEXT NOT NULL, UNIQUE (tenant_id, organization_id, producer, event_id)');
