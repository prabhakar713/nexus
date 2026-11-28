# Owner interview notes (SYNTHETIC EXAMPLE, filled)

Service: synthetic-express-service
Interviewed role: service-owner
Interviewer: synthetic.engineer1
Date: 2026-11-09
Change ticket: CHG-SYN-0010

## 1. What the service is for (one paragraph, no customer data)
Synthetic: exposes account and transfer endpoints for a made-up bank.

## 2. Consumers (who calls it) and providers (what it calls)
Synthetic: one web channel calls it; it calls one FX service and one database.

## 3. Behaviour that must never change (money, rounding, ordering, idempotency, authorisation)
Synthetic: transfers are accepted once per request id; amounts are never rounded.

## 4. Known fragile areas and past incidents (ids only)
Synthetic: none recorded.

## 5. Scheduled jobs, batch windows, message consumers
Synthetic: none.

## 6. Environment variables that change behaviour (names only)
Synthetic: DATABASE_URL, REDIS_URL, FX_SERVICE_URL, PORT.

## 7. Out of scope for the upgrade
Synthetic: no schema change, no API change.

## 8. Scenarios the owner considers the minimum proof (scenario ids from scenarios.json)
SC-001, SC-002, SC-004.

## 9. Open questions
Synthetic: none.
