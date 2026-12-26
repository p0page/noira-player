// Render the existing Noira brand and login screen from the unpacked WebCode.
// No Emby connection, real user profile, injected catalog or artwork.
import { chromium } from 'playwright-core';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, join, basename } from 'node:path';
import { digest } from '../../../tools/harness/identity.mjs';

const dir = resolve(process.argv[2]);
const receipt = JSON.parse(await readFile(join(dir,'receipt.json'),'utf8'));
if (digest(await readFile(receipt.package)) !== receipt.sha256) throw Error('MSIX hash mismatch');
const output = await mkdtemp(join(dir,'listing-'));
const assets = [];
const origin = 'https://app.noira.local';
const browser = await chromium.launch(process.env.NOIRA_CHROMIUM
  ? { executablePath: process.env.NOIRA_CHROMIUM } : { channel: 'msedge' });
try {
  for (const language of ['zh-CN','en-US']) {
    const page = await browser.newPage({viewport:{width:1920,height:1080}, reducedMotion:'reduce', locale:language});
    const errors = [];
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>errors.push(e.name));
    await page.route('**/*',async route=>{
      const url = new URL(route.request().url());
      if (url.origin !== origin || !/^\/(index\.html|assets\/[\w.-]+\.(css|js))$/.test(url.pathname)) {
        errors.push('unexpected-resource');
        return route.abort();
      }
      return route.fulfill({path:join(dir,'verify','WebCode',url.pathname)});
    });
    await page.addInitScript(language=>{
      const host = new EventTarget();
      host.postMessage = ({id,type})=>{
        if(type==='host.ready') return;
        if(type!=='auth.bootstrap') throw Error('unexpected bridge command');
        queueMicrotask(()=>host.dispatchEvent(new MessageEvent('message',{data:{id,ok:true,
          result:{session:null,isXbox:true,language}}})));
      };
      (window.chrome ??= {}).webview = host;
    },language);
    await page.goto(origin+'/index.html');
    await page.waitForSelector('[data-focus-key="auth:server-url"][data-focused=true]');
    await page.evaluate(()=>document.fonts.ready);
    const capture = async (file,scope,extra={})=>{
      const png = await page.screenshot({animations:'disabled',type:'png'});
      if (errors.length) throw Error(errors.join(','));
      if (scope==='brand') {
        const visible=await page.evaluate(async ({url,title,wide})=>{
          const img=new Image();
          img.src=url;
          await img.decode();
          const canvas=document.createElement('canvas');
          canvas.width=img.width;
          canvas.height=img.height;
          const ctx=canvas.getContext('2d');
          ctx.drawImage(img,0,0);
          function bright(y,h){
            const pixels=ctx.getImageData(0,y,img.width,h).data;
            let count=0;
            for(let i=0;i<pixels.length;i+=4)
              if(pixels[i]>210 && pixels[i+1]>210 && pixels[i+2]>210) count++;
            return count/(pixels.length/4);
          }
          return title ? bright(title.top,title.bottom-title.top)>.03 &&
            bright(0,title.top)>.015 : bright(0,img.height)>(wide ? .035 : .12);
        },{url:'data:image/png;base64,'+png.toString('base64'),title:extra.title,wide:page.viewportSize().width>300});
        if(!visible) throw Error('Missing brand artwork or wordmark: '+file);
      }
      await writeFile(join(output,file),png,{flag:'wx'});
      assets.push({file,scope,...extra,...page.viewportSize(),sha256:digest(png)});
    };
    if (!await page.evaluate(lang=>document.documentElement.lang===lang &&
        [...document.querySelectorAll('.login-form input')].every(i=>!i.value) &&
        document.querySelector('#address-help').clientHeight <= parseFloat(getComputedStyle(document.querySelector('#address-help')).lineHeight)+1 &&
        document.querySelector('.login-form h1')?.innerText===(lang==='zh-CN'?'连接服务器':'Connect to Emby') &&
        document.querySelector('[data-focus-key="auth:http"]:enabled') &&
        document.querySelector('[data-focus-key="auth:https"]:enabled')?.getAttribute('aria-pressed')==='true' &&
        document.querySelector('[data-focus-key="auth:language"]')?.innerText===(lang==='zh-CN'?'简体中文':'English'),language))
      throw Error('Unexpected login state');
    await capture('sign-in-'+language+'.png','web-preview',{language});
    // Exercise the actual Release bundle, with no network or login attempt.
    const http = page.locator('[data-focus-key="auth:http"]');
    await http.click();
    await page.waitForFunction(() =>
      document.querySelector('[data-focus-key="auth:http"]')?.getAttribute('aria-pressed') === 'true' &&
      document.querySelector('#address-help')?.textContent.includes('HTTP'));
    const help = await page.locator('#address-help').evaluate(el =>
      el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1);
    if (!help) throw Error('Clipped LAN connection note');
    await page.locator('[data-focus-key="auth:https"]').click();
    if(language==='zh-CN'){
      // Isolate a copy only after the unmodified login view has been captured.
      await page.evaluate(()=>{
        const mark=document.querySelector('.login-brand').cloneNode(true);
        mark.querySelector('span:last-child').textContent='NOIRA PLAYER';
        document.body.replaceChildren(mark);
      });
      await page.addStyleTag({content:`
        html,body { margin:0; min-width:0; overflow:hidden; background:#05050c }
        body > .login-brand { display:grid; position:absolute; inset:0; width:100vw; height:100vh;
          align-content:center; padding-bottom:20vh; box-sizing:border-box;
          font-size:min(10vw,9vh); font-weight:600; letter-spacing:.33em;
          text-indent:.33em; gap:.38em; background:radial-gradient(ellipse at 50% 36%,#211747,#05050c 78%); }
        .login-brand .launch-mark {width:min(37vw,33vh)}
        .login-brand span:last-child {font-size:.62em;letter-spacing:.16em;text-indent:.16em;white-space:nowrap}
        body[data-art="xbox-hero.png"] .login-brand span:last-child {font-size:.86em;letter-spacing:.26em;text-indent:.26em}
        .login-sky {width:max(140vw,128vh);height:max(140vw,128vh);top:40%;transform:translateY(-50%)}
        .login-ripple {opacity:.16}
        .login-light {transform-origin:center; transform:rotate(-18deg)}
        .login-light:nth-last-child(2) {transform:rotate(-4deg)}
        .login-light:last-child {transform:rotate(-49deg)}
        body[data-art="xbox-key.png"] .login-brand span:last-child {
          width:100%; padding:.1em 0; text-align:center;
          background:linear-gradient(90deg,#49229199,#150c3999,#49229199);
          border-block:1px solid #bcacff69;
        }
        body[data-art="xbox-hero.png"] > .login-brand {letter-spacing:.46em;text-indent:.46em}
        body[data-art^="promo-"] .login-brand span:last-child { display:none }
        body[data-art^="promo-"] .login-brand .launch-mark { width:53vh }
        body[data-art^="promo-"] .login-sky { top:40%;width:160vh;height:160vh }
        body[data-art="promo-square.png"] > .login-brand { padding-bottom:0 }
        body[data-art="promo-square.png"] .login-brand .launch-mark { width:66vh }
        body[data-art="promo-square.png"] .login-sky { top:50% }
        @media(max-width:300px) {
          body > .login-brand {padding:0;background:#05070a}
          .login-brand .launch-mark {width:77vw;filter:none}
          .login-sky,.login-brand span:last-child {display:none}
        }`});
      for (const [file,width,height] of [['poster.png',720,1080],['box.png',1080,1080],['tile.png',300,300],
          ['xbox-key.png',584,800],['xbox-hero.png',1920,1080],['promo-square.png',1080,1080],['promo-wide.png',1920,1080]]) {
        await page.evaluate(name=>document.body.dataset.art=name,file);
        await page.setViewportSize({width,height});
        await page.waitForFunction(size=>innerWidth===size.width && innerHeight===size.height,{width,height});
        await page.waitForFunction(size=>Math.abs(parseFloat(getComputedStyle(document.querySelector('.login-brand')).fontSize)
          - Math.min(size.width*.10,size.height*.09)) < .1,{width,height});
        await page.evaluate(()=>document.fonts.ready);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const title = await page.evaluate(()=>{
          const el=document.querySelector('.login-brand span:last-child');
          if (!el.getClientRects().length) return null;
          const range=document.createRange();
          range.selectNodeContents(el);
          const {top,bottom,left,right}=range.getBoundingClientRect();
          return {text:el.textContent,top,bottom,left,right};
        });
        const noText=width===300 || file.startsWith('promo-');
        if(noText && title) throw Error('Wordmark must be hidden: '+file);
        if(!noText && (title?.text!=='NOIRA PLAYER' || title.top<=height/3 || title.bottom<=title.top || title.bottom>height*2/3 ||
          title.left<0 || title.right>width || title.right-title.left<Math.min(width,height)*.40)) throw Error('Invalid title placement: '+JSON.stringify(title));
        await capture(file,'brand',noText?{}:{title});
      }
    }
    await page.close();
  }
} finally { await browser.close(); }
const result={msix:receipt.sha256,folder:basename(output),assets};
await writeFile(join(output,'manifest.json'),JSON.stringify(result,null,2),{flag:'wx'});
console.log(JSON.stringify(result));
