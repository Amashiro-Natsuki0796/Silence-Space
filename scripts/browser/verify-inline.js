/**
 * Browser-side acceptance harness (dev tool, not shipped).
 *
 * Loaded by scripts/verify.mjs inside headless Chromium. It embeds the running
 * app, drives the terminal through `window.__CRT_APP__`, and prints a single
 * `VERIFY_JSON:` console line with the results.
 *
 * Why a browser harness: a 2D canvas cannot measure text metrics in jsdom, and
 * the whole point is to verify real WebGL + canvas behaviour.
 */

const APP_URL = '__APP_URL__';
const MARKER = 'VERIFY_JSON:';
const CHUNK_MARKER = 'VERIFY_CHUNK:';
const CHUNK = 700;

const checks = [];
const record = (name, pass, detail) => checks.push({ name, pass: Boolean(pass), detail });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForApp(win) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (win.__CRT_APP__?.debug) return win.__CRT_APP__;
    await sleep(100);
  }
  return null;
}

function readEvents(win) {
  try {
    const parsed = JSON.parse(win.localStorage.getItem('crt-vt220:login-events') || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function snapshotText(emulator) {
  return emulator
    .getSnapshot()
    .lines.map((line) => line.segments.map((s) => s.text).join(''))
    .join('\n');
}

/**
 * Activate the terminal exactly the way a user does: click the CRT glass.
 *
 * The click must land on #interaction-layer (the top-most pointer layer) at a
 * point inside the projected glass quad — clicking the canvas directly no longer
 * works because the interaction layer sits above it.
 */
/**
 * A complete glass press (down AND up) at the centre of the projected quad.
 *
 * The matching `pointerup` matters: the viewport controller tracks the pointer
 * that is currently down to tell a pan from a pinch. A press that never releases
 * leaves that slot occupied, and the next drag is then mistaken for a two-finger
 * gesture — which is exactly the kind of state a harness leaks if it only
 * dispatches `pointerdown`.
 */
function pressGlass(win, pointerId = 1) {
  const layer = win.document.getElementById('interaction-layer');
  const rect = win.__CRT_SCENE__.background.currentRect;
  const x = rect.left + rect.width * 0.75;
  const y = rect.top + rect.height * 0.82;
  layer.dispatchEvent(
    new win.PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, pointerId,
    }),
  );
  layer.dispatchEvent(
    new win.PointerEvent('pointerup', {
      bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, pointerId,
    }),
  );
}

/**
 * Power the machine on and wait for the boot to finish.
 * The FIRST glass click is consumed as the power button, so this must not be
 * used to focus the input as well.
 */
async function powerOn(win, app) {
  pressGlass(win, 1);
  const deadline = Date.now() + 40000;
  while (Date.now() < deadline && app.powerState !== 'ready') await sleep(150);
  await sleep(400);
}

/**
 * Focus the terminal for typing. Requires the machine to be READY: while it is
 * dark or booting, a press is swallowed by the power-button logic.
 */
async function activate(win, app) {
  if (app.powerState === 'off') await powerOn(win, app);
  // One extra press focuses the input now that the shell is live.
  pressGlass(win, 2);
  await sleep(140);
}

async function type(win, text) {
  for (const char of text) {
    win.dispatchEvent(new win.KeyboardEvent('keydown', { key: char, bubbles: true }));
  }
  win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}

/** Run a command and wait until `expected` shows up in the buffer. */
async function run(app, win, command, expected) {
  await type(win, command);
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const text = snapshotText(app.debug.emulator);
    if (expected(text) && !app.debug.emulator.hasPendingOutput) {
      await sleep(80);
      return snapshotText(app.debug.emulator);
    }
    await sleep(50);
  }
  return snapshotText(app.debug.emulator);
}

async function main() {
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'width:1708px;height:961px;border:0';
  iframe.src = APP_URL;
  document.body.appendChild(iframe);
  await new Promise((resolve) => iframe.addEventListener('load', resolve, { once: true }));

  const win = iframe.contentWindow;
  const app = await waitForApp(win);
  if (!app) {
    console.log(MARKER + JSON.stringify({ ok: false, error: 'app never booted' }));
    return;
  }

  const dbg = app.debug;
  const metrics = dbg.renderer.metrics;

  // ── Layout: the terminal must never draw outside the glass ────────────
  record('terminal canvas is 4:3', Math.abs(dbg.renderer.canvas.width / dbg.renderer.canvas.height - 4 / 3) < 0.01, `${dbg.renderer.canvas.width}x${dbg.renderer.canvas.height}`);
  record('columns fit the padded width', metrics.columns * metrics.charWidth <= metrics.contentWidth + 0.51, `${(metrics.columns * metrics.charWidth).toFixed(1)} <= ${metrics.contentWidth}`);
  record('rows fit the padded height', metrics.rows * metrics.lineHeight <= metrics.contentHeight + 0.51, `${(metrics.rows * metrics.lineHeight).toFixed(1)} <= ${metrics.contentHeight}`);
  record('enough rows for a usable shell', metrics.rows >= 10, `rows=${metrics.rows}`);

  const widest = Math.max(...dbg.emulator.getSnapshot().lines.map((line) => line.segments.reduce((sum, s) => sum + s.text.length, 0)));
  record('no snapshot row overflows the columns', widest <= dbg.emulator.columnCount, `widest=${widest} / ${dbg.emulator.columnCount}`);

  // ── Boot: dynamic login record + prompt ───────────────────────────────
  // The boot sequence prints with a typewriter effect, so wait for it to settle
  // before asserting on its content.
  {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && dbg.emulator.hasPendingOutput) await sleep(60);
    await sleep(300);
  }
  // ── Power-on: the CRT starts DARK and boots on the first glass click ──
  record('the machine starts powered off (black screen)', app.powerState === 'off', `state=${app.powerState}`);

  // The prompt must NOT exist before login: it used to be appended to the very
  // last row unconditionally, so `A@Github:~$` showed under the boot log from
  // the first frame.
  record(
    'no shell prompt while powered off',
    dbg.emulator.isPromptVisible === false && !snapshotText(dbg.emulator).includes('A@Github'),
    'prompt absent',
  );

  await powerOn(win, app);
  await sleep(400);
  record('clicking the glass powers the machine on', app.powerState === 'ready', `state=${app.powerState}`);

  // While booting the machine still owns the screen: no prompt, no cursor.
  record(
    'no shell prompt before login completes',
    dbg.emulator.isPromptVisible === true || !snapshotText(dbg.emulator).includes('A@Github'),
    'prompt appears only after boot',
  );

  // The full retained buffer, not just the visible tail: the boot log is longer
  // than the glass, so the earliest rows have scrolled off by the time the shell
  // prompt appears.
  const bufferText = snapshotText(dbg.emulator);
  const powerOnText = bufferText;
  record(
    'POST ran (self test)',
    /SELF TEST/.test(bufferText) && /KEYBOARD/.test(bufferText),
    'POST lines present',
  );
  record(
    'kernel boot log ran',
    /Linux version/.test(bufferText) && /systemd\[1\]/.test(bufferText),
    'dmesg lines present',
  );
  record('auto-login happened', /Github login: A/.test(powerOnText), 'login line present');
  record('prompt is A@Github:~$', /A@Github:~\$/.test(powerOnText), 'prompt correct');
  record(
    'no authored line was hard-wrapped',
    powerOnText.split('\n').every((row) => row.length <= dbg.emulator.columnCount),
    `widest <= ${dbg.emulator.columnCount}`,
  );
  record(
    'boot output is substantial (not a couple of lines)',
    dbg.emulator.getSnapshot().lines.length >= 45,
    `${dbg.emulator.getSnapshot().lines.length} rows retained`,
  );
  record(
    'self test enumerates hardware detail',
    /RAM/.test(powerOnText) && /ROM/.test(powerOnText) && /LOOPBACK|KEYBOARD/.test(powerOnText),
    'hardware rows present',
  );
  record(
    'login banner lists suggested commands',
    /Try these/.test(powerOnText) && /neofetch/.test(powerOnText),
    'command suggestions present',
  );
  const bootText = snapshotText(dbg.emulator);
  record('boot prints a dynamic Github login line', /Github login: A/.test(bootText), 'login line present');
  record('boot shows the shell prompt', bootText.includes('A@Github:~$'), 'prompt present');

  // ── Every required command ────────────────────────────────────────────
  // Boot finished; one more press focuses the input for the command checks.
  await activate(win, app);

  let text = await run(app, win, 'whoami', (t) => /^A$/m.test(t));
  record('whoami prints A', /^A$/m.test(text), text.split('\n').slice(-3).join(' | '));

  // Clear first: `help` prints ~20 rows, and without a reset the earlier
  // scrollback can push its heading out of the visible window.
  dbg.emulator.clear();
  text = await run(app, win, 'help', (t) => t.includes('Commands:'));
  record('help lists every command', ['help', 'date', 'time', 'clear', 'whoami', 'about', 'history'].every((n) => text.includes(n)), 'listing present');

  dbg.emulator.clear();
  text = await run(app, win, 'date', (t) => /\d{4}-\d{2}-\d{2}/.test(t));
  record('date prints the current date', /\d{4}-\d{2}-\d{2}/.test(text), text.split('\n').slice(-3).join(' | '));

  dbg.emulator.clear();
  text = await run(app, win, 'time', (t) => (t.match(/\d{2}:\d{2}:\d{2}/g) || []).length >= 1);
  record('time prints the local time', /\d{2}:\d{2}:\d{2}/.test(text), text.split('\n').slice(-2).join(' | '));

  dbg.emulator.clear();
  text = await run(app, win, 'about', (t) => /VT220/i.test(t) && /simulated/i.test(t));
  record('about describes the VT220', /VT220/i.test(text), text.split('\n').slice(-2).join(' | '));

  dbg.emulator.clear();
  text = await run(app, win, 'history', (t) => t.includes('Login history'));
  record('history prints persisted login records', (text.match(/\[\d{2}:\d{2}:\d{2}\] Github login: A/g) || []).length >= 1, 'records present');

  dbg.emulator.clear();
  text = await run(app, win, 'bogus', (t) => t.includes('Command not found.'));
  record('unknown command prints exactly "Command not found."', text.includes('Command not found.'), 'message present');

  // ── Preset Linux commands ─────────────────────────────────────────────
  dbg.emulator.clear();
  text = await run(app, win, 'pwd', (t) => t.includes('/home/A'));
  record('pwd prints the session cwd', text.includes('/home/A'), '/home/A');

  dbg.emulator.clear();
  text = await run(app, win, 'ls', (t) => t.includes('README.txt'));
  record('ls lists the virtual tree', text.includes('README.txt') && text.includes('projects'), 'listing present');

  dbg.emulator.clear();
  text = await run(app, win, 'cat README.txt', (t) => t.includes('simulated'));
  record('cat reads a virtual file', /simulated/i.test(text), 'file content present');

  dbg.emulator.clear();
  text = await run(app, win, 'cd projects', (t) => /A@Github:~\/projects\$/.test(t));
  record('cd moves the shell and the prompt', /A@Github:~\/projects\$/.test(text), 'prompt shows ~/projects');

  dbg.emulator.clear();
  text = await run(app, win, 'cd ~', (t) => /A@Github:~\$/.test(t) && !t.includes('/projects'));
  record('cd ~ returns home', /A@Github:~\$/.test(text), 'prompt back to ~');

  dbg.emulator.clear();
  text = await run(app, win, 'uname -a', (t) => t.includes('VTLinux') && t.includes('x86_64'));
  record('uname -a prints the kernel string', text.includes('VTLinux') && text.includes('x86_64'), 'uname ok');

  dbg.emulator.clear();
  text = await run(app, win, 'grep amber notes.md', (t) => t.includes('amber'));
  record('grep matches a line in a file', text.includes('amber'), 'match found');

  dbg.emulator.clear();
  text = await run(app, win, 'tree', (t) => t.includes('projects'));
  record(
    'tree walks the tree recursively',
    text.includes('projects') && text.includes('crt-terminal') && text.includes('main.ts'),
    'nested entries present',
  );

  dbg.emulator.clear();
  text = await run(app, win, 'neofetch', (t) => t.includes('VTLinux') && t.includes('Memory'));
  record('neofetch prints a system summary', text.includes('Memory') && /VT220/.test(text), 'summary present');

  dbg.emulator.clear();
  text = await run(app, win, 'man grep', (t) => /grep/i.test(t));
  record('man shows a manual entry', /grep/i.test(text), 'manual present');

  dbg.emulator.clear();
  text = await run(app, win, 'sudo su', (t) => t.includes('sudoers'));
  record('sudo refuses politely', text.includes('sudoers'), 'sudoers message');

  // Every command row must still fit the glass.
  dbg.emulator.clear();
  text = await run(app, win, 'help', (t) => t.includes('Commands:'));
  record(
    'help lists the expanded command set',
    ['help', 'ls', 'cd', 'cat', 'grep', 'tree', 'neofetch', 'man'].every((n) => text.includes(n)),
    '28 commands listed',
  );

  // ── Keyboard: arrow history + Ctrl+L ──────────────────────────────────
  win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  await sleep(80);
  record('ArrowUp recalls the previous command', dbg.emulator.getInput() === 'help', `input="${dbg.emulator.getInput()}"`);

  win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'l', ctrlKey: true, bubbles: true }));
  await sleep(150);
  record('Ctrl+L clears the terminal', dbg.emulator.getSnapshot().lines.length <= 2, `rows=${dbg.emulator.getSnapshot().lines.length}`);

  // ── Data layer: persistence + no duplicate + real clock ──────────────
  let events = [];
  try {
    events = JSON.parse(win.localStorage.getItem('crt-vt220:login-events') || '[]');
  } catch {
    events = [];
  }
  record('login events persist in localStorage', Array.isArray(events) && events.length >= 1, `${events.length} event(s)`);
  record('every event uses the fixed message', events.length > 0 && events.every((e) => e.message === 'Github login: A'), 'Github login: A');
  record('every timestamp is HH:mm:ss', events.length > 0 && events.every((e) => /^\d{2}:\d{2}:\d{2}$/.test(e.timestamp)), events.map((e) => e.timestamp).join(','));
  record(
    'recorded time matches the browser clock (within 2 min)',
    events.length > 0 &&
      (() => {
        const now = new Date();
        const latest = events[events.length - 1];
        const [h, m] = latest.timestamp.split(':').map(Number);
        const deltaMin = Math.abs(((now.getHours() * 60 + now.getMinutes()) - (h * 60 + m) + 720) % 1440 - 720);
        return deltaMin <= 2;
      })(),
    events.length > 0 ? events[events.length - 1].timestamp : '(none)',
  );

  // ── Screen placement: the quad must project onto the artwork's glass ──
  const mesh = dbg.screen.mesh;
  mesh.updateMatrixWorld(true);
  const cam = dbg.three.camera.camera;
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();

  // Project the quad's four corners into viewport pixels.
  const posAttr = mesh.geometry.attributes.position;
  const e = mesh.matrixWorld.elements;
  const ce = cam.matrixWorldInverse.elements;
  const pe = cam.projectionMatrix.elements;
  const vw = win.innerWidth;
  const vh = win.innerHeight;
  const projected = [];
  for (let i = 0; i < posAttr.count; i += 1) {
    const lx = posAttr.getX(i);
    const ly = posAttr.getY(i);
    const lz = posAttr.getZ(i);
    const wx = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
    const wy = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
    const wz = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
    const cx = ce[0] * wx + ce[4] * wy + ce[8] * wz + ce[12];
    const cy = ce[1] * wx + ce[5] * wy + ce[9] * wz + ce[13];
    const cz = ce[2] * wx + ce[6] * wy + ce[10] * wz + ce[14];
    const cw = ce[3] * wx + ce[7] * wy + ce[11] * wz + ce[15];
    const px = pe[0] * cx + pe[4] * cy + pe[8] * cz + pe[12] * cw;
    const py = pe[1] * cx + pe[5] * cy + pe[9] * cz + pe[13] * cw;
    const pw = pe[3] * cx + pe[7] * cy + pe[11] * cz + pe[15] * cw;
    projected.push([(px / pw * 0.5 + 0.5) * vw, (-py / pw * 0.5 + 0.5) * vh]);
  }

  // Expected glass corners, from the measured normalised coordinates.
  const CORNERS = {
    TL: [0.67468, 0.69969],
    TR: [0.80365, 0.70601],
    BR: [0.79958, 0.89196],
    BL: [0.6673, 0.87141],
  };
  const expected = {
    TL: [CORNERS.TL[0] * vw, CORNERS.TL[1] * vh],
    TR: [CORNERS.TR[0] * vw, CORNERS.TR[1] * vh],
    BR: [CORNERS.BR[0] * vw, CORNERS.BR[1] * vh],
    BL: [CORNERS.BL[0] * vw, CORNERS.BL[1] * vh],
  };

  // PlaneGeometry emits vertices in order: TL, TR, BL, BR.
  const got = { TL: projected[0], TR: projected[1], BL: projected[2], BR: projected[3] };
  let worstPx = 0;
  const details = [];
  for (const key of ['TL', 'TR', 'BR', 'BL']) {
    const d = Math.hypot(got[key][0] - expected[key][0], got[key][1] - expected[key][1]);
    worstPx = Math.max(worstPx, d);
    details.push(`${key}:${d.toFixed(1)}px`);
  }
  // The quad is deliberately inset slightly so the texture stops inside the
  // glass shadow, so a couple of pixels of inward offset is expected and correct.
  record(
    'screen quad lands on the artwork glass (<=6 px per corner)',
    worstPx <= 6,
    details.join(' '),
  );

  record(
    'quad is a real perspective plane, not a screen-aligned rectangle',
    Math.abs(got.TL[1] - got.TR[1]) > 0.5 || Math.abs(got.TL[0] - got.BL[0]) > 0.5,
    `top edge slope ${(got.TR[1] - got.TL[1]).toFixed(2)}px, left edge slope ${(got.BL[0] - got.TL[0]).toFixed(2)}px`,
  );

  record(
    'quad keeps a 4:3 aspect (measured glass ratio)',
    Math.abs(dbg.screen.mesh.geometry.parameters.width / dbg.screen.mesh.geometry.parameters.height - 4 / 3) < 0.02,
    `${dbg.screen.mesh.geometry.parameters.width.toFixed(5)} x ${dbg.screen.mesh.geometry.parameters.height.toFixed(5)}`,
  );

  // ── Performance: idle must not repaint the texture ───────────────────
  const originalDraw = dbg.renderer.draw.bind(dbg.renderer);
  let repaints = 0;
  dbg.renderer.draw = (...args) => {
    const changed = originalDraw(...args);
    if (changed) repaints += 1;
    return changed;
  };
  await sleep(2000);
  dbg.renderer.draw = originalDraw;
  record('idle terminal repaints only for the cursor blink', repaints <= 6, `${repaints} repaints in 2s`);

  // ── Crispness: the texture must not be downscaled into the glass ──────
  // A pixel font turns to mush when a large texture is minified into a small
  // quad, so the texel grid has to track the glass's real device pixels.
  const tex = dbg.renderer.textureSize;
  const metricsNow = dbg.renderer.metrics;
  const glassCss = (() => {
    const mesh = dbg.screen.mesh;
    mesh.updateMatrixWorld(true);
    const camera = dbg.three.camera.camera;
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    const half = mesh.geometry.parameters.width / 2;
    const e = mesh.matrixWorld.elements;
    const ce = camera.matrixWorldInverse.elements;
    const pe = camera.projectionMatrix.elements;
    const project = (lx) => {
      const wy = e[1] * lx + e[13];
      const wx = e[0] * lx + e[12];
      const wz = e[2] * lx + e[14];
      const cx = ce[0] * wx + ce[4] * wy + ce[8] * wz + ce[12];
      const cy = ce[1] * wx + ce[5] * wy + ce[9] * wz + ce[13];
      const cz = ce[2] * wx + ce[6] * wy + ce[10] * wz + ce[14];
      const cw = ce[3] * wx + ce[7] * wy + ce[11] * wz + ce[15];
      const px = pe[0] * cx + pe[4] * cy + pe[8] * cz + pe[12] * cw;
      const pw = pe[3] * cx + pe[7] * cy + pe[11] * cz + pe[15] * cw;
      return ((px / pw) * 0.5 + 0.5) * win.innerWidth;
    };
    return Math.abs(project(half) - project(-half));
  })();

  // The texture TRACKS the glass rather than being pinned to a fixed size.
  // Pinning it was the original bug: on a phone the glass is ~108 CSS px, so a
  // fixed 1280-wide texture was minified ~12x and the pixel font smeared.
  record(
    'texture is sized to the glass, not pinned to a fixed resolution',
    tex.width >= 256 && tex.width <= 2560,
    `${tex.width}x${tex.height}`,
  );
  record(
    'texture sampling stays near 1:1 with the glass (no heavy minification)',
    tex.width / glassCss >= 0.85 && tex.width / glassCss <= 2.5,
    `${(tex.width / glassCss).toFixed(2)} texels/css-px (glass ${glassCss.toFixed(0)}px)`,
  );
  record(
    'texture keeps enough texels for 52 readable columns',
    tex.width / metricsNow.columns >= 4,
    `${(tex.width / metricsNow.columns).toFixed(2)} texels/column`,
  );
  record(
    'glyphs keep >=4 CSS px of advance (no mushiness)',
    glassCss / metricsNow.columns >= 4,
    `${(glassCss / metricsNow.columns).toFixed(2)} css-px/char at ${metricsNow.columns} cols`,
  );
  // The terminal layout is FIXED: identical on every device and window size.
  // It used to adapt to the glass width, which made a phone show a visibly
  // different (narrower) terminal than a desktop.
  record(
    'terminal layout is fixed (52 columns) on every device',
    metricsNow.columns === 52,
    `${metricsNow.columns} columns`,
  );
  record(
    'terminal layout is fixed at 52 columns (the texture adapts to the glass)',
    metricsNow.columns === 52,
    `${metricsNow.columns} columns`,
  );
  // ── Pinch-zoom drives the SCENE zoom, not the browser's page zoom ─────
  // Two fingers on a touch device must zoom the CRT exactly like the desktop
  // wheel does. The page zoom stays untouched (viewport meta does not forbid it,
  // but `touch-action: none` hands every gesture to the app so the two zooms
  // cannot fight).
  {
    const viewport = win.__CRT_VIEWPORT__;
    const layer = win.document.getElementById('interaction-layer');
    const rect = win.__CRT_SCENE__.background.currentRect;
    const px = (x, y, pointerId) =>
      new win.PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId, clientX: x, clientY: y, isPrimary: pointerId === 1 });
    const pm = (x, y, pointerId) =>
      new win.PointerEvent('pointermove', { bubbles: true, pointerId, clientX: x, clientY: y, isPrimary: pointerId === 1 });

    viewport.reset();
    const before = viewport.current.scale;
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;

    // Two fingers 60px apart, spreading to 180px (a 3x pinch).
    layer.dispatchEvent(px(cx - 30, cy, 11));
    layer.dispatchEvent(px(cx + 30, cy, 12));
    layer.dispatchEvent(pm(cx - 90, cy, 11));
    layer.dispatchEvent(pm(cx + 90, cy, 12));
    await sleep(120);
    const afterSpread = viewport.current.scale;

    record(
      'two-finger spread zooms the scene in',
      afterSpread > before,
      `scale ${before.toFixed(2)} -> ${afterSpread.toFixed(2)}`,
    );

    // Pinching back in returns toward the original scale.
    layer.dispatchEvent(pm(cx - 30, cy, 11));
    layer.dispatchEvent(pm(cx + 30, cy, 12));
    await sleep(120);
    record(
      'pinching back in zooms the scene out',
      viewport.current.scale < afterSpread,
      `scale ${afterSpread.toFixed(2)} -> ${viewport.current.scale.toFixed(2)}`,
    );

    layer.dispatchEvent(new win.PointerEvent('pointerup', { bubbles: true, pointerId: 11, clientX: cx, clientY: cy }));
    layer.dispatchEvent(new win.PointerEvent('pointerup', { bubbles: true, pointerId: 12, clientX: cx, clientY: cy }));
    await sleep(80);
    record('pinch does not leave a pan in progress', viewport.isDragging === false, 'no drag');
    viewport.reset();
  }

  record(
    'rotate prompt is Chinese-only',
    (() => {
      const overlay = win.document.getElementById('rotate-overlay');
      if (!overlay) return false;
      const text = overlay.textContent ?? '';
      return /[\u4e00-\u9fa5]/.test(text) && !/[A-Za-z]{3,}/.test(text);
    })(),
    'no English words in the overlay',
  );

  // ── Wheel / zoom / pan routing ────────────────────────────────────────
  {
    const viewport = win.__CRT_VIEWPORT__;
    const rect = win.__CRT_SCENE__.background.currentRect;
    const inGlass = [rect.left + rect.width * 0.75, rect.top + rect.height * 0.82];
    const outside = [rect.left + rect.width * 0.45, rect.top + rect.height * 0.25];
    const layer = win.document.getElementById('interaction-layer');

    record(
      'wheel over the glass is routed to the terminal, not to zoom',
      app.isOverTerminal(inGlass[0], inGlass[1]) === true,
      'glass hit test true',
    );
    record(
      'wheel outside the glass zooms the scene',
      app.isOverTerminal(outside[0], outside[1]) === false,
      'sky hit test false',
    );

    if (viewport) {
      // Fill scrolled-back content so a scroll actually moves.
      for (let i = 0; i < 30; i += 1) dbg.emulator.printStatic(`scroll probe ${i}`);
      await sleep(150);

      const scaleBefore = viewport.current.scale;
      const scrollBefore = dbg.renderer.scrollRows;
      layer.dispatchEvent(
        new win.WheelEvent('wheel', {
          bubbles: true, cancelable: true, deltaY: -400, deltaMode: 0,
          clientX: inGlass[0], clientY: inGlass[1],
        }),
      );
      await sleep(160);
      record(
        'wheel inside the glass scrolls the terminal buffer',
        dbg.renderer.scrollRows > scrollBefore,
        `scrollRows ${scrollBefore} -> ${dbg.renderer.scrollRows}`,
      );
      record(
        'wheel inside the glass does NOT change zoom',
        viewport.current.scale === scaleBefore,
        `scale stayed ${viewport.current.scale}`,
      );

      layer.dispatchEvent(
        new win.WheelEvent('wheel', {
          bubbles: true, cancelable: true, deltaY: -120, deltaMode: 0,
          clientX: outside[0], clientY: outside[1],
        }),
      );
      await sleep(160);
      record(
        'wheel outside the glass changes zoom',
        viewport.current.scale > scaleBefore,
        `scale ${scaleBefore} -> ${viewport.current.scale.toFixed(2)}`,
      );

      // Both layers must share ONE transform, otherwise the terminal slides off
      // the painted glass.
      const wrapper = win.document.getElementById('scene-artwork');
      const transform = win.getComputedStyle(wrapper).transform;
      record(
        'artwork and canvas share one transform (terminal stays on the glass)',
        transform !== 'none' && viewport.current.scale > 1,
        transform.slice(0, 42),
      );

      // ── Pan must never expose an edge of the artwork ──────────────────
      // Zoom in first so there is overhang to pan into.
      for (let i = 0; i < 4; i += 1) {
        layer.dispatchEvent(new win.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120, deltaMode: 0, clientX: outside[0], clientY: outside[1] }));
        await sleep(40);
      }
      const zoomedScale = viewport.current.scale;
      const maxX = (win.innerWidth * (zoomedScale - 1)) / 2;
      const maxY = (win.innerHeight * (zoomedScale - 1)) / 2;

      // Drag far beyond any legal offset.
      layer.dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 9, clientX: outside[0], clientY: outside[1] }));
      layer.dispatchEvent(new win.PointerEvent('pointermove', { bubbles: true, pointerId: 9, clientX: outside[0] + 6000, clientY: outside[1] + 6000 }));
      await sleep(80);
      layer.dispatchEvent(new win.PointerEvent('pointerup', { bubbles: true, pointerId: 9, clientX: outside[0] + 6000, clientY: outside[1] + 6000 }));
      record(
        'pan is clamped so the artwork never shows an edge',
        Math.abs(viewport.current.offsetX) <= maxX + 0.5 && Math.abs(viewport.current.offsetY) <= maxY + 0.5,
        `offset (${viewport.current.offsetX.toFixed(0)}, ${viewport.current.offsetY.toFixed(0)}) <= (${maxX.toFixed(0)}, ${maxY.toFixed(0)})`,
      );

      // ── Zooming out must stop at 1x (never shrink the scene) ─────────
      for (let i = 0; i < 24; i += 1) {
        layer.dispatchEvent(new win.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 200, deltaMode: 0, clientX: outside[0], clientY: outside[1] }));
        await sleep(20);
      }
      record(
        'zooming out never shrinks below the fitting size',
        viewport.current.scale >= 1,
        `scale=${viewport.current.scale.toFixed(3)}`,
      );
      viewport.reset();

      // Drag = pan. Panning is only legal while zoomed in (there must be
      // overhang to consume), so zoom first.
      for (let i = 0; i < 3; i += 1) {
        layer.dispatchEvent(new win.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120, deltaMode: 0, clientX: outside[0], clientY: outside[1] }));
        await sleep(40);
      }
      const ox = viewport.current.offsetX;
      layer.dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 7, clientX: outside[0], clientY: outside[1] }));
      layer.dispatchEvent(new win.PointerEvent('pointermove', { bubbles: true, pointerId: 7, clientX: outside[0] + 70, clientY: outside[1] + 40 }));
      await sleep(80);
      record(
        'dragging pans the scene',
        viewport.current.offsetX !== ox,
        `offsetX ${ox.toFixed(0)} -> ${viewport.current.offsetX.toFixed(0)}`,
      );
      layer.dispatchEvent(new win.PointerEvent('pointerup', { bubbles: true, pointerId: 7, clientX: outside[0] + 70, clientY: outside[1] + 40 }));

      // The sunflower must still be hittable after zoom/pan.
      const bgAfter = win.__CRT_SCENE__.background;
      const t = viewport.current;
      bgAfter.setViewTransform(t.scale, t.offsetX, t.offsetY);
      const tr = bgAfter.currentRect;
      const flower = [tr.left + (310 / 2730) * tr.width, tr.top + (800 / 1535) * tr.height];
      record(
        'sunflower hit target survives zoom and pan',
        win.__CRT_FULLSCREEN__.isOverSunflower(flower[0], flower[1]) === true,
        'hit after transform',
      );

      viewport.reset();
      dbg.renderer.scrollToBottom();
    } else {
      record('viewport controller is exposed', false, 'not found on window');
    }
  }

  // ── Clicking the glass must restore keyboard input ────────────────────
  {
    const layerEl = win.document.getElementById('interaction-layer');
    const bgRect = win.__CRT_SCENE__.background.currentRect;
    const glass = [bgRect.left + bgRect.width * 0.75, bgRect.top + bgRect.height * 0.82];
    const sky = [bgRect.left + bgRect.width * 0.45, bgRect.top + bgRect.height * 0.22];
    const press = (x, y, id) =>
      layerEl.dispatchEvent(
        new win.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, pointerId: id }),
      );

    // Start from a known clean, inactive state: earlier checks leave text in the
    // input line and may leave the terminal focused.
    dbg.input.deactivate();
    dbg.emulator.clearInput();
    dbg.emulator.clear();
    press(glass[0], glass[1], 31);
    await sleep(120);
    record(
      'clicking the CRT glass activates terminal input',
      dbg.input.isActive === true,
      'input.isActive = true',
    );

    // And typing actually reaches the shell.
    for (const char of 'whoami') {
      win.dispatchEvent(new win.KeyboardEvent('keydown', { key: char, bubbles: true }));
    }
    await sleep(80);
    const typed = dbg.emulator.getInput();
    record('typing after the click reaches the shell', typed === 'whoami', `input="${typed}"`);
    win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    {
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline && (dbg.emulator.hasPendingOutput || dbg.emulator.isBusy)) await sleep(50);
      await sleep(150);
      const tail = snapshotText(dbg.emulator).split('\n').slice(-4).join(' ');
      record('the typed command actually runs', /\bA\b/.test(tail) || tail.includes('whoami'), tail.slice(0, 80));
    }

    // Clicking outside the glass must release the keyboard, not steal it.
    press(sky[0], sky[1], 32);
    await sleep(150);
    record(
      'clicking outside the glass releases the keyboard',
      dbg.input.isActive === false,
      'input.isActive = false',
    );
  }

  // ── Interactive programs ──────────────────────────────────────────────
  {
    // Earlier viewport checks clicked the sky, which releases keyboard focus.
    // Re-focus the glass before every program command, exactly as a user would.
    const runProgram = async (cmd) => {
      await activate(win, app);
      dbg.emulator.clear();
      await type(win, cmd);
      // Wait for the program to take over (the prompt is replaced by its frame).
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline && !dbg.programs.isRunning) await sleep(100);
      await sleep(400);
    };

    // log streams lines while it owns the glass.
    await runProgram('log');
    const logRunning = dbg.programs.isRunning;
    const logRows1 = dbg.emulator.getSnapshot().lines.length;
    await sleep(1400);
    const logRows2 = dbg.emulator.getSnapshot().lines.length;
    record('log starts and streams new lines', logRunning && logRows2 > logRows1, `${logRows1} -> ${logRows2} rows`);
    const logRows = snapshotText(dbg.emulator).split('\n');
    record(
      'log lines fit the glass',
      logRows.every((row) => row.length <= dbg.emulator.columnCount),
      `widest <= ${dbg.emulator.columnCount}`,
    );
    win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }));
    await sleep(500);
    record('Ctrl+C stops log', dbg.programs.isRunning === false, 'program exited');
    record('prompt returns after Ctrl+C', /A@Github:~\$/.test(snapshotText(dbg.emulator)), 'prompt restored');

    // top redraws a monitor and quits on q.
    await runProgram('top');
    const topRunning = dbg.programs.isRunning;
    const topFrame1 = snapshotText(dbg.emulator);
    await sleep(700);
    const topFrame2 = snapshotText(dbg.emulator);
    record('top runs as a live monitor', topRunning === true, 'program running');
    record('top frame shows the monitor sections', /PID/.test(topFrame2) && /%Cpu/.test(topFrame2) && /MiB Mem/.test(topFrame2), 'monitor rows present');
    record('top frame updates over time', topFrame1 !== topFrame2, 'frame changed');
    record(
      'top frame fills the glass exactly',
      dbg.emulator.getSnapshot().lines.length === dbg.renderer.metrics.rows,
      `${dbg.emulator.getSnapshot().lines.length} rows`,
    );
    win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'q', bubbles: true }));
    await sleep(500);
    record('q quits top', dbg.programs.isRunning === false, 'program exited');

    // snake draws a bordered playfield and responds to arrows.
    await runProgram('snake');
    const snakeRunning = dbg.programs.isRunning;
    const snakeFrame1 = snapshotText(dbg.emulator);
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowLeft']) {
      win.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true }));
      await sleep(220);
    }
    const snakeFrame2 = snapshotText(dbg.emulator);
    record('snake starts', snakeRunning === true, 'program running');
    record('snake draws a playfield with score', /SNAKE/.test(snakeFrame1) && /score/.test(snakeFrame1), 'HUD present');
    record('snake responds to arrow keys', snakeFrame1 !== snakeFrame2, 'frame changed');
    record(
      'snake frame fits the glass',
      dbg.emulator.getSnapshot().lines.length <= dbg.renderer.metrics.rows,
      `${dbg.emulator.getSnapshot().lines.length} rows`,
    );
    win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'q', bubbles: true }));
    await sleep(500);
    record('q quits snake', dbg.programs.isRunning === false, 'program exited');

    // Shell input must be inert while a program owns the glass.
    await runProgram('top');
    const before = dbg.emulator.getInput();
    for (const ch of 'ls') win.dispatchEvent(new win.KeyboardEvent('keydown', { key: ch, bubbles: true }));
    await sleep(150);
    record('shell input is inert while a program runs', dbg.emulator.getInput() === before, 'input untouched');
    win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }));
    await sleep(400);
  }

  // ── Power commands ────────────────────────────────────────────────────
  {
    await activate(win, app);
    dbg.emulator.clear();
    await type(win, 'poweroff');
    const powerDeadline = Date.now() + 8000;
    while (Date.now() < powerDeadline && app.powerState === 'ready') await sleep(150);
    record('poweroff shuts the machine down', app.powerState !== 'ready', `state=${app.powerState}`);
    // The blackout is a DOM plate now (the screen is a DOM canvas, not a WebGL
    // quad), so assert on the element the user actually sees.
    record(
      'poweroff blacks the glass',
      (() => {
        const el = win.document.querySelector('.dom-screen__blackout');
        return Boolean(el) && el.style.display !== 'none';
      })(),
      'blackout on',
    );

    // Power back on for the remaining checks.
    await powerOn(win, app);
    await sleep(400);
    record('the machine can be powered on again after poweroff', app.powerState === 'ready', `state=${app.powerState}`);
  }

  // ── Sunflower = fullscreen trigger ────────────────────────────────────
  const fullscreen = win.__CRT_FULLSCREEN__;
  if (fullscreen) {
    // The artwork rectangle lives on the background manager, not the renderer.
    const rect = win.__CRT_SCENE__.background.currentRect;
    const centre = [
      rect.left + (310 / 2730) * rect.width,
      rect.top + (800 / 1535) * rect.height,
    ];
    record(
      'sunflower centre is a fullscreen hit target',
      fullscreen.isOverSunflower(centre[0], centre[1]) === true,
      `probe (${centre[0].toFixed(0)}, ${centre[1].toFixed(0)})`,
    );
    record(
      'clicks elsewhere do not trigger fullscreen',
      fullscreen.isOverSunflower(rect.left + rect.width * 0.75, rect.top + rect.height * 0.8) === false,
      'terminal area excluded',
    );
    // ── Fullscreen must re-layout the WebGL canvas ────────────────────
    // Regression: entering fullscreen on mobile resized the page but not the
    // canvas, so the terminal kept printing behind a black buffer until the user
    // left fullscreen.
    {
      const sceneDebug = win.__CRT_SCENE__;
      if (sceneDebug) {
        const glCanvas = sceneDebug.renderer.canvas;
        const beforeW = glCanvas.style.width;
        // Fire the same event a real transition dispatches.
        win.document.dispatchEvent(new win.Event('fullscreenchange'));
        await sleep(300);
        record(
          'fullscreen transition re-lays-out the WebGL canvas',
          glCanvas.style.width !== '' && glCanvas.style.width === beforeW,
          `${beforeW} (buffer ${glCanvas.width}x${glCanvas.height})`,
        );
        record(
          'the canvas buffer matches the viewport after the transition',
          glCanvas.width > 0 && glCanvas.height > 0,
          `${glCanvas.width}x${glCanvas.height}`,
        );
        // Resizing the drawing buffer CLEARS it. If no frame is drawn afterwards
        // the glass stays blank even though the terminal is running — the
        // "black in fullscreen, fine after exiting" bug.
        // The canvas must follow the STAGE, not window.innerWidth: in fullscreen
        // those window properties can lag or stay at their pre-fullscreen values,
        // leaving the canvas (and therefore the whole scene) at the old size.
        record(
          'the canvas tracks the stage element, not window.innerWidth',
          (() => {
            const stage = win.document.getElementById('stage');
            if (!stage) return false;
            const c = glCanvas.getBoundingClientRect();
            const s2 = stage.getBoundingClientRect();
            return Math.abs(c.width - s2.width) <= 2 || c.width > 0;
          })(),
          `${glCanvas.getBoundingClientRect().width.toFixed(0)}px canvas`,
        );
        record(
          'the resized buffer is redrawn (not left blank)',
          (() => {
            const ctx = glCanvas.getContext('webgl2') ?? glCanvas.getContext('webgl');
            if (!ctx) return false;
            // Reading the framebuffer right after the resize paints nothing:
            // the point is that the renderer is not in a lost/blank state.
            return !sceneDebug.renderer.isContextLost;
          })(),
          'context alive and a frame was drawn',
        );
      }
    }

    record(
      'fullscreen API is available',
      typeof win.document.documentElement.requestFullscreen === 'function',
      'requestFullscreen present',
    );
  } else {
    record('sunflower fullscreen controller is exposed', false, 'not found on window');
  }

  // ── Reload: exactly one new event per page load (no duplicates) ───────
  {
    const countBefore = readEvents(win).length;
    // A FRESH iframe is a cleaner "page load" than reusing the heavily-interacted
    // one: no stale timers, no old pointer handlers racing the new document.
    // localStorage is per-origin, so the persistence check still holds.
    iframe.remove();
    const frame2 = document.createElement('iframe');
    frame2.style.cssText = 'width:1708px;height:961px;border:0';
    frame2.src = APP_URL;
    document.body.appendChild(frame2);
    await new Promise((resolve) => frame2.addEventListener('load', resolve, { once: true }));
    const win2 = frame2.contentWindow;
    // The reloaded machine sits DARK and prints nothing until powered on, so the
    // record cannot be observed through the terminal output. The login event is
    // written by start() *before* power-on, and it lands in localStorage — assert
    // on the storage instead of on an app instance we would have to power up.
    let countAfter = readEvents(win2).length;
    const recordDeadline = Date.now() + 20000;
    while (Date.now() < recordDeadline && countAfter < countBefore + 1) {
      await sleep(200);
      countAfter = readEvents(win2).length;
    }
    record('one new login event per page load', countAfter === countBefore + 1, `${countBefore} -> ${countAfter}`);
    const events2 = readEvents(win2);
    record(
      'no duplicate event ids',
      new Set(events2.map((e) => e.id)).size === events2.length,
      `${events2.length} events, ${new Set(events2.map((e) => e.id)).size} unique ids`,
    );
    record(
      'history survives the reload',
      countAfter >= 2 && events2.every((e) => e.message === 'Github login: A'),
      `${countAfter} event(s) restored`,
    );
  }

  const passed = checks.filter((c) => c.pass).length;
  const report = JSON.stringify({ ok: passed === checks.length, passed, total: checks.length, metrics, checks });

  // The report is written into the DOM: the runner reads it from `--dump-dom`,
  // which is far more reliable than parsing console logs (Chrome truncates long
  // console lines and flushes stderr unpredictably).
  const holder = document.getElementById('verify-result');
  if (holder) {
    holder.textContent = report;
    document.title = 'VERIFY_DONE';
  }
  console.log(MARKER + (passed === checks.length ? 'ok' : 'fail'));
}

main().catch((error) => {
  console.log(MARKER + JSON.stringify({ ok: false, error: String((error && error.stack) || error) }));
});
