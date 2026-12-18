// Copied from the nam QA kit (qa/film.cjs) and translated to Russian captions.
// A film of one QA journey, cut the way a motion designer would, with no video tool but Chrome and ffmpeg.
// Recording: Chrome's screencast frames of the page, plus what happened when: the agent's step captions, every click
// and input (reported from inside the page) and every pointer position. Rendering, in the background once the journey
// closes: each frame of the film is a 1920x1080 HTML scene drawn by Chrome (the page in a window with a camera that
// eases in on the action, a gliding cursor, reels-style captions word by word and a label for each action next to where it happened, title and verdict cards) and
// piped to ffmpeg. Everything moves on eased curves computed per frame, so the film is smooth whatever the page did.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');

const STAGE = { width: 1920, height: 1080 };
const FPS = 30;
const INTRO = 2.6;
const OUTRO = 3.2;
const TOP = 78;
const MARGIN = 30;
// The page is always shown whole, so everything on it can be read; the camera only follows the scroll.
const ZOOM = { desktop: 1, phone: 1 };
// Captions get a strip of their own under a laptop window and the right half of the stage beside a phone.
const CAPTION_STRIP = 196;
const PHONE_X = 300;
const GLIDE = 550;

// Runs in every page of a filmed window: reports clicks, inputs and pointer positions. Nothing is drawn in the page.
const PROBE = () => {
    if (window.top !== window) return;
    const label = (el) => {
        const f =
            el.closest(
                'button,a,[role=button],[role=tab],[role=option],[role=radio],[role=checkbox],label,summary,select,input,textarea',
            ) ?? el;
        const named =
            f.getAttribute('aria-label') ||
            (f.labels && f.labels[0] && f.labels[0].innerText) ||
            f.placeholder ||
            f.innerText ||
            f.value ||
            f.title ||
            '';
        return named
            .replace(/[^\p{L}\p{N}\s.,:;!?«»"'()+\-–—%№/@₴]/gu, '')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/^(.{0,48}\S)\s.*$/, (m, head) => (m.length > 52 ? head + '…' : m));
    };
    const tell = (kind, el, value) => window.__qaAct && window.__qaAct(kind, label(el), value ?? '');
    // Fields and boxes are told once, by their change.
    addEventListener(
        'click',
        (e) =>
            e.target.closest('label') ||
            /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) ||
            tell('click', e.target),
        true,
    );
    addEventListener(
        'change',
        (e) => {
            const t = e.target;
            if (t.type === 'checkbox' || t.type === 'radio') tell(t.checked ? 'check' : 'uncheck', t);
            else if (t.type === 'file') tell('file', t, [...t.files].map((f) => f.name).join(', '));
            else if (t.tagName === 'SELECT') tell('select', t, t.options[t.selectedIndex]?.text);
            else tell('type', t, t.type === 'password' ? '••••' : t.value.slice(0, 40));
        },
        true,
    );
    addEventListener('pointerdown', (e) => window.__qaPoint && window.__qaPoint(e.clientX, e.clientY, 1), true);
};

const ACTION = {
    click: (what) => (what ? 'Нажимает «' + what + '»' : 'Нажимает'),
    check: (what) => 'Отмечает «' + what + '»',
    uncheck: (what) => 'Снимает отметку «' + what + '»',
    type: (what, value) => 'Вводит «' + (value || '—') + '»' + (what ? ' в «' + what + '»' : ''),
    select: (what, value) => 'Выбирает «' + value + '»' + (what ? ' в «' + what + '»' : ''),
    file: (what, value) => 'Прикрепляет ' + value,
    open: (what) => 'Открывает ' + what,
};

/** Where the page window sits on the stage, in stage pixels: centred, as large as fits under the title line. */
function windowFor(size, mobile) {
    const room = STAGE.height - TOP - (mobile ? MARGIN : CAPTION_STRIP);
    const height = mobile ? room - 28 : Math.min(room, Math.round((size.height / size.width) * (STAGE.width - 2 * MARGIN)));
    const width = Math.round((size.width / size.height) * height);
    return {
        x: mobile ? PHONE_X : Math.round((STAGE.width - width) / 2),
        y: TOP + (mobile ? 14 : 0),
        width,
        height,
        radius: mobile ? 46 : 14,
        bezel: mobile ? 14 : 0,
    };
}

/** Starts recording the page. finish(file, verdict) hands the recording to a background render and returns file. */
async function startFilm(browser, ctx, page, { size, mobile, role, title, goal }) {
    const work = fs.mkdtempSync(path.join(process.env.QA_TMP ?? os.tmpdir(), 'qa-film-'));
    let handedOff = false;
    // A script that crashes before close() leaves no frames behind.
    process.on('exit', () => handedOff || fs.rmSync(work, { recursive: true, force: true }));
    const frames = [];
    const states = [];
    const points = [];
    const holds = [];
    let caption = '';
    let url = '';
    let log = [];
    let held = false;
    let quietUntil = 0;
    const mark = (kind) => states.push({ t: Date.now(), kind, url, caption, log });
    const act = (line) => {
        const last = log.at(-1);
        if (last && last.text === line) {
            log = [...log.slice(0, -1), { text: line, n: last.n + 1 }];
            mark('bump');
        } else {
            log = [...log, { text: line, n: 1 }].slice(-8);
            mark('add');
        }
    };

    await ctx.exposeBinding('__qaAct', (source, kind, what, value) => {
        if (source.page === page && ACTION[kind]) act(ACTION[kind](what, value));
    });
    await ctx.exposeBinding('__qaPoint', (source, x, y, click) => {
        if (source.page === page) points.push({ t: Date.now(), x, y, click: !!click });
    });
    const cdp = await ctx.newCDPSession(page);
    cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
        cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
        if (held || Date.now() < quietUntil) return;
        const file = path.join(work, 'f' + String(frames.length).padStart(6, '0') + '.jpg');
        fs.writeFileSync(file, Buffer.from(data, 'base64'));
        frames.push({ t: Date.now(), file });
    });
    await cdp.send('Page.startScreencast', {
        format: 'jpeg',
        quality: 90,
        maxWidth: Math.round(size.width * (mobile ? 3 : 1.5)),
        maxHeight: Math.round(size.height * (mobile ? 3 : 1.5)),
    });
    page.on('framenavigated', (frame) => {
        if (frame !== page.mainFrame()) return;
        const at = new URL(frame.url());
        if (at.protocol === 'file:') url = path.basename(at.pathname);
        else if (at.protocol.startsWith('http')) url = at.pathname + at.search;
        else return;
        act(ACTION.open(url));
    });

    return {
        say(text) {
            caption = text;
            mark('caption');
        },
        /** The cursor glides here and the camera follows: called just before an action, in page CSS pixels. */
        point(x, y) {
            points.push({ t: Date.now(), x, y, click: false });
        },
        /** Leaves out what happens until release(), e.g. a full-page screenshot resizing the page. */
        hold() {
            held = true;
            holds.push({ from: Date.now(), to: Number.MAX_SAFE_INTEGER });
        },
        release() {
            held = false;
            quietUntil = Date.now() + 250;
            holds.at(-1).to = quietUntil;
        },
        async finish(file, verdict) {
            await cdp.send('Page.stopScreencast').catch(() => {});
            if (!frames.length) return null;
            const manifest = path.join(work, 'film.json');
            fs.writeFileSync(
                manifest,
                JSON.stringify({ file, verdict, size, mobile, role, title, goal, frames, states, points, holds, work }),
            );
            const queue = process.env.QA_TMP && path.join(process.env.QA_TMP, 'renders');
            handedOff = true;
            if (!queue) {
                await render(manifest);
                return file;
            }
            // Drawing takes about as long as the journey: it runs on after the agent's script ends, and the run waits
            // for every pending film before it closes Chrome.
            fs.mkdirSync(queue, { recursive: true });
            const pending = path.join(queue, path.basename(work) + '.pending');
            fs.writeFileSync(pending, file);
            const out = fs.openSync(path.join(queue, path.basename(work) + '.log'), 'a');
            spawn(process.execPath, [__filename, manifest, pending], { detached: true, stdio: ['ignore', out, out] }).unref();
            return file;
        },
    };
}

const ease = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const easeOut = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : 1 - Math.pow(1 - k, 3));
/** How the story ended, from the agent's verdict («Пройдено: …», «Баг: …», «Застрягла: …»): the card's line and colour. */
function outcomeOf(verdict) {
    const [, head, rest] = /^s*([^:]{1,24}):s*(.+)$/s.exec(verdict ?? '') ?? [];
    const said = (rest ?? verdict ?? '').trim();
    if (/^(застр|не дош|не удал|не могу)/i.test(head ?? verdict ?? ''))
        return { kicker: 'Не дошли до цели', text: said, accent: '#ff6b5b' };
    if (/^(баг|bug|ошибк|сбой|проблем)/i.test(head ?? verdict ?? ''))
        return { kicker: 'Пройдено, но с багом', text: said, accent: '#ffb02e' };
    return { kicker: verdict ? 'История пройдена' : 'Конец', text: said, accent: '#43d69b' };
}

const CSS = `
*{box-sizing:border-box}
body{margin:0;width:1920px;height:1080px;overflow:hidden;font-family:-apple-system,'SF Pro Display','Helvetica Neue',Arial,sans-serif;
 background:radial-gradient(ellipse at 50% 0%,#1b2232 0%,#0b0e14 65%);color:#fff;-webkit-font-smoothing:antialiased}
#scene{position:absolute;inset:0;transform-origin:50% 50%}
#head{position:absolute;left:36px;top:22px;max-width:1150px;font-size:26px;color:#8e97ab;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#head b{color:#ff8a65;font-weight:650}#head span{color:#f2f4f8;font-weight:650}
#url{position:absolute;right:36px;top:16px;max-width:640px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:rgba(255,255,255,.07);
 color:#c5cde0;padding:8px 18px;border-radius:21px;font:21px ui-monospace,Menlo,monospace;border:1px solid rgba(255,255,255,.08)}
#frame{position:absolute;background:#232835;box-shadow:0 30px 80px rgba(0,0,0,.6),0 0 0 1px rgba(255,255,255,.06)}
#win{position:absolute;overflow:hidden;background:#fff}
#cam{position:absolute;left:0;top:0;transform-origin:0 0}
#cam img{position:absolute;left:0;top:0;width:100%;height:100%}
#cursor{position:absolute;left:0;top:0;width:34px;height:34px;transform-origin:6px 3px;filter:drop-shadow(0 3px 6px rgba(0,0,0,.45))}
.touch{position:absolute;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(255,138,101,.55);border:3px solid #fff}
.ring{position:absolute;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;border:4px solid #ff8a65}
#act{position:absolute;left:0;top:0;white-space:normal;max-width:380px;background:#ff8a65;color:#14171f;font-weight:750;font-size:22px;line-height:1.25;padding:8px 16px;
 border-radius:14px;box-shadow:0 8px 24px rgba(0,0,0,.35);transform-origin:0 100%}
#cap{position:absolute;left:50%;bottom:70px;width:1500px;margin-left:-750px;text-align:center;font-size:62px;line-height:1.18;font-weight:850;
 letter-spacing:-.01em}
#cap span{display:inline-block;margin:0 .12em;color:#fff;text-shadow:4.0px 0.0px 0 #0b0e14,3.7px 1.5px 0 #0b0e14,2.8px 2.8px 0 #0b0e14,1.5px 3.7px 0 #0b0e14,0.0px 4.0px 0 #0b0e14,-1.5px 3.7px 0 #0b0e14,-2.8px 2.8px 0 #0b0e14,-3.7px 1.5px 0 #0b0e14,-4.0px 0.0px 0 #0b0e14,-3.7px -1.5px 0 #0b0e14,-2.8px -2.8px 0 #0b0e14,-1.5px -3.7px 0 #0b0e14,-0.0px -4.0px 0 #0b0e14,1.5px -3.7px 0 #0b0e14,2.8px -2.8px 0 #0b0e14,3.7px -1.5px 0 #0b0e14,0 8px 28px rgba(0,0,0,.75)}
#cap span.on{color:#ffb38f}
body.laptop #cap{bottom:34px;font-size:50px;width:1700px;margin-left:-850px}
body.phone #cap{left:820px;margin-left:0;width:1020px;bottom:auto;top:50%;transform:translateY(-50%);text-align:left;font-size:64px}
.card{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 170px;
 background:radial-gradient(ellipse at 25% 15%,#222b3e 0%,#0b0e14 65%)}
.card .k{font-size:30px;font-weight:650;letter-spacing:.1em;text-transform:uppercase}
.card .h{font-size:76px;font-weight:750;line-height:1.12;margin-top:22px;max-width:1550px;letter-spacing:-.015em}
.card .s{font-size:30px;color:#9aa4b8;margin-top:30px}
.card .line{position:absolute;left:170px;bottom:90px;height:6px;border-radius:3px}
`;

const BODY =
    '<div id=scene><div id=head></div><div id=url></div><div id=frame></div><div id=win><div id=cam><img id=img><div id=marks></div>' +
    '<svg id=cursor viewBox="0 0 24 24"><path d="M4 2l15 11-6.5 1.2L16 21l-3 1.4-3.5-6.9L4 19z" fill="#fff" stroke="#111" ' +
    'stroke-width="1.3" stroke-linejoin="round"/></svg></div></div><div id=act></div><div id=cap></div></div>' +
    '<div id=intro class=card><div class=k style="color:#ff8a65"></div><div class=h></div><div class=s></div>' +
    '<div class=line style="background:#ff8a65"></div></div>' +
    '<div id=outro class=card><div class=k></div><div class=h></div><div class=line></div></div>';

// draw(d) sets the scene to one moment. d: {src, scene, intro, outro, cam:{z,x,y}, cursor:{x,y,o}, marks, url, caption,
// capAge, act:{text,age,x,y}}; ages in seconds, positions in page CSS pixels.
const DRAW = `
const $=(id)=>document.getElementById(id);
const W=D.win, k=W.width/D.vw, esc=(s)=>String(s??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[c]);
const eo=(x)=>x<=0?0:x>=1?1:1-Math.pow(1-x,3);
const back=(x)=>x<=0?0:x>=1?1:1+2.2*Math.pow(x-1,3)+1.2*Math.pow(x-1,2);
Object.assign($('frame').style,{left:W.x-W.bezel+'px',top:W.y-W.bezel+'px',width:W.width+2*W.bezel+'px',height:W.height+2*W.bezel+'px',borderRadius:W.radius+W.bezel+'px'});
Object.assign($('win').style,{left:W.x+'px',top:W.y+'px',width:W.width+'px',height:W.height+'px',borderRadius:W.radius+'px'});
Object.assign($('cam').style,{width:W.width+'px',height:W.height+'px'});
$('head').innerHTML='<b>'+esc(D.role)+'</b>&nbsp;&nbsp;·&nbsp;&nbsp;<span>'+esc(D.title)+'</span>';
const [ik,ih,is,il]=$('intro').children, [ok,oh,ol]=$('outro').children;
ik.textContent=D.role;ih.textContent=D.title;is.textContent=D.note;
ok.textContent=D.kicker;ok.style.color=D.accent;oh.textContent=D.verdict;ol.style.background=D.accent;
const rise=(el,a,dist)=>{el.style.opacity=eo(a);el.style.transform='translateY('+(1-eo(a))*dist+'px)';};
const WORD=.13, LIT=.3;
let lastCap=null,lastUrl=null,lastAct=null;
window.draw=async(d)=>{
  const img=$('img');
  if(img.dataset.src!==d.src){img.dataset.src=d.src;img.src=d.src;await img.decode().catch(()=>{});}
  $('scene').style.opacity=d.scene;$('scene').style.transform='scale('+(0.97+0.03*d.scene)+')';
  const io=$('intro');io.style.opacity=d.intro.o;io.style.display=d.intro.o>0?'flex':'none';
  rise(ik,d.intro.a*2.2,24);rise(ih,d.intro.a*1.6-.15,40);rise(is,d.intro.a*1.4-.4,20);il.style.width=eo(d.intro.a*1.3-.2)*140+'px';
  const oo=$('outro');oo.style.opacity=d.outro.o;oo.style.display=d.outro.o>0?'flex':'none';
  rise(ok,d.outro.a*2-.1,24);rise(oh,d.outro.a*1.6-.25,40);ol.style.width=eo(d.outro.a*1.4-.3)*140+'px';
  const z=d.cam.z, fx=d.cam.x*k, fy=d.cam.y*k;
  const tx=Math.min(0,Math.max(W.width-z*W.width,W.width/2-z*fx)), ty=Math.min(0,Math.max(W.height-z*W.height,W.height/2-z*fy));
  $('cam').style.transform='translate('+tx+'px,'+ty+'px) scale('+z+')';
  const c=$('cursor');c.style.display=(D.mobile||d.cursor.o<=0)?'none':'block';
  c.style.opacity=d.cursor.o;c.style.left=(d.cursor.x*k-6)+'px';c.style.top=(d.cursor.y*k-3)+'px';c.style.transform='scale('+(1/Math.sqrt(z))+')';
  $('marks').innerHTML=d.marks.map(m=>m.touch
     ?'<div class=touch style="left:'+m.x*k+'px;top:'+m.y*k+'px;opacity:'+(1-eo(m.p))+';transform:scale('+(0.8+eo(m.p)*0.6)+')"></div>'
     :'<div class=ring style="left:'+m.x*k+'px;top:'+m.y*k+'px;transform:scale('+(1+eo(m.p)*3.2)+');opacity:'+(1-eo(m.p))+'"></div>').join('');
  if(d.url!==lastUrl){lastUrl=d.url;$('url').textContent=d.url;$('url').style.display=d.url?'block':'none';}
  // Reels-style caption: words pop in one after another, the one being said glows.
  if(d.caption!==lastCap){lastCap=d.caption;$('cap').innerHTML=(d.caption||'').split(/\\s+/).filter(Boolean).map(w=>'<span>'+esc(w)+'</span>').join(' ');}
  [...$('cap').children].forEach((w,i)=>{const a=(d.capAge-i*WORD)/.22;w.style.opacity=eo(a);
    w.style.transform='translateY('+(1-eo(a))*26+'px) scale('+(0.7+0.3*back(a))+')';
    w.className=(d.capAge>=i*WORD&&d.capAge<i*WORD+LIT)?'on':'';});
  // What was just done, pinned next to where it was done.
  const act=$('act');
  if(d.act&&d.act.age<1.8){
    if(d.act.text!==lastAct){lastAct=d.act.text;act.textContent=d.act.text;}
    const px=d.act.x==null?W.width/2:tx+z*d.act.x*k, py=d.act.y==null?60:ty+z*d.act.y*k;
    const w=act.offsetWidth,h=act.offsetHeight;
    let x=W.x+px+26, y=W.y+py-h-22;
    if(x+w>W.x+W.width-12)x=W.x+px-w-26; x=Math.max(W.x+12,Math.min(x,W.x+W.width-w-12)); y=Math.max(W.y+12,y);
    const a=d.act.age<.25?back(d.act.age/.25):1-eo((d.act.age-1.45)/.35);
    act.style.display='block';act.style.left=x+'px';act.style.top=y+'px';act.style.opacity=Math.max(0,Math.min(1,a));
    act.style.transform='scale('+(0.75+0.25*Math.min(1,a))+')';
  } else act.style.display='none';
};
`;

/** The scene of every film frame; window.draw(d) sets it to one moment. */
function sceneHtml(m, win) {
    const outcome = outcomeOf(m.verdict);
    const data = {
        win,
        mobile: m.mobile,
        vw: m.size.width,
        role: m.role,
        title: m.title,
        note: m.goal ?? '',
        kicker: outcome.kicker,
        verdict: outcome.text || m.title,
        accent: outcome.accent,
    };
    return (
        '<!doctype html><meta charset=utf-8><style>' + CSS + '</style><body class=' + (m.mobile ? 'phone' : 'laptop') + '>' + BODY + '<script>const D=' +
        JSON.stringify(data).replace(/</g, '\\x3c') + ';' + DRAW + '</script></body>'
    );
}

/** The film's clock: the journey's own time, minus held moments and long stretches where nothing moved. */
function clockOf({ frames, states, points, holds }) {
    const opened = states.find((s) => s.url)?.t ?? 0;
    const start = frames.find((f) => f.t >= opened + 250)?.t ?? frames[0].t;
    const end = Math.max(frames.at(-1).t, states.at(-1)?.t ?? 0, points.at(-1)?.t ?? 0) + 1400;
    const activity = [...frames.map((f) => f.t), ...states.map((s) => s.t), ...points.map((p) => p.t)].sort((a, b) => a - b);
    const clock = [];
    let a = 0;
    for (let t = start; t < end; t += 1000 / FPS) {
        const hold = holds.find((h) => t >= h.from && t < h.to);
        if (hold) {
            t = hold.to - 1000 / FPS;
            continue;
        }
        while (a + 1 < activity.length && activity[a + 1] <= t) a++;
        const next = activity[a + 1] ?? end;
        if (t - activity[a] > 1800 && next - t > 700) t = next - 700;
        clock.push(t);
    }
    return clock;
}

/** Where the cursor is at t: it glides to each point so as to arrive when the action happens. */
function cursorAt(points, t) {
    let pos = null;
    for (let i = 0; i < points.length && points[i].t - GLIDE <= t; i++) {
        const p = points[i];
        const from = pos ?? p;
        const begin = Math.max(p.t - GLIDE, points[i - 1]?.t ?? -Infinity);
        const k = ease((t - begin) / Math.max(1, p.t - begin));
        pos = { x: from.x + (p.x - from.x) * k, y: from.y + (p.y - from.y) * k };
    }
    return pos;
}

/** Draws every frame of a recorded journey and encodes the film; removes the recording. */
async function render(manifest, pending) {
    const m = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    try {
        const { frames, states, points } = m;
        const clock = clockOf(m);
        const { chromium } = createRequire(path.join(__dirname, 'package.json'))('playwright-core');
        const browser = await chromium.connectOverCDP(process.env.QA_CDP ?? 'http://127.0.0.1:9341', { noDefaults: true });
        const ctx = await browser.newContext({ viewport: STAGE, deviceScaleFactor: 1 });
        const page = await ctx.newPage();
        const html = path.join(m.work, 'scene.html');
        fs.writeFileSync(html, sceneHtml(m, windowFor(m.size, m.mobile)));
        await page.goto('file://' + html);
        const cdp = await ctx.newCDPSession(page);

        // Two renders of one story can overlap (a retake while the first film still draws), so each encodes in its own work dir.
        const tmp = path.join(m.work, 'film.mp4');
        const ffmpeg = spawn(
            'ffmpeg',
            ['-loglevel', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-',
             '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS),
             '-movflags', '+faststart', tmp],
            { stdio: ['pipe', 'inherit', 'inherit'] },
        );
        const done = new Promise((res, rej) => ffmpeg.on('close', (c) => (c ? rej(new Error('ffmpeg ' + c)) : res())));
        const put = (buf) => new Promise((res) => (ffmpeg.stdin.write(buf) ? res() : ffmpeg.stdin.once('drain', res)));

        const intro = Math.round(INTRO * FPS);
        const n = intro + clock.length + Math.round(OUTRO * FPS);
        const total = n / FPS;
        const center = { x: m.size.width / 2, y: m.size.height / 2 };
        const follow = 1 - Math.exp(-3.2 / FPS);
        const since = (s, kind, t) => (t - ([...states.slice(0, s + 1)].reverse().find((x) => x.kind === kind)?.t ?? -1e12)) / 1000;
        // The latest action (not a page opening), with the pointer position it happened at, if any.
        const actAt = (s, t) => {
            const st = [...states.slice(0, s + 1)].reverse().find((x) => x.kind === 'add' || x.kind === 'bump');
            const last = st?.log.at(-1);
            if (!last || /^Открывает /.test(last.text) || t - st.t > 2000) return null;
            const near = points.filter((p) => Math.abs(p.t - st.t) < 1500).sort((a, b) => Math.abs(a.t - st.t) - Math.abs(b.t - st.t))[0];
            return {
                text: last.text + (last.n > 1 ? ' ×' + last.n : ''),
                age: +Math.min(2, (t - st.t) / 1000).toFixed(3),
                x: near ? near.x : null,
                y: near ? near.y : null,
            };
        };
        let cam = { z: 1, ...center };
        let f = 0;
        let s = -1;
        let lastKey = null;
        let lastBuf = null;
        for (let i = 0; i < n; i++) {
            const ft = i / FPS;
            const t = clock[Math.max(0, Math.min(clock.length - 1, i - intro))];
            while (f + 1 < frames.length && frames[f + 1].t <= t) f++;
            while (s + 1 < states.length && states[s + 1].t <= t) s++;
            const state = states[s] ?? { url: '', caption: '', log: [] };
            // The camera leans in on the action a little before it and drifts back out once things go quiet.
            const active = [...points].reverse().find((p) => p.t <= t + 700 && p.t >= t - 1800);
            const target = active ? { z: m.mobile ? ZOOM.phone : ZOOM.desktop, x: active.x, y: active.y } : { z: 1, ...center };
            cam = {
                z: cam.z + (target.z - cam.z) * follow,
                x: cam.x + (target.x - cam.x) * follow,
                y: cam.y + (target.y - cam.y) * follow,
            };
            const cur = cursorAt(points, t);
            const fadeIn = INTRO - 0.55;
            const fadeOut = total - OUTRO;
            const d = {
                src: 'file://' + frames[f].file,
                // Cards hand over through the dark background rather than overlapping the scene.
                scene: ft < INTRO ? easeOut((ft - fadeIn - 0.25) / 0.4) : ft > fadeOut ? 1 - easeOut((ft - fadeOut) / 0.3) : 1,
                intro: { o: ft < INTRO ? 1 - easeOut((ft - fadeIn) / 0.3) : 0, a: Math.min(ft / 1.4, 2) },
                outro: { o: ft > fadeOut + 0.25 ? easeOut((ft - fadeOut - 0.25) / 0.4) : 0, a: Math.max(0, Math.min((ft - fadeOut - 0.25) / 1.4, 2)) },
                cam: { z: +cam.z.toFixed(4), x: +cam.x.toFixed(1), y: +cam.y.toFixed(1) },
                cursor: cur ? { x: +cur.x.toFixed(1), y: +cur.y.toFixed(1), o: Math.min(1, (t - points[0].t + GLIDE) / 250) } : { x: 0, y: 0, o: 0 },
                marks: points
                    .filter((p) => p.click && t >= p.t && t - p.t < 700)
                    .map((p) => ({ x: p.x, y: p.y, p: +((t - p.t) / 700).toFixed(3), touch: m.mobile })),
                url: state.url,
                caption: state.caption,
                capAge: Math.min(1, +since(s, 'caption', t).toFixed(3)),
                act: actAt(s, t),
            };
            // A frame where nothing moves is the previous frame again.
            const key = JSON.stringify(d);
            if (key !== lastKey) {
                await page.evaluate((x) => window.draw(x), d);
                lastBuf = Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90 })).data, 'base64');
                lastKey = key;
            }
            await put(lastBuf);
        }
        ffmpeg.stdin.end();
        await done;
        await ctx.close();
        await browser.close();
        const part = m.file + '.' + path.basename(m.work) + '.part';
        fs.copyFileSync(tmp, part);
        fs.renameSync(part, m.file);
    } finally {
        if (!process.env.QA_FILM_KEEP) fs.rmSync(m.work, { recursive: true, force: true });
        if (pending) fs.rmSync(pending, { force: true });
    }
}

if (require.main === module)
    render(process.argv[2], process.argv[3]).catch((e) => {
        console.error(e);
        process.exit(1);
    });

module.exports = { startFilm, PROBE };
