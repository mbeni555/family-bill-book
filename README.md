# Family Bill Book

A lightweight, mobile-first Progressive Web App (PWA) for tracking monthly family bills, recurring setup templates, and pay dates—backed directly by your private Google Sheets.

Built with zero runtime dependencies and no backend server so it can be hosted for free on **GitHub Pages** while all financial data stays in your private Google Drive.

---

## Features

- **Monthly Bill Tracking (`Home`)**: View Expected, Paid, and Remaining totals with progress bar, overdue/due-soon badges, quick "Mark paid in full", one-time bills, and swipe navigation between months.
- **Master Bill List (`Bills`)**: Manage recurring monthly and AutoPay bills (`Setup` tab) with live search and category grouping.
- **Roll-Forward Automation**: Create next month's tab—or next year's entire Bill Book spreadsheet—directly from the app.
- **Pay Calendar (`Income`)**: View upcoming paydays read dynamically from your sheet's `Income` tab.
- **Annual & Year-over-Year View (`Year`)**: Compare spending across years, inspect paid-by-bill grids, and browse older legacy bill books in read-only archive mode.
- **Safety Built In**: Automatically warns if a bill note looks like it contains a username/password and masks it from display so you can move credentials to a password manager.

---

## Security & Privacy Model

Because this repository is **public** and hosted on **GitHub Pages**, it is designed so that **no financial data, personal emails, names, or secrets live in the repository**:

| Layer | Protection |
| --- | --- |
| **Google Drive Permissions (Primary Lock)** | Every spreadsheet (current + historical archives) is set to **Restricted**—shared only with your family's Google accounts. Without Drive access, Google's API returns `403`. |
| **Google Cloud OAuth Testing Mode (Server-Side Lock)** | Keeping the OAuth consent screen in **Testing** mode with only your family accounts listed as **Test Users** prevents anyone else from obtaining an OAuth token. |
| **Hashed Email Check (UI Defense-in-Depth)** | `config.js` stores only optional **SHA-256 hashes** of allowed email addresses (never plaintext emails). |
| **Flexible Book Configuration** | `firstBookId` and `archiveBooks` can be set in `config.js` for zero-setup family sign-in (safe as long as all Drive files are **Restricted**), or left blank so each device connects via a one-time URL/`#book=<ID>` link and loads archives from the private hidden `App` tab. |
| **In-Memory OAuth Tokens** | Access tokens are stored strictly in JavaScript memory—never in `localStorage`, `sessionStorage`, or cookies. Signing out clears the saved email and spreadsheet ID from `localStorage`. |
| **Strict Browser Policies** | `index.html` enforces a strict Content Security Policy (`script-src 'self' https://accounts.google.com/gsi/client`), `Referrer-Policy: no-referrer`, and `rel="noopener noreferrer"` on external links. |
| **Sheets Formula Injection Guard** | All text written to Google Sheets is sanitized against leading formula characters (`=`, `+`, `-`, `@`), and hyperlink URLs are restricted to `http://` and `https://`. |
| **CI Supply-Chain Hardening** | GitHub Actions workflows run with `contents: read`, `persist-credentials: false`, SHA-pinned actions, Dependabot updates, and weekly Trivy vulnerability/secret scans. |

> **Important:** An OAuth Web Application **Client ID** (`config.js`) is public by design (it is sent to the browser during Google sign-in). **Never** commit an OAuth Client Secret, API key, service account JSON, or spreadsheet data.

---

## Public Repo Security Checklist

Before making the repository public (and periodically afterward), verify these settings outside the repo:

1. **Audit Google Drive sharing on ALL bill books** (current year *and* every older archive spreadsheet): confirm sharing is **Restricted** to only your family Google accounts—never *"Anyone with the link"*.
2. **Google Cloud Console → OAuth consent screen**: keep Publishing status on **Testing** and list only your family's Google accounts under **Test users**.
3. **Google Cloud Console → Credentials → OAuth 2.0 Client ID**:
   - Under **Authorized JavaScript origins**, allow only your exact GitHub Pages origin (e.g. `https://<username>.github.io`) and remove any unused origins.
   - Leave **Authorized redirect URIs** empty (Google Identity Services token model does not use redirect URIs).
4. **GitHub Repository Settings**:
   - Under **Pages**, enable **Enforce HTTPS**.
   - Enable **branch protection** on `main` (so unauthorized changes cannot be pushed to your live GitHub Pages site).
   - Enable **2FA** on both your GitHub and Google accounts.
5. **Move logins out of Sheet Notes**: If the app flags any bill with a login warning banner, move those credentials into a password manager (e.g. Apple Passwords, 1Password, Bitwarden).

---

## Setup Guide

### 1. Google Sheets Structure

Your active Bill Book spreadsheet uses these tabs:

- **`Setup`**: Header row containing `Bill` in column `B`, with columns:
  `B: Bill | C: Category | D: Due Day | E: Default Amt | F: Account | G: Website / URL | H: Active (Yes / AutoPay / No) | I: Notes`
- **Monthly tabs (`Jan 2026`, `Feb 2026`, …)**: Header on row 5, bills starting at row 6, followed by a `TOTALS` row in column `C`. Columns:
  `B: Due | C: Bill | D: Amount | E: Paid | F: Status | G: Notes | H: Link | J: Category (hidden)`
- **`Income`** *(optional)*: Row 5 section headers in `B5` and `G5` (e.g. `Alex (biweekly)` and `Jordan (1st & 16th)`—display names are read dynamically from the sheet). Columns `B:D` (earner 1) and `G:I` (earner 2) hold `Pay Date | Period | Expected`.
- **`App`** *(optional hidden tab)*: Stores all your years, read-only legacy archive sheets, and family share emails privately inside Google Drive:

  | Year | Spreadsheet ID | Title | ReadOnly |
  | --- | --- | --- | --- |
  | 2025 | `<archive-sheet-id>` | 2025 Bill Book | Yes |
  | 2026 | `<current-sheet-id>` | 2026 Bill Book | |
  | Share | `partner@example.com` | | |

  *(Legacy read-only archive books from older layouts use `A: Due Date | B: Bill | C: Amount | D: Paid | E: Site`.)*

### 2. Google Cloud OAuth Setup

1. Create a Google Cloud project and enable the **Google Sheets API** and **Google Drive API**.
2. Configure the **OAuth consent screen**:
   - User Type: **External**
   - Publishing status: **Testing**
   - Scopes: `openid`, `email`, `https://www.googleapis.com/auth/spreadsheets`, `https://www.googleapis.com/auth/drive.file`
   - Test users: add only your family's Google accounts.
3. Create an **OAuth 2.0 Client ID** of type **Web application** and add your GitHub Pages origin (e.g. `https://<username>.github.io`) under **Authorized JavaScript origins**.

### 3. Configure `config.js`

Update [config.js](config.js):

- Set `clientId` to your OAuth Web Client ID.
- Optionally set `allowedEmailHashes` to the SHA-256 hex hashes of your family's lowercased email addresses:

  ```bash
  printf '%s' 'you@gmail.com' | shasum -a 256
  ```

- Set `firstBookId` (and optional `archiveBooks`) for zero-setup sign-in—making sure every referenced Google Sheet is set to **Restricted** in Google Drive—or leave both blank to connect each device once via URL / `#book=<ID>` and store archives in the hidden `App` tab.

### 4. Deploy to GitHub Pages

1. Push the repository to GitHub.
2. Go to **Settings → Pages**, deploy from the `main` branch (`/` root), and enable **Enforce HTTPS**.

### 5. Connect Phones & Add to Home Screen

1. Open your GitHub Pages URL and tap **Sign in with Google**.
2. *(Only if `firstBookId` is left blank in `config.js`)*: Paste your current year's Google Sheet URL once, then use **Account → Copy device setup link** to connect additional family devices in one tap.
3. On iPhone Safari, tap **Share → Add to Home Screen** for a full-screen app experience.

---

## Optional Google Sheets Apps Script

If you also want a **"Bill Book → Create New Month"** menu directly inside Google Sheets, copy [scripts/Code.gs](scripts/Code.gs) into **Extensions → Apps Script**, save, and reload the spreadsheet.

---

## Local Development & Testing

Requires Node.js 20+ (tested on Node 24 in CI). Zero npm dependencies to install.

```bash
# Syntax check all client modules
npm run check

# Run unit tests
npm test

# Serve locally (add http://localhost:8000 to Authorized JS Origins if testing Google sign-in locally)
python3 -m http.server 8000
```

### Project Structure

```text
├── index.html          # App shell, PWA meta tags, strict CSP & referrer policy
├── styles.css          # Mobile-first + dark mode + tablet/desktop responsive styles
├── config.js           # Public OAuth client ID and hashed email allowlist (no secrets/PII)
├── auth.js             # Google Identity Services (GIS) token auth & SHA-256 allowlist
├── sheets.js           # Thin wrapper for Google Sheets & Drive REST APIs
├── model.js            # Pure parsing, totals, roll-forward, and validation logic
├── book.js             # Workbook load/save, month/year creation, private App tab index
├── app.js              # Screens, dialogs, navigation, and first-run sheet connection
├── manifest.json       # PWA manifest
├── icon.svg / apple-touch-icon.png
├── scripts/Code.gs     # Optional Google Sheets Apps Script companion
└── tests/model.test.js # Node built-in test suite
```
