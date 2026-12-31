# TriostackOne Payroll Services

Each service is a separate folder with its own dependencies, database, `.env` and Postman collection.

| Folder | Module | Port |
|---|---|---|
| `payroll-benefits-service` | SS-04 Benefits & Reimbursement | 4004 |
| `payroll-payment-service` | SS-05 Payment & Reconciliation (sandbox bank only) | 4005 |
| `payroll-experience-reporting-service` | SS-06 Experience & Reporting | 4006 |

## Run one service

Needs Node.js 22 or newer. PostgreSQL does not have to be installed.

```bash
cd payroll-benefits-service
npm install
npm run setup          # creates .env and the private Postman environment
npm run dev            # database + service
```

## Check through Postman

`npm run test:postman` runs the collection with Newman (Postman's command-line runner) on a fresh database.

In the Postman app: import `postman/collection.json` and `postman/local.postman_environment.json`, select the environment, start `npm run dev`, then **Run collection**. The Bearer token is added automatically.

Expected statuses: `200` read/action, `201` created, `202` accepted (async). The folder `99 Security checks` returns `401/403/404/409/422` on purpose.

## Secrets

Real values are only in each service's `.env`, which is gitignored. Only `.env.example` is committed.
