# Security Policy

## Supported versions

Security fixes target the `main` branch.

## Reporting a vulnerability

Please do not open public issues for vulnerabilities, leaked credentials, WhatsApp session material, or deployment secrets.

Report privately through GitHub Security Advisories when available, or contact the maintainers of `PierreVannier/deezer-qobuz-bot`.

Include:

- A clear description of the issue.
- Reproduction steps or affected configuration.
- Any logs with secrets removed.
- Whether credentials, WhatsApp auth state, or user data may be exposed.

## Secrets and local state

Never commit:

- `.env` or `.env.*` files, except `.env.example`.
- `auth_baileys/`
- `.wwebjs_auth/`
- `.wwebjs_cache/`
- `.claude/`
- `auth_creds_base64.txt`
- `chat_settings.json`

If any of these are leaked, rotate the relevant credentials and unlink the WhatsApp device.
