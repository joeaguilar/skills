'use strict';
const $ = selector => document.querySelector(selector);
const esc = value => String(value).replace(/[&<>"']/g, char =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[char]);
const symbols = {
  down:'M5 9l7 7 7-7', right:'M9 5l7 7-7 7', left:'M15 5l-7 7 7 7',
  check:'M4 12l5 5L20 6', ok:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
  current:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  later:'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0', diamond:'M12 2l10 10-10 10L2 12z',
  question:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M9 9a3 3 0 0 1 6 0c0 2-3 2-3 5 M12 17v.1',
  change:'M3 4v6h6 M4 10a8 8 0 1 1 1 8',
  copy:'M9 8h11v13H9zM15 5V3H4v13h2',
  disk:'M3 4h14l4 4v12H3zM8 4v5h7V4 M8 20v-7h8v7',
  zoom:'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  close:'M6 6l12 12M18 6L6 18', note:'M4 4h16v13H9l-5 4zM8 9h8M8 13h5'
};
const icon = key => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + symbols[key] + '"/></svg>';
const button = (action, label, style='btn') =>
  '<button type="button" class="'+style+'" data-do="'+action+'">'+label+'</button>';
const labels = {approve:'Approved', changes:'Changes requested', reopen:'Reopened', answer:'Answered', note:'Note added'};
const fileMode = location.protocol === 'file:';
const storeKey = 'workstream:examples:v1';
let events = [], token = '', saving = false, connected = false, memoryOnly = false;
let project, demo, step, page, simulation, frame = 0, filtered = false, timer;
const cache = new Map();
const idOf = item => project + '/' + item.key;
const infoFor = item => simulation.items[item.key];
const revision = item => infoFor(item).revision;
const records = item => events.filter(e => e.id === idOf(item) && e.revision === revision(item) && !simulation.log.has(e));
const verdict = item => infoFor(item).decision;
const waiting = item => infoFor(item).ready;
const queue = () => demo.steps.filter(waiting);
const url = key => '#' + project + '/' + key;
const date = at => new Date(at).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
function state(item) {
  const model=infoFor(item);
  if (simulation.active===item.key) return ['working','current',simulation.phase==='pausing'?'Pausing':'Working'];
  const action = verdict(item)?.action;
  if (action === 'approve' || action === 'answer') return ['ok', 'ok', labels[action]];
  if (model.done) return ['ok','ok','Verified'];
  if (model.ready) return item.kind==='question'?['wait','question','Needs an answer']:['wait','diamond','Ready for review'];
  if (model.queued || model.followUp) return ['change','change',model.followUp?'Follow-up queued':'Revision queued'];
  if (item.kind==='laterReview') return ['later','diamond','Future review'];
  if (model.blocked.length) return ['later','later','Waiting'];
  if (model.parts) return ['working','current','Part '+model.parts+' of '+model.total+' done'];
  return item.key===simulation.next?['working','current','Next up']:['later','later','Upcoming'];
}
function toast(text) {
  clearTimeout(timer);
  $('#toast').textContent = text;
  timer = setTimeout(() => { $('#toast').textContent=''; }, 3300);
}
function problem(message) {
  $('#problem').hidden = !message;
  $('#problem').innerHTML = message ? esc(message) + button('refresh','Refresh','plain') : '';
}
function updateMode() {
  const title = fileMode ? memoryOnly ? 'This tab only' : 'Browser only' :
    connected ? 'Saved on this PC' : 'Disconnected';
  $('#mode').innerHTML = icon('disk') + (saving ? 'Saving…' : title);
  $('#mode').title = fileMode ? 'Copy for chat to share these decisions.' :
    'Prototype log · docs/workstream/.local/decisions.jsonl';
}
function readFileEvents() {
  return JSON.parse(localStorage.getItem(storeKey) || '[]');
}
async function load() {
  if (saving) return;
  problem('');
  if (fileMode) {
    try { events = readFileEvents(); }
    catch { memoryOnly = true; }
  } else {
    try {
      const res = await fetch('/api/review',{cache:'no-store'});
      if (!res.ok) throw Error();
      ({events, token} = await res.json());
      connected = true;
    } catch {
      connected = false;
      problem('The local review log is unavailable. Reconnect before saving.');
    }
  }
  draw();
}
function draftKey(item, id=idOf(item)) {
  return storeKey + ':draft:' + id + ':' + revision(item);
}
function getDraft(item) {
  const key = draftKey(item);
  if (cache.has(key)) return cache.get(key);
  try { return JSON.parse(sessionStorage.getItem(key)) || {}; }
  catch { return {}; }
}
function saveDraft(item, data, id=idOf(item)) {
  const key = draftKey(item,id);
  cache.set(key,data);
  try { sessionStorage.setItem(key,JSON.stringify(data)); } catch {}
}
function draftFromForm() {
  return {text:$('#feedback')?.value || '', choice:$('input[name=option]:checked')?.value};
}
async function decide(action) {
  if (saving || !step || !['review','question','laterReview'].includes(step.kind)) return;
  if (action !== 'reopen' && !waiting(step)) return;
  const target = step, id = idOf(target), draft = draftFromForm();
  let text = draft.text.trim();
  const selected = target.options?.[draft.choice];
  if (action === 'answer' && selected) text = selected[0] + (text ? ' — ' + text : '');
  if (['changes','answer','note'].includes(action) && !text) {
    $('#validation').textContent = {changes:'Describe what needs to change before sending.',answer:'Choose an option or write your own answer.',note:'Write a note first.'}[action];
    $('#feedback').focus();
    return;
  }
  if (action==='reopen') return reopenDecision();
  if (action==='changes') return openChange(text,null,true);
  await persistEntry({id, revision:revision(target), action, text},
    labels[action], () => saveDraft(target,{},id));
}
async function persistEntry(entry, message, onSuccess) {
  if (saving) return;
  if (!fileMode && !connected) {
    $('#control').close();
    return problem('Reconnect to check the latest decisions before saving.');
  }
  const count = events.length;
  saving = true;
  updateMode();
  const controls = document.querySelectorAll('button:enabled,select:enabled,input:enabled,textarea:enabled');
  controls.forEach(el=>el.disabled=true);
  try {
    if (fileMode) {
      if (!memoryOnly) {
        const saved = readFileEvents();
        if (saved.length !== count) {
          events = saved;
          $('#control').close();
          draw();
          return problem('Another tab saved a decision. Check the latest response before trying again.');
        }
      }
      const updated = [...events, {...entry,at:new Date().toISOString()}];
      if (!memoryOnly) localStorage.setItem(storeKey,JSON.stringify(updated));
      events = updated;
    } else {
      const res = await fetch('/api/review',{method:'POST',headers:{'Content-Type':'application/json','X-Review-Token':token},body:JSON.stringify({...entry,base:count})});
      const data = await res.json();
      if (res.status === 409) {
        ({events,token} = data);
        $('#control').close();
        draw();
        return problem(data.error);
      }
      if (!res.ok) throw Error();
      ({events,token} = data);
    }
  } catch {
    $('#control').close();
    if (!fileMode) connected = false;
    return problem('Could not confirm the save. Refresh to check the log.');
  } finally {
    saving = false;
    updateMode();
    controls.forEach(el=>el.disabled=false);
  }
  $('#control').close();
  onSuccess?.();
  problem('');
  draw();
  toast(message + (fileMode ? ' · Browser demo' : ' · Simulation'));
}
function renderHeader() {
  document.documentElement.dataset.game = project;
  $('link[rel=icon]').href = 'media/' + demo.icon;
  document.title = demo.name + ' · Workstream prototype';
  $('#identity').innerHTML = '<label class="brand"><img src="media/'+demo.icon+'" alt="">'+demo.name+icon('down')+
    '<select aria-label="Switch project">'+Object.entries(examples).map(([key,data]) =>
      '<option value="'+key+'" '+(project===key?'selected':'')+'>'+data.name+'</option>').join('')+'</select></label>'+
    '<span class="prototype">Tracker prototype</span>';
  $('#pages').innerHTML = ['Route','History','Brief'].map(label=>{
    const name = label.toLowerCase();
    return '<a href="'+url(name)+'" '+(page===name?'aria-current="page"':'')+'>'+label+'</a>';
  }).join('');
  $('#banner').innerHTML = '<img src="media/'+demo.art+'" alt=""><h1>'+demo.title+'</h1><p>'+demo.subtitle+'</p>';
  const builds = demo.steps.filter(item=>!['question','laterReview'].includes(item.kind));
  const verified = builds.filter(item=>infoFor(item).built).length;
  const remaining = queue();
  const progress = builds.map(item=>'<i class="'+(infoFor(item).built?'done':simulation.active===item.key?'active':'')+'"></i>').join('');
  const changes = demo.steps.filter(item => infoFor(item).queued);
  const next = remaining[0] || changes[0];
  $('#progress').innerHTML = '<div class="progressline"><span class="meter" aria-hidden="true">'+progress+'</span><b>'+
    verified+' of '+builds.length+' verified</b>' + (next ? '<a href="'+url(next.key)+'">'+
    (remaining.length ? remaining.length+(remaining.length===1?' pending decision':' pending decisions') : 'Changes requested')+'</a>' :
    '<span>Reviews clear</span>')+'</div>';
  $('#copy').innerHTML = icon('copy')+'Copy for chat';
  updateMode();
  const other = project==='fare'?'sandusky':'fare';
  $('#alternate').href='#'+other+'/route';
  $('#alternate').textContent='Try '+examples[other].name;
  renderRunner();
}
function rail() {
  const count = queue().length;
  if (!count) filtered = false;
  const rows = (filtered ? queue() : demo.steps).map(item=>{
    const [css,mark,status] = state(item), selected = step===item;
    return '<li><a class="step '+css+'" href="'+url(item.key)+'" aria-label="'+item.code+' '+item.title+', '+status+'" '+
      (selected?'aria-current="step"':'')+'><span class="node">'+icon(mark)+'</span><span class="code">'+item.code+
      '</span><span>'+item.title+'</span>'+(infoFor(item).notes.some(n=>n.status==='Queued')?'<span class="end" title="Queued direction">'+icon('note')+'</span>':selected?'<span class="end">'+icon('right')+'</span>':'')+'</a></li>';
  }).join('');
  return '<div class="tabs"><button type="button" data-do="all" aria-pressed="'+(!filtered)+'">Full route</button>'+
    (count?'<button type="button" data-do="pending" aria-pressed="'+filtered+'">Needs you <span>'+count+'</span></button>':'')+
    '</div><ol class="steps">'+rows+'</ol><p class="hint inline">'+icon('diamond')+'Review'+icon('question')+'Question</p>';
}
function caption() {
  const total = step.frames.length;
  return '<div class="caption"><span>'+step.frames[frame][1]+'</span>' + (total>1?
    '<div class="pager"><button type="button" data-do="prev" aria-label="Previous screenshot">'+icon('left')+'</button><span>'+
    (frame+1)+' / '+total+'</span><button type="button" data-do="next" aria-label="Next screenshot">'+icon('right')+'</button></div>':'')+'</div>';
}
function media() {
  const [src,label] = step.frames[frame];
  return '<button type="button" class="shot" data-do="zoom" aria-label="Enlarge '+label+'"><img src="media/'+src+
    '" alt="'+label+'"><span>'+icon('zoom')+'</span></button>'+caption();
}
function showFrame(delta) {
  frame = (frame+delta+step.frames.length)%step.frames.length;
  $('figure').innerHTML = media();
  const dialog = $('#viewer');
  if (!delta) dialog.showModal();
  if (dialog.open) {
    const image = new Image();
    image.src = 'media/'+step.frames[frame][0];
    image.alt = step.frames[frame][1];
    $('#full').replaceChildren(image);
    $('#caption').innerHTML = caption();
  }
  if (delta) $( (dialog.open?'#viewer':'figure')+' [data-do="'+(delta===1?'next':'prev')+'"]')?.focus({preventScroll:true});
}
function evidence() {
  const checks = step.checks.map(([label,how,expected,observed])=>
    '<details><summary>'+icon('ok')+label+icon('down')+'</summary><p><b>Try it</b> · '+how+
    '</p><p><b>Expected</b> · '+expected+'</p><p><b>Observed</b> · '+observed+'</p></details>').join('');
  return '<div class="proof"><figure>'+media()+'</figure><section class="checks"><div class="row"><h3>What passed</h3>'+
    button('expand','Expand all','plain')+'</div>'+checks+'</section></div><div class="receipt">'+icon('check')+
    '<div><p>'+step.result+'</p><p class="description">'+step.limits+'</p></div></div>';
}

function responseArea() {
  const decision = verdict(step);
  const notes = records(step).filter(e=>e.action==='note');
  const question = step.kind==='question';
  const draft = getDraft(step);
  const latest = queue().find(item=>item!==step);
  const info = '<div class="meta">Sample '+(question?'question':'review')+' <span>·</span> <span class="ref">'+esc(revision(step))+'</span></div>';
  if (!waiting(step)) return '<div id="reply" class="record"><h3>'+labels[decision.action]+' · '+date(decision.at)+'</h3>'+
    (decision.text?'<p>'+esc(decision.text)+'</p>':'')+'<div class="actions">'+(latest?
    '<a class="btn primary" href="'+url(latest.key)+'">Next decision'+icon('right')+'</a>':'<a href="'+url('history')+'">View history</a>')+
    (question?'':button('reopen',icon('change')+'Reopen'))+'</div></div>'+info;
  const choices = question ? '<p>'+step.why+'</p><fieldset aria-label="Choose an answer">'+
    step.options.map(([name,why],i)=>'<label class="choice"><input type="radio" name="option" value="'+i+'" '+
      (draft.choice===String(i)?'checked':'')+'><span><b>'+name+'</b>'+(i===0?'<em>Recommended</em>':'')+'<small>'+why+'</small></span></label>').join('')+
    '<label class="choice"><input type="radio" name="option" value="own" '+(draft.choice==='own'?'checked':'')+'><span>My own answer</span></label></fieldset>' : '';
  return '<section id="reply">'+choices+(notes.length?
    '<div class="record"><h3>Latest note</h3><p>'+esc(notes.at(-1).text)+'</p><a href="'+url('history')+'">View history</a></div>':'')+
    '<div class="reply"><label class="note" for="feedback">'+(question?'Answer or add context':'Your review')+
    '</label><textarea rows="2" maxlength="5000" id="feedback" aria-describedby="validation" placeholder="'+
    (question?'Write your own answer or explain your choice.':'Optional for approval. Describe any changes you want.')+'">'+
    esc(draft.text || '')+'</textarea><p id="validation" role="alert"></p><div class="actions">'+
    (question?button('answer',icon('check')+'Save answer','btn primary'):
      button('approve',icon('check')+'Approve','btn primary')+button('changes',icon('change')+'Request changes'))+
    button('note','Save comment only','plain')+'</div>'+info+'</div></section>';
}
function detail() {
  const model=infoFor(step);
  const [css,mark,status] = state(step);
  const flag = waiting(step) ? button('jump',icon(mark)+status+icon('down'),'flag '+css) :
    '<span class="flag '+css+'">'+icon(mark)+status+'</span>';
  const title = '<div class="heading"><h2>'+step.title+'</h2>'+flag+'</div>'+sectionTools()+
    '<p class="prompt">'+step.prompt+'</p>'+sectionStatus();
  if (step.kind==='review') return title+(model.built?evidence():'')+((model.ready||model.decision)?responseArea():'');
  if (step.kind==='question') return title+responseArea();
  const depends = demo.steps.find(item=>item.key===step.depends);
  return title+(step.frames?'<figure class="single">'+media()+'</figure>':'')+
    '<h3>'+(step.kind==='laterReview'?(model.ready || model.done?'Review questions':'Questions for later'):'How to check it')+'</h3><p>'+step.proof+'</p>'+
    (depends?'<div class="record"><h3>'+depends.title+'</h3><p>'+esc(verdict(depends)?.action==='answer'?verdict(depends).text:depends.why)+
      '</p><a href="'+url(depends.key)+'">'+(waiting(depends)?'Answer question':'View answer')+'</a></div>':'')+
    (step.kind==='laterReview'?(model.ready||model.decision?responseArea():'<p class="meta">Preview only · Opens when the work is verified.</p>'):'');
}
function projectEvents() { return events.filter(e=>e.id.startsWith(project+'/')); }
function historyView() {
  const list = projectEvents().reverse().map(e=>{
    const record = simulation.log.get(e);
    if (record) return activityRow(e,record);
    const item = demo.steps.find(item=>idOf(item)===e.id);
    const link = item ? '<a href="'+url(item.key)+'">'+item.title+'</a>' : esc(e.id);
    const version = item && revision(item)!==e.revision?' · Earlier revision':'';
    return '<div class="entry"><div class="row"><h3>'+link+'</h3><span>'+esc(labels[e.action])+'</span></div>'+
      (e.text?'<p>'+esc(e.text)+'</p>':'')+'<div class="meta">'+date(e.at)+' · '+esc(e.revision)+version+'</div></div>';
  }).join('');
  return '<section class="copy"><h2>Workstream history</h2><p class="prompt">'+(list?
    'Open a section to revisit its decisions and notes. Earlier runs stay here.':'Your runs, answers, notes and sign-offs will appear here.')+
    '</p>'+list+'<div class="actions"><a href="'+url('route')+'">Back to route</a></div></section>';
}
function briefView() {
  return '<section class="copy"><h2>'+demo.name+'</h2><p class="prompt">'+demo.goal+'</p><h3>What counts as finished</h3><p>'+demo.finish+
    '</p><h3>About this example</h3><p>'+demo.context+'</p><p class="meta">'+demo.source+'</p><h3>Where your decisions go</h3><p>'+
    (fileMode?'This file keeps a separate browser history. Use Copy for chat to share your answers.':
    'This prototype saves feedback and simulation events on this PC. You advance a sample clock manually. The real project and its automation stay untouched.')+
    '</p>'+(fileMode?'':'<p class="meta ref">docs/workstream/.local/decisions.jsonl</p>')+
    '<div class="actions"><a href="'+url('route')+'">Back to route</a></div></section>';
}
function draw() {
  const [game, key] = location.hash.slice(1).split('/');
  const nextProject = Object.hasOwn(examples,game)?game:'fare';
  if (project!==nextProject) filtered=false;
  project = nextProject;
  demo = examples[project];
  simulation = simulate(project,demo,events);
  page = key==='history'||key==='brief'?key:'route';
  const target = demo.steps.find(item=>item.key===key) || queue()[0] ||
    demo.steps.find(item=>item.key===(simulation.active||simulation.next)) || demo.steps[0];
  if (step!==target) frame=0;
  step = target;
  if (!waiting(step)) filtered=false;
  if (page==='route' && key!==step.key) history.replaceState(null,'',url(step.key));
  renderHeader();
  $('#main').innerHTML = page==='history'?historyView():page==='brief'?briefView():
    '<div class="layout"><div class="mobile"><button type="button" aria-expanded="false" aria-controls="rail" data-do="menu">Route · '+
    step.code+' '+step.title+icon('down')+'</button></div><aside id="rail" aria-label="Steps">'+rail()+'</aside><article tabindex="-1">'+detail()+'</article></div>';
}
async function copySummary() {
  const lines = ['Workstream prototype · '+demo.name+' · '+demo.title,'Example feedback only. Do not apply this to the live project.'];
  for (const e of projectEvents()) {
    const record=simulation.log.get(e);
    const item = demo.steps.find(item=>record?item.key===record.key:idOf(item)===e.id);
    lines.push([item?.title || demo.name,record?'':e.revision,record?.title||labels[e.action],record?.text||e.text].filter(Boolean).join(' · '));
  }
  lines.push('Still waiting · '+(queue().map(item=>item.title).join(', ') || 'None'));
  const text = lines.join('\n');
  try { await navigator.clipboard.writeText(text); toast('Review summary copied'); }
  catch {
    $('#summary textarea').value=text;
    $('#summary').showModal();
    $('#summary textarea').select();
  }
}
$('#copy').addEventListener('click',copySummary);
document.querySelectorAll('.close').forEach(b => {
  b.innerHTML = icon('close');
  b.onclick = () => b.closest('dialog').close();
});
$('#viewer').addEventListener('keydown',event=>{
  if (event.key==='ArrowRight') showFrame(1);
  if (event.key==='ArrowLeft') showFrame(-1);
});
document.addEventListener('change', event => {
  if (event.target.matches('.brand select')) location.hash = event.target.value+'/route';
});
document.addEventListener('input', event=>{
  if (!event.target.closest('#reply')) return;
  saveDraft(step,draftFromForm());
  $('#validation').textContent='';
});
document.addEventListener('click', event=>{
  const b = event.target.closest('button[data-do]');
  if (!b) {
    const link = event.target.closest('a.step');
    if (link && link.hash===location.hash) {
      $('#rail').classList.remove('show');
      $('[data-do=menu]').setAttribute('aria-expanded','false');
      $('article').focus({preventScroll:true});
    }
    return;
  }
  const action = b.dataset.do;
  if (Object.hasOwn(labels,action)) return decide(action);
  switch(action) {
    case 'jump':
      (step.kind==='question' ? $('#reply input') : $('#feedback')).focus({preventScroll:true});
      $('#reply').scrollIntoView({block:'center'});
      break;
    case 'prev': return showFrame(-1);
    case 'next': return showFrame(1);
    case 'zoom': return showFrame(0);
    case 'refresh': return load();
    case 'menu':
      b.setAttribute('aria-expanded', String($('#rail').classList.toggle('show')));
      break;
    case 'pending':
    case 'all':
      filtered = action==='pending';
      if (filtered && !waiting(step)) location.hash=url(queue()[0].key);
      else {
        $('#rail').innerHTML=rail();
        $('#rail [aria-pressed=true]').focus({preventScroll:true});
      }
      break;
    case 'expand':
      const open = Boolean($('details:not([open])'));
      document.querySelectorAll('details').forEach(d=>d.open=open);
      break;
  }
});
document.addEventListener('toggle',event=>{
  if (event.target.matches('details') && $('[data-do=expand]'))
    $('[data-do=expand]').textContent=$('details:not([open])')?'Expand all':'Collapse all';
},true);
window.addEventListener('hashchange',()=>{
  document.querySelectorAll('dialog[open]').forEach(d=>d.close());
  draw();
  const narrow = matchMedia('(max-width:950px)').matches;
  $('#main').focus({preventScroll:true});
  if (narrow && page==='route') $('#main').scrollIntoView();
  else if (scrollY>$('#main').offsetTop || page!=='route') window.scrollTo(0,0);
});
load();
