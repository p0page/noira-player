import { readFileSync, readdirSync } from 'node:fs';
import { parseSync } from 'vite';
import { auditXaml, regions } from './focus-contract.mjs';

import declarations from '../src/focus/regions.json' with {type:'json'};

const bindings={};
for(const {owner,binding} of declarations){
  const list=bindings[owner]??=[];
  if(!list.includes(binding)) list.push(binding);
}
const pages=['Home','Details','Search','Favorites','Library'];
const routes=['home','libraries','library','search','favorites','details'];
const policies=new Set(['./focusPolicy','./globalInputPolicy','./entryPolicy','./regionNavigation']);

// No exceptions inside focus/: an adapter must not become another engine.
function checkAuthority(name,node,issues) {
  const field=n=>n?.computed?n.property.value:n?.property?.name;
  if(node.type==='Literal' && typeof node.value==='string' && node.value.startsWith('@noriginmedia/'))
    issues.add('direct-spatial-import');
  if(node.type==='NewExpression' && (node.callee.name??field(node.callee))==='KeyboardEvent')
    issues.add('synthetic-keyboard');
  if(name==='focus/focusRuntime') return;
  const target=node.type==='AssignmentExpression'?node.left:node.operator==='delete'?node.argument:null;
  if((field(target)==='focused' && field(target.object)==='dataset') ||
      (node.type==='JSXIdentifier' && node.name==='data-focused') ||
      (node.type==='CallExpression' && ['setAttribute','removeAttribute','toggleAttribute'].includes(field(node.callee)) &&
        node.arguments[0]?.value==='data-focused')) issues.add('owner-marker-write');
  if(node.type==='CallExpression' && field(node.callee)==='focus') issues.add('owner-focus-write');
}

// The DOM adapters may measure controls. Neither adapters nor policies own
// presentation. Policies must also remain executable without React or a DOM.
function checkFocusBoundary(name,program){
  const issues=new Set();
  const pure=name==='navigation/browseTabs' || policies.has(name.replace(/^focus\//,'./'));
  function walk(node){
    if(!node || typeof node!=='object') return;
    checkAuthority(name,node,issues);
    if(node.type==='ImportDeclaration' || node.type==='ExportNamedDeclaration' || node.type==='ExportAllDeclaration'){
      const path=node.source?.value;
      if(path && (/(^|\/)(components|pages)\//.test(path) || /\.(css|svg)$/.test(path))) issues.add('view-dependency');
      if(pure && path && node.importKind!=='type' && node.exportKind!=='type' &&
          !policies.has(path) && path!=='./regions.json' && path!=='../navigation/routes' && path!=='../navigation/browseTabs')
        issues.add('policy-dependency');
    }
    if(pure && node.type==='Identifier' && /^(window|document|getComputedStyle|ResizeObserver|MutationObserver)$/.test(node.name))
      issues.add('policy-dom');
    if((node.type==='Literal' || node.type==='JSXIdentifier') && /data-(active-row|focus-surface)/.test(node.value ?? node.name))
      issues.add('presentation-marker');
    for(const value of Object.values(node)) walk(value);
  }
  walk(program);
  return {issues:[...issues].map(issue=>name+':'+issue),local:[]};
}
// Count declarations, not data rows. Conditional actions must not disappear
// behind a fixture which happens to omit their state.
const registrations={
  'components/AuthViews':7,'components/ServerPicker':9,'components/ServerRoutes':3,'components/Guide':6,'components/SettingsPanel':5,
  'components/MediaCard':1,'components/MediaRow':1,
  'components/OrbitAction':1,'components/CatalogRecovery':1,
  'pages/SearchPage':1,'pages/DetailsPage':11,'pages/DetailsPanel':4,
};
export function scan(file,source){
  const {program,errors}=parseSync(file,source);
  if(errors.length) throw Error(file+': invalid TSX');
  const name=file.replace(/\.tsx?$/,''), found=[], issues=[], local=[];
  if(file.startsWith('focus/') || name==='navigation/browseTabs') return checkFocusBoundary(name,program);
  let controls=0;
  const violations=new Set();
  const code=node=>source.slice(node.start,node.end);
  function walk(node){
    if(!node || typeof node!=='object') return;
    checkAuthority(name,node,violations);
    if(name==='components/BrowseTabHost' && node.type==='ImportDeclaration' &&
        !['react','react-dom','../navigation/browseTabs','../navigation/pageBoundary','../focus/browseOwner']
          .includes(node.source.value)) violations.add('tab-host-dependency');
    if(name==='components/BrowseTabHost' && node.type==='Identifier' &&
        /^(restoreFocus|routeRequest|contentRestoreRequest|fetch|requestBridge|subscribeHostInput)$/.test(node.name))
      violations.add('tab-host-authority');
    if(node.type==='JSXOpeningElement'){
      const tag=code(node.name);
      if(['Focusable','OrbitAction','input','PointerShortcut'].includes(tag)) controls++;
      const attr=Object.fromEntries(node.attributes.filter(a=>a.name).map(a=>[code(a.name),a.value?code(a.value):'true']));
      if(tag==='PointerShortcut' && (!attr.ownerKey || !attr.action)) issues.push('unbound-shortcut');
      if(attr['data-pointer-command'] || attr['data-pointer-owner']) issues.push('manual-shortcut');
      if(tag==='FocusScope'){
        const key=attr.scopeKey?.slice(1,-1);
        found.push(key);
        if(!attr.orderedKeys || !regions.some(r=>r[1]===name)) issues.push('incomplete-scope:'+key);
      }
      if(['Focusable','OrbitAction'].includes(tag) && !attr.focusKey &&
        !(name==='components/OrbitAction' && code(node).includes('{...props}'))) issues.push('missing-key');
      if(/^(button|input|select|textarea|a|summary)$/.test(tag) || attr.tabIndex ||
        attr.contentEditable || /button|link|menuitem|checkbox|slider/.test(attr.role) || attr['data-focus-key']){
        const input=tag==='input' && attr['data-focus-key']==='{registration.focusKey}' &&
          source.includes('useFocusableInput(') && code(node).includes('{...registration.inputProps}');
        if(!input) local.push([tag,attr.className,attr.tabIndex,attr.key].join(':'));
      }
      if(attr['data-focus-scope']) issues.push('manual-scope');
      for(const prop of ['onKeyDown','onKeyDownCapture','onArrowPress','onKeyUp','onKeyUpCapture',
        'onFocusCapture','onBlurCapture','onFocus'])
        if(attr[prop]) local.push(prop+attr[prop]);
    }
    if(node.type==='CallExpression'){
      const callee=code(node.callee);
      if(/(?:^|\.)(?:scrollIntoView|scrollTo|scrollBy|focus|blur|setFocus|requestMoveFocus|requestInitialFocus|requestRestoreFocus|useFocusable|useNoiraFocusRegistry|useGlobalInputHandler|navigateByDirection)$/.test(callee) ||
         (callee.endsWith('addEventListener') && /^(key|focus|blur)/.test(node.arguments[0]?.value)))
        local.push(code(node).replace(/\s+/g,' '));
    }
    if(node.type==='Literal' && /^Arrow(Left|Right|Down|Up)$/.test(node.value)) local.push(node.value);
    if(node.type==='AssignmentExpression' && /\.(scrollLeft|scrollTop)$/.test(code(node.left))) local.push(code(node.left));
    if(node.type==='BinaryExpression' && code(node.left)==='currentRoute.kind' &&
        !routes.includes(node.right.value)) issues.push('new-route:'+code(node.right));
    for(const value of Object.values(node)) walk(value);
  }
  walk(program);
  if(controls!==(registrations[name]??0)) issues.push('changed-control-inventory:'+controls);
  if(name.endsWith('Page') && !pages.some(p=>name==='pages/'+p+'Page')) issues.push('unregistered-page');
  const expected=[...(bindings[name]??[])];
  for(const key of found){
    const index=expected.indexOf(key);
    if(index<0) issues.push('unmapped-scope:'+key); else expected.splice(index,1);
  }
  for(const key of expected) issues.push('missing-scope:'+key);
  if(local.length) issues.push('outside-focus-system');
  issues.push(...violations);
  return {issues:issues.map(x=>name+':'+x),local};
}
export function audit(){
  const src=new URL('../src/',import.meta.url);
  const issues=auditXaml(readFileSync(new URL('../../NoiraPlayer.App/Views/PlaybackPage.xaml',import.meta.url),'utf8'));
  for (const r of declarations) {
    if (r.type === 'grid' && (r.exits?.left?.length || r.exits?.right?.length))
      issues.push('horizontal-grid-exit:' + r.id);
    if (!['rail','tile','fixed','control','dialog'].includes(r.viewport)) issues.push('missing-viewport:'+r.id);
  }
  const debt={},owners=new Set([...Object.keys(bindings),...Object.keys(registrations),...pages.map(p=>'pages/'+p+'Page')]);
  for(const relative of readdirSync(src,{recursive:true})){
    const file=relative.replaceAll('\\','/');
    if(!/\.tsx?$/.test(file) || /\.(test|spec|d)\.tsx?$/.test(file)) continue;
    const result=scan(file,readFileSync(new URL(file,src),'utf8'));
    owners.delete(file.replace(/\.tsx?$/,''));
    issues.push(...result.issues);
    if(result.local.length) debt[file]=result.local;
  }
  for(const owner of owners) issues.push('missing-owner:'+owner);
  return {issues,debt,status:issues.length?'fail':'pass'};
}
