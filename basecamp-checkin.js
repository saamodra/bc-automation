import fs from "fs";
import { promises as fsPromises } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import puppeteer from "puppeteer-core";
import { checkTodayOOO } from "./google-calendar-ooo.js";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SIGNIN_URL = "https://launchpad.37signals.com/signin";
const LOG_DIR = path.join(__dirname, "logs");
const USER_DATA_DIR = path.join(LOG_DIR, "chrome-profile");
const CHROME_HOME = path.join(LOG_DIR, "chrome-home");
const CHROME_TMP = path.join(LOG_DIR, "chrome-tmp");
const TIMESTAMP = new Date()
  .toISOString()
  .replace(/[:.]/g, "-")
  .replace("T", "_")
  .split("Z")[0];
const LOG_FILE = path.join(LOG_DIR, `checkin-${TIMESTAMP}.log`);
const SUCCESS_SCREENSHOT = path.join(
  LOG_DIR,
  `checkin-success-${TIMESTAMP}.png`,
);
const ERROR_SCREENSHOT = path.join(
  LOG_DIR,
  `checkin-error-${TIMESTAMP}.png`,
);

const config = {
  email: process.env.BC_LOGIN_EMAIL,
  password: process.env.BC_LOGIN_PASSWORD,
  checkinUrl: process.env.BC_CHECKIN_URL,
  answer: process.env.BC_CHECKIN_ANSWER,
  headless: parseBoolean(process.env.BC_CHECKIN_HEADLESS, true),
  slowMo: Number.parseInt(process.env.BC_CHECKIN_SLOWMO ?? "0", 10),
  chromePath: process.env.BC_CHROME_PATH || "/usr/bin/chromium",
  waitUntil: process.env.BC_CHECKIN_WAIT_UNTIL || "domcontentloaded",
  blockMedia: parseBoolean(process.env.BC_CHECKIN_BLOCK_MEDIA, true),
  singleProcess: parseBoolean(process.env.BC_CHROME_SINGLE_PROCESS, false),
  jsMemory: Number.parseInt(process.env.BC_CHROME_JS_MEM ?? "128", 10),
  extraArgs: process.env.BC_CHROME_ARGS
    ? process.env.BC_CHROME_ARGS.split(",").map((arg) => arg.trim()).filter(Boolean)
    : [],
  userAgent:
    process.env.BC_CHECKIN_USER_AGENT ||
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
};

let logStream;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function setInputValue(page, selector, value) {
  const success = await page.evaluate((sel, val) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    if (el instanceof HTMLElement) {
      el.focus();
    }
    if ("value" in el) {
      el.value = "";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.value = val;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }
    return false;
  }, selector, value);

  if (!success) {
    throw new Error(`Unable to set value for selector: ${selector}`);
  }
}

function parseBoolean(value, defaultValue) {
  if (value === undefined || value === null) return defaultValue;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

async function ensureLogDir() {
  await fsPromises.mkdir(LOG_DIR, { recursive: true });
  await fsPromises.mkdir(USER_DATA_DIR, { recursive: true });
  await fsPromises.mkdir(CHROME_HOME, { recursive: true });
  await fsPromises.mkdir(CHROME_TMP, { recursive: true });
}

async function resetUserDataDir() {
  await fsPromises.rm(USER_DATA_DIR, { recursive: true, force: true });
  await fsPromises.mkdir(USER_DATA_DIR, { recursive: true });
}

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(line);
  if (logStream) {
    logStream.write(`${line}\n`);
  }
}

function validateConfig() {
  const required = {
    BC_LOGIN_EMAIL: config.email,
    BC_LOGIN_PASSWORD: config.password,
    BC_CHECKIN_URL: config.checkinUrl,
    BC_CHECKIN_ANSWER: config.answer,
  };

  const missing = Object.entries(required)
    .filter(([, value]) => !value)
    .map(([key]) => key);

  if (missing.length > 0) {
    throw new Error(`Missing required env vars: ${missing.join(", ")}`);
  }
}

function buildChromeArgs() {
  const args = [
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--disable-blink-features=AutomationControlled",
    "--disable-crash-reporter",
    "--disable-crashpad",
    "--disable-breakpad",
    "--disable-dev-shm-usage",
    "--disable-gpu",
    "--disable-software-rasterizer",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-sync",
    "--disable-translate",
    "--disable-default-apps",
    "--metrics-recording-only",
    "--no-first-run",
    "--no-zygote",
  ];

  if (!Number.isNaN(config.jsMemory) && config.jsMemory > 0) {
    args.push(`--js-flags=--max-old-space-size=${config.jsMemory}`);
  }
  if (config.singleProcess) {
    args.push("--single-process");
  }
  if (config.extraArgs.length > 0) {
    args.push(...config.extraArgs);
  }
  return args;
}

async function launchBrowser() {
  log("Launching browser...");
  try {
    const browser = await puppeteer.launch({
      headless: config.headless ? "new" : false,
      slowMo: Number.isNaN(config.slowMo) ? 0 : config.slowMo,
      executablePath: config.chromePath,
      args: buildChromeArgs(),
      defaultViewport: { width: 1280, height: 720 },
      userDataDir: USER_DATA_DIR,
      env: {
        ...process.env,
        HOME: CHROME_HOME,
        TMPDIR: CHROME_TMP,
      },
    });
    return browser;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log(`Browser launch error: ${message}`);
    log(`Chrome path: ${config.chromePath}`);
    log(`Chrome args: ${buildChromeArgs().join(" ")}`);
    throw err;
  }
}

async function configureRequestBlocking(page) {
  if (!config.blockMedia) return;
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const type = request.resourceType();
    if (["image", "media", "font", "stylesheet"].includes(type)) {
      return request.abort();
    }
    return request.continue();
  });
}

async function clickFirstAvailable(page, selectors, label) {
  for (const selector of selectors) {
    const handle = await page.$(selector);
    if (!handle) continue;
    log(`Clicking ${label} with selector: ${selector}`);
    try {
      await handle.click();
    } catch {
      await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (el) (el instanceof HTMLElement ? el : null)?.click();
      }, selector);
    }
    await sleep(250);
    return true;
  }
  return false;
}

async function clickButtonByText(page, texts, label) {
  const buttons = await page.$$(
    "button, input[type='submit'], input[type='button']",
  );
  for (const button of buttons) {
    const text = await page.evaluate(
      (el) => (el.innerText || el.value || "").trim(),
      button,
    );
    if (!text) continue;
    if (texts.some((candidate) => text.toLowerCase().includes(candidate))) {
      log(`Clicking ${label} with text match: ${text}`);
      await button.click();
      await sleep(250);
      return true;
    }
  }
  return false;
}

async function waitForOne(page, selectors, label, timeout = 20000) {
  for (const selector of selectors) {
    try {
      await page.waitForSelector(selector, { timeout });
      log(`Found ${label} selector: ${selector}`);
      return selector;
    } catch {
      // try next selector
    }
  }
  throw new Error(`Could not find ${label} using known selectors.`);
}

async function login(page) {
  log("Navigating to Basecamp sign-in...");
  await page.goto(SIGNIN_URL);

  const emailSelector = await waitForOne(
    page,
    ["input[name='username']"],
    "email input",
    8000,
  );
  console.log(emailSelector, config.email);
  await setInputValue(page, emailSelector, config.email);
  await sleep(250);
  await clickFirstAvailable(
    page,
    ["button.action_button[type='button']", "button"],
    "username submit",
  );

  const passwordSelector = await waitForOne(
    page,
    ["input[name='password']"],
    "password input",
    8000,
  );
  await setInputValue(page, passwordSelector, config.password);
  await sleep(500);
  const clickedSubmit = await clickFirstAvailable(
    page,
    ["input[type='submit'][name='commit'][value='Log in']"],
    "login submit",
  );
  if (!clickedSubmit) {
    throw new Error("Unable to find login submit button.");
  }

  // Allow potential redirects or loading spinners to settle
  await page
    .waitForNavigation({ waitUntil: config.waitUntil, timeout: 60000 })
    .catch(() => {
      log("Login navigation did not trigger; continuing.");
    });
  log("Authentication flow completed.");
}

async function fillAnswer(page) {
  const selectors = [
    "textarea[name='answer[content]']",
    "textarea.answer-content",
    "trix-editor",
    ".trix-content",
    "textarea",
  ];

  for (const selector of selectors) {
    const handle = await page.$(selector);
    if (!handle) continue;

    const filled = await page.evaluate(
      (sel, text) => {
        const el = document.querySelector(sel);
        if (!el) return false;

        if (el.tagName === "TRIX-EDITOR" && el.editor?.loadHTML) {
          el.editor.loadHTML(text);
        } else if (el.isContentEditable) {
          el.innerHTML = text;
        } else {
          el.value = text;
        }

        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      },
      selector,
      config.answer,
    );

    if (filled) {
      log(`Answer filled using selector: ${selector}`);
      return;
    }
  }

  throw new Error("Unable to locate an input area for the answer.");
}

async function submitAnswer(page) {
  const primarySelector =
    "#new_answer_for_recording_9354469679 > div.expanded_content.app-mobile__hide > form > footer > input";
  const primary = await page.$(primarySelector);
  if (primary) {
    log("Clicking provided submit button selector.");
    try {
      await primary.click();
    } catch (err) {
      log(`Primary submit click failed: ${err.message}; falling back.`);
    }
  }

  const selectors = ["input[type='submit'][name='commit']"];
  const textMatches = ["Post my answer"];

  const clickedFromSelector = await clickFirstAvailable(
    page,
    selectors,
    "submit",
  );
  const clicked =
    clickedFromSelector ||
    (await clickButtonByText(page, textMatches, "submit"));

  if (!clicked) {
    throw new Error("Unable to find a submit button.");
  }

  await Promise.race([
    page.waitForNavigation({ waitUntil: config.waitUntil, timeout: 20000 }),
    sleep(3000),
  ]);
  log("Submission attempted; waiting for confirmation.");
}

async function expandAnswerArea(page) {
  const selector =
    "#new_answer_for_recording_9354469679 > div.collapsed_content.app-mobile__hide > button";
  const button = await page.$(selector);
  if (!button) {
    log("Expand button not present; continuing.");
    return;
  }
  log("Clicking expand button for answer area.");
  try {
    await button.click();
  } catch (err) {
    log(`Failed to click expand button: ${err.message}`);
  }
  await sleep(250);
}

async function captureScreenshot(page, filePath) {
  if (!page) return;
  try {
    await page.screenshot({ path: filePath, fullPage: true });
    log(`Screenshot saved to ${filePath}`);
  } catch (err) {
    log(`Failed to capture screenshot: ${err.message}`);
  }
}

async function run() {
  let browser;
  let page;
  try {
    validateConfig();
    await ensureLogDir();
    await resetUserDataDir();
    logStream = fs.createWriteStream(LOG_FILE, { flags: "a" });
    log(`Logging to ${LOG_FILE}`);
    const oooStatus = await checkTodayOOO();
    if (oooStatus.isOOO) {
      log(`Detected OOO event: ${oooStatus.reason}. Skipping Basecamp check-in.`);
      return;
    }
    log("No OOO event found; proceeding with Basecamp check-in.");

    browser = await launchBrowser();
    page = await browser.newPage();
    await configureRequestBlocking(page);
    await page.setUserAgent(config.userAgent);

    await login(page);

    log(`Opening check-in URL: ${config.checkinUrl}`);
    await page.goto(config.checkinUrl, {
      waitUntil: config.waitUntil,
      timeout: 60000,
    });

    await expandAnswerArea(page);
    await fillAnswer(page);
    await submitAnswer(page);

    await captureScreenshot(page, SUCCESS_SCREENSHOT);
    await browser.close();
    log("✓ Check-in completed successfully!");
    process.exit(0);
  } catch (err) {
    log(`Check-in failed: ${err.message}`);
    if (logStream) {
      logStream.write(`${err.stack}\n`);
    }
    await captureScreenshot(page, ERROR_SCREENSHOT);
    if (browser) {
      await browser.close();
    }
    process.exit(1);
  } finally {
    if (logStream) {
      logStream.end();
    }
  }
}

run();
