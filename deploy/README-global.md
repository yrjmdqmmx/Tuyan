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
