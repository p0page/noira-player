import declarations from '../src/focus/regions.json' with {type:'json'};

export const regions = declarations.map(r=>[r.id,r.owner,r.journey,new RegExp(r.keys)]);

export const nativeRegions = {
  launch:['StreamUrlBox','ManualStartButton'], header:['StopButton'], timeline:['ProgressSlider'],
  transport:['RouteButton','RetryButton','SourceButton','AudioButton','SeekBackButton','PauseButton','ResumeButton','SeekForwardButton','SubtitleButton','MoreButton'],
  drawer:['SourceBox','AudioStreamBox','SubtitleStreamBox','SubtitleEncodingBox','AudioSyncButton','InfoButton'],
  audioSync:['AudioDelaySlider','SaveDelayButton','SetDelayDefaultButton','FollowDefaultButton'],
  // A pointer alternative to Back, outside the directional row sequence.
  drawerPointer:['CloseOptionsButton'],
};
export function auditXaml(xaml) {
  const required=new Set(Object.values(nativeRegions).flat()), issues=[];
  for(const [tag] of xaml.replace(/<!--[\s\S]*?-->/g,'').matchAll(/<(?:\w+:)?(?:\w*Button|Slider|ComboBox|ListView|GridView|ToggleSwitch|TextBox|PasswordBox|ListBox)\b[^>]*>/g)) {
    const name=tag.match(/\bx:Name="([^"]+)"/)?.[1];
    if(!required.delete(name)) issues.push('unmapped-native:'+(name??tag.split(/\s/)[0]));
  }
  return [...issues,...[...required].map(k=>'missing-native:'+k)];
}

export function region(key) {
  return regions.find(([id])=>id.endsWith('*')?key.startsWith(id.slice(0,-1)):key===id);
}

// Count roles reached by an asserted input, not just nodes present in the DOM.
// Row items and list choices are interchangeable only within their own scope.
export function coverage(cases) {
  const role=({key,scope})=>{
    const id=region(scope)?.[0]??scope;
    if(/^(home-row:|library-grid:|library-recovery:|favorites-|search-results)/.test(id)) return id;
    return key?.replace(/^choice:\d+$/,'choice:item');
  };
  const rendered=new Set(),entered=new Set(),left=new Set();
  const untestedLeftEdges=new Set(declarations.filter(r=>r.type==='grid').map(r=>r.id));
  for(const {trace} of cases){
    let previous;
    for(const step of trace){
      for(const c of step.controls) rendered.add(role(c));
      if(step.issues.length || !step.active || step.expected!==step.active) {previous=null;continue;}
      const current=role({key:step.active,scope:step.scope});
      entered.add(current);
      if(previous && previous.active!==step.active) left.add(previous.role);
      if(previous && previous.active===step.active && previous.scope===step.scope &&
          ['ArrowLeft','moveLeft'].includes(step.action) &&
          previous.grid?.some(row=>row.items[0]?.key===step.active)) untestedLeftEdges.delete(current);
      previous={active:step.active,role:current,scope:step.scope,grid:step.grid};
    }
  }
  return {unreached:[...rendered].filter(k=>!entered.has(k)).sort(),
    noExit:[...entered].filter(k=>!left.has(k)).sort(),untestedLeftEdges:[...untestedLeftEdges]};
}

export function inspect({scopes,controls,active,lit,visible,modal,rows=[],types=[],shortcuts=[],viewport},expected) {
  const issues=[];
  if(viewport?.windowY) issues.push('document-scrolled');
  for(const id of scopes) if(!region(id)) issues.push('unknown-scope:'+id);
  for(const {id,type,policy} of types){
    if(!policy || declarations.find(d=>d.id===region(id)?.[0])?.viewport!==policy) issues.push('wrong-viewport:'+id);
    if(declarations.find(d=>d.id===region(id)?.[0])?.type!==type) issues.push('wrong-region-type:'+id);
  }
  const order=rows.map(row=>regions.indexOf(region(row.scope)));
  if(order.some((rank,i)=>i && rank<order[i-1])) issues.push('wrong-rail-order');
  for(const {scope,key} of controls) if(scope.startsWith('home-row:') &&
    !rows.some(row=>row.scope===scope && row.items.some(item=>item.key===key))) issues.push('unmeasured:'+key);
  if(new Set(scopes).size!==scopes.length) issues.push('duplicate-scope');
  for(const {scope,owner,command,tabIndex,registered} of shortcuts){
    if(tabIndex!==-1 || registered || !['previous','next','details'].includes(command) ||
      !owner || !controls.some(c=>c.scope===scope && c.key===owner)) issues.push('invalid-shortcut:'+command);
  }
  const keys=new Set();
  for(const {scope,key} of controls) {
    if(!key || !region(scope)?.[3].test(key)) issues.push('unmanaged:'+scope+'/'+key);
    if(keys.has(key)) issues.push('duplicate-key:'+key);
    keys.add(key);
  }
  if(expected!==active) issues.push('wrong-target');
  if(!keys.has(active) || !visible) issues.push('hidden-or-unowned');
  if(viewport){
    const {paint,clip,heading,cardOwner}=viewport;
    if(!cardOwner) issues.push('nested-card-focus');
    if(paint.top<clip.top-1 || paint.bottom>clip.bottom+1 ||
       paint.left<clip.left-1 || paint.right>clip.right+1) issues.push('clipped-visual');
    if(heading!=null && paint.bottom-heading<=clip.safeHeight && heading<clip.safeTop-1)
      issues.push('clipped-heading');
  }
  if(lit.length!==1 || lit[0]!==active) issues.push('highlight-mismatch');
  if(modal===false) issues.push('escaped-dialog');
  return [...new Set(issues)];
}

export function collectFocus() {
  const el=document.activeElement;
  const enabled=e=>!e.closest('[hidden],[inert]') && !e.matches(':disabled') && e.checkVisibility({visibilityProperty:true});
  const owner=e=>e.closest('[data-focus-scope]')?.dataset.focusScope??'';
  const candidates=[...document.querySelectorAll('button,input,select,textarea,a[href],[role=button],[contenteditable=true],[tabindex],[data-focus-key]')].filter(enabled);
  const shortcut=e=>e.matches('button[data-pointer-command]');
  const shortcuts=candidates.filter(shortcut).map(e=>({scope:owner(e),owner:e.dataset.pointerOwner,
    command:e.dataset.pointerCommand,tabIndex:e.tabIndex,registered:e.hasAttribute('data-focus-key')}));
  const controls=candidates.filter(e=>!shortcut(e))
    .map(e=>({scope:owner(e),key:e.dataset.focusKey??''}));
  const {left,top,right,bottom,width,height}=el.getBoundingClientRect();
  const front=document.elementFromPoint(left+width/2,top+height/2);
  const visible=enabled(el) && width>0 && height>0 && left>=-1 && top>=-1 &&
    right<=innerWidth+1 && bottom<=innerHeight+1 && el.contains(front) &&
    !el.closest('[aria-hidden=true]') && el.checkVisibility({opacityProperty:true});
  const dialog=document.querySelector('[role=dialog]:not([hidden])');
  const card=el.closest('.media-card')??el;
  // Use painted card rectangles (not the application's model or animated button).
  const mounted=[...document.querySelectorAll('[data-focus-scope]')].filter(enabled);
  const types=mounted.map(e=>({id:e.dataset.focusScope,type:e.dataset.focusRegion,policy:e.dataset.focusViewport}));
  // Artwork lifts and captions follow it independently of the button's layout box.
  const parts=[...card.querySelectorAll('.media-card__artwork,.media-card__copy')];
  const rects=(parts.length?parts:[card]).map(node=>node.getBoundingClientRect());
  const leftEdge=Math.min(...rects.map(r=>r.left)), topEdge=Math.min(...rects.map(r=>r.top));
  const paint=new DOMRect(leftEdge,topEdge,Math.max(...rects.map(r=>r.right))-leftEdge,
    Math.max(...rects.map(r=>r.bottom))-topEdge).toJSON();
  const panel=el.closest('[role=dialog]');
  const cover=panel ? (el.closest('header')?null:panel.querySelector('header'))
    : el.closest('.guide')?null:el.closest('.tv-shell')?.querySelector('.guide:not([hidden])');
  const safeTop=cover?.getBoundingClientRect().bottom??0;
  const safeBottom=card.matches('.media-card') ? innerHeight*.95 : innerHeight;
  const clip={top:safeTop,bottom:safeBottom,left:0,right:innerWidth,safeTop,safeHeight:safeBottom-safeTop};
  for(let node=card.parentElement;node && node!==document.body;node=node.parentElement){
    const style=getComputedStyle(node),rect=node.getBoundingClientRect();
    if(style.overflowY!=='visible'){
      clip.top=Math.max(clip.top,rect.top);
      clip.bottom=Math.min(clip.bottom,rect.bottom);
    }
    if(style.overflowX!=='visible'){
      clip.left=Math.max(clip.left,rect.left);
      clip.right=Math.min(clip.right,rect.right);
    }
  }
  const heading=card.closest('.media-row')?.querySelector('h2')?.getBoundingClientRect().top;
  const viewport={paint,clip,heading,cardOwner:card===el,windowY:window.scrollY,
    focusBounds:document.querySelector('[data-focused=true] [data-focus-bounds]')?.getBoundingClientRect().toJSON(),
    scrollY:document.querySelector('main')?.scrollTop??0,
    front:front?.tagName,opaque:el.checkVisibility({opacityProperty:true})};
  const rows=mounted.filter(e=>e.dataset.focusScope.startsWith('home-row:')).map(row=>{
    const items=[...row.querySelectorAll('[data-focus-key]')].filter(enabled).map(control=>{
      const rect=(control.closest('.media-card')??control).getBoundingClientRect();
      return {key:control.dataset.focusKey,x:rect.left+rect.width/2};
    }).sort((a,b)=>a.x-b.x);
    return {scope:row.dataset.focusScope,y:row.getBoundingClientRect().top,items};
  }).filter(row=>row.items.length).sort((a,b)=>a.y-b.y);
  // Infer grid lines from actual tile positions, independently of CSS track count.
  const grid=[];
  const container=el.closest('.library-page__grid');
  if(container){
    for(const item of container.querySelectorAll('.library-page__item')){
      const control=item.querySelector('[data-focus-key]');
      if(!control || !enabled(control)) continue;
      const rect=item.getBoundingClientRect();
      let line=grid.find(r=>Math.abs(r.y-rect.top)<1);
      if(!line) grid.push(line={scope:owner(control),y:rect.top,items:[]});
      line.items.push({key:control.dataset.focusKey,x:rect.left+rect.width/2});
    }
    grid.sort((a,b)=>a.y-b.y);
    for(const line of grid) line.items.sort((a,b)=>a.x-b.x);
  }
  return {types,rows,grid,viewport,bounds:card.getBoundingClientRect().toJSON(),scrollLeft:card.closest('.media-row__track')?.scrollLeft,
    scopes:mounted.map(e=>e.dataset.focusScope),
    controls,shortcuts,active:el.dataset.focusKey??'',scope:owner(el),visible,
    lit:[...document.querySelectorAll('[data-focus-key][data-focused=true]')].filter(enabled).map(e=>e.dataset.focusKey),
    modal:dialog?dialog.contains(el):null};
}

// Predict before dispatch. A reverse edge is valid for one movement only.
export function projectedTarget(trace,action){
  const last=trace.at(-1), prior=trace.at(-2);
  if(!last || !action.startsWith('Arrow')) return;
  const isGrid=/^(library-grid:|favorites-results$|search-results$)/.test(last.scope);
  if(!isGrid && !last.scope.startsWith('home-row:')) return;
  const lines=isGrid?last.grid:last.rows;
  const i=lines.findIndex(r=>r.items.some(item=>item.key===last.active)), row=lines[i];
  const j=row?.items.findIndex(c=>c.key===last.active);
  if(!row || j<0) throw Error('missing origin rectangle');
  if(action==='ArrowLeft' || action==='ArrowRight')
    return row.items[j+(action==='ArrowLeft'?-1:1)]?.key??last.active;
  const up=action==='ArrowUp', adjacent=lines[i+(up?-1:1)];
  if(!adjacent) return up?undefined:last.active;
  const identity=step=>JSON.stringify((isGrid?step.grid:step.rows).map(r=>r.items.map(item=>item.key)));
  if(last.action===(up?'ArrowDown':'ArrowUp') && prior?.scope===adjacent.scope &&
    identity(prior)===identity(last)) return prior.active;
  const distance=item=>Math.abs(row.items[j].x-item.x);
  return [...adjacent.items].sort((a,b)=>distance(a)-distance(b))[0].key;
}
