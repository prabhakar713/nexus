# Extension API Integration

`NexusExtensionApiClient` ([api-client.js](../../browser-extension/api-client.js)) consumes documented `nexus serve` endpoints:
- `GET /health`
- `GET /api/coverage?from=<n>&to=<m>&pm=<pm>`
- `GET /api/portfolio/summary` (requires `x-nexus-org`)
- `POST /api/copilot` (`{ dir, question, fromMajor, toMajor }`)
