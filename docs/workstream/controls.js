'use strict';

// The preview advances only when its owner clicks. The event log is the clock.
function clockLabel(value) {
  const h=Math.floor(value/60)%24;
  return (h%12||12)+':'+String(value%60).padStart(2,'0')+(h<12?' AM':' PM')+
    (value>=1440?' · Day '+(Math.floor(value/1440)+1):'');
}
const sectionByKey = key => demo.steps.find(s=>s.key===key);
const sectionLink = key => '<a href="'+url(key)+'">'+sectionByKey(key).code+' · '+sectionByKey(key).title+'</a>';
const cmd = (action,label,style='btn') =>
  '<button type="button" data-cmd="'+action+'" class="'+style+'">'+label+'</button>';
const primary = (action,label) => cmd(action,label,'btn primary');
const noteDrafts=new Map();
function scheduleLabel(config) {
  if (!config) return 'One section or verified part per run';
  if (config.mode==='once') return 'Run once';
  const cadence='Every '+config.minutes+' min';
  if (config.mode==='scheduled') return cadence+' until finished or stopped';
  const until={review:'final review', runs:config.count+' run'+(config.count===1?'':'s'),
    time:clockLabel(config.deadline),section:sectionByKey(config.target)?.code+' is done'};
  return cadence+' until '+until[config.end];
}

function renderRunner() {
  Object.assign(symbols, {
    clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2',
    play:'M6 4l13 8-13 8z', pause:'M8 5v14M16 5v14',
    edit:'M5 15L16 4l4 4L9 19l-5 1zM13 7l4 4'
  });
  const {phase,config,active,next,reason,runs,clock,nextCheck,canReset}=simulation;
  const paused=phase==='paused', waiting=phase==='waiting', ended=phase==='ended';
  const {waitingOn}=simulation;
  const nextLabel=next?'Next up · '+sectionLink(next):waitingOn?'Waiting for '+sectionLink(waitingOn):'All sections accepted';
  let title=nextLabel, caption='One section or verified part per run';
  let buttons='';
  if (active) {
    const info=simulation.items[active];
    title=(phase==='pausing'?'Pausing after ':'Working on ')+sectionLink(active);
    const count=info.notes.filter(n=>n.status==='Queued').length;
    caption=(info.followUp?'Follow-up':'Part '+(info.parts+1)+' of '+info.total)+
      (count?' · '+count+' queued for the next run':' · '+scheduleLabel(config));
    if (phase==='running') buttons+=cmd('pause',icon('pause')+'Pause');
    buttons+=primary('advance',icon('check')+'Finish run');
  } else if (paused) {
    title='Paused · '+nextLabel;
    caption='Review holds stay in place when you resume.';
    buttons+=primary('resume',icon('play')+'Resume');
  } else if (waiting) {
    const stops=config.mode==='until' && config.end==='time' && nextCheck>=config.deadline;
    caption=stops?'Ends at '+clockLabel(config.deadline)+' before the next run':'Next check '+clockLabel(nextCheck)+' · '+scheduleLabel(config);
    buttons+=cmd('pause',icon('pause')+'Pause')+primary('advance',(stops?'Advance to end':'Next check')+icon('right'));
  } else {
    if (ended) {
      title=esc(reason);
      caption=next || waitingOn ? nextLabel : 'All required decisions are in History.';
    }
    if (next || waitingOn) buttons+=primary('setup',icon('play')+'Start work');
  }
  const status='<div class="run-copy" role="status"><strong>'+title+'</strong><span>'+caption+'</span></div>';
  const counter=config?' · '+runs+' run'+(runs===1?'':'s')+' done':'';
  const stamp='<div class="run-clock"><b>'+icon('clock')+'Simulation</b><span>'+
    (config?clockLabel(clock)+counter:'Manual clock')+'</span></div>';
  $('#runner').innerHTML=stamp+status+'<div class="run-tools">'+
    (config||canReset?cmd('details',config?'Schedule':'Details','plain'):'')+buttons+'</div>';
}

function sectionTools() {
  const item=infoFor(step);
  const editable=!item.human || item.done || step.kind==='laterReview';
  return '<div class="section-tools">'+cmd('note',icon('note')+'Add note','plain')+
    (editable?cmd('change',icon('edit')+(step.kind==='question'?'Change answer':'Change'),'plain'):'')+
    (item.parts || item.done ? cmd('undo',icon('change')+'Undo','plain'):'')+'</div>';
}
function sectionStatus() {
  const item=infoFor(step);
  let output='';
  if (item.blocked.length) output+='<p>Waiting for '+item.blocked.map(sectionLink).join(' and ')+'.</p>';
  if (item.result) output+='<p>'+esc(item.result)+'</p>';
  if (item.followUp) output+='<p>A note arrived during the last part. The next run will check it before dependent work starts.</p>';
  if (step.frames && (item.built || step.kind==='verified') && item.revision!==(step.revision||'preview-1'))
    output+='<p>Original example below. This simulation creates no new screenshots or test results.</p>';
  for (const [index,note] of item.notes.entries()) {
    let status=note.result;
    if (note.status==='Seen') status='Picked up by '+sectionByKey(note.pickedBy).code;
    if (note.status==='Queued') status=item.done || item.human ? 'For the next run that uses this section' :
      simulation.active===step.key?'For the next run · Current run unchanged':'For the next run on this section';
    output+='<div class="direction"><div><strong class="'+(note.status==='Queued'?'pending':'good')+'">'+
      note.status+'</strong> · '+(note.revision?'Change requested':'Worker note')+' · '+date(note.at)+'</div>'+
      '<p>'+esc(note.text)+'</p><div>'+esc(status)+
      (item.done && !item.human && !note.revision && note.status==='Queued'?
        cmd('promote-'+index,'Request this change','plain'):'')+'</div></div>';
  }
  return output?'<div class="section-log">'+output+'</div>':'';
}
function activityRow(event,record) {
  const label=sectionByKey(record.key)?sectionLink(record.key):'Workstream';
  return '<div class="entry"><div class="row"><h3>'+label+'</h3><span>'+esc(record.title)+'</span></div>'+
    '<p>'+esc(record.text)+'</p><div class="meta">'+date(event.at)+
    (record.clock!=null?' · Simulation '+clockLabel(record.clock):'')+'</div></div>';
}

function openControl(title,content,actions,submit) {
  const dialog=$('#control');
  dialog.innerHTML='<form><button class="close" data-cmd="close" type="button" aria-label="Close dialog">'+icon('close')+
    '</button><h2 id="control-title">'+title+'</h2>'+content+
    '<div class="actions">'+actions+cmd('close',submit?'Cancel':'Close','plain')+'</div></form>';
  dialog.querySelector('form').onsubmit=event=>{
    event.preventDefault();
    if (submit && !saving) submit(new FormData(event.target));
  };
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop=0;
  const focus=dialog.querySelector('textarea, input:checked, select, [type=submit]:not(.caution)') || dialog.querySelector('.close');
  focus.focus({preventScroll:true});
}
const submitButton=(label,style='primary')=>'<button type="submit" class="btn '+style+'">'+label+'</button>';
const saveSchedule=(action,message,text='')=>persistEntry({id:project+'/_schedule',revision:'demo-1',action,text},message);
function saveSection(target,action,text,message,onSuccess) {
  return persistEntry({id:idOf(target),revision:revision(target),action,text},message,onSuccess);
}
function startDialog() {
  const options=[
    ['until','Scheduled with an end condition','Stop at final review, a section, a time or a run limit.'],
    ['scheduled','Scheduled','Keep checking until you stop or accept the workstream.'],
    ['once','Run once','Finish one section or verified part, then stop.']
  ];
  const choices=options.map(([value,title,help],i)=>
    '<label class="choice"><input type="radio" name="mode" value="'+value+'" '+(!i?'checked':'')+
    '><span><b>'+title+'</b><small>'+help+'</small></span></label>').join('');
  const sections=demo.steps.filter(s=>!infoFor(s).done).map(s=>
    '<option value="'+s.key+'" '+(s.key===simulation.next?'selected':'')+'>'+s.code+' · '+s.title+'</option>').join('');
  const fields='<div class="timing"><label>Check every<select name="minutes">'+
    '<option value="15">15 minutes</option><option value="30" selected>30 minutes</option><option value="60">1 hour</option></select></label>'+
    '<label>Stop at<select name="end"><option value="review">Final review</option><option value="section">A finished section</option>'+
    '<option value="time">A specific time</option><option value="runs">A run limit</option></select></label>'+
    '<label hidden>Section<select name="target">'+sections+'</select></label>'+
    '<label hidden>Stop time<input type="time" name="deadline" min="09:01" value="12:00" required></label>'+
    '<label hidden>Number of runs<input type="number" name="count" min="1" max="99" value="2" required></label></div>';
  const next=sectionByKey(simulation.next);
  const initial=next?'First up · '+next.code+' · '+next.title:'Waiting for '+sectionByKey(simulation.waitingOn).title+'.';
  openControl('Start work','<p>Simulate a 9:00 AM start. You advance the clock. No Desktop automation will run.</p>'+
    '<fieldset aria-label="How to start">'+choices+'</fieldset>'+fields+'<p class="first-up">'+initial+'</p>',
    submitButton('Start simulation'),data=>{
      const [hours,minutes]=(data.get('deadline')||'12:00').split(':').map(Number);
      const config={mode:data.get('mode'),start:540,minutes:Number(data.get('minutes'))||30,end:data.get('end'),
        target:data.get('target'),deadline:60*hours+minutes,count:Number(data.get('count'))};
      saveSchedule('start','Simulation started',JSON.stringify(config));
    });
  const form=$('#control form');
  form.onchange=()=>{
    const mode=form.elements.mode.value;
    const end=mode==='until'?form.elements.end.value:'';
    for (const [key,show] of Object.entries({minutes:mode!=='once',end:mode==='until',
        target:end==='section',deadline:end==='time',count:end==='runs'})) {
      const field=form.elements[key];
      field.disabled=field.parentElement.hidden=!show;
    }
    form.querySelector('.timing').hidden=mode==='once';
  };
  form.onchange();
}

function scheduleDetails() {
  const {config,active,phase,runs,clock,last,canReset}=simulation;
  const message=config?'<p><b>'+esc(scheduleLabel(config))+'</b></p><p>'+clockLabel(clock)+' · '+runs+
    ' completed · '+phase+'</p>':'';
  const stop=!active && config && ['waiting','paused'].includes(phase);
  openControl('Simulation',message+(last?'<p>'+esc(last)+'</p>':'')+
    '<p>Finish run saves one sample checkpoint. Next check moves the clock to the next pickup. Your games and Desktop schedules stay unchanged.</p>'+
    (active?'<p>Finish this run before stopping or resetting.</p>':''),
    (stop?cmd('stop','Stop schedule'):'')+(canReset&&!active?cmd('reset','Reset simulation','plain caution'):''));
}

function noteDialog() {
  const item=infoFor(step), key=draftKey(step);
  const hint=step.key===simulation.active?'This run keeps its original instructions. The next run on this section will pick up your note.':
    item.done || item.human?'The next run that uses this section will see this note. It keeps existing approvals and does not request a rebuild.':
    'The worker will read this when it picks up the section. The note keeps its place in the route.';
  openControl('Add note','<p>'+hint+'</p><label class="note" for="instruction">'+step.code+' · '+step.title+'</label>'+
    '<textarea id="instruction" name="instruction" rows="4" maxlength="5000" required placeholder="What should the worker keep in mind?">'+
    esc(noteDrafts.get(key)||'')+'</textarea>',submitButton('Queue note'),data=>{
      const text=data.get('instruction').trim();
      if (text) saveSection(step,'direction',text,'Note queued',()=>noteDrafts.delete(key));
    });
  $('#instruction').oninput=event=>{
    noteDrafts.set(key,event.target.value);
    event.target.setCustomValidity(event.target.value.trim()?'':'Write a note for the worker.');
  };
}
function affectedText(target) {
  const affected=infoFor(target).affected.slice(1).map(sectionByKey);
  const pending=[], recorded=[];
  for (const linked of affected) {
    const item=infoFor(linked);
    (item.parts || item.decision || item.ready ? recorded : pending).push(linked.code);
  }
  return (recorded.length?'<p>Reopens completed work or reviews · '+recorded.join(', ')+'</p>':'')+
    (pending.length?'<p>Waits on this section · '+pending.join(', ')+'</p>':'')+
    (!affected.length?'<p>No other sections depend on this one.</p>':'');
}
function busyDialog() {
  openControl('Run in progress','<p>Finish the current run to get a stable checkpoint for this change. You can leave instructions now for the next run.</p>',
    cmd('note','Add note'));
}
function openChange(text='',target=null,fromReview=false) {
  const model=infoFor(step);
  if (step.kind==='question') return reopenDecision();
  // A playtest is an owner decision. Send its correction to the work it reviewed.
  const choices=step.kind==='laterReview'?model.needs.map(sectionByKey).filter(s=>!infoFor(s).human):[step];
  target=target || choices[0];
  if (choices.length===1 && infoFor(target).affected.includes(simulation.active)) return busyDialog();
  const pick=choices.length>1?'<label>Section to revise<select name="target">'+choices.map(s=>
    '<option value="'+s.key+'" '+(target===s?'selected':'')+'>'+s.code+' · '+s.title+'</option>').join('')+'</select></label>':
    '<p>'+target.code+' · '+target.title+'</p>';
  openControl('Request a change',pick+'<label class="note" for="request">What should change?</label>'+
    '<textarea id="request" name="request" rows="4" maxlength="5000" required placeholder="Describe the change and what to keep.">'+
    esc(text)+'</textarea>',submitButton('Preview change'),data=>{
      const request=data.get('request').trim();
      if (request) previewChange(sectionByKey(data.get('target'))||target,request,fromReview);
    });
  $('#request').oninput=event=>event.target.setCustomValidity(event.target.value.trim()?'':'Describe the change first.');
}
function previewChange(target,text,fromReview) {
  const model=infoFor(target);
  if (model.affected.includes(simulation.active)) return busyDialog();
  openControl('Preview change','<p><b>'+target.code+' · '+target.title+'</b></p><blockquote>'+esc(text)+'</blockquote>'+
    '<p>Queue a revision for the next eligible run. '+(model.parts?'The current evidence and any approval move to history. ':'')+
    'The original files stay intact.</p>'+affectedText(target),submitButton('Confirm change')+cmd('edit','Edit','plain'),()=>{
      const source=step;
      saveSection(target,'revise',text,'Change queued',()=>{
        if (fromReview) saveDraft(source,{});
        if (source!==target) location.hash=url(target.key);
      });
    });
  $('#control [data-cmd=edit]').onclick=()=>openChange(text,target,fromReview);
}
function undoDialog() {
  if (simulation.active) return busyDialog();
  const item=infoFor(step);
  openControl('Undo '+step.code+'?', '<p><b>'+step.title+'</b></p><p>'+
    (item.human?'Return this decision to unanswered.':'Return to the checkpoint before this section. '+item.parts+' of '+item.total+' parts will reopen.')+
    '</p><p class="ref">Current · '+esc(item.result||item.revision)+'</p>'+affectedText(step)+
    '<p>Work will pause. History keeps the previous result. This only affects the simulation.</p>'+
    '<label class="note" for="undo-note">Note for the next run (optional)</label>'+
    '<textarea id="undo-note" name="instruction" rows="2" maxlength="5000" placeholder="What should the worker try instead?"></textarea>',
    submitButton('Confirm undo','caution'),data=>saveSection(step,'undo',data.get('instruction').trim(),'Section reopened · Work paused'));
}
function reopenDecision() {
  const item=infoFor(step);
  if (item.affected.includes(simulation.active)) return busyDialog();
  const impacted=item.affected.slice(1).some(key=>simulation.items[key].parts || simulation.items[key].decision);
  const reopen=()=>saveSection(step,'reopen','','Decision reopened');
  if (!impacted) return reopen();
  openControl('Reopen '+step.code+'?', '<p>Revisit this decision. New work that depends on it will wait for your answer. Existing checkpoints remain in history.</p>',
    submitButton('Reopen decision'),reopen);
}

document.addEventListener('click',event=>{
  const b=event.target.closest('button[data-cmd]');
  if (!b || saving) return;
  const action=b.dataset.cmd;
  if (action.startsWith('promote-')) return openChange(infoFor(step).notes[Number(action.slice(8))].text);
  switch (action) {
    case 'close': return $('#control').close();
    case 'setup': return startDialog();
    case 'details': return scheduleDetails();
    case 'pause': return saveSchedule('pause',simulation.active?'Pausing after this run':'Work paused');
    case 'resume': return saveSchedule('resume','Pause cleared');
    case 'advance': return saveSchedule('advance',simulation.active?'Run finished':'Schedule checked');
    case 'stop': return saveSchedule('stop','Schedule stopped');
    case 'reset': return openControl('Reset simulation?',
      '<p>Return '+demo.name+' to the decisions saved before this trial. Notes, decisions and runs from the trial will stay in History. The other project stays as it is.</p>',
      submitButton('Confirm reset','caution'),()=>saveSchedule('reset','Simulation reset'));
    case 'note': return noteDialog();
    case 'change': return openChange();
    case 'undo': return undoDialog();
  }
});
