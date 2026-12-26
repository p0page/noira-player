// F2: real browser, simulated WebView host. DOM commit and the next frame
// are proxies; neither is a measurement of controller-to-panel latency.
export function summarize(samples) {
  function quantile(field, fraction) {
    const values=samples.map(row=>row[field]).sort((a,b)=>a-b);
    return Math.round(values[Math.ceil(values.length*fraction)-1]*10)/10;
  }
  return {samples:samples.length,tabP95:quantile('tab',.95),readyP95:quantile('ready',.95),
    frameP95:quantile('frame',.95),readyMedian:quantile('ready',.5)};
}

// Runs inside the browser. Observe the actual guide, focus and first-frame
// artwork rather than relying on an application "ready" callback.
export async function switchOnce({command,name,key,sequence}) {
  const start=performance.now();
  let tab,ready;
  await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{observer.disconnect();reject(Error('tab-timeout:'+name));},3500);
    const observer=new MutationObserver(()=>{
      if(document.querySelector('[aria-current=page]')?.dataset.focusKey!=='guide:'+name) return;
      tab??=performance.now()-start;
      const owner=document.activeElement;
      if(!owner.matches('main [data-focused=true]') || (key && owner.dataset.focusKey!==key)) return;
      ready=performance.now()-start;
      observer.disconnect();
      clearTimeout(timeout);
      resolve();
    });
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-current','data-focused']});
    for(const phase of ['pressed','released']) window.chrome.webview.dispatchEvent(new MessageEvent('message',{
      data:{type:'host.input',version:1,sequence:++sequence,source:'gamepad',command,phase,timestamp:Date.now()},
    }));
  });
  await new Promise(requestAnimationFrame);
  const frame=performance.now()-start;
  const owner=document.activeElement;
  const main=document.querySelector('main');
  const box=owner.getBoundingClientRect();
  const errors=[];
  if(document.querySelectorAll('main').length!==1 || document.querySelectorAll('[data-focused=true]').length!==1 ||
     !main?.contains(owner) || !owner.matches('[data-focused=true]') || (key && owner.dataset.focusKey!==key) ||
     !box.width || box.bottom<=0 || box.top>=innerHeight) errors.push('owner:'+name);
  const prior=window.tabNodes?.[name];
  if(prior && (prior.main!==main || prior.owner!==owner)) errors.push('remount:'+name);
  if(prior?.images?.some(([slot,img])=>!img.isConnected || slot.firstChild!==img || !img.naturalWidth))
    errors.push('art:'+name);
  await new Promise(requestAnimationFrame);
  if(owner!==document.activeElement || Math.abs(owner.getBoundingClientRect().top-box.top)>1)
    errors.push('unstable:'+name);
  return {name,command,tab,ready,frame,errors};
}

export async function measureTabs(browser,url,mount,{measure=false}={}) {
  const page=await browser.newPage({viewport:{width:1920,height:1080}});
  const errors=[],cold=[],warm=[];
  const report={errors,cold,warm};
  let requests=0;
  page.on('pageerror',()=>errors.push('page-error'));
  page.on('request',r=>{if(r.url().startsWith('https://media.test/')) requests++;});
  try {
    await mount(page,'tab-performance');
    await page.goto(url);
    await page.waitForFunction(()=>document.querySelectorAll('main [data-focus-key]').length===249 &&
      document.querySelector('main [data-focused=true] img')?.naturalWidth>0,null,{timeout:5000});
    // GC and heap snapshots change execution. Only the benchmark asks for them.
    const session=measure?await page.context().newCDPSession(page):null;
    async function memory() {
      await session.send('HeapProfiler.collectGarbage');
      const {nodes}=await session.send('Memory.getDOMCounters');
      return {nodes,heap:(await session.send('Runtime.getHeapUsage')).usedSize};
    }
    const entries=[
      ['home','home-card:resume:media:id0'],
      ['libraries','home-card:libraries:library:movies0'],
      ['favorites','favorite-card:id0'],
    ];
    let index=0,sequence=0;
    async function step(delta) {
      index=(index+delta+3)%3;
      const [name,key]=entries[index];
      const result=await page.evaluate(switchOnce,{
        name,key,sequence,command:delta===1?'rightShoulder':'leftShoulder',
      });
      sequence+=2;
      errors.push(...result.errors);
      return result;
    }
    for(const [name,key] of entries) {
      if(name!=='libraries') await page.waitForFunction(()=>document.activeElement.querySelector('img')?.naturalWidth>0,
        null,{timeout:4000});
      await page.evaluate(({name,key})=>{
        const owner=document.activeElement;
        if(owner.dataset.focusKey!==key) throw Error('wrong-initial-owner');
        window.tabNodes??={};
        const main=document.querySelector('main');
        const images=[...main.querySelectorAll('.artwork-slot > img')].filter(img=>img.naturalWidth)
          .map(img=>[img.parentElement,img]);
        window.tabNodes[name]={main,owner,images};
      },{name,key});
      cold.push(await step(1));
    }
    await page.waitForTimeout(350);
    if(measure) report.before=await memory();
    const startRequests=requests;
    for(let round=0;round<12;round++) {
      for(let i=0;i<3;i++) warm.push(await step(round%2?-1:1));
    }
    await page.evaluate(()=>{delete window.tabNodes;});
    if(measure) report.after=await memory();
    const summary=report.summary=summarize(warm);
    summary.extraRequests=requests-startRequests;
    if(summary.extraRequests) errors.push('refetch');
    if(measure) {
      summary.browser=browser.version();
      summary.nodeGrowth=Math.max(0,report.after.nodes-report.before.nodes);
      summary.heapGrowth=Math.max(0,report.after.heap-report.before.heap);
    }
  } catch(error) {
    errors.push(error.message.slice(0,200));
  } finally { await page.close(); }
  return {...report,status:errors.length?'fail':'pass'};
}
