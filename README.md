# Basecamp Check-in Automation

Puppeteer script to post your daily Basecamp check-in answer (no API endpoint exists for posting answers, so browser automation is required).

## Setup
- Requirements: Node.js 18+ and Chrome dependencies for Puppeteer.
- Install dependencies: `npm install`
- Copy `.env.example` to `.env` and fill the required values:
  - `BC_LOGIN_EMAIL`, `BC_LOGIN_PASSWORD`
  - `BC_CHECKIN_URL` (full URL to the question)
  - `BC_CHECKIN_ANSWER`
  - Optional: `BC_CHECKIN_HEADLESS`, `BC_CHECKIN_SLOWMO`, `BC_CHECKIN_USER_AGENT`

## Run
- One-off/manual: `npm run checkin` (or `pnpm run checkin`)
- Debugging: set `BC_CHECKIN_HEADLESS=false` and optionally `BC_CHECKIN_SLOWMO=50` to slow actions.
- Outputs: logs and screenshots are written to `logs/` next to the script (`checkin-*.log`, `checkin-success-*.png`, `checkin-error-*.png`).

## Google Calendar OOO gate
- The check-in script will auto-skip when an OOO event is found on your primary Google Calendar for today. Keywords matched (case-insensitive): `OOO`, `Out of Office`, `Cuti`, `Off`, `Away`.
- The check-in script also skips on public holidays by checking the Indonesia holiday calendar. Override with `BC_HOLIDAY_CALENDAR_IDS` (comma-separated). Set it to an empty string to disable holiday checks.
- Run the checker directly with `npm run calendar:ooo` (or `pnpm run calendar:ooo`) to verify status.

### Obtaining Google API credentials (local OAuth)
1) Go to [Google Cloud Console](https://console.cloud.google.com/) → create/select a project.
2) APIs & Services → Credentials → Create Credentials → OAuth client ID. Choose "Desktop app".
3) Download the JSON; save it as `credentials.json` in the project root (same folder as `package.json`).
4) First run of `npm run calendar:ooo` will prompt for the auth code; it will write `token.json` next to `credentials.json`.

## Schedule (cron example)
```
15 8 * * 1-5 cd /path/to/basecamp-checkin && /usr/bin/node basecamp-checkin.js >> "$HOME/.local/state/basecamp-checkin.log" 2>&1
```
- Make sure the log directory exists first: `mkdir -p "$HOME/.local/state"`.
- Keep `.env` in the project directory and protect it (`chmod 600 .env`).
