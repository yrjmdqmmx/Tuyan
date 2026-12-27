# Tuyan Global staging checklist

This template is for a separate Singapore installation. It does not provision a host, modify Hangzhou or enable sales.

1. Build with `pnpm --filter @paperbanana/web build:global`. Publish only that build’s `apps/web/dist`. Set `VITE_SUPPORT_EMAIL` to override the contact address. Keep API and auth requests same-origin. Set `VITE_AUTH_REQUIRED=true` if the workspace requires sign-in.
2. Set `SITE_EDITION=global` and `PUBLIC_SITE_ORIGIN=https://tuyanlab.com` on the gateway and Core. Use the same origin for `AUTH_BASE_URL` and `FRONTEND_ORIGINS`. Keep databases, buckets, cookies, credentials and backups separate. Enable email delivery and verification after validating the sender. Register Google and GitHub callbacks under `/api/auth/oauth2/callback/{provider}`, enable `GOOGLE_OAUTH_ENABLED` and `GITHUB_OAUTH_ENABLED`, and disable `SMS_LOGIN_ENABLED`, `AUTH_SMS_DELIVERY_ENABLED` and `WECHAT_OAUTH_ENABLED`. Check `/api/site` and both OAuth status routes. Keep provider credentials out of Web builds.
3. Leave purchases and payment providers off. Keep `PLUS_ADMIN_ONLY=true` and `PLUS_BETA_USER_IDS=` empty. Global ignores the domestic Plus allowlist. An authorized hosted pilot uses the existing model catalog, credentials and usage gates independently of BYOK. Review final USD pricing, refund terms, data transfers, retention and processor agreements before merchant submission.
4. Install the GeoIP2 module and a maintained GeoLite2 Country database. Provision a certificate covering both names. Use the actual **private IPv4 address on eth0** from the private host inventory, never a wildcard, public NAT address or overlay address. Confirm the other virtual hosts, including topologysci.com, have compatible listen options and distinct server names. Inspect the rendered file and test the complete configuration with `nginx -t` before any authorized reload.

```sh
export TUYAN_ETH0_IPV4="$(ip -4 -o addr show dev eth0 scope global | awk 'NR==1 {split($4,a,"/"); print a[1]}')"
test -n "$TUYAN_ETH0_IPV4" && envsubst '${TUYAN_ETH0_IPV4}' < deploy/nginx/tuyanlab.com.conf.example > /tmp/tuyanlab.com.conf
```

The template assumes direct traffic. Behind a proxy, configure trusted peers before using GeoIP. A private debug map may contain one high-entropy header value mapped to `1` for temporary diagnosis. Leave it absent otherwise. Neither a crawler name nor a bypass header grants authentication. Check CN redirection, HK/MO/TW and overseas access, both crawler exceptions, protected files, health checks and webhook routing without sending real payments. Keep deployment and DNS changes separate from review.

## Global generation and Customer Credits

Keep these values server-side. Set `SITE_EDITION=global` independently on Gateway and Core. Both reject enabling either feature on a domestic installation. Keep the following placeholders empty or disabled until provisioned for the appropriate environment.

```dotenv
# Gateway and Core
CREEM_API_BASE_URL=
CREEM_API_KEY=
CREEM_MODERATION_ENABLED=false
CREEM_MODERATION_TIMEOUT_MS=
# Gateway only
CREEM_CUSTOMER_CREDITS_ENABLED=false
CREEM_WEBHOOK_SECRET=
CREEM_PRODUCT_PLUS_ID=
CREEM_PRODUCT_PRO_ID=
CREEM_PRODUCT_MAX_ID=
CREEM_PRODUCT_ULTRA_ID=
```

- The API origin defaults to `https://api.creem.io`. Sandbox keys use the test origin by default. A legacy trailing `/v1` is accepted. The timeout defaults to 8000 ms (100–30000). Use the same store and environment on both services. Global generation requires moderation on **both** services. With moderation off, requests fail closed. BYOK and template edits also require approval. Generated prompts, including those for review and upscaling, require additional checks and may incur moderation fees.
- To verify screening alone, use a signed-in same-origin session, set `X-Workspace-Account` to its user ID and POST JSON `{"prompt":"Draw a scientific workflow."}` to `/api/creem/moderation/check`. This calls the moderation service only. Success returns `decision` and `moderation_id`. Denials and flags return 400. Missing evidence, timeouts and service faults return 503. Never use this endpoint as preauthorization for a later generation.
- Hosted execution also requires Customer Credits. Configure each product with **AI generation credits**, unit `credits`, moderation required, and the published monthly amount and reset policy. Provisioning does not grant free credits. The server checks the live balance and debits the quoted cost once for the full job. A user’s internal pilot limit cannot fund the wallet.
- Leave `PLUS_ADMIN_ONLY=true` and public purchases off until separately approved. Public `POST /api/creem/checkout` with `{"plan":"plus"}` (or `pro`, `max`, `ultra`) returns `checkout_url`. It requires all four distinct products, a live environment and key, Plus enabled, admin-only disabled, new purchases enabled and live commerce ready. Keep the existing managed execution and validated pricing gates. Read `GET /api/creem/balance` using the same account header.
- Configure `POST /api/creem/webhook` for `credits.granted` and `subscription.paid` before public sale. Without the optional webhook secret, delivery is disabled. The gateway verifies the raw body via `creem-signature`. Subscription metadata selects the tier. Grants are deduplicated by transaction and wallet. No webhook increments balances.
- The background reconciler polls admitted jobs even after a browser closes. A terminal failure reverses its original transaction. Inspect `creemSpends` for stale `debit_pending`, `debit_unknown` or `reverse_pending` records. Resolve uncertain outcomes against the original reference and idempotency key in Creem before taking action. Never re-submit a model or mint compensating credits. Only a confirmed reversal is a refund.
