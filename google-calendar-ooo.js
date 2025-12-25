import fs from "fs";
import { promises as fsPromises } from "fs";
import path from "path";
import readline from "readline";
import { fileURLToPath } from "url";
import { google } from "googleapis";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SCOPES = ["https://www.googleapis.com/auth/calendar.readonly"];
const CREDENTIALS_PATH = path.join(__dirname, "credentials.json");
const TOKEN_PATH = path.join(__dirname, "token.json");
const KEYWORDS = ["ooo", "out of office", "cuti", "off", "away", "stay at"];
const DEFAULT_HOLIDAY_CALENDAR_IDS = [
  "en.indonesian#holiday@group.v.calendar.google.com",
];

async function loadCredentials() {
  const content = await fsPromises.readFile(CREDENTIALS_PATH, "utf8");
  return JSON.parse(content);
}

async function saveToken(token) {
  await fsPromises.writeFile(TOKEN_PATH, JSON.stringify(token, null, 2));
  console.log(`Token stored to ${TOKEN_PATH}`);
}

async function authorize() {
  const credentials = await loadCredentials();
  const { client_secret, client_id, redirect_uris } = credentials.installed;
  const oAuth2Client = new google.auth.OAuth2(
    client_id,
    client_secret,
    redirect_uris[0],
  );

  if (fs.existsSync(TOKEN_PATH)) {
    const token = await fsPromises.readFile(TOKEN_PATH, "utf8");
    oAuth2Client.setCredentials(JSON.parse(token));
    return oAuth2Client;
  }

  return getAccessToken(oAuth2Client);
}

function getAccessToken(oAuth2Client) {
  return new Promise((resolve, reject) => {
    const authUrl = oAuth2Client.generateAuthUrl({
      access_type: "offline",
      scope: SCOPES,
    });
    console.log("Authorize this app by visiting this url:", authUrl);

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    rl.question("Enter the code from that page here: ", async (code) => {
      rl.close();
      try {
        const { tokens } = await oAuth2Client.getToken(code);
        oAuth2Client.setCredentials(tokens);
        await saveToken(tokens);
        resolve(oAuth2Client);
      } catch (err) {
        reject(err);
      }
    });
  });
}

function getTodayWindow() {
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);

  const end = new Date(now);
  end.setHours(23, 59, 59, 999);

  return { timeMin: start.toISOString(), timeMax: end.toISOString() };
}

async function fetchTodaysEvents(auth, calendarId = "primary") {
  return fetchCalendarEvents(auth, calendarId);
}

async function fetchCalendarEvents(auth, calendarId) {
  const calendar = google.calendar({ version: "v3", auth });
  const { timeMin, timeMax } = getTodayWindow();

  const response = await calendar.events.list({
    calendarId,
    timeMin,
    timeMax,
    singleEvents: true,
    orderBy: "startTime",
  });

  return response.data.items ?? [];
}

function detectHoliday(events) {
  if (events.length === 0) return { isOOO: false, reason: null };
  const title = (events[0].summary || "").trim();
  return {
    isOOO: true,
    reason: title ? `Holiday: ${title}` : "Holiday",
  };
}

function getHolidayCalendarIds() {
  const raw = process.env.BC_HOLIDAY_CALENDAR_IDS;
  if (raw === undefined) return DEFAULT_HOLIDAY_CALENDAR_IDS;
  if (!raw.trim()) return [];
  return raw
    .split(",")
    .map((calendarId) => calendarId.trim())
    .filter(Boolean);
}

function detectOOO(events) {
  for (const event of events) {
    const title = (event.summary || "").trim();
    if (!title) continue;
    const lower = title.toLowerCase();
    const match = KEYWORDS.find((keyword) => lower.includes(keyword));
    if (match) {
      return { isOOO: true, reason: title };
    }
  }
  return { isOOO: false, reason: null };
}

async function run() {
  try {
    const result = await checkTodayOOO();
    logResult(result);
    return result;
  } catch (err) {
    console.error("Failed to determine OOO status:", err.message);
    process.exitCode = 1;
  }
}

function logResult(result) {
  if (result.isOOO) {
    console.log(`⛔ OOO: ${result.reason}`);
  } else {
    console.log("✅ Working");
  }
  console.log(JSON.stringify(result, null, 2));
}

export async function checkTodayOOO() {
  const auth = await authorize();
  console.log("Fetching today's events...");
  const events = await fetchTodaysEvents(auth);
  const oooStatus = detectOOO(events);
  if (oooStatus.isOOO) return oooStatus;

  const holidayCalendarIds = getHolidayCalendarIds();
  for (const calendarId of holidayCalendarIds) {
    const holidayEvents = await fetchCalendarEvents(auth, calendarId).catch(
      (err) => {
        console.warn(
          `Failed to fetch holiday calendar ${calendarId}: ${err.message}`,
        );
        return [];
      },
    );
    const holidayStatus = detectHoliday(holidayEvents);
    if (holidayStatus.isOOO) return holidayStatus;
  }

  return { isOOO: false, reason: null };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  run();
}
