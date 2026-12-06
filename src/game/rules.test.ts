import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function loadEngineFromIndexHtml() {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'index.html must contain an inline <script>');

  const noop = () => {};
  const stubEl = () => ({
    textContent: '',
    innerHTML: '',
    className: '',
    style: {},
    classList: { add: noop, remove: noop, toggle: noop },
    addEventListener: noop,
    appendChild: noop,
    blur: noop,
    getContext: () => ({
      imageSmoothingEnabled: false,
      fillRect: noop,
      strokeRect: noop,
      fillText: noop,
      beginPath: noop,
      arc: noop,
      fill: noop,
      stroke: noop,
      save: noop,
      restore: noop,
      translate: noop,
      scale: noop,
      drawImage: noop,
    }),
  });

  const sandbox: Record<string, unknown> = {
    window: {
      location: { search: '' },
      innerWidth: 1440,
      matchMedia: () => ({ matches: false }),
      addEventListener: noop,
      setInterval: () => 1,
    },
    document: {
      body: { dataset: {}, classList: { toggle: noop } },
      activeElement: null,
      hidden: false,
      createElement: stubEl,
      getElementById: stubEl,
      querySelectorAll: () => [],
      addEventListener: noop,
    },
    performance: { now: () => 0 },
    requestAnimationFrame: noop,
    clearInterval: noop,
    URLSearchParams,
    Math,
  };
  (sandbox.window as Record<string, unknown>).window = sandbox.window;

  vm.runInNewContext(scriptMatch[1], sandbox);
  const engine = (sandbox.window as Record<string, unknown>).__MANGLAR_ENGINE__ as {
    clamp: (v: number, min: number, max: number) => number;
    applyBalanceDelta: (b: number, d: number) => number;
    getBalanceStatus: (b: number) => { label: string; cls: string };
    aabbOverlap: (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => boolean;
    stepPlayerKinematics: (
      p: { vx: number; vy: number; facing: number; onGround: boolean; coyoteTimer: number; jumpBuffer: number },
      input: { left: boolean; right: boolean; jumpHeld: boolean; jumpJustPressed: boolean; jumpReleased: boolean },
      dt: number
    ) => { vx: number; vy: number; facing: number; coyoteTimer: number; jumpBuffer: number; jumped: boolean };
    LEVEL_STRINGS: string[][];
    QUESTIONS_BY_LEVEL: Record<number, Array<{ topic: string; question: string; options: string[]; correctIndex: number; explanation: string }>>;
    APA_REFERENCES: string[];
    FINAL_DECISION_OPTIONS: Array<{ id: string; isOptimal: boolean; balanceDelta: number; scoreDelta: number }>;
  };

  assert.ok(engine, 'Engine exports must be attached for verification');
  return engine;
}

const engine = loadEngineFromIndexHtml();

test('balance delta clamps cleanly between 0 and 100', () => {
  assert.equal(engine.applyBalanceDelta(70, 15), 85);
  assert.equal(engine.applyBalanceDelta(90, 15), 100);
  assert.equal(engine.applyBalanceDelta(10, -15), 0);
});

test('balance status labels pair color class with explicit text status', () => {
  assert.equal(engine.getBalanceStatus(85).label, 'ESTABLE');
  assert.equal(engine.getBalanceStatus(70).label, 'VULNERABLE');
  assert.equal(engine.getBalanceStatus(25).label, 'CRÍTICO');
});

test('player kinematics support coyote jump, jump cut, and gravity', () => {
  const start = { vx: 0, vy: 0, facing: 1, onGround: false, coyoteTimer: 0.08, jumpBuffer: 0 };
  const jumpResult = engine.stepPlayerKinematics(
    start,
    { left: false, right: true, jumpHeld: true, jumpJustPressed: true, jumpReleased: false },
    0.016
  );
  assert.equal(jumpResult.jumped, true);
  assert.ok(jumpResult.vy < -400, 'Coyote jump should trigger strong upward velocity');
  assert.equal(jumpResult.vx, 205);

  const cutResult = engine.stepPlayerKinematics(
    { vx: 205, vy: -400, facing: 1, onGround: false, coyoteTimer: 0, jumpBuffer: 0 },
    { left: false, right: true, jumpHeld: false, jumpJustPressed: false, jumpReleased: true },
    0.016
  );
  assert.ok(cutResult.vy > -200, 'Releasing jump early should cut upward velocity');
});

test('all 3 levels have valid geometry, clear spawn, reachable ? blocks, and crossable gaps', () => {
  assert.equal(engine.LEVEL_STRINGS.length, 3);

  engine.LEVEL_STRINGS.forEach((rows, idx) => {
    const width = rows[0].length;
    assert.equal(rows.length, 11, `Level ${idx + 1} must have 11 rows`);
    rows.forEach((r) => assert.equal(r.length, width, `Level ${idx + 1} rows must have equal width`));

    // Clear spawn columns 0..4 above ground row 9
    for (let c = 0; c <= 4; c++) {
      assert.equal(rows[9][c], '#', `Level ${idx + 1} col ${c} ground must be solid`);
      assert.equal(rows[8][c], '.', `Level ${idx + 1} col ${c} spawn lane must be clear`);
    }

    // Check max water gap <= 3 tiles on ground row 9
    let currentGap = 0;
    let maxGap = 0;
    for (let c = 0; c < width; c++) {
      if (rows[9][c] === '.') {
        currentGap++;
        maxGap = Math.max(maxGap, currentGap);
      } else {
        currentGap = 0;
      }
    }
    assert.ok(maxGap <= 3, `Level ${idx + 1} has uncrossable gap of ${maxGap} tiles`);

    // Ensure at least 4 '?' blocks and 1 goal 'F'
    let qCount = 0;
    let fCount = 0;
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < width; c++) {
        if (rows[r][c] === '?' || rows[r][c] === 'U') {
          if (rows[r][c] === '?') qCount++;
          assert.equal(rows[r + 1][c], '.', `Level ${idx + 1} '${rows[r][c]}' block at (${r},${c}) must be hittable from below`);
          assert.equal(rows[r + 2][c], '.', `Level ${idx + 1} '${rows[r][c]}' block at (${r},${c}) needs 2 tiles headroom`);
        }
        if (rows[r][c] === 'F') fCount++;
      }
    }
    assert.ok(qCount >= 4, `Level ${idx + 1} must have at least 4 '?' blocks`);
    assert.equal(fCount, 1, `Level ${idx + 1} must have exactly 1 flagpole 'F'`);
  });
});

test('curriculum content includes 12 ecology questions, 6 APA references, and optimal Option C decision', () => {
  assert.equal(engine.APA_REFERENCES.length, 6);
  for (const lvl of [1, 2, 3]) {
    assert.equal(engine.QUESTIONS_BY_LEVEL[lvl].length, 4);
    for (const q of engine.QUESTIONS_BY_LEVEL[lvl]) {
      assert.ok(q.options.length >= 3);
      assert.ok(q.correctIndex >= 0 && q.correctIndex < q.options.length);
      assert.ok(q.explanation.length > 20);
    }
  }
  const optC = engine.FINAL_DECISION_OPTIONS.find((o) => o.id === 'C');
  assert.ok(optC && optC.isOptimal === true && optC.balanceDelta > 0);
});
