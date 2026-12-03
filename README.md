# My Finance

A simple, private app for tracking **daily expenses** and **monthly commitments** (rent, loans, bills, subscriptions).

- **Overview**: how much is left this month, your spending per day, a breakdown by category, and which commitments are still unpaid.
- **Expenses**: add an expense in a few seconds (amount, date, category, note). Tap an entry to edit or delete it.
- **Commitments**: set up each recurring payment once with its due day, then tick it off every month when you pay it. Overdue and due-soon items are flagged. Loans can have an end month, and a new amount only applies from the month you change it.
- **Settings**: monthly income (with a per-month override), currency symbol (default `RM`), your own categories, JSON backup/restore and CSV export for each month.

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
