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
- One-off/manual: `npm run checkin`
- Debugging: set `BC_CHECKIN_HEADLESS=false` and optionally `BC_CHECKIN_SLOWMO=50` to slow actions.
- Outputs: logs and screenshots are written to `logs/` next to the script (`checkin-*.log`, `checkin-success-*.png`, `checkin-error-*.png`).

## Schedule (cron example)
```
0 8 * * * cd /path/to/basecamp-checkin && /usr/bin/node basecamp-checkin.js >> "$HOME/.local/state/basecamp-checkin.log" 2>&1
```
- Make sure the log directory exists first: `mkdir -p "$HOME/.local/state"`.
- Keep `.env` in the project directory and protect it (`chmod 600 .env`).
