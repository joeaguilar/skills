'use strict';

const $ = selector => document.querySelector(selector);
const escapeText = value => String(value ?? '').replace(/[&<>"']/g,
  c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const icons = {
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2',
  right:'M9 5l7 7-7 7', down:'M5 9l7 7 7-7', close:'M6 6l12 12M18 6L6 18',
  check:'M4 12l5 5L20 6', ok:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
  current:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  later:'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0', diamond:'M12 2l10 10-10 10L2 12z',
  pause:'M8 5v14M16 5v14', play:'M6 4l13 8-13 8z', refresh:'M3 4v6h6 M4 10a8 8 0 1 1 1 8',
  note:'M4 4h16v13H9l-5 4zM8 9h8M8 13h5', edit:'M5 15L16 4l4 4L9 19l-5 1zM13 7l4 4'
};
const icon = key => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[key]+'"/></svg>';
const button = (action,label,style='') => '<button type="button" class="'+style+'" data-action="'+action+'">'+label+'</button>';
const link = (href,body,style='') => '<a class="'+style+'" href="#'+escapeText(href)+'">'+body+'</a>';
const media = file => '/media/'+encodeURIComponent(file);
const rows = entries => '<dl>'+entries.filter(([,value])=>value).map(([label,value])=>
  '<div><dt>'+escapeText(label)+'</dt><dd>'+value+'</dd></div>').join('')+'</dl>';
const lines = list => list?.length ? list.map(text=>'<p>'+escapeText(text)+'</p>').join('') : '';
const plural = (number,noun) => number+' '+noun+(number===1?'':'s');
function time(value) {
  const match=String(value).match(/^(\d\d?):(\d\d)$/);
  if (!match) return escapeText(value);
  return (+match[1]%12 || 12)+':'+match[2]+(+match[1]<12?' AM':' PM');
}

let state, draft, timer, busy=false;
const section = id => state.plan.sections.find(s=>s.id===id);
const route = id => 'route/'+encodeURIComponent(id);
const sectionLink = id => link(route(id),escapeText(id+' · '+section(id)?.title));
const pickups = () => state.history.filter(event=>event.handoff);
const handoffLink = n => link('handoff/'+n,'Run '+n+' handoff'+icon('right'),'run-link');
const complete = s => ['Verified','Condition met','Approved'].includes(s.status);
function scheduleText(s) {
  if (s.mode==='once') return 'Run once';
  if (s.mode==='scheduled') return 'Every '+Number(s.minutes)+' min until accepted or stopped';
  const stops=[s.until && s.until,s.cutoff && time(s.cutoff),s.limit && plural(s.limit,'run')].filter(Boolean);
  const pace=s.mode==='session'?'Back to back in one session':'Every '+Number(s.minutes)+' min';
  return pace+(stops.length?' until '+stops.map(escapeText).join(' or '):s.mode==='session'?' until the route clears or holds':' until accepted or stopped');
}

function showHeader() {
  const {plan,phase,dry,schedule,runs,active,next,clock,reason}=state;
  document.title=plan.name+' · Workstream';
  if (/^#[0-9a-f]{6}$/i.test(plan.accent)) document.documentElement.style.setProperty('--mint',plan.accent);
  const mark=plan.icon?'<img src="'+media(plan.icon)+'" alt="">':'';
  $('#brand').innerHTML='<div class="brand">'+mark+escapeText(plan.name)+'</div><small>Workstream</small>';
  $('#banner').hidden=false;
  $('#banner').innerHTML=(plan.art?'<img src="'+media(plan.art)+'" alt="">':'')+
    '<h1>'+escapeText(plan.title)+'</h1>'+(plan.subtitle?'<p>'+escapeText(plan.subtitle)+'</p>':'');
  const label={draft:'Ready for kickoff',ready:'Ready',running:'Working',waiting:'Waiting',pausing:'Pausing at checkpoint',
    paused:'Paused',ended:'Schedule ended'}[phase];
  let status=reason && phase!=='paused'?escapeText(reason):label;
  if (active) status=label+' · '+sectionLink(active.id);
  else if (next && ['ready','waiting'].includes(phase)) status='Next up · '+sectionLink(next);
  let controls='';
  const review=plan.sections.find(s=>state.items[s.id].status==='Needs you');
  if (review && !active) controls+=link(route(review.id),'Open review'+icon('right'),'run-link');
  if (['ready','waiting','running'].includes(phase)) controls+=button('pause',icon('pause')+'Pause');
  if (phase==='paused') controls+=button('resume',icon('play')+'Resume','btn primary');
  if (!active && ['ready','waiting','paused'].includes(phase)) controls+=button('stop','Stop');
  if (dry && ['ready','waiting','running','pausing'].includes(phase))
    controls+=button('tick',active?'Finish run'+icon('check'):(runs?'Next check':'Start run')+icon('right'),'btn primary');
  if (dry && (phase==='ended'||phase==='paused')) controls+=button('reset',icon('refresh')+'New trial','btn');
  if (!dry && phase==='draft') controls+='<small>Start in chat</small>';
  $('#runner').hidden=false;
  $('#runner').innerHTML='<div class="stamp"><b class="flag wait">'+icon('clock')+(dry?'Dry run':'Workstream')+
    '</b><small>'+time(clock)+' · '+plural(runs,'run')+'</small></div><div class="status" role="status"><strong>'+status+
    '</strong><small>'+scheduleText(schedule)+'</small></div><div class="actions">'+controls+'</div>';
  $('#notice').textContent=dry?'Dry run · Sample evidence only. No live scheduling or project edits.':'Saved locally · Manage the schedule in chat.';
  $('footer').hidden=false;
  $('footer button').innerHTML=icon('refresh')+'Refresh';
}
function step(href,heading,subtitle,selected,mark='later',style='') {
  return '<li><a class="step" href="#'+escapeText(href)+'" '+(selected?'aria-current="step"':'')+'>'+
    '<span class="node '+style+'">'+icon(mark)+'</span><span class="label"><b>'+heading+'</b>'+
    (subtitle?'<small>'+escapeText(subtitle)+'</small>':'')+'</span>'+(selected?icon('right'):'')+'</a></li>';
}
function layout(title,rail,detail) {
  return '<div class="layout"><button type="button" class="mobile" data-action="menu" aria-expanded="false" aria-controls="rail">'+
    escapeText(title)+icon('down')+'</button><aside id="rail"><h3>'+escapeText(title)+'</h3>'+rail+'</aside><article>'+detail+'</article></div>';
}
const runLabel = handoff => escapeText(runLabelText(handoff));
function runRail(selected,showLink=true) {
  const list=pickups();
  return (list.length?'<ol class="steps">'+list.map(({time:at,handoff},i)=>
    step('handoff/'+(i+1),'Run '+(i+1)+' · '+time(at),runLabelText(handoff),selected===i+1,
      i<state.runs?'ok':'current',i<state.runs?'good':'wait')).join('')+'</ol>':
      '<p class="muted">The first pickup will appear here.</p>')+
      (showLink?link('schedule','View schedule'+icon('right'),'run-link'):'');
}
function runLabelText(handoff) {
  const item=section(handoff.id);
  if (handoff.followUp) return handoff.id+' · Follow-up';
  return handoff.id+' · '+(item?.parts?.[handoff.part-1] || item?.title || 'Follow-up');
}
function routeRail(selected) {
  return '<ol class="steps">'+state.plan.sections.map(item=>{
    const s=state.items[item.id], done=complete(s);
    const needsAttention=['Needs you','Blocked','Change requested','Undo requested'].includes(s.status);
    const mark=done?'ok':item.review?'diamond':['Working','Ready','Partial','Follow-up'].includes(s.status)?'current':'later';
    return step(route(item.id),'<span class="ref">'+escapeText(item.id)+'</span>'+escapeText(item.title),
      s.status,item.id===selected,mark,done?'good':needsAttention?'wait':'');
  }).join('')+'</ol>';
}

function select(name,options,current) {
  return '<select name="'+escapeText(name)+'">'+options.map(([value,label])=>
    '<option value="'+escapeText(value)+'" '+(current===value?'selected':'')+'>'+escapeText(label)+'</option>').join('')+'</select>';
}
function scheduleFields() {
  const s=draft.schedule;
  const modes=[['until','Scheduled with an end condition'],['scheduled','Scheduled'],['once','Run once'],['session','Back to back in one session']];
  const sections=state.plan.sections.map(item=>[item.id,item.id+' · '+item.title]);
  return '<h3>Schedule</h3><label>How to start'+select('mode',modes,s.mode)+'</label>'+
    '<div class="choices"><label>Start time<input type="time" name="start" required value="'+escapeText(s.start)+'"></label>'+
    '<label>Check every'+select('minutes',[...new Set([15,30,60,s.minutes])].map(n=>[n,n+' minutes']),s.minutes)+'</label>'+
    '<label>Stop at'+select('until',[['','No section limit'],...sections],s.until)+'</label>'+
    '<label>Cutoff time<input type="time" name="cutoff" value="'+escapeText(s.cutoff)+'"></label>'+
    '<label>Run limit<input type="number" name="limit" min="1" max="999" placeholder="No limit" value="'+(Number(s.limit)||'')+'"></label></div>'+
    '<p class="muted">'+escapeText(s.zone)+' · The earliest stop ends the trial.</p>'+
    '<p class="warn" role="alert" id="validation"></p><div class="actions"><button type="submit" class="btn primary">Start trial'+icon('right')+'</button></div>';
}
function kickoff() {
  const {plan,answers,phase,dry}=state;
  const editing=dry && phase==='draft';
  if (editing && !draft) draft={answers:{...answers},schedule:{...state.schedule}};
  const questions=plan.questions.map((q,i)=>{
    const answer=answers[q.id];
    const content=editing?'<label>'+escapeText(q.prompt)+select('q'+i,
        q.options.map((value,j)=>[value,value+(j?'':' · Recommended')]),draft.answers[q.id]||q.options[0])+'</label>':
      '<h3>'+escapeText(q.prompt)+'</h3><p class="flag '+(answer?'good':'wait')+'">'+icon(answer?'check':'diamond')+
        escapeText(answer || 'Awaiting a decision')+'</p>';
    return '<div class="question">'+content+(q.why?'<p class="muted">'+escapeText(q.why)+'</p>':'')+'</div>';
  }).join('');
  const handoffs=pickups().length;
  const links='<div class="actions">'+link('schedule','View schedule','btn')+
    (handoffs?link('handoff/'+Math.min(2,handoffs),'See run '+Math.min(2,handoffs)+' handoff'+icon('right'),'btn primary'):'')+'</div>';
  return layout(editing?'Workstream route':'Worker pickups',editing?routeRail():runRail(null,false),
    '<h2>'+(editing?'Plan a new trial':'Kickoff decisions')+'</h2><p class="lead">'+escapeText(plan.goal)+'</p>'+
    (editing?'<form id="start">'+questions+scheduleFields()+'</form>':links+questions)+
    (plan.delivery?'<h3>Delivery</h3><p>'+escapeText(plan.delivery)+'</p>':''));
}
function scheduleView() {
  const {forecast,schedule,plan,dry}=state;
  const path=(forecast.best||[]).map(part=>{
    const id=part.split('.')[0];
    return section(id)?link(route(id),escapeText(part)):escapeText(part);
  }).join(icon('right'));
  const holds=(forecast.holds||[]).map(id=>section(id)?sectionLink(id):escapeText(id));
  const timeline=pickups().map(({time:at,handoff:h},i)=>
    link('handoff/'+(i+1),'<time>'+time(at)+'</time><div><b>'+runLabel(h)+'</b><small>Run '+(i+1)+' · Open handoff</small></div>'+icon('right'),'schedule-link')).join('');
  return layout('Workstream route',routeRail(),
    '<h2>Schedule</h2><p class="lead">'+scheduleText(schedule)+' · '+escapeText(schedule.zone)+'</p>'+
    rows([['Starts',time(schedule.start)],['End condition',['until','session'].includes(schedule.mode)&&schedule.until?sectionLink(schedule.until):''],
      ['Available starts',forecast.slots==null?'':escapeText(forecast.slots)],
      ['Forecast',path?'<div class="sequence">'+path+'</div>':'No eligible work'],
      ['Review holds',holds.join(', ')]])+
    (forecast.fits===false?'<p class="wait">The full route needs more starts than this schedule allows.</p>':'')+
    '<p class="muted">The forecast assumes every agreed check passes. Each pickup takes one section or verified part.</p>'+
    '<h3>'+(dry?'Simulated pickups':'Worker pickups')+'</h3>'+
    (timeline || '<p>Waiting for the first pickup.</p>')+
    link('kickoff','Review kickoff decisions'+icon('right'),'run-link'));
}
function handoffView(key) {
  const list=pickups();
  const n=list[Number(key)-1]?Number(key):list.length;
  const h=list[n-1]?.handoff || state.handoff;
  if (!h) return layout('Workstream route',routeRail(),'<h2>Worker handoff</h2><p class="lead">The first worker will receive the saved choices when work starts.</p>'+link('kickoff','Review kickoff decisions'));
  const at=list[n-1]?.time;
  return layout('Worker pickups',runRail(n),
    '<div class="row"><h2>'+(n?'Run '+n+' handoff':'Next handoff')+'</h2><span class="flag wait">'+icon('clock')+time(at||state.clock)+'</span></div>'+
    '<p class="lead">'+runLabel(h)+'</p><p class="muted">'+(n?'Instructions at pickup. Later notes wait for the next eligible run.':'Preview of the next pickup.')+'</p>'+
    rows([['Section',sectionLink(h.id)],['Starting point',escapeText(h.checkpoint)],['Verified so far',escapeText(h.prior)],['Next action',escapeText(h.next)],
      ['Task',escapeText(h.task)],['Worker notes',lines(h.notes)||'No new notes'],['Decisions',lines(h.decisions)],['Dependencies',lines(Object.entries(h.dependencies||{}).map(([key,result])=>key+' · '+result))],
      ['Verify',escapeText(h.verify)],['Prior evidence',lines(h.evidence)],['Workspace',escapeText(h.workspace)]])+
    '<div class="actions">'+link(route(h.id),'Open section','btn')+(n<list.length?handoffLink(n+1):link('history','View history'+icon('right'),'run-link'))+'</div>');
}
function evidence(text) {
  const file=String(text).match(/^(?:Sample · )?media\/([a-zA-Z0-9_.-]+\.(?:png|jpe?g|webp|gif|mp4|webm|wav|ogg|mp3))$/i);
  if (!file) return '<p>'+escapeText(text)+'</p>';
  const src=media(file[1]);
  if (/\.(?:mp3|ogg|wav)$/i.test(file[1])) return '<audio class="evidence" src="'+src+'" controls preload="metadata"></audio>';
  if (/\.(?:mp4|webm)$/i.test(file[1])) return '<video class="evidence" src="'+src+'" controls preload="metadata"></video>';
  return '<a href="'+src+'" target="_blank" rel="noopener"><img class="evidence" src="'+src+'" alt="'+escapeText(file[1])+'"></a>';
}
function selectedSection(key) {
  return section(key) || state.plan.sections.find(s=>state.items[s.id].status==='Needs you') ||
    section(state.active?.id||state.next) || state.plan.sections[0];
}
function routeView(key) {
  const item=selectedSection(key);
  const s=state.items[item.id];
  const openRequest=['Change requested','Undo requested','Blocked'].includes(s.status);
  const tools=button('note',icon('note')+'Add note')+(openRequest?'':button('change',icon('edit')+'Change')+
    (s.parts || complete(s)?button('undo',icon('refresh')+'Undo'):''));
  const notes=(s.notes||[]).map(n=>'<div class="record"><span class="'+(n.status==='Queued'?'wait':'good')+'">'+escapeText(n.status)+
      ' · Worker note</span><p>'+escapeText(n.text)+'</p></div>').join('');
  const ownProof=(s.evidence||[]).map(evidence).join('');
  const proof=ownProof || (item.review?item.needs.map(id=>{
    const source=state.items[id];
    return source.evidence?.length?'<p>'+sectionLink(id)+'</p>'+source.evidence.map(evidence).join(''):'';
  }).join(''):'');
  const decisions=item.review && s.status==='Needs you'?button('approve',icon('check')+'Approve','btn primary'):'';
  return layout('Workstream route',routeRail(item.id),
    '<div class="row"><h2>'+escapeText(item.title)+'</h2><strong class="'+(complete(s)?'good':'wait')+'">'+escapeText(s.status)+'</strong></div>'+
    '<div class="actions">'+tools+'</div><p class="lead">'+escapeText(item.task)+'</p>'+
    rows([['Section',escapeText(item.id)+' · Revision '+escapeText(s.revision)],['Waiting for',s.blocked?.map(sectionLink).join(', ')],
      ['Depends on',!s.blocked?.length?item.needs?.map(sectionLink).join(', '):''],
      ['Parts',item.parts?.map((part,i)=>'<p class="'+(i<s.parts?'good':'')+'">'+(i<s.parts?icon('check')+' ':'')+escapeText(part)+'</p>').join('')],
      ['Open request',openRequest?escapeText(s.request):''],['Pass condition',escapeText(item.rule)],['How to verify',escapeText(item.verify)],['Result',escapeText(s.result)]])+
    (proof?'<h3>'+(state.dry?'Sample evidence':'Evidence')+'</h3>'+proof:'')+notes+
    '<div class="actions">'+decisions+link('history','View history'+icon('right'),'run-link')+'</div>');
}
function historyView() {
  let run=0;
  const events=state.history.map(event=>{
    const handoff=event.handoff?handoffLink(++run):'';
    return '<div class="entry"><div class="row"><h3>'+escapeText(event.title)+'</h3><time class="wait">'+time(event.time)+'</time></div>'+
      (section(event.id)?sectionLink(event.id):'')+(event.text?'<p>'+escapeText(event.text)+'</p>':'')+handoff+
      (event.checkpoint?'<details><summary>Checkpoint and evidence</summary>'+
        rows([['Checkpoint',escapeText(event.checkpoint)],['Evidence',lines(event.evidence)],['Next action',escapeText(event.next)]])+'</details>':'')+'</div>';
  }).reverse().join('');
  return layout('Worker pickups',runRail(),'<h2>History</h2><p class="lead">Latest activity first</p>'+(events||'<p>No activity yet.</p>'));
}

function pageKey() {
  const [path,key]=location.hash.slice(1).split('/');
  return {page:['kickoff','schedule','handoff','route','history'].includes(path)?path:'kickoff',key};
}
function showPage() {
  if (!state) return;
  const {page,key}=pageKey();
  document.querySelectorAll('nav a').forEach(a=>{
    if (a.hash==='#'+page) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  });
  $('#main').innerHTML=({kickoff,schedule:scheduleView,handoff:handoffView,route:routeView,history:historyView})[page](key);
  if ($('#start')) updateDraft($('#start'));
}
function updateDraft(form) {
  for (const [index,q] of state.plan.questions.entries()) draft.answers[q.id]=form.elements['q'+index].value;
  const s=draft.schedule;
  for (const field of ['start','mode','minutes','until','cutoff','limit']) {
    const input=form.elements[field];
    s[field]=['minutes','limit'].includes(field)?Number(input.value):input.value;
    if (['minutes','until','cutoff','limit'].includes(field))
      input.parentElement.hidden=field==='minutes'?['once','session'].includes(s.mode):!['until','session'].includes(s.mode);
  }
  $('#validation').textContent='';
}
function startTrial(form) {
  updateDraft(form);
  const schedule={...draft.schedule};
  if (!['until','session'].includes(schedule.mode)) Object.assign(schedule,{until:'',cutoff:'',limit:0});
  else if (schedule.mode==='until' && !schedule.until && !schedule.cutoff && !schedule.limit) {
    $('#validation').textContent='Choose a section, a cutoff time or a run limit.';
    return;
  } else if (schedule.cutoff && schedule.cutoff<=schedule.start) {
    $('#validation').textContent='Use a cutoff later than the start on this sample day.';
    return;
  }
  save('start',{schedule,answers:draft.answers});
}
function toast(text) {
  clearTimeout(timer);
  $('#toast').textContent=text;
  timer=setTimeout(()=>$('#toast').textContent='',3000);
}
function problem(text) {
  $('#problem').hidden=!text;
  $('#problem').innerHTML=text?escapeText(text)+button('refresh','Refresh'):'';
  if (text) $('#problem').scrollIntoView({block:'nearest'});
}
async function save(action,fields={}) {
  if (busy) return;
  busy=true;
  const controls=[...document.querySelectorAll('button:enabled,select:enabled,input:enabled,textarea:enabled')];
  controls.forEach(el=>el.disabled=true);
  const dialog=$('dialog');
  try {
    const response=action?await fetch('/api/action',{method:'POST',
      headers:{'Content-Type':'application/json','X-Workstream-Token':state.token},
      body:JSON.stringify({version:state.version,action,...fields})}):await fetch('/api/state',{cache:'no-store'});
    const data=await response.json();
    if (!response.ok) {
      if (dialog.open) $('#dialogError').textContent=data.error;
      else problem(data.error);
      return;
    }
    if (dialog.open) dialog.close();
    state=data;
    problem('');
    if (state.phase!=='draft' || action==='reset') draft=null;
    if (action==='reset') history.replaceState(null,'','#kickoff');
    if (action==='start') history.replaceState(null,'','#schedule');
    if (action==='tick' && state.active) history.replaceState(null,'','#handoff/'+pickups().length);
    showHeader();
    showPage();
    if (action) toast(({start:'Trial started',reset:'Review your choices before starting',note:'Note saved',
      approve:'Approval saved',change:'Change requested',undo:'Undo requested',pause:state.active?'Pausing at checkpoint':'Paused',
      resume:'Pause cleared',stop:'Stop requested',tick:state.active?'Worker picked up '+state.active.id:state.reason||'Checkpoint saved'})[action]);
  } catch {
    const error='Could not confirm tracker state. Refresh to check the latest record.';
    if (dialog.open) $('#dialogError').textContent=error;
    else problem(error);
  } finally {
    controls.forEach(el=>el.disabled=false);
    busy=false;
  }
}

function promptAction(action) {
  const dialog=$('dialog');
  const s=selectedSection(pageKey().key);
  const item=state.items[s.id];
  const titles={note:'Add note',change:'Request a change',undo:'Request undo',approve:'Approve review',reset:'Start a new trial?',stop:'Stop this schedule?'};
  const confirm={note:'Save note',change:'Request change',undo:'Request undo',approve:'Approve',reset:'Reset trial',stop:'Confirm stop'};
  const request=['change','undo'].includes(action);
  const local=!['reset','stop'].includes(action);
  let body=local?'<p><strong>'+escapeText(s.id+' · '+s.title)+'</strong> · Revision '+escapeText(item.revision)+'</p>':'';
  if (action==='note') body+='<p>The next eligible worker will see this note. Current instructions stay unchanged.</p>';
  if (action==='approve') body+='<p>Record your sign-off on this revision. Dependent sections can proceed on the next eligible check.</p>';
  if (action==='reset') body+='<p>Review your kickoff choices and adjust the schedule. The current trial will be replaced. Live work stays untouched.</p>';
  if (action==='stop') body+='<p>Stop future pickups. Completed work and history remain saved.'+
    (state.dry?'':' Confirm the schedule status in chat.')+'</p>';
  if (request) {
    const affected=new Set([s.id]);
    for (const other of state.plan.sections) if (other.needs.some(id=>affected.has(id))) affected.add(other.id);
    const downstream=[...affected].slice(1);
    if (affected.has(state.active?.id)) {
      dialog.innerHTML='<h2 id="dialogTitle">Run in progress</h2><p>Wait for this checkpoint before requesting a change or an undo. You can leave a note now for the next pickup.</p>'+button('close','Close','btn');
      dialog.showModal();
      return;
    }
    body+='<p>'+escapeText(item.result || s.task)+'</p><p>'+
      (downstream.length?'Dependent sections · '+escapeText(downstream.join(', ')):'No downstream sections.')+'</p>'+
      '<p>The request holds affected work. Review the scope in chat before any files change.</p>';
  }
  if (['note','change','undo','approve'].includes(action)) body+='<label for="text">'+
    (action==='change'?'What should change?':action==='undo'?'Note for the next run (optional)':action==='approve'?'Review comment (optional)':'Note for the worker')+
    '</label><textarea id="text" rows="4" '+(action==='change'||action==='note'?'required':'')+' maxlength="5000"></textarea>';
  dialog.innerHTML='<form><button type="button" class="close" data-action="close" aria-label="Close dialog">'+icon('close')+
    '</button><h2 id="dialogTitle">'+titles[action]+'</h2>'+body+'<p class="warn" id="dialogError" role="alert"></p>'+
    '<div class="actions"><button type="submit" class="btn '+(['undo','stop','reset'].includes(action)?'caution':'primary')+
    '">'+confirm[action]+'</button>'+button('close','Cancel')+'</div></form>';
  $('dialog form').onsubmit=event=>{
    event.preventDefault();
    const fields=local?{id:s.id}:{};
    if ($('#text')) {
      fields.text=$('#text').value.trim();
      if (!fields.text && ['change','note'].includes(action)) return $('#dialogError').textContent='Write a note before saving.';
    }
    save(action,fields);
  };
  dialog.showModal();
  $('#text')?.focus();
}
document.addEventListener('click',event=>{
  const control=event.target.closest('[data-action]');
  if (!control || busy) return;
  const action=control.dataset.action;
  switch (action) {
    case 'menu': control.setAttribute('aria-expanded',String($('#rail').classList.toggle('show'))); break;
    case 'close': $('dialog').close(); break;
    case 'refresh': save(); break;
    case 'pause': case 'resume': case 'tick': save(action); break;
    default: promptAction(action);
  }
});
document.addEventListener('input',event=>{
  if (event.target.closest('#start')) updateDraft($('#start'));
});
document.addEventListener('submit',event=>{
  if (event.target.id==='start') {
    event.preventDefault();
    startTrial(event.target);
  }
});
window.addEventListener('hashchange',()=>{
  $('dialog').close();
  showPage();
  $('#main').focus({preventScroll:true});
  if (scrollY>$('#main').offsetTop) $('#main').scrollIntoView();
});
save();
