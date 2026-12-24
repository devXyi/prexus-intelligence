# Account recovery and personal keys

The Go gateway owns accounts in public.users. Its bcrypt credentials are separate from Supabase Auth. The public portal is https://prexus.in/frontend/landing.html. Use #register or #forgot to open those forms directly.

## Email on the Go gateway

- In Resend, verify a sending domain and its DNS records. Create a send-only API key restricted to that domain. Set RESEND_API_KEY and NOTIFY_FROM in Render. Use a sender address on the verified domain.
- For application alerts set NOTIFY_EMAILS to one or more comma-separated operator inboxes. Alerts contain the reference. Authorized operators can read the record at GET /admin/applications/:ref. The application is saved even when email fails. Registration itself does not submit an application.
- Recovery mail uses the account email exclusively. Without sender configuration the request fails with 503 for every address. A 202 means the request was accepted for processing. It does not prove delivery. Check Resend events and [recovery] logs after testing with an account you control.
- Disable email link tracking for recovery messages. The fixed HTTPS portal URL carries the token in its fragment. Never paste a link into logs or tickets.
- Each new link supersedes the last. There is a one-minute account cooldown, an IP limit and a bounded in-process delivery pool. A restart can interrupt an accepted request. Retry after the cooldown. The link expires after 15 minutes. A successful reset consumes it and invalidates the account's existing JWTs. Other accounts retain their sessions.

## Personal Claude access

Set CLAUDE_KEY_ENCRYPTION_KEY once to 32 cryptographically random bytes encoded as 64 hex characters. Back it up in the operator's secret manager separately from database backups. Losing or replacing it makes all stored keys unreadable. Plan a controlled re-encryption or require reconnection before rotation. Never reuse JWT_SECRET.

The portal checks model access with Anthropic before a write. The gateway stores an AES-GCM ciphertext bound to the account ID. No API returns the key. DELETE /me/claude-key removes the saved credential from the active database. Backups may retain ciphertext. Revoke a compromised key at Anthropic as well. The signed-in /claude route requires a personal key, even when a legacy ANTHROPIC_API_KEY exists. No model is silently switched to a personal billing account.

The optional METEORIUM_VERIFY_AI=1 startup check queries hosted OpenRouter key status and Google model metadata only. It records HTTP status without request headers, user data, response bodies or prompts. It does not test generation or quota. Leave unset in offline deployments.

## Deployment and rollback

1. Deploy gateway and Pages together. The gateway database role needs schema creation and table ownership permissions. Startup adds users.session_version with default zero and prexus_private.account_secrets with row-level security. Keep that schema outside the Supabase Data API.
2. Check /ready, test a reset with an operator-owned mailbox, retry the link and check that the previous session fails. Verify the key settings for two different accounts. Use test fixtures in CI and keep credentials out of source.
3. For mail issues remove the sender configuration to suspend requests. For a UI regression restore the previous Pages assets and keep the new gateway session checks. If the gateway itself must roll back to a build without session checks, rotate JWT_SECRET during that rollback so old tokens cannot become valid again. Keep the added columns and private schema. Do not restore old passwords. Review legacy /claude routing before enabling it.
