'use strict';

// Replay the shared append-only log. Time moves only at explicit boundaries.
// No timers, scheduler calls, filesystem restores, or generated game evidence.
function simulate(project, demo, events) {
  const graph = project === 'fare' ? {
    platform:['kiosk'], footsteps:['platform'], car:['saves','footsteps'],
    circuit:['platform'], harrison:['car','circuit'], tunnels:['harrison'],
    records:['tunnels'], people:['records'], night:['people'], hour:['night'],
    playtest:['hour'], feedback:['playtest'], direction:['feedback']
  } : {campaign:['shortcut'], tour:['sycamore','campaign']};
  const steps = demo.steps;
  const find = key => steps.find(s => s.key === key);
  const items = Object.fromEntries(steps.map(item=>{
    const human = ['question','laterReview'].includes(item.kind);
    const built = ['review','verified'].includes(item.kind);
    return [item.key, {human, built, done:item.kind==='verified', ready:false,
      revision:item.revision || 'preview-1', notes:[], decision:null,
      total:item.kind==='current'?2:1, parts:built?1:0, needs:graph[item.key] || [],
      blocked:[], queued:false, followUp:false, result:'', prior:0}];
  }));
  const sim = {items, phase:'idle', active:null, next:null, runs:0, clock:0,
    config:null, reason:'', last:'', log:new Map(), canReset:false};
  const final = steps.findLast(s=>s.kind==='laterReview').key;
  // An approved review only gates linked tasks. A parallel branch in the route
  // is eligible for a later run, never a second simultaneous worker.
  function refresh() {
    const eligible = [];
    for (const step of steps) {
      const item = items[step.key];
      // The first part of the demo section is independent of the design question.
      // Steps are listed in dependency order. Reopening an earlier decision
      // holds later pickups even when intermediate work already has evidence.
      item.blocked = item.needs.filter(key=>(!items[key].done || items[key].blocked.length) &&
        !(step.kind==='current' && item.parts===0 && key===step.depends));
      item.ready = !item.done && !item.followUp && !item.blocked.length &&
        (item.human || (step.kind==='review' && item.built));
      if (!item.human && !item.blocked.length && (!item.built || item.followUp))
        eligible.push(step.key);
    }
    sim.next = eligible.find(k=>items[k].followUp || items[k].parts || items[k].queued) || eligible[0] || null;
    // Point to what unlocks the next pickup. The oldest review may be unrelated.
    const blocked=steps.map(s=>items[s.key]).filter(i=>!i.human && !i.done && i.blocked.length);
    const held=blocked.find(i=>i.parts || i.queued) || blocked[0];
    function pending(key) {
      return items[key].ready ? key : items[key].blocked.map(pending).find(Boolean);
    }
    sim.waitingOn=sim.next?null:held?.blocked.map(pending).find(Boolean) ||
      steps.find(s=>items[s.key].ready)?.key || null;
  }
  function affected(key) {
    const keys = new Set([key]);
    for (const step of steps) {
      if (items[step.key].needs.some(dep=>keys.has(dep))) keys.add(step.key);
    }
    return [...keys];
  }
  for (const step of steps) items[step.key].affected = affected(step.key);
  function endReason() {
    const c = sim.config;
    if (steps.every(s=>items[s.key].done)) return 'Workstream accepted';
    if (c?.mode==='once' && sim.runs) return 'One run finished';
    if (c?.mode!=='until') return '';
    if (c.end==='runs' && sim.runs>=c.count) return 'Run limit reached';
    if (c.end==='review' && items[final].ready) return 'Ready for final review';
    if (c.end==='section' && items[c.target]?.done) return find(c.target).title+' finished';
    if (c.end==='time' && sim.clock>=c.deadline) return 'Time limit reached';
    return '';
  }
  function end(reason) {
    sim.phase='ended';
    sim.reason=reason;
    return reason;
  }
  function pickup() {
    const reason = endReason();
    if (reason) return end(reason);
    if (!sim.next) {
      sim.phase = sim.config.mode==='once'?'idle':'waiting';
      return 'Waiting for a decision. No work started.';
    }
    sim.active=sim.next;
    sim.phase='running';
    const item=items[sim.active];
    // Directions for a decision travel to the first job using that decision.
    sim.sources=[sim.active,...item.needs.filter(key=>items[key].done)];
    let seen=0;
    for (const key of sim.sources) for (const note of items[key].notes) {
      if (note.status==='Queued') {
        note.status='Seen';
        note.pickedBy=sim.active;
        seen++;
      }
    }
    const part = item.followUp ? 'Follow-up' : 'Part '+(item.parts+1)+' of '+item.total;
    return part+' picked up'+(seen?' with '+seen+' new instruction'+(seen===1?'':'s'):'')+'.';
  }
  function finish() {
    const key=sim.active, item=items[key];
    const pausing=sim.phase==='pausing';
    sim.clock+=Math.min(10,sim.config.minutes-1);
    sim.runs++;
    if (!item.followUp) item.parts++;
    item.result = (item.followUp?'Follow-up':'Part '+item.parts+' of '+item.total)+' · Simulated checkpoint '+item.code+'-'+sim.sequence;
    item.queued=false;
    for (const src of sim.sources) for (const note of items[src].notes) {
      if (note.status==='Seen' && note.pickedBy===key) {
        note.status='Addressed';
        note.result=item.result;
      }
    }
    item.built=item.parts>=item.total;
    // A late note on the last part gets its own pickup before dependents run.
    item.followUp=item.built && item.notes.some(n=>n.status==='Queued');
    item.done=item.built && !item.followUp && find(key).kind!=='review';
    sim.active=null;
    refresh();
    sim.phase=pausing?'paused':'waiting';
    const reason=endReason();
    if (reason && !pausing) end(reason);
    return item.result+(item.followUp?' · New direction queued':'')+
      (pausing?' · Paused':reason?' · '+reason:'');
  }
  function invalidate(key, undo) {
    for (const id of affected(key)) {
      const item=items[id];
      if (id!==key && !item.parts && !item.decision && !item.ready) continue;
      item.prior=item.parts;
      item.parts=0;
      item.done=item.built=item.followUp=false;
      item.decision=null;
      item.revision='trial-'+sim.sequence+'-'+id;
      item.queued=id===key && !undo;
      item.result=id===key ? (undo?'Rewound to before '+item.code:'Revision queued. Prior work retained.') :
        'Recheck after '+find(key).code+' changes.';
    }
  }
  for (const step of steps) items[step.key].code=step.code;
  refresh();
  const own = events.filter(e=>e.id.startsWith(project+'/'));
  const beginsTrial = action=>['start','revise','undo','direction'].includes(action);
  const reset = own.findLastIndex(e=>e.action==='reset');
  let skipping=false;
  for (const [index,event] of own.entries()) {
    const key=event.id.split('/')[1], item=items[key];
    const action=event.action;
    sim.sequence=index+1;
    if (index<=reset && beginsTrial(action)) skipping=true;
    if (skipping || action==='reset') {
      if (action==='reset') skipping=false;
      sim.log.set(event,{key, title:action==='reset'?'Simulation reset':'Earlier trial',
        text:action==='start'?'Schedule configured':action==='reset'?'Restored earlier decisions.':action+(event.text?' · '+event.text:'')});
      continue;
    }
    if (item && event.revision!==item.revision) continue;
    let text='', title='', target=key;
    if (beginsTrial(action)) sim.canReset=true;
    if (action==='start' && !sim.active) {
      let config;
      try { config=JSON.parse(event.text); } catch { continue; }
      if (!config || !['once','scheduled','until'].includes(config.mode) ||
          ![15,30,60].includes(config.minutes)) continue;
      sim.config=config;
      sim.runs=0;
      sim.reason='';
      sim.clock=config.start || 0;
      sim.nextCheck=sim.clock+config.minutes;
      text=pickup();
      target=sim.active;
      title=config.mode==='once'?'Run once':config.mode==='until'?'Schedule with end condition':'Schedule started';
    } else if (action==='advance' && sim.active) {
      target=sim.active;
      title='Run finished';
      text=finish();
    } else if (action==='advance' && sim.phase==='waiting') {
      sim.clock=sim.config.mode==='until' && sim.config.end==='time'?
        Math.min(sim.nextCheck,sim.config.deadline):sim.nextCheck;
      sim.nextCheck+=sim.config.minutes;
      text=pickup();
      title=sim.active?'Run started':'Schedule checked';
      target=sim.active;
    } else if (action==='pause' && ['running','waiting'].includes(sim.phase)) {
      sim.phase=sim.active?'pausing':'paused';
      title=sim.active?'Pause requested':'Work paused';
      target=sim.active;
      text=sim.active?'Stop at this checkpoint.':'No new work will start.';
    } else if (action==='resume' && sim.phase==='paused') {
      sim.phase=sim.config?'waiting':'idle';
      const reason=endReason();
      if (reason) end(reason);
      title='Manual pause cleared';
      text=reason || 'Existing review holds still apply.';
    } else if (action==='stop' && !sim.active) {
      title=end('Schedule stopped');
      text='Completed work and notes retained.';
    } else if (action==='direction' && item) {
      item.notes.push({text:event.text,status:'Queued',at:event.at});
      title='Direction added';
      text=event.text;
    } else if (item && ['undo','revise','changes'].includes(action)) {
      if (sim.active && affected(key).includes(sim.active)) continue;
      const undo=action==='undo';
      if (undo && sim.active) continue;
      invalidate(key,undo);
      if (undo) {
        if (sim.phase==='ended') sim.config=null;
        sim.phase='paused';
        sim.reason='';
        if (event.text) item.notes.push({text:event.text,status:'Queued',at:event.at});
      } else {
        const original=item.notes.find(n=>n.text===event.text && n.status==='Queued');
        if (original) original.revision=true;
        else item.notes.push({text:event.text,status:'Queued',at:event.at,revision:true});
      }
      title=undo?'Undo confirmed · Paused':'Revision requested';
      text=event.text || 'Returned to the checkpoint before '+item.code+'.';
    } else if (item && ['approve','answer','reopen'].includes(action)) {
      item.decision=event;
      item.done=action!=='reopen';
    } else continue;
    refresh();
    if (sim.phase==='waiting' && endReason()) end(endReason());
    if (sim.phase==='ended' && !sim.next && !sim.waitingOn) end('Workstream accepted');
    if (title) {
      sim.log.set(event,{title,text,key:target,clock:sim.config?sim.clock:null});
      sim.last=text;
    }
  }
  return sim;
}
if (typeof module!=='undefined') module.exports = {simulate};
