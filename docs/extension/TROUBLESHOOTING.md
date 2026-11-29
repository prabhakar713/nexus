# Extension Troubleshooting

1. **Popup shows `Offline`:** Ensure `node dist/cli/index.js serve --port 4310` is running.
2. **`401 Authentication failed`:** Refresh your HMAC Bearer token in `options.html`.
3. **`403 Access denied` on Portfolio:** Set a matching `Organization Tenant ID (x-nexus-org)` in `options.html`.
4. **Insecure URL rejected:** Only `http://127.0.0.1`, `http://localhost`, or `https://` URLs are allowed.
