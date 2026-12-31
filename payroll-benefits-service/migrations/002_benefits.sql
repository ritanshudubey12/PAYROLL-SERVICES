SELECT scoped_table('benefit_categories', 'code TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (tenant_id, organization_id, code)');
SELECT scoped_table('benefit_plans', 'category_id BIGINT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, annual_limit NUMERIC(20,4) NOT NULL CHECK (annual_limit > 0), currency CHAR(3) NOT NULL, effective_from DATE NOT NULL, status TEXT NOT NULL, UNIQUE (tenant_id, organization_id, code)');
SELECT scoped_table('benefit_eligibility_rules', 'plan_id BIGINT NOT NULL, rule_type TEXT NOT NULL, rule_value TEXT NOT NULL');
SELECT scoped_table('benefit_enrollments', 'plan_id BIGINT NOT NULL, employee_id BIGINT NOT NULL, status TEXT NOT NULL, effective_from DATE NOT NULL, UNIQUE (tenant_id, organization_id, plan_id, employee_id)');
SELECT scoped_table('benefit_ledger', 'enrollment_id BIGINT NOT NULL, employee_id BIGINT NOT NULL, entry_type TEXT NOT NULL CHECK (entry_type IN (''CREDIT'',''DEBIT'')), amount NUMERIC(20,4) NOT NULL CHECK (amount > 0), note TEXT');
SELECT scoped_table('benefit_elections', 'enrollment_id BIGINT NOT NULL, employee_id BIGINT NOT NULL, component TEXT NOT NULL, amount NUMERIC(20,4) NOT NULL CHECK (amount > 0), UNIQUE (tenant_id, organization_id, enrollment_id, component)');

SELECT scoped_table('loan_policies', 'code TEXT NOT NULL, max_amount NUMERIC(20,4) NOT NULL, max_installments INT NOT NULL, currency CHAR(3) NOT NULL, effective_from DATE NOT NULL, UNIQUE (tenant_id, organization_id, code)');
SELECT scoped_table('loan_requests', 'policy_id BIGINT NOT NULL, employee_id BIGINT NOT NULL, amount NUMERIC(20,4) NOT NULL CHECK (amount > 0), approved_amount NUMERIC(20,4), installments INT NOT NULL, first_due_date DATE NOT NULL, status TEXT NOT NULL, reason TEXT');
SELECT scoped_table('loans', 'request_id BIGINT NOT NULL, employee_id BIGINT NOT NULL, principal NUMERIC(20,4) NOT NULL, currency CHAR(3) NOT NULL, status TEXT NOT NULL, UNIQUE (tenant_id, organization_id, request_id)');
SELECT scoped_table('loan_installments', 'loan_id BIGINT NOT NULL, seq INT NOT NULL, due_date DATE NOT NULL, amount NUMERIC(20,4) NOT NULL, paid_amount NUMERIC(20,4) NOT NULL DEFAULT 0, status TEXT NOT NULL, UNIQUE (tenant_id, organization_id, loan_id, seq)');
SELECT scoped_table('loan_repayment_entries', 'loan_id BIGINT NOT NULL, installment_id BIGINT NOT NULL, amount NUMERIC(20,4) NOT NULL CHECK (amount > 0), reference TEXT NOT NULL, UNIQUE (tenant_id, organization_id, reference)');

SELECT scoped_table('advance_policies', 'code TEXT NOT NULL, max_amount NUMERIC(20,4) NOT NULL, currency CHAR(3) NOT NULL, effective_from DATE NOT NULL, UNIQUE (tenant_id, organization_id, code)');
SELECT scoped_table('advance_requests', 'policy_id BIGINT NOT NULL, employee_id BIGINT NOT NULL, amount NUMERIC(20,4) NOT NULL CHECK (amount > 0), currency CHAR(3) NOT NULL, recovery_date DATE NOT NULL, status TEXT NOT NULL, reason TEXT');
SELECT scoped_table('advance_recovery_entries', 'advance_id BIGINT NOT NULL, due_date DATE NOT NULL, amount NUMERIC(20,4) NOT NULL, status TEXT NOT NULL');

SELECT scoped_table('expense_categories', 'code TEXT NOT NULL, name TEXT NOT NULL, per_claim_limit NUMERIC(20,4) NOT NULL, receipt_required BOOLEAN NOT NULL, taxable BOOLEAN NOT NULL, UNIQUE (tenant_id, organization_id, code)');
SELECT scoped_table('reimbursement_claims', 'category_id BIGINT NOT NULL, employee_id BIGINT NOT NULL, amount NUMERIC(20,4) NOT NULL CHECK (amount > 0), approved_amount NUMERIC(20,4), currency CHAR(3) NOT NULL, payment_channel TEXT NOT NULL CHECK (payment_channel IN (''PAYROLL'',''SEPARATE'')), status TEXT NOT NULL, payment_status TEXT NOT NULL DEFAULT ''UNPAID''');
SELECT scoped_table('reimbursement_items', 'claim_id BIGINT NOT NULL, description TEXT NOT NULL, expense_date DATE NOT NULL, amount NUMERIC(20,4) NOT NULL CHECK (amount > 0)');
SELECT scoped_table('claim_receipts', 'claim_id BIGINT NOT NULL, file_name TEXT NOT NULL, content_type TEXT NOT NULL, checksum TEXT NOT NULL, storage_key TEXT NOT NULL, UNIQUE (tenant_id, organization_id, checksum)');
SELECT scoped_table('claim_approvals', 'claim_id BIGINT NOT NULL, decision TEXT NOT NULL, amount NUMERIC(20,4), reason TEXT');

SELECT scoped_table('payroll_input_snapshots', 'period_start DATE NOT NULL, period_end DATE NOT NULL, status TEXT NOT NULL, pay_run_id BIGINT');
SELECT scoped_table('payroll_input_items', 'snapshot_id BIGINT NOT NULL, employee_id BIGINT NOT NULL, source_type TEXT NOT NULL, source_id BIGINT NOT NULL, direction TEXT NOT NULL, amount NUMERIC(20,4) NOT NULL, currency CHAR(3) NOT NULL, active BOOLEAN NOT NULL DEFAULT true');
CREATE UNIQUE INDEX one_active_input ON payroll_input_items (tenant_id, organization_id, source_type, source_id) WHERE active;
SELECT scoped_table('payroll_consumptions', 'snapshot_id BIGINT NOT NULL, pay_run_id BIGINT NOT NULL, UNIQUE (tenant_id, organization_id, snapshot_id)');
SELECT scoped_table('disbursement_refs', 'source_type TEXT NOT NULL, source_id BIGINT NOT NULL, payment_reference TEXT NOT NULL, outcome TEXT NOT NULL, UNIQUE (tenant_id, organization_id, source_type, source_id, payment_reference)');
