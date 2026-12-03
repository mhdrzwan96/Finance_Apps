# My Finance

A simple, private app for tracking **daily expenses** and **monthly commitments** (rent, loans, bills, subscriptions).

- **Overview**: how much is left this month, a "Heads up" list of overdue or due-soon bills and categories near or over budget, spending per day, and a breakdown by category.
- **Expenses**: add an expense in a few seconds (amount, date, category, note). Tap an entry to edit or delete it. After each entry it tells you how much budget is left in that category.
- **Commitments**: set up each monthly payment once with its due day, then tick it off every month when you pay it.
  - **Fixed** bills (rent, loans, subscriptions) can have an end month, and a new amount only applies from the month you change it.
  - **Bills that change every month** (electricity, water, credit card) ask for the real amount when you tick them off. Until then they show an estimate based on your last three payments.
- **Budgets**: set a monthly spending limit for any category. Progress bars warn you at 80% and when you go over. Limits count both daily expenses and commitments.
- **Trends**: compare months over 6 or 12 months: commitments plus daily spending against income, average and highest month, a category-by-category comparison with last month, and a month-by-month table.
- **Reminders**:
  - In the app: bills due within your chosen number of days (default 3) are flagged.
  - Phone notifications: turn them on in Settings to get a notification about due bills when you open the app.
  - Calendar: **Add reminders to my calendar** downloads a calendar file with every bill repeating monthly, with an alert the chosen number of days before and on the due day. This is the way to get reminders even when the app is closed.
- **Settings** (⚙ at the top): monthly income (with a per-month override), reminder days, currency symbol (default `RM`), your own categories, JSON backup/restore and CSV export for each month.

Your data stays in your browser's local storage on your device. Nothing is sent anywhere. Use **Download backup** in Settings now and then, and use it to move your data to another device.

## Run it

It's plain HTML, CSS and JavaScript, with no build step.

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

### Use it on your phone

Host the folder on any static host, such as **GitHub Pages** (repo → Settings → Pages → deploy from this branch). Open the URL on your phone and choose **Add to Home Screen**. It installs like an app and works offline.

## Files

| File | Purpose |
|---|---|
| `index.html` | Layout and screens |
| `styles.css` | Styling (light and dark mode follow your device) |
| `app.js` | All app logic and storage |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | Offline support and install as an app |
