# POS v2 upgrade notes

This update is intentionally additive. It keeps the existing Electron + SQLite architecture, local database, main-process permission checks, invoice flow, and Windows packaging setup.

## Included in this upgrade

- Responsive application shell for narrow windows and smaller screens.
- Billing workspace switches to a vertical layout on smaller displays so the cart and product picker remain usable.
- Consistent focus-visible treatment for keyboard navigation.
- Lightweight skeleton states while a screen is loading.
- Clear retry state when a screen fails to load instead of leaving a blank or partially rendered page.
- Navigation request sequencing prevents a slower previous screen from replacing the screen the user selected most recently.
- Active navigation item exposes its current-page state to assistive technology.
- Reduced-motion preference is respected.

## Existing capabilities retained

- Offline-first Electron desktop app with SQLite storage.
- Owner and cashier role enforcement in the Electron main process.
- Product CSV import preview and commit.
- Inventory adjustments and stock movement history.
- Discount offers, server-side pricing, billing, receipts, printing and PDF export.
- Sales history, owner reports, audit trail, backup and restore.
- Windows installer build through GitHub Actions.

## Verification

Run these commands from the project folder:

```bat
npm install --ignore-scripts
node node_modules\electron\install.js
npm test
npm run dist
```

Use `npm start` to launch the app without packaging. Use `npm run dist` (with a space) to build the Windows installer. Do not concatenate the command names.

## Next feature modules to plan

The current schema and user interface do not yet provide full customer accounts/credit ledger, supplier directory and purchase orders, expense tracking, multiple GST tax slabs/HSN-SAC configuration, or multi-branch stock. These need explicit database migrations, main-process services, permission rules, and tests before they can be enabled. They should not be simulated with UI-only screens or dummy totals.
