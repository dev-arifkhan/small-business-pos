# Small Business POS

Offline Windows desktop point-of-sale for cafes, shops and grocery stores.
Electron + HTML/CSS/JS + Node.js + SQLite (better-sqlite3). No cloud account, no internet needed.

## Get the .exe (Windows)
1. Install **Node.js 22 or newer** (https://nodejs.org).
2. Double-click **`build.bat`** (or run `npm install` then `npm run dist`).
3. The installer appears in `dist\Small Business POS Setup 1.0.0.exe`. Run it to install.

Run without installing: `run-dev.bat` (or `npm start`). Developer mode with DevTools: `npm run dev`.
Tests (database, pricing, sales, auth, backup): `npm test`.
Optional: put `build\icon.ico` (256x256) in the project to brand the installer.

## First run
A wizard collects store name, owner, address, phone, email/GSTIN (optional), logo, currency, invoice prefix/footer, tax,
then creates the Owner account (no default password exists). Everything is editable later in Settings.

## Email login and recovery

New installations can create the owner account with a verified email address as the login ID. Existing installations keep their current local owner account and use **Link email to my existing account** on the sign-in screen to migrate without deleting POS data. Password recovery supports email OTP after linking, while the existing offline one-time recovery code remains available.

The email OTP sender is a separate Cloudflare Worker under `workers/email-otp`. The Resend API key is stored only as a Cloudflare Worker secret and is never bundled in the Electron app. Follow `workers/email-otp/README.md` to configure the Resend sender, Cloudflare D1 database and Worker. This build is preconfigured to use `https://small-business-pos-email-otp.arifkhan-pos.workers.dev`; users do not need to enter the service URL in the app. The Worker uses 6-digit OTPs, 5-minute expiry, single-use verification, five attempts, a 60-second resend cooldown and a daily network-level sending limit.

The app itself remains local-first: user accounts, passwords, products and sales stay in the local SQLite database. Email verification and email password reset require an internet connection. Keep the offline recovery code in a safe place as a fallback.

## Roles
* **Owner** – everything: products, prices, offers, inventory, users, reports, settings, backups, voiding sales.
* **Cashier** – billing, product search, completing sales, viewing/reprinting *their own sales from today*.
Roles are enforced in the main process; the UI cannot grant itself access.

## Keyboard
F2 search / New sale · ↑↓ choose · Enter add (barcode typed or scanned as keyboard input works) · F8 cancel sale · F9 charge · Alt+1-4 payment method · Alt+1-9 navigation · Esc closes dialogs.

## Pricing rules
* Money is stored as integer paise; percentages as basis points - no floating-point drift.
* One discount per line: manual item discount if entered, otherwise the best matching product offer.
* Bill-level: manual bill discount if entered, otherwise the best bill offer (optional minimum bill).
* Default: discounts **do not stack** - the larger of (item discounts) vs (bill discount) wins and the cashier is told. Owner can enable stacking.
* Offer types: % off, fixed amount off (per unit for product offers), Buy X Get Y free; date window; enable/disable.
* Tax: inclusive or extra, one store-wide rate. Quantities are whole numbers (no weights/decimals in this version).
* The server recalculates every bill; the UI only sends product ids, quantities and typed discounts.

## Data & backups
* Database: `%APPDATA%\Small Business POS\data\pos.db` · logs: `...\logs\app.log` · default backups: `...\backups`
* Settings → Backup & Restore: back up now, back up to another folder, choose a backup folder, daily automatic backup (keeps N), restore from list or file.
* Backups use SQLite's online-backup API, are integrity-checked, named with a timestamp and **never overwrite** older files. Only `pos-auto-*` files are pruned.
* Restore verifies the file, takes a `pos-pre-restore-*` safety copy, swaps the database and signs everyone out. A failed restore leaves your data unchanged.
* Manual way: close the app, copy `pos.db` somewhere safe. To restore, replace `pos.db` (delete `pos.db-wal`/`-shm` beside it).

## Security notes
Passwords: scrypt (N=32768) with per-user salt, timing-safe compare; 5 failed logins lock the account 5 minutes.
Electron: contextIsolation, sandbox, no nodeIntegration, one whitelisted RPC bridge, sender check, strict CSP, navigation/new-window/permissions denied,
print window has no network. All SQL is parameterised. Completed sales are protected by database triggers (no edit/delete; owner can only *void*, which restores stock and is audit-logged). CSV export neutralises spreadsheet formulas.

## Project structure
```
package.json  build.bat  run-dev.bat
scripts/test.js
tests/services.test.js
src/shared/money.js                 money/percent helpers (main + UI)
src/main/main.js  preload.js        secure Electron entry, crash logging, auto-backup timer
src/main/ipc.js                     RPC registry + role checks + dialogs
src/main/print.js  receipt.js       printing (thermal 58/80 mm, A4), PDF export, receipt HTML
src/main/services/                  db, settings, auth, products, offers, pricing, sales, inventory, reports, backup, csv, audit
src/renderer/index.html styles.css
src/renderer/js/                    util.js app.js views/{setup,login,dashboard,billing,products,inventory,offers,sales,settings}.js
```

## Database schema (SQLite, `PRAGMA user_version` migrations)
settings(key,value) · users(id,username,display_name,password_hash,role,active,failed_attempts,locked_until,created_at)
products(id,name,code UNIQUE,category,price,cost,stock,low_stock,active,...) · stock_movements(product_id,change,balance,reason,ref,user_name,created_at)
offers(id,name,type,target,product_id,value,buy_qty,get_qty,min_bill,start_date,end_date,active)
sales(id,invoice_no UNIQUE,client_token UNIQUE,created_at,user_id,cashier_name,subtotal,line_discount,bill_discount,discount_total,tax_total,tax_*,total,payment_method,amount_received,change_due,status,void_*)
sale_items(sale_id,product_id,name,code,qty,unit_price,gross,discount,discount_label,net,cost) · audit_log(at,user_name,action,detail)
Double-click protection: each cart has a unique `client_token`; a repeat submit returns the already-saved sale. Sales + stock updates run in one IMMEDIATE transaction.

## Known limits (v1)
Barcode scanners work only as keyboard input (no dedicated integration). Whole-number quantities. Single store-wide tax rate. Backups are not encrypted.


## GitHub: publish and maintain this project

This repository includes a GitHub Actions workflow at `.github/workflows/windows-build.yml`.
Whenever you push to `main` or `master`, GitHub automatically:
1. Installs the project dependencies on a Windows runner.
2. Runs `npm test`.
3. Builds the Windows installer with `npm run dist`.
4. Uploads the installer as a downloadable workflow artifact (kept for 30 days).

### First upload to a new GitHub repository

1. Create a **new empty repository** on GitHub. Do not add a README, license, or `.gitignore` there (this project already has them).
2. Extract this project ZIP.
3. Open Command Prompt in the extracted `pos` folder.
4. Run these commands, replacing the URL with your repository URL:

```bat
git init
git add .
git commit -m "Initial commit: Small Business POS"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/YOUR-REPOSITORY.git
git push -u origin main
```

5. On GitHub, open the repository's **Actions** tab. The Windows build will start automatically. The first run may take several minutes.

### Push future updates

After editing the app, either double-click `push-update.bat` and enter a short update message, or run:

```bat
git add .
git commit -m "Describe your update"
git push
```

The `push-update.bat` helper commits and pushes your changes. GitHub Actions then tests and builds the installer automatically. If a test or build fails, open **Actions** in GitHub to inspect the logs.

### Download a newly built installer

1. Open your GitHub repository and select **Actions**.
2. Open the latest successful **Windows build** run.
3. Find **Artifacts** at the bottom and download `Small-Business-POS-Windows-Installer`.
4. Extract the downloaded artifact ZIP to get the Windows installer.

The workflow builds an installer artifact for each push; it does not automatically publish a GitHub Release. To create a versioned release later, create and push a tag such as `v1.0.1`.
