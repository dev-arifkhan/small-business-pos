# Email OTP service (Cloudflare Workers + D1 + Resend)

This service keeps the Resend API key off the Electron client. The desktop app must call this HTTPS service; never embed the Resend key in the POS installer or renderer.

## Required manual setup

1. Create a Resend account and verify a domain you control. Configure the DNS records Resend asks for.
2. In Cloudflare, create a Worker named `small-business-pos-email-otp`.
3. From the `workers/email-otp` folder, run `npx wrangler login`.
4. Create the D1 database with `npx wrangler d1 create small-business-pos-otp`; copy the returned database ID.
5. Copy `wrangler.toml.example` to `wrangler.toml`, then replace `database_id` with the actual D1 ID.
6. Run `npx wrangler d1 execute small-business-pos-otp --remote --file=./schema.sql` to create the OTP and rate-limit tables.
7. Set Worker secrets/variables:
   - Secret `RESEND_API_KEY`: your Resend API key
   - Variable `FROM_EMAIL`: a sender address on your verified domain, e.g. `Small Business POS <verify@yourdomain.com>`
   - Secret `RATE_LIMIT_SECRET`: a long random secret used to hash network identifiers for daily throttling
   - Secret `OTP_HASH_SECRET`: a separate long random secret used to HMAC OTPs before storing them
8. Set each secret when prompted: `npx wrangler secret put RESEND_API_KEY`, `npx wrangler secret put RATE_LIMIT_SECRET`, `npx wrangler secret put OTP_HASH_SECRET`, and `npx wrangler secret put FROM_EMAIL`.
9. Deploy the Worker with `npx wrangler deploy`.
10. Copy the deployed Worker HTTPS URL for the POS configuration.

## API

- `POST /otp/send`: JSON `{ "email": "user@example.com", "purpose": "signup" }`
- `POST /otp/verify`: JSON `{ "email": "user@example.com", "purpose": "signup", "code": "123456" }`

Supported purposes: `signup`, `link`, `password_reset`. Codes expire after 5 minutes, are single-use, and are limited to five verification attempts. A resend is blocked for 60 seconds per email and purpose.

## Free-tier note

Cloudflare and Resend free allowances can change. Check both providers' current limits before production use. This project targets low-volume use (about 30 emails/day), but delivery is not guaranteed and provider anti-abuse limits still apply.
