// The phone a story is filmed on: adapted from the nam QA kit (qa/browser.cjs).
// The browser a QA agent drives over CDP: the run's own headless Chrome, a separate window (context) per journey,
// filmed from start to close. Each persona has its own host (applicant.localhost:8041…) and carries its sign-in from
// one journey to the next in a state file, never through a shared profile.
// Sign-in goes through the staging page that shows the SMS code. Scripts require this file and run with node.
const { createRequire } = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = createRequire(path.join(__dirname, 'package.json'))('playwright-core');
const { startFilm, PROBE } = require('./film.cjs');

const BASE = process.env.QA_BASE_URL ?? 'http://localhost:8867/';
const API = process.env.QA_API ?? 'http://localhost:8891';
const CDP = process.env.QA_CDP ?? 'http://127.0.0.1:9351';
const SHOTS = process.env.QA_SHOTS ?? path.join(__dirname, 'runs', 'shots');

const newPhone = () => '067' + Math.floor(1000000 + Math.random() * 8999999);

async function connect() {
    // noDefaults: an everyday Chrome profile refuses the download and context settings Playwright applies by default.
    // Filmed journeys move at a pace a person can follow.
    return chromium.connectOverCDP(CDP, { noDefaults: true, slowMo: VIDEOS ? 350 : 0 });
}

const PHONE = { width: 390, height: 844 };
const APP_INIT = (api) => {
    try { localStorage.setItem('apex.api', api); } catch (e) {}
    try { delete window.PushManager; } catch (e) {}
    try { delete window.webkitSpeechRecognition; delete window.SpeechRecognition; } catch (e) {}
};
const PHONE_UA =
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36';

const VIDEOS = process.env.QA_VIDEOS;
const STATE = path.join(SHOTS, '..', 'signed-in.json');
const script = path.basename(process.argv[1] ?? 'journey', '.cjs');
const ROLE = process.env.QA_ROLE ?? 'Джастин, sales';
const PREFIX = process.env.QA_FILM_PREFIX ?? '';

/**
 * A new window for one journey, still signed in as this persona from the last one (sign-in codes are rate-limited
 * per phone); fresh: signed out; mobile: a phone screen with touch; slow: a throttled 3G network.
 * With QA_VIDEOS set, the journey is filmed: title names the case, say(text) captions what happens next, and
 * close(verdict) ends the film on the verdict, saves it as MP4 and says where.
 */
async function open(browser, opts = {}) {
    opts = { mobile: true, ...opts };
    const size = opts.mobile ? PHONE : { width: 1366, height: 900 };
    // An everyday Chrome (--cdp) can't open separate windows: there the journey is a plain tab, never filmed.
    let own = true;
    const ctx = await browser
        .newContext({
            locale: 'en-US', timezoneId: process.env.QA_TZ || 'America/Chicago',
            viewport: size,
            ...(opts.mobile ? { isMobile: true, hasTouch: true, deviceScaleFactor: 3, userAgent: PHONE_UA } : {}),
            ...(!opts.fresh && fs.existsSync(STATE) ? { storageState: STATE } : {}),
        })
        .catch(() => {
            own = false;
            return browser.contexts()[0];
        });
    // Only named cases become films: a journey without a title is the agent looking around.
    const filmed = VIDEOS && own && !!opts.title;
    await ctx.addInitScript(APP_INIT, API);
    await ctx.addInitScript(() => { try { localStorage.setItem('apex.poll', '4000'); } catch (e) {} });
    // Lead Connector and Meet are other apps on the phone: the film stays in ours
    await ctx.route(/leadconnectorhq\.com|meet\.google\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>(other app)</h1>' }));
    if (filmed) await ctx.addInitScript(PROBE);
    const page = await ctx.newPage();
    if (opts.slow) {
        const cdp = await ctx.newCDPSession(page);
        await cdp.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: 400,
            downloadThroughput: 50_000,
            uploadThroughput: 25_000,
        });
    }
    const problems = [];
    page.on('pageerror', (e) => problems.push('js: ' + String(e).slice(0, 300)));
    page.on('console', (m) => m.type() === 'error' && problems.push('console: ' + m.text().slice(0, 300)));
    page.on('response', (r) => r.status() >= 500 && problems.push(r.status() + ' ' + r.url()));
    const at = (p) => new URL(p, BASE).href;
    const go = (p, o) => page.goto(at(p), o);
    const film = filmed
        ? await startFilm(browser, ctx, page, {
              size,
              mobile: !!opts.mobile,
              role: opts.role ?? ROLE,
              title: opts.title ?? script,
              goal: opts.goal ?? '',
          })
        : null;
    if (film) {
        films.set(page, film);
        smoothly(page);
    }
    const say = async (caption) => {
        film?.say(caption);
        console.log('▶ ' + caption);
        if (film) await page.waitForTimeout(1600);
    };
    const close = async (verdict) => {
        if (film && !/^\s*[^:]{1,24}:\s*\S/.test(verdict ?? ''))
            throw new Error(
                "close() без итога: фильм не собран. Передай итог истории, например s.close('Пройдено: Оля знає свій бал') — «Пройдено: …», «Застрягла: …» или «Баг: …».",
            );
        await ctx.storageState({ path: STATE });
        if (film) await page.waitForTimeout(1200);
        let saved = null;
        if (film) {
            fs.mkdirSync(VIDEOS, { recursive: true });
            // Running a case again replaces its film: the latest take is the one that counts.
            saved = await film.finish(path.join(VIDEOS, PREFIX + script + '.mp4'), verdict);
        }
        await (own ? ctx.close() : page.close());
        if (saved) console.log('Видео: ' + saved + (process.env.QA_TMP ? ' (дорисовывается в фоне)' : ''));
        return saved;
    };
    // A story checks what really happened (the screen, the CRM); a failed check turns the verdict into a bug.
    const bugs = [];
    const check = (ok, what) => { if (!ok) { bugs.push(what); console.log('✗ ' + what); } return ok; };
    const verdict = (passed) => (bugs.length ? 'Баг: ' + bugs.join('; ') : 'Пройдено: ' + passed);
    const closeChecked = async (passed) => { const r = await close(verdict(passed)); if (bugs.length) process.exitCode = 1; return r; };
    return { page, go, at, problems, say, close, check, bugs, verdict, done: closeChecked };
}

/** A one-time sign-in link from the admin CLI (as deploy/link.sh does on the server). */
function signInLink(email = 'justin@apexlocallabs.com') {
    return execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/cli.mjs', 'link', email, '1'], { cwd: path.join(__dirname, '..', 'server'), env: process.env, encoding: 'utf8' }).trim();
}
/** The admin revokes access (deploy/revoke.sh). */
function revoke(email = 'justin@apexlocallabs.com') {
    return execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/cli.mjs', 'revoke', email], { cwd: path.join(__dirname, '..', 'server'), env: process.env, encoding: 'utf8' }).trim();
}
/** Sends a webhook to the test server as GHL would (calls, SMS). */
async function ghl(payload) {
    const r = await fetch(API + '/webhooks/ghl', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dateAdded: new Date().toISOString(), ...payload }) });
    return r.json();
}
/** What the test CRM holds now: tasks, notes, sent SMS (the server's mock GHL). */
async function crm() {
    return (await fetch(API + '/api/qa/crm')).json();
}
/** Opens a phone window already signed in (the sign-in itself is story 1). */
async function openSignedIn(browser, opts = {}) {
    if (!fs.existsSync(STATE)) {
        const pre = await open(browser, { fresh: true });
        await pre.page.goto(signInLink());
        await pre.page.waitForSelector('nav', { timeout: 20000 });
        await pre.page.waitForTimeout(1500);
        await pre.close();
    }
    const s = await open(browser, opts);
    await s.go('');
    await s.page.waitForSelector('nav', { timeout: 20000 });
    await s.page.waitForFunction(() => /TEST CRM|LIVE/.test(document.querySelector('header')?.innerText || ''), null, { timeout: 20000 }).catch(() => {});
    // every story starts on Today, whatever tab the last one ended on
    await s.page.evaluate(() => { const b = document.querySelector('nav [data-v="today"]'); if (b) b.click(); });
    await s.page.waitForTimeout(300);
    return s;
}

/** The page's visible text, whitespace collapsed: what a person reads. A filmed page is scrolled through as it is read. */
const text = async (page) => {
    if (films.has(page)) await tour(page);
    return (await page.locator('body').innerText()).replace(/\s+/g, ' ');
};

const films = new WeakMap();

/** Scrolls smoothly from where the page is to its end, so the film shows what lies below the screen. */
async function tour(page) {
    await page
        .evaluate(
            () =>
                new Promise((done) => {
                    const from = scrollY;
                    const to = document.documentElement.scrollHeight - innerHeight;
                    if (to - from < 40) return done();
                    const ms = Math.min(7000, 500 + (to - from) * 1.6);
                    const t0 = performance.now();
                    const step = (now) => {
                        const k = Math.min(1, (now - t0) / ms);
                        const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
                        scrollTo({ top: from + (to - from) * e, behavior: 'instant' });
                        k < 1 ? requestAnimationFrame(step) : setTimeout(done, 500);
                    };
                    requestAnimationFrame(step);
                }),
        )
        .catch(() => {});
}

/** Brings an element into view the way a person would: a smooth scroll, then the cursor glides to it. */
async function approach(locator, page) {
    const film = films.get(page);
    await locator.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});
    await locator
        .evaluate(
            (el) =>
                new Promise((done) => {
                    const r = el.getBoundingClientRect();
                    if (r.top >= 70 && r.bottom <= innerHeight - 70) return done();
                    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    let last = -1;
                    let still = 0;
                    const watch = setInterval(() => {
                        still = scrollY === last ? still + 1 : 0;
                        last = scrollY;
                        if (still > 3) {
                            clearInterval(watch);
                            done();
                        }
                    }, 60);
                    setTimeout(() => (clearInterval(watch), done()), 2500);
                }),
            null,
            { timeout: 4000 },
        )
        .catch(() => {});
    const box = await locator.boundingBox({ timeout: 2000 }).catch(() => null);
    if (box && film) {
        film.point(box.x + box.width / 2, box.y + box.height / 2);
        await page.waitForTimeout(650);
    }
}

let smoothed = false;
/** Filmed pages act at a person's pace: every click, tap, check and choice is approached first, text is typed. */
function smoothly(page) {
    if (smoothed) return;
    smoothed = true;
    const Locator = Object.getPrototypeOf(page.locator('body'));
    const Page = Object.getPrototypeOf(page);
    const paced = (name, after) => {
        const plain = Locator[name];
        Locator[name] = async function (...args) {
            const owner = this.page();
            if (!films.has(owner)) return plain.apply(this, args);
            await approach(this, owner);
            const result = await plain.apply(this, args);
            await owner.waitForTimeout(after);
            return result;
        };
    };
    for (const name of ['click', 'dblclick', 'tap', 'check', 'uncheck', 'setChecked', 'selectOption', 'hover']) paced(name, 450);
    const fill = Locator.fill;
    Locator.fill = async function (value, options) {
        const owner = this.page();
        if (!films.has(owner)) return fill.call(this, value, options);
        await approach(this, owner);
        const typed = await this.evaluate(
            (el) => el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|tel|email|search|password|url|number)$/.test(el.type || 'text')),
        ).catch(() => false);
        if (!typed || !value) {
            await fill.call(this, value, options);
        } else {
            await fill.call(this, '', options);
            await this.pressSequentially(String(value), { delay: Math.max(25, Math.min(75, 1400 / String(value).length)) });
            // Typing for the film must never change what the app gets: if a key went astray, the value is set whole.
            if ((await this.inputValue().catch(() => String(value))) !== String(value)) await fill.call(this, value, options);
        }
        await owner.waitForTimeout(350);
    };
    // page.click(selector) and the like act through the same paced locators.
    for (const name of ['click', 'dblclick', 'tap', 'check', 'uncheck', 'selectOption', 'hover', 'fill']) {
        const plain = Page[name];
        Page[name] = function (selector, ...args) {
            return films.has(this) ? this.locator(selector)[name](...args) : plain.call(this, selector, ...args);
        };
    }
}

/** A full-page screenshot under the run's shots directory; returns its path for the report. */
async function shot(page, name) {
    const file = path.join(SHOTS, name.replace(/[^\w.-]+/g, '-') + '.png');
    // A full-page screenshot stretches the page for a moment: the film leaves that out.
    films.get(page)?.hold();
    try {
        await page.screenshot({ path: file, fullPage: true });
    } finally {
        films.get(page)?.release();
    }
    return file;
}

module.exports = { connect, open, openSignedIn, signInLink, revoke, ghl, crm, text, shot, BASE, API };
