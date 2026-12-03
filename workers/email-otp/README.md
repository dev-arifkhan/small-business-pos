# Email OTP service (Cloudflare Workers + D1 + Resend)

This service keeps the Resend API key off the Electron client. The desktop app must call this HTTPS service; never embed the Resend key in the POS installer or renderer.

## Required manual setup

1. Create a Resend account and verify a domain you control. Configure the DNS records Resend asks for.
2. In Cloudflare, create a Worker named `small-business-pos-email-otp`.
3. Create a D1 database named `small-business-pos-otp`.
4. Run `schema.sql` against that D1 database.
5. Copy `wrangler.toml.example` to `wrangler.toml`, then replace `database_id` with the actual D1 ID.
6. Set Worker secrets/variables:
   - Secret `RESEND_API_KEY`: your Resend API key
   - Variable `FROM_EMAIL`: a sender address on your verified domain, e.g. `Small Business POS <verify@yourdomain.com>`\n   - Secret `RATE_LIMIT_SECRET`: a long random secret used to hash network identifiers for daily throttling\n   - Secret `OTP_HASH_SECRET`: a separate long random secret used to HMAC OTPs before storing them
7. Deploy the Worker from this folder with Wrangler (`npx wrangler deploy`).
8. Copy the deployed Worker HTTPS URL for the POS configuration.

## API

- `POST /otp/send`: JSON `{ "email": "user@example.com", "purpose": "signup" }`
- `POST /otp/verify`: JSON `{ "email": "user@example.com", "purpose": "signup", "code": "123456" }`

Supported purposes: `signup`, `link`, `password_reset`. Codes expire after 5 minutes, are single-use, and are limited to five verification attempts. A resend is blocked for 60 seconds per email and purpose.

## Free-tier note

Cloudflare and Resend free allowances can change. Check both providers' current limits before production use. This project targets low-volume use (about 30 emails/day), but delivery is not guaranteed and provider anti-abuse limits still apply.
