# Existing OpenClaw Telegram ingress

This repository does not install, configure, reload, or otherwise change OpenClaw.
It does not create a Telegram bot, call `getUpdates`, register a webhook, or run a
second polling consumer. Those actions remain outside the release and require a
separate operator decision.

## Supported site boundary

For OpenClaw `v2026.10.3`, this repository supplies the linkable plugin package
at `automation/`. Its `message_received` hook records attachment evidence and
its `before_dispatch` hook returns the adapter reply through OpenClaw's existing
reply path. It maps only documented fields: `channel`, `isGroup`, `senderId`,
`messageId` and `content`. Telegram's direct-chat message ID is used as the
stable provider identity because this hook version does not expose
`providerUpdate`.

The plugin has no channel ownership: it does not create a bot, call Telegram,
receive a token, poll, register a webhook, or download media. The adapter still
verifies the numeric owner allowlist, rejects media without fetching it, invokes
the sole Publisher, and returns its permalink text. It never invokes an
editorial model.

Use the [production cutover packet](../../docs/telegram-production-cutover.md)
for the exact staging and production environment files. The target Gateway must
still prove the actual event and reply path during the live acceptance before
Telegram is called integrated.

## Safety constraints

- Do not enable `automation/cli.ts telegram` or
  `WAAGD_ENABLE_LEGACY_TELEGRAM_POLLER` for `@waagd_bot`.
- Do not install the retired project poller plugin, create another bot, or add a
  webhook/polling owner.
- Keep `WAAGD_TELEGRAM_ALLOWED_IDS` as numeric owner IDs in private runtime
  configuration; never authorize by username or message text.
- Set `WAAGD_TELEGRAM_INGRESS_ENVIRONMENT` to `staging` or `production` and use
  only its exact paired origin. The plugin fails closed for any other host,
  scheme, path, credentials, query, fragment, or environment mismatch.
- Give staging and production distinct private environment files, write tokens,
  Access credentials (if used), and `WAAGD_STATE_DIR` values. Never place a
  production write token in the staging Gateway service environment.
- Direct file attachments receive `UNSUPPORTED MEDIA`; R2, file downloads and media
  storage are not planned in this release.
- The fixed `/waagd_restart` operation is disabled unless
  `WAAGD_TELEGRAM_RESTART_ENABLED=true`. When enabled, it invokes only the
  operator-installed `~/.local/libexec/waagd-restart-scheduler` executable with
  zero arguments; no runtime path or target override exists. Local code does not
  install this executable or prove the target Gateway's identity. Exit status 0
  reports only that the operation completed, not scheduler health. Its provisional
  60-second process timeout allows three sequential 15-second subprocess budgets plus
  startup/cleanup per the contract; it is not a measured host guarantee, and integration
  must verify the host operation remains within that bound. Timeout and
  other execution errors are unknown outcomes; the command is not automatically
  retried. Before invocation, code checks every path component for symlinks,
  ownership by root or the service UID, and group/other write permission; the leaf
  must be a regular executable file. Trusted operator/root/service-UID principals
  must not mutate paths between check and invocation. This mitigates but does not
  eliminate the pathname check/use race; malicious same-UID/root software is outside
  this trust model. In-memory duplicate suppression lasts five minutes only: delayed
  redelivery after expiry or process restart can repeat the operation; this is not
  exactly-once. Restart does not unpause or replay uncertain deliveries.
- Keep the Publisher state directory and Worker/Discovery secrets outside Git,
  messages, logs, and model context.

## Operator acceptance, not performed here

After explicit environment authorization, send one owner URL through the existing
ingress and verify a permalink reply, redeliver the same event, then confirm an
unauthorized sender and a binary attachment create no post. Keep auto paused while
performing the Telegram check; Telegram owner URLs intentionally remain independent
of that Discovery control. This package does not deploy the Website, Worker, or D1.
