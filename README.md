# TriostackOne Payroll Services

Each service is a separate folder with its own dependencies, database, `.env` and Postman collection.

| Folder | Module | Port |
|---|---|---|
| `payroll-benefits-service` | SS-04 Benefits & Reimbursement | 4004 |
| `payroll-payment-service` | SS-05 Payment & Reconciliation (sandbox bank only) | 4005 |

```bash
cd <service-folder>
npm install
npm run setup
npm run dev
npm run test:postman
```
