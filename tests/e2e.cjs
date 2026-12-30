const { chromium } = require('/var/tmp/sand-playwright-runtime/f2b882fbe93d45930d3cc441d51be8ea/node_modules/playwright-core');
const path = require('path');
const BASE = 'http://127.0.0.1:3477/';
const IMG = (n) => path.join(__dirname, 'images', n);
const SHOTS = path.join(__dirname, '..', 'screenshots');
const results = { errors: [], checks: [], e2e: {} };
function check(name, cond, detail) { results.checks.push({ name, pass: !!cond, detail }); }

function attach(page, tag) {
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') results.errors.push(tag + ' console.' + m.type() + ': ' + m.text()); });
  page.on('pageerror', e => results.errors.push(tag + ' pageerror: ' + e.message));
  page.on('requestfailed', r => results.errors.push(tag + ' requestfailed: ' + r.url()));
  page.on('response', r => { if (r.status() >= 400) results.errors.push(tag + ' http ' + r.status() + ' ' + r.url()); });
}
async function overflow(page) {
  return page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, bw: document.body.scrollWidth }));
}
async function latinLeftovers(page) {
  // In Arabic UI, look for Latin words in visible text (allowed: MobileNet, Epochs term in tooltip? none, D1.2, D2.3, English button)
  return page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const bad = []; let n;
    while ((n = walker.nextNode())) {
      const el = n.parentElement; if (!el || el.closest('[hidden]') || el.offsetParent === null && el.tagName !== 'BODY') continue;
      if (el.closest('#langSwitch')) continue;
      const txt = n.textContent.trim();
      const words = txt.match(/[A-Za-z]{2,}/g) || [];
      const leftover = words.filter(w => !['MobileNet', 'SDAIA'].includes(w));
      if (leftover.length) bad.push(txt);
    }
    return bad;
  });
}
async function arabicLeftovers(page) {
  return page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const bad = []; let n;
    while ((n = walker.nextNode())) {
      const el = n.parentElement; if (!el || el.closest('[hidden]')) continue;
      if (el.closest('#langSwitch')) continue;
      if (/[\u0600-\u06FF]/.test(n.textContent)) bad.push(n.textContent.trim());
    }
    return bad;
  });
}

const windowHintAr = "وجّه الكاميرا إلى شيء واحد داخل فصلك واجعله واضحًا في وسط الصورة. تجنّب تصوير الأشخاص والأسماء.";
const windowHintEn = "Point the camera at one classroom object and keep it clear in the center of the frame. Avoid photographing people or names.";

async function uploadToClass(page, idx, files) {
  const input = page.locator('.class-card').nth(idx).locator('input[type=file]');
  await input.setInputFiles(files.map(IMG));
  await page.waitForFunction(([i, n]) => window.__schoolTrainer.snapshot().classes[i].n >= n, [idx, files.length]);
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });

  // ---------- Matrix: modes x langs x viewports ----------
  const vps = [{ w: 1280, h: 900, name: 'desktop' }, { w: 390, h: 844, name: 'mobile' }];
  for (const vp of vps) for (const mode of ['guided', 'clean']) for (const lang of ['ar', 'en']) {
    const tag = [vp.name, mode, lang].join('/');
    const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, permissions: ['camera'], isMobile: vp.w < 500, hasTouch: vp.w < 500 });
    const page = await ctx.newPage(); attach(page, tag);
    await page.goto(BASE + 'index.html?mode=' + mode + '&lang=' + lang);
    await page.waitForFunction(() => window.__schoolTrainer && window.__schoolTrainer.state.mobilenet, null, { timeout: 60000 });
    const info = await page.evaluate(() => ({
      dir: document.documentElement.dir, lang: document.documentElement.lang,
      stepsVisible: !document.getElementById('stepsPanel').hidden,
      stepCount: document.querySelectorAll('#stepsPanel .step').length,
      tips: document.querySelectorAll('.tip-btn').length,
      nudges: document.querySelectorAll('.nudge').length,
      hints: [...document.querySelectorAll('.hint-text')].filter(e => !e.hidden).length,
      modePressed: [document.getElementById('modeGuided').getAttribute('aria-pressed'), document.getElementById('modeClean').getAttribute('aria-pressed')],
      trainDisabled: document.getElementById('trainBtn').disabled,
      guard: document.getElementById('guardrail').textContent,
      title: document.title,
      font: getComputedStyle(document.body).fontFamily,
    }));
    const ov = await overflow(page);
    check(tag + ' dir/lang', info.dir === (lang === 'ar' ? 'rtl' : 'ltr') && info.lang === lang, info.dir + '/' + info.lang);
    if (mode === 'guided') check(tag + ' guided has steps+tooltips', info.stepsVisible && info.stepCount === 4 && info.tips >= 5 && info.hints === 3, JSON.stringify(info));
    else check(tag + ' clean has no steps/tooltips/nudges/hints', !info.stepsVisible && info.tips === 0 && info.nudges === 0 && info.hints === 0, JSON.stringify(info));
    check(tag + ' train disabled initially', info.trainDisabled, info.guard);
    check(tag + ' guardrail message shown', info.guard.length > 5, info.guard);
    check(tag + ' no horizontal overflow', ov.sw <= ov.cw && ov.bw <= ov.cw, JSON.stringify(ov));
    const left = lang === 'ar' ? await latinLeftovers(page) : await arabicLeftovers(page);
    check(tag + ' no untranslated strings', left.length === 0, JSON.stringify(left));
    const scope = await page.evaluate(() => {
      const attrs = [...document.querySelectorAll('[title],[aria-label],[alt],[placeholder]')]
        .map(e => ['title','aria-label','alt','placeholder'].map(a => e.getAttribute(a) || '').join(' ')).join(' ');
      const classes = window.__schoolTrainer.snapshot().classes.map(c => c.name);
      return {
        classes,
        heading: document.getElementById('appTitle').textContent,
        text: [document.title, document.body.innerText, attrs, ...[...document.querySelectorAll('.class-card input[type=text]')].map(e => e.value)].join('\n'),
        localized: JSON.stringify(window.I18N[document.documentElement.lang]),
        comps: document.getElementById('compList').textContent,
        camera: document.querySelector('.class-card [data-act=cam]').textContent,
        firstAction: document.querySelector('.class-actions button, .class-actions label').matches('[data-act=cam]'),
      };
    });
    const expectedClasses = lang === 'ar' ? ['كتاب', 'قلم', 'حقيبة مدرسية', 'كرسي', 'سبورة'] : ['Book', 'Pen', 'School bag', 'Chair', 'Whiteboard'];
    const expectedTitle = lang === 'ar' ? 'علّم الحاسب يتعرّف على مدرستك' : 'Teach a computer to recognize your school';
    check(tag + ' school title and default classes', info.title === expectedTitle && scope.heading === expectedTitle && JSON.stringify(scope.classes) === JSON.stringify(expectedClasses), JSON.stringify({title: info.title, classes: scope.classes}));
    const outside = /riyadh|landmark|kingdom centre|faisal|masmak|kafd|diriyah|الرياض|معالم|معلم من|برج|الدرعية|المصمك/i;
    check(tag + ' school-only copy and tooltips', !outside.test(scope.text) && !outside.test(scope.localized));
    check(tag + ' encourages camera for classroom objects', scope.firstAction && scope.camera === (lang === 'ar' ? 'التقاط بالكاميرا' : 'Take a photo') && (mode === 'clean' || (lang === 'ar' ? scope.text.includes('كاميرا جهازك') : scope.text.includes('Use your device camera'))));
    check(tag + ' keeps SDAIA mapping', scope.comps.includes('D2.3') && scope.comps.includes('D1.2'));
    await page.locator('.class-card').nth(0).locator('[data-act=cam]').click();
    await page.click('#camAllow');
    await page.waitForFunction(() => document.getElementById('camVideo').videoWidth > 0, null, {timeout: 10000});
    const camModal = await page.evaluate(() => ({
      open: !document.getElementById('camModal').hidden,
      hint: document.getElementById('camHint').textContent,
      sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth
    }));
    check(tag + ' camera opens with classroom privacy hint', camModal.open && camModal.hint === (lang === 'ar' ? windowHintAr : windowHintEn) && camModal.sw <= camModal.cw, JSON.stringify(camModal));
    await page.click('#camClose');
    await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); window.scrollTo(0, 0); });
    await page.mouse.move(0, 0);
    if (vp.name === 'mobile' && mode === 'guided' && lang === 'ar') await page.screenshot({ path: path.join(SHOTS, 'guided-arabic-mobile.png'), fullPage: true });
    if (vp.name === 'desktop' && mode === 'clean' && lang === 'en') await page.screenshot({ path: path.join(SHOTS, 'clean-english-desktop.png'), fullPage: true });
    if (vp.name === 'desktop' && mode === 'guided' && lang === 'en') await page.screenshot({ path: path.join(SHOTS, 'guided-english-desktop.png'), fullPage: true });
    if (vp.name === 'mobile' && mode === 'clean' && lang === 'ar') await page.screenshot({ path: path.join(SHOTS, 'clean-arabic-mobile.png'), fullPage: true });
    results[tag] = info;
    await ctx.close();
  }

  // entry pages
  {
    const ctx = await browser.newContext(); const page = await ctx.newPage(); attach(page, 'entry');
    await page.goto(BASE + 'clean.html'); await page.waitForURL(/mode=clean/);
    check('clean.html redirects to ?mode=clean', (await page.evaluate(() => window.__schoolTrainer.state.mode)) === 'clean');
    await page.goto(BASE + 'guided.html'); await page.waitForURL(/mode=guided/);
    check('guided.html redirects to ?mode=guided', (await page.evaluate(() => window.__schoolTrainer.state.mode)) === 'guided');
    await page.goto(BASE + 'index.html');
    check('index defaults to guided + Arabic', await page.evaluate(() => window.__schoolTrainer.state.mode === 'guided' && window.__schoolTrainer.state.lang === 'ar'));
    await ctx.close();
  }

  // ---------- E2E guided Arabic desktop ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage(); attach(page, 'e2e');
    page.on('dialog', d => d.accept());
    await page.goto(BASE + 'index.html?mode=guided&lang=ar');
    await page.waitForFunction(() => window.__schoolTrainer.state.mobilenet, null, { timeout: 60000 });

    // delete 3 default classes, keep Book (0) and Chair (3)
    for (const i of [4, 2, 1]) { await page.locator('.class-card').nth(i).locator('[data-act=del]').click(); }
    let snap = await page.evaluate(() => window.__schoolTrainer.snapshot());
    check('delete classes works', snap.classes.length === 2, JSON.stringify(snap.classes));

    // add + rename a class
    await page.click('#addClassBtn');
    const newInput = page.locator('.class-card').nth(2).locator('input[type=text]');
    await newInput.fill('طاولة'); await newInput.press('Tab');
    snap = await page.evaluate(() => window.__schoolTrainer.snapshot());
    check('add + rename class works', snap.classes.length === 3 && snap.classes[2].name === 'طاولة', JSON.stringify(snap.classes));
    await page.locator('.class-card').nth(2).locator('[data-act=del]').click();

    // guardrail: 2 images each -> blocked
    await uploadToClass(page, 0, ['book_train_0.png', 'book_train_1.png']);
    await uploadToClass(page, 1, ['chair_train_0.png', 'chair_train_1.png']);
    let guard = await page.textContent('#guardrail');
    check('guardrail blocks <3 images per class', (await page.isDisabled('#trainBtn')) && /3/.test(guard), guard);
    results.e2e.guardFew = guard;
    const fewNudges = await page.locator('#dataNudges .nudge').allTextContents();
    check('guided nudge: too few images', fewNudges.some(s => s.includes('فقط')), JSON.stringify(fewNudges));

    // 8 vs 3 -> unbalanced nudge
    await uploadToClass(page, 0, [2,3,4,5,6,7].map(i => 'book_train_' + i + '.png'));
    await uploadToClass(page, 1, ['chair_train_2.png']);
    guard = await page.textContent('#guardrail');
    check('guardrail passes with >=3 per class', !(await page.isDisabled('#trainBtn')), guard);
    results.e2e.guardOk = guard;
    const unb = await page.locator('#dataNudges .nudge').allTextContents();
    check('guided nudge: unbalanced classes', unb.some(s => s.includes('غير متوازنة')), JSON.stringify(unb));
    await uploadToClass(page, 1, [3,4,5,6,7].map(i => 'chair_train_' + i + '.png'));

    // tooltip check
    await page.locator('.tip-btn[data-tip=epoch]').first().hover();
    const tipVisible = await page.evaluate(() => { const t = document.getElementById('tooltip'); return !t.hidden && t.textContent.length > 10 ? t.textContent : null; });
    check('guided tooltip appears on hover', !!tipVisible, tipVisible);
    await page.mouse.move(0, 0);

    // train
    const t0 = Date.now();
    await page.click('#trainBtn');
    await page.waitForFunction(() => window.__schoolTrainer.state.trained && !window.__schoolTrainer.state.training, null, { timeout: 180000 });
    results.e2e.trainSeconds = (Date.now() - t0) / 1000;
    snap = await page.evaluate(() => window.__schoolTrainer.snapshot());
    results.e2e.history = snap.history;
    results.e2e.finalAcc = snap.finalAcc; results.e2e.finalLoss = snap.finalLoss;
    results.e2e.trainStatus = await page.textContent('#trainStatus');
    const prog = await page.getAttribute('#progressBar', 'aria-valuenow');
    check('progress bar reaches 100%', prog === '100', prog);
    check('chart has one point per epoch', snap.history.length === 20, snap.history.length);
    await page.locator('#chartWrap').scrollIntoViewIfNeeded();
    await page.locator('#trainSection').screenshot({ path: path.join(SHOTS, 'training-chart.png') });

    // predictions
    results.e2e.predictions = [];
    for (const [file, expect] of [['book_test_100.png', 0], ['chair_test_100.png', 1], ['book_test_101.png', 0], ['chair_test_101.png', 1], ['book_test_102.png', 0], ['chair_test_102.png', 1]]) {
      await page.setInputFiles('#testFile', IMG(file));
      await page.waitForFunction(() => window.__schoolTrainer.snapshot().prediction && document.getElementById('testStatus').textContent.length > 0 && !document.getElementById('testResult').hidden, null, { timeout: 30000 });
      await page.waitForTimeout(200);
      snap = await page.evaluate(() => window.__schoolTrainer.snapshot());
      const p = snap.prediction; const best = p.probs.indexOf(Math.max(...p.probs));
      results.e2e.predictions.push({ file, predicted: p.names[best], expected: snap.classes[expect].name, confidence: p.probs[best], probs: Object.fromEntries(p.names.map((n, i) => [n, p.probs[i]])) });
      if (file === 'chair_test_100.png') {
        results.e2e.predictionStatusAr = await page.textContent('#testStatus');
        await page.locator('#testSection').screenshot({ path: path.join(SHOTS, 'prediction-result.png') });
      }
    }
    const correct = results.e2e.predictions.filter(p => p.predicted === p.expected).length;
    results.e2e.testAccuracy = correct + '/' + results.e2e.predictions.length;
    check('desktop e2e: all held-out school images classified correctly', correct === 6, results.e2e.testAccuracy);

    // switch to English, check prediction text re-rendered
    await page.click('#langEn');
    results.e2e.predictionStatusEn = await page.textContent('#testStatus');
    check('language switch keeps classes and updates dir', await page.evaluate(() => document.documentElement.dir === 'ltr' && window.__schoolTrainer.snapshot().classes.length === 2));
    let left = await arabicLeftovers(page); check('e2e English: no Arabic leftovers', left.length === 0, JSON.stringify(left));
    const ovE = await overflow(page); check('e2e desktop no overflow', ovE.sw <= ovE.cw, JSON.stringify(ovE));

    // switch to clean: no tooltips/nudges/steps
    await page.click('#modeClean');
    const cleanInfo = await page.evaluate(() => ({ steps: !document.getElementById('stepsPanel').hidden, tips: document.querySelectorAll('.tip-btn').length, nudges: document.querySelectorAll('.nudge').length, url: location.search }));
    check('switching to clean removes steps/tooltips/nudges', !cleanInfo.steps && cleanInfo.tips === 0 && cleanInfo.nudges === 0, JSON.stringify(cleanInfo));

    // stale: add an image after training -> test disabled + message
    await page.locator('.class-card').nth(0).locator('input[type=file]').setInputFiles(IMG('book_test_102.png'));
    await page.waitForTimeout(300);
    check('stale model blocks testing until retrained', (await page.isDisabled('#testFile')) && /Train again|Train/.test(await page.textContent('#testStatus')), await page.textContent('#testStatus'));

    // bad file
    await page.locator('.class-card').nth(0).locator('input[type=file]').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
    await page.waitForTimeout(300);
    check('bad image file shows message', /could not be read/.test(await page.textContent('#guardrail')), await page.textContent('#guardrail'));
    await ctx.close();
  }

  // ---------- Mobile guided Arabic: full flow + webcam ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['camera'] });
    const page = await ctx.newPage(); attach(page, 'mobile-e2e');
    await page.goto(BASE + 'index.html?mode=guided&lang=ar');
    await page.waitForFunction(() => window.__schoolTrainer.state.mobilenet, null, { timeout: 60000 });
    await page.locator('.class-card').nth(0).locator('[data-act=cam]').click();
    await page.click('#camAllow');
    await page.waitForTimeout(1500);
    const camOk = await page.evaluate(() => { const v = document.getElementById('camVideo'); return { open: !document.getElementById('camModal').hidden, w: v.videoWidth, err: document.getElementById('camError').textContent }; });
    results.e2e.webcam = camOk;
    if (camOk.w > 0) {
      await page.click('#camCapture');
      await page.waitForTimeout(800);
      const n = await page.evaluate(() => window.__schoolTrainer.snapshot().classes[0].n);
      check('webcam capture adds image to class', n === 1, n);
    } else {
      check('webcam capture adds image to class', false, JSON.stringify(camOk));
      await page.click('#camClose');
    }
    await uploadToClass(page, 0, [0,1,2,3].map(i => 'book_train_' + i + '.png'));
    await uploadToClass(page, 3, [0,1,2,3].map(i => 'chair_train_' + i + '.png'));
    for (const i of [4, 2, 1]) await page.locator('.class-card').nth(i).locator('[data-act=del]').click().catch(()=>{});
    // deleting classes with images triggers confirm; accept via dialog handler
    await page.click('#trainBtn');
    await page.waitForFunction(() => window.__schoolTrainer.state.trained && !window.__schoolTrainer.state.training, null, { timeout: 180000 });
    await page.setInputFiles('#testFile', IMG('book_test_100.png'));
    await page.waitForFunction(() => !document.getElementById('testResult').hidden, null, { timeout: 30000 });
    const snap = await page.evaluate(() => window.__schoolTrainer.snapshot());
    const p = snap.prediction; const best = p.probs.indexOf(Math.max(...p.probs));
    check('mobile e2e: held-out book classified correctly', p.names[best] === 'كتاب', JSON.stringify(p));
    results.e2e.mobilePrediction = { predicted: p.names[best], confidence: p.probs[best], classes: snap.classes };
    const ov = await overflow(page); check('mobile e2e no overflow', ov.sw <= ov.cw, JSON.stringify(ov));
    const left = await latinLeftovers(page); check('mobile e2e Arabic: no Latin leftovers', left.length === 0, JSON.stringify(left));
    await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); window.scrollTo(0, 0); });
    await page.mouse.move(0, 0);
    await page.screenshot({ path: path.join(SHOTS, 'guided-arabic-mobile-trained.png'), fullPage: true });
    // tooltip tap on mobile
    await page.locator('.tip-btn[data-tip=confidence]').first().tap();
    const tv = await page.evaluate(() => { const t = document.getElementById('tooltip'); const r = t.getBoundingClientRect(); return { shown: !t.hidden, left: r.left, right: r.right, vw: innerWidth }; });
    check('mobile tooltip tap shows and stays on screen', tv.shown && tv.left >= 0 && tv.right <= tv.vw, JSON.stringify(tv));
    await ctx.close();
  }

  await require('./consent.cjs')({ browser, BASE, IMG, SHOTS, check, attach, results });

  await browser.close();
  check('no browser errors or failed requests', results.errors.length === 0, JSON.stringify(results.errors));
  console.log(JSON.stringify(results, null, 1));
  if (results.checks.some(c => !c.pass) || results.errors.length) process.exitCode = 1;
})().catch(e => { console.error('TEST CRASH', e); console.log(JSON.stringify(results, null, 1)); process.exit(1); });
