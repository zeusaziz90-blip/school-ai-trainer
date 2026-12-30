
const path = require('path');

module.exports = async function consentTests({ browser, BASE, IMG, SHOTS, check, attach, results }) {
  const labels = {
    ar: {
      q: 'هل تريد تشغيل الكاميرا؟', on: 'تشغيل الكاميرا', off: 'إبقاؤها مغلقة (رفع صور)',
      stop: 'إيقاف الكاميرا', privacy: 'كل شيء يعمل على هذا الجهاز، ولا تُرفع أي صور إلى الإنترنت.'
    },
    en: {
      q: 'Turn the camera on?', on: 'Camera on', off: 'Keep off (upload photos)',
      stop: 'Turn camera off', privacy: 'Everything runs on this device, and no photos are uploaded.'
    }
  };
  const network = [];
  let websocketCount = 0;

  for (const vp of [{w:1280,h:900,name:'desktop'},{w:390,h:844,name:'mobile'}])
  for (const mode of ['guided','clean'])
  for (const lang of ['ar','en']) {
    const tag = 'consent ' + [vp.name,mode,lang].join('/');
    const ctx = await browser.newContext({viewport:{width:vp.w,height:vp.h},isMobile:vp.w<500,hasTouch:vp.w<500,permissions:['camera']});
    await ctx.addInitScript(() => {
      const c = window.__camTest = {calls:0, streams:[], mode:'real', release:null};
      const md = navigator.mediaDevices;
      const original = md && md.getUserMedia ? md.getUserMedia.bind(md) : null;
      const wrapped = async function(constraints) {
        c.calls++;
        const mode = c.mode;
        if (mode === 'denied' || mode === 'missing' || mode === 'busy') {
          const name = mode === 'denied' ? 'NotAllowedError' : mode === 'missing' ? 'NotFoundError' : 'NotReadableError';
          throw new DOMException('Test camera error',' ' && name);
        }
        const stream = await original(constraints);
        // Add a second track to ensure every track is stopped.
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 16;
        if (canvas.captureStream) {
          canvas.getContext('2d').fillRect(0,0,16,16);
          canvas.captureStream().getTracks().forEach(tr => stream.addTrack(tr));
        }
        c.streams.push(stream);
        if (mode === 'delay') await new Promise(resolve => { c.release = resolve; });
        return stream;
      };
      if (md) Object.defineProperty(md,'getUserMedia',{configurable:true,writable:true,value:wrapped});
    });
    const page = await ctx.newPage();
    attach(page,tag);
    page.on('request', req => {
      const url=req.url();
      if (/^(data|blob):/.test(url)) return;
      const u=new URL(url);
      network.push({method:req.method(),origin:u.origin,path:u.pathname,search:u.search,body:req.postDataBuffer() ? req.postDataBuffer().length : 0});
    });
    page.on('websocket',()=>websocketCount++);
    await page.goto(BASE + mode + '.html');
    await page.waitForURL(new RegExp('mode='+mode));
    await page.waitForFunction(()=>window.__schoolTrainer && window.__schoolTrainer.state.mobilenet,null,{timeout:60000});
    await page.click(lang==='en'?'#langEn':'#langAr');
    const L=labels[lang];
    const snap=()=>page.evaluate(()=>({
      calls:window.__camTest.calls,
      tracks:window.__camTest.streams.at(-1)?.getTracks().map(t=>t.readyState)||[],
      allEnded:window.__camTest.streams.every(s=>s.getTracks().every(t=>t.readyState==='ended')),
      video:!!document.getElementById('camVideo').srcObject,
      open:!document.getElementById('camModal').hidden,
      n:window.__schoolTrainer.snapshot().classes.map(c=>c.n)
    }));
    const open=async(i=0)=>page.locator('.class-card').nth(i).locator('[data-act=cam]').click();
    const ready=()=>page.waitForFunction(()=>{
      const v=document.getElementById('camVideo');
      return !document.getElementById('camModal').hidden && v.srcObject && v.videoWidth>0 && !document.getElementById('camCapture').disabled;
    },null,{timeout:10000});

    let s=await snap();
    check(tag+' page load does not request camera',s.calls===0&&!s.open,JSON.stringify(s));
    await open(0);
    await page.waitForTimeout(150);
    const prompt=await page.evaluate(()=>{
      const box=document.querySelector('#camModal .modal-box');
      const rect=box.getBoundingClientRect();
      const buttons=[...box.querySelectorAll('button')].filter(b=>b.getClientRects().length);
      return {
        title:document.getElementById('camTitle').textContent,
        on:document.getElementById('camAllow').textContent,
        off:document.getElementById('camDecline').textContent,
        privacy:document.getElementById('camPrivacy').textContent,
        privacyVisible:!!document.getElementById('camPrivacy').getClientRects().length,
        buttonCount:buttons.length,
        dir:getComputedStyle(box).direction,
        align:getComputedStyle(box).textAlign,
        titleAlign:getComputedStyle(document.getElementById('camTitle')).textAlign,
        fits:rect.left>=0&&rect.top>=0&&rect.right<=innerWidth&&rect.bottom<=innerHeight&&box.scrollWidth<=box.clientWidth,
        buttonsFit:buttons.every(b=>{const r=b.getBoundingClientRect();return r.left>=rect.left&&r.right<=rect.right&&r.height>=44;}),
        videoVisible:!!document.getElementById('camVideo').getClientRects().length
      };
    });
    s=await snap();
    check(tag+' asks before requesting camera',s.open&&s.calls===0&&!s.video&&!prompt.videoVisible,JSON.stringify({s,prompt}));
    check(tag+' bilingual consent text and privacy line',prompt.title===L.q&&prompt.on===L.on&&prompt.off===L.off&&prompt.buttonCount===2&&prompt.privacy===L.privacy&&prompt.privacyVisible,JSON.stringify(prompt));
    check(tag+' consent dialog fits and follows direction',prompt.fits&&prompt.buttonsFit&&prompt.dir===(lang==='ar'?'rtl':'ltr'),JSON.stringify(prompt));
    if(vp.name==='mobile'&&lang==='ar') await page.screenshot({path:path.join(SHOTS,'camera-consent-'+mode+'-arabic-mobile.png')});

    // Keep off opens the upload picker for the chosen class.
    const chooserP=page.waitForEvent('filechooser',{timeout:10000});
    // Use a fresh page dialog? Close this one below is unnecessary; decline directly.
    await page.click('#camDecline');
    let chooser=await chooserP;
    await chooser.setFiles(IMG('book_train_0.png'));
    await page.waitForFunction(()=>window.__schoolTrainer.snapshot().classes[0].n===1);
    s=await snap();
    check(tag+' keep off uploads without camera',s.calls===0&&!s.open&&s.n[0]===1&&chooser.isMultiple(),JSON.stringify(s));
    check(tag+' upload fallback notice visible',await page.isVisible('#uploadNotice'));

    // Escape dismisses without camera access.
    await open(1);
    await page.keyboard.press('Escape');
    s=await snap();
    check(tag+' dismissing consent keeps camera off',s.calls===0&&!s.open,JSON.stringify(s));

    // Approve, then explicitly turn off.
    await open(1);
    const other=lang==='ar'?'en':'ar';
    await page.evaluate(l=>document.getElementById(l==='en'?'langEn':'langAr').click(),other);
    const switched=await page.textContent('#camTitle');
    await page.evaluate(l=>document.getElementById(l==='en'?'langEn':'langAr').click(),lang);
    s=await snap();
    check(tag+' language switch preserves open consent',switched===labels[other].q&&s.calls===0&&(await page.textContent('#camTitle'))===L.q);

    await page.click('#camAllow');
    await ready();
    s=await snap();
    check(tag+' approval starts camera once',s.calls===1&&s.video&&s.tracks.length>=1&&s.tracks.every(t=>t==='live'),JSON.stringify(s));
    const offInfo=await page.evaluate(()=>{
      const b=document.getElementById('camOff'),r=b.getBoundingClientRect();
      return {text:b.textContent,visible:r.width>0&&r.height>=44&&r.top>=0&&r.left>=0&&r.bottom<=innerHeight&&r.right<=innerWidth,
        hit:document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===b};
    });
    check(tag+' turn-off button visible while active',offInfo.visible&&offInfo.hit&&offInfo.text===L.stop,JSON.stringify(offInfo));
    await page.click('#camOff');
    s=await snap();
    check(tag+' turn off stops all tracks',!s.open&&!s.video&&s.allEnded,JSON.stringify(s));

    // Capture also releases the camera.
    await open(1);
    const previousCalls=(await snap()).calls;
    check(tag+' reopening asks again',previousCalls===1&&await page.isVisible('#camConsent'));
    await page.click('#camAllow');
    await ready();
    await page.click('#camCapture');
    await page.waitForFunction(()=>window.__schoolTrainer.snapshot().classes[1].n===1);
    s=await snap();
    check(tag+' capture adds photo and stops tracks',s.n[1]===1&&!s.open&&!s.video&&s.allEnded,JSON.stringify(s));

    // Cancel while permission is pending; late stream must be stopped.
    await page.evaluate(()=>{window.__camTest.mode='delay';});
    await open(0);
    await page.click('#camAllow');
    await page.waitForFunction(()=>typeof window.__camTest.release==='function');
    check(tag+' can turn off while waiting for permission',await page.isVisible('#camOff'));
    await page.click('#camOff');
    await page.evaluate(()=>{window.__camTest.release();window.__camTest.mode='real';});
    await page.waitForTimeout(150);
    s=await snap();
    check(tag+' late camera stream is stopped after cancellation',!s.open&&!s.video&&s.allEnded,JSON.stringify(s));

    // Failure fallbacks.
    for(const failure of ['denied','missing','busy','unsupported']){
      await page.evaluate(f=>{
        window.__camTest.mode=f;
        if(f==='unsupported') Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:undefined});
      },failure);
      const before=await snap();
      const index=2;
      await open(index);
      const asked=await page.isVisible('#camConsent');
      const afterOpen=await snap();
      await page.click('#camAllow');
      await page.waitForFunction(()=>!document.getElementById('camFallbackActions').hidden);
      const fb=await page.evaluate(()=>({
        message:document.getElementById('camError').textContent,
        expected:window.I18N[document.documentElement.lang][
          window.__camTest.mode==='denied'?'camDenied':window.__camTest.mode==='busy'?'camError':'camMissing'
        ],
        upload:!!document.getElementById('camUpload').getClientRects().length,
        fits:document.querySelector('.modal-box').scrollWidth<=document.querySelector('.modal-box').clientWidth
      }));
      const fp=page.waitForEvent('filechooser',{timeout:10000});
      await page.click('#camUpload');
      chooser=await fp;
      await chooser.setFiles(IMG('chair_train_0.png'));
      await page.waitForFunction(([i,n])=>window.__schoolTrainer.snapshot().classes[i].n===n+1,[index,before.n[index]]);
      s=await snap();
      check(tag+' '+failure+' falls back to upload',
        asked&&afterOpen.calls===before.calls&&fb.message===fb.expected&&fb.message.length>0&&fb.upload&&fb.fits&&!s.open&&s.allEnded,
        JSON.stringify({fb,s}));
    }
    await ctx.close();
  }

  // Exercise privacy monitoring across full training and testing as well.
  {
    const tag='consent trained test camera';
    const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,permissions:['camera']});
    await ctx.addInitScript(()=>{
      window.__calls=0; window.__streams=[];
      const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia=async c=>{window.__calls++;const s=await original(c);window.__streams.push(s);return s;};
    });
    const page=await ctx.newPage();attach(page,tag);
    page.on('request',req=>{
      if(/^(data|blob):/.test(req.url()))return;
      const u=new URL(req.url());
      network.push({method:req.method(),origin:u.origin,path:u.pathname,search:u.search,body:req.postDataBuffer()?req.postDataBuffer().length:0});
    });
    page.on('websocket',()=>websocketCount++);
    await page.goto(BASE+'index.html?mode=clean&lang=ar');
    await page.waitForFunction(()=>window.__schoolTrainer&&window.__schoolTrainer.state.mobilenet);
    for(const i of [4,2,1]) await page.locator('.class-card').nth(i).locator('[data-act=del]').click();
    await page.locator('.class-card').nth(0).locator('input[type=file]').setInputFiles([0,1,2].map(i=>IMG('book_train_'+i+'.png')));
    await page.locator('.class-card').nth(1).locator('input[type=file]').setInputFiles([0,1,2].map(i=>IMG('chair_train_'+i+'.png')));
    await page.waitForFunction(()=>!document.getElementById('trainBtn').disabled);
    await page.fill('#epochsInput','5');
    await page.fill('#epochsInput','5');
    await page.click('#trainBtn');
    await page.waitForFunction(()=>window.__schoolTrainer.state.trained&&!window.__schoolTrainer.state.training,null,{timeout:180000});

    await page.click('#testCamBtn');
    check(tag+' asks before starting',await page.isVisible('#camConsent')&&(await page.evaluate(()=>window.__calls))===0);
    await page.click('#camAllow');
    await page.waitForFunction(()=>{const v=document.getElementById('camVideo');return v.srcObject&&v.videoWidth>0;});
    // Simulate leaving the page.
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
    check(tag+' leaving page stops tracks',await page.evaluate(()=>document.getElementById('camModal').hidden&&window.__streams.every(s=>s.getTracks().every(t=>t.readyState==='ended'))));

    await page.click('#testCamBtn');
    await page.click('#camAllow');
    await page.waitForFunction(()=>{const v=document.getElementById('camVideo');return v.srcObject&&v.videoWidth>0;});
    await page.click('#camCapture');
    await page.waitForFunction(()=>!!window.__schoolTrainer.snapshot().prediction);
    check(tag+' camera capture classifies test image',await page.evaluate(()=>window.__streams.every(s=>s.getTracks().every(t=>t.readyState==='ended'))));

    await page.click('#testCamBtn');
    const fp=page.waitForEvent('filechooser');
    await page.click('#camDecline');
    const chooser=await fp;
    await chooser.setFiles(IMG('chair_test_100.png'));
    await page.waitForFunction(()=>document.getElementById('testStatus').textContent.includes('كرسي'));
    check(tag+' declined test camera accepts uploaded image',!chooser.isMultiple()&&(await page.evaluate(()=>window.__calls))===2);
    await ctx.close();
  }

  const base=new URL(BASE);
  const allowed=p=>/^(index\.html|guided\.html|clean\.html|css\/styles\.css|js\/(app|i18n)\.js|vendor\/tf\.min\.js|vendor\/mobilenet\/(model\.json|group1-shard[1-4]of4)|favicon\.ico)$/.test(p);
  const bad=network.filter(r=>r.method!=='GET'||r.body!==0||r.origin!==base.origin||!allowed(r.path.slice(base.pathname.length))||(r.search&&!/^\?(mode=(guided|clean)&lang=(ar|en)|mode=(guided|clean)&?|lang=(ar|en)&?|v=consent1)(&(mode=(guided|clean)|lang=(ar|en)))*$/.test(r.search)));
  results.e2e.consentNetwork={requests:network.length,methods:[...new Set(network.map(r=>r.method))],paths:[...new Set(network.map(r=>r.path))].sort(),webSockets:websocketCount,suspicious:bad};
  check('privacy: only same-origin GET requests for app and model files; no image uploads',network.length>0&&bad.length===0&&websocketCount===0,JSON.stringify(results.e2e.consentNetwork));
};
