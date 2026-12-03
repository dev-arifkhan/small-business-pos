# Email OTP service (Cloudflare Workers + Google Apps Script + Gmail)

The Electron app calls this HTTPS Worker. The Worker forwards OTP send/verify requests to your Google Apps Script web app. Google Apps Script sends mail through your Gmail account and stores OTP state and rate limits in Script Properties. The Apps Script API key is stored only as a Cloudflare Worker secret; never bundle it in the POS app or commit it to GitHub.

## Required manual setup

1. Create and initialize the Google Apps Script project using the instructions in this guide. Run `initializeOtpService` once and keep the generated `API_KEY` private.
2. Deploy the Apps Script as a Web app:
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Copy the Web app URL ending in `/exec`.
3. Install Node.js on your computer if it is not already installed.
4. Open a terminal in this `workers/email-otp` folder.
5. Run `npm install -g wrangler` (or use `npx wrangler` in the commands below).
6. Run `npx wrangler login` and authorize your Cloudflare account.
7. Copy `wrangler.toml.example` to `wrangler.toml`.
8. Add the two secrets to the Worker:
   - `npx wrangler secret put GOOGLE_APPS_SCRIPT_URL` — paste the Apps Script Web app URL ending in `/exec`.
   - `npx wrangler secret put GOOGLE_APPS_SCRIPT_API_KEY` — paste the API key printed by `initializeOtpService`.
9. Deploy with `npx wrangler deploy`.
10. Copy the Worker HTTPS URL and enter it in the POS email OTP service URL setting during setup or existing-account email linking.

## API

- `POST /otp/send`: JSON `{ "email": "user@example.com", "purpose": "signup" }`
- `POST /otp/verify`: JSON `{ "email": "user@example.com", "purpose": "signup", "code": "123456" }`

Supported purposes: `signup`, `link`, `password_reset`. OTP expiry, single-use verification, attempt limits, resend cooldown and daily email limits are enforced by the Apps Script.

## Quotas and security

The Apps Script in this project is configured for up to 30 sends per day globally and 5 sends per email per day, subject to Google's actual MailApp daily recipient quota and any other usage on the Gmail account. Google can change quotas and may impose abuse protections. Do not treat this as a guaranteed delivery service or a high-volume production identity provider.

The Worker URL is public by design. Its Apps Script API key is kept server-side as a Worker secret. Keep the Apps Script project private and do not share the API key.
