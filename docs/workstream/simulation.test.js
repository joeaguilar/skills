'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');
const {simulate} = require('./simulation.js');

const source = readFileSync(join(__dirname, 'example.js'), 'utf8');
const examples = runInNewContext(source + '\nexamples');

// Replay the same append-only sequence as the UI, without touching the local log.
function scenario(game = 'fare') {
  const events = [];
  const read = (project = game) => simulate(project, examples[project], events);
  function send(action, key = '_schedule', text = '') {
    const revision = key === '_schedule' ? 'demo-1' : read().items[key].revision;
    const at = new Date(Date.UTC(2026, 11, 13, 15, events.length)).toISOString();
    events.push({id: game + '/' + key, revision, action, text, at});
    return read();
  }
  function start(mode, options = {}) {
    return send('start', '_schedule', JSON.stringify({mode, minutes:30, end:'runs', count:2, ...options}));
  }
  if (game === 'fare') {
    send('approve', 'saves', 'Keep the layout.');
    send('answer', 'kiosk', 'Light the kiosk sign');
  }
  return {read, send, start};
}

test('Run once stops after a verified part of a large section', () => {
  const {start, send} = scenario();
  const first = start('once');
  assert.equal(first.phase, 'running');
  assert.equal(first.active, 'platform');
  assert.equal(first.runs, 0);
  const stopped = send('advance');
  assert.equal(stopped.runs, 1);
  assert.equal(stopped.active, null);
  assert.ok(['idle', 'ended'].includes(stopped.phase));
  assert.equal(stopped.items.platform.done, false);
  assert.equal(stopped.items.footsteps.ready, false);
});

test('Scheduled work stops at a checkpoint on pause and resumes on a later check', () => {
  const {start, send} = scenario();
  start('scheduled');
  const pausing = send('pause');
  assert.equal(pausing.phase, 'pausing');
  assert.equal(pausing.active, 'platform');
  const paused = send('advance');
  assert.equal(paused.phase, 'paused');
  assert.equal(paused.active, null);
  const resumed = send('resume');
  assert.ok(['waiting', 'idle'].includes(resumed.phase));
  assert.equal(resumed.active, null);
  assert.equal(send('advance').active, 'platform');
  const finished = send('advance');
  assert.equal(finished.phase, 'waiting');
  assert.equal(finished.items.footsteps.ready, true);
  assert.notEqual(finished.next, 'car', 'Car 5583 depends on the playtest decision');
});

test('A note added during a run waits for pickup and the run cap counts finishes only', () => {
  const {start, send} = scenario();
  const note = 'Let the player hear the train first.';
  start('until');
  const queued = send('direction', 'platform', note);
  assert.equal(queued.active, 'platform');
  assert.equal(queued.items.platform.notes[0].status, 'Queued');
  const between = send('advance');
  assert.equal(between.phase, 'waiting');
  assert.equal(between.runs, 1);
  assert.equal(between.items.platform.notes[0].status, 'Queued');
  const pickup = send('advance');
  assert.equal(pickup.active, 'platform');
  assert.equal(pickup.runs, 1);
  assert.equal(pickup.items.platform.notes[0].status, 'Seen');
  const done = send('advance');
  assert.equal(done.items.platform.notes[0].text, note);
  assert.equal(done.items.platform.notes[0].status, 'Addressed');
  assert.equal(done.runs, 2);
  assert.equal(done.phase, 'ended');
  assert.equal(done.active, null);
  assert.equal(done.items.platform.done, true);
  assert.equal(done.items.footsteps.ready, true);
});

test('A future section keeps its own directions without interrupting the current run', () => {
  const {start, send} = scenario();
  start('scheduled');
  send('direction', 'car', 'Keep the first ten seconds quiet.');
  const state = send('advance');
  assert.equal(state.items.car.notes[0].status, 'Queued');
  assert.equal(state.items.platform.notes.length, 0);
  assert.equal(state.next, 'platform');
});

test('Only a confirmed revision reopens accepted work and replaces its evidence revision', () => {
  const {read, send} = scenario();
  const accepted = read().items.saves;
  assert.equal(accepted.done, true);
  const annotated = send('direction', 'saves', 'Remember this layout.').items.saves;
  assert.equal(annotated.done, true);
  assert.equal(annotated.revision, accepted.revision);
  const revised = send('revise', 'saves', 'Enlarge the trip time.').items.saves;
  assert.equal(revised.done, false);
  assert.notEqual(revised.revision, accepted.revision);
});

test('Undo reopens the selected section and leaves the queue paused', () => {
  const {read, send} = scenario();
  const before = read().items.saves.revision;
  const restored = send('undo', 'saves');
  assert.equal(restored.phase, 'paused');
  assert.equal(restored.active, null);
  assert.equal(restored.items.saves.done, false);
  assert.notEqual(restored.items.saves.revision, before);
});

test('Last Fare decisions and schedule events never enter the Sandusky simulation', () => {
  const {read, send, start} = scenario();
  const initial = simulate('sandusky', examples.sandusky, []);
  send('direction', 'platform', 'Test with sound off.');
  start('scheduled');
  send('advance');
  assert.deepEqual(read('sandusky'), initial);
});

test('A late direction on the final part gets a follow-up before dependent work', () => {
  const {start, send} = scenario();
  start('scheduled');
  send('advance');
  send('advance');
  send('direction', 'platform', 'Also check the visual cue.');
  const pending = send('advance');
  assert.equal(pending.items.footsteps.ready, false);
  assert.equal(pending.items.platform.followUp, true);
  assert.equal(send('advance').active, 'platform');
  const done = send('advance');
  assert.equal(done.items.platform.notes[0].status, 'Addressed');
  assert.equal(done.items.footsteps.ready, true);
  assert.equal(done.runs, 3);
});

test('P04 can proceed while the first review holds P03', () => {
  const {start, send} = scenario();
  start('scheduled');
  send('advance');
  send('advance');
  const ready = send('advance');
  assert.equal(ready.items.footsteps.ready, true);
  assert.deepEqual(ready.items.car.blocked, ['footsteps']);
  assert.equal(send('advance').active, 'circuit');
});

test('Reset restores prior approvals, feedback and answers while clearing trial work', () => {
  const {start, send} = scenario();
  start('scheduled');
  send('advance');
  send('revise', 'saves', 'Try a new layout.');
  const reset = send('reset');
  assert.equal(reset.phase, 'idle');
  assert.equal(reset.runs, 0);
  assert.equal(reset.items.platform.parts, 0);
  assert.equal(reset.items.saves.done, true);
  assert.equal(reset.items.saves.decision.text, 'Keep the layout.');
  assert.equal(reset.items.saves.notes.length, 0);
  assert.equal(reset.items.kiosk.decision.text, 'Light the kiosk sign');
});

test('A time limit at the next check prevents a new pickup', () => {
  const {start, send} = scenario();
  start('until', {end:'time', start:540, deadline:570});
  assert.equal(send('advance').phase, 'waiting');
  const cutoff = send('advance');
  assert.equal(cutoff.phase, 'ended');
  assert.equal(cutoff.active, null);
  assert.equal(cutoff.runs, 1);
});

test('A section limit waits for both parts, then stops before independent work', () => {
  const {start, send} = scenario();
  start('until', {end:'section', target:'platform', count:1});
  assert.equal(send('advance').phase, 'waiting');
  send('advance');
  const cutoff = send('advance');
  assert.equal(cutoff.phase, 'ended');
  assert.equal(cutoff.items.platform.done, true);
  assert.equal(cutoff.items.circuit.parts, 0);
});

test('Sandusky stops at the final review without accepting it', () => {
  const {start, send} = scenario('sandusky');
  send('approve', 'sycamore');
  send('answer', 'shortcut', 'Keep the cracks visible');
  start('until', {end:'review', count:1});
  send('advance');
  send('advance');
  const pending = send('advance');
  assert.equal(pending.phase, 'ended');
  assert.equal(pending.reason, 'Ready for final review');
  assert.equal(pending.items.tour.ready, true);
  assert.equal(pending.items.tour.decision, null);
  assert.equal(send('approve','tour').reason,'Workstream accepted');
});

test('The waiting link follows the decision holding the partial section', () => {
  const {start, send} = scenario('sandusky');
  start('scheduled');
  const partial=send('advance');
  assert.equal(partial.items.sycamore.ready,true);
  assert.equal(partial.waitingOn,'shortcut');
  assert.equal(send('answer','shortcut','Keep the cracks visible').next,'campaign');
});

test('Undo can pass new instructions and does not restart a stopped schedule', () => {
  const {start, send} = scenario();
  start('scheduled');
  send('advance');
  send('stop');
  const undone=send('undo','platform','Make the sound cue earlier.');
  assert.equal(undone.items.platform.notes[0].status,'Queued');
  assert.equal(send('resume').phase,'idle');
  assert.equal(start('once').items.platform.notes[0].status,'Seen');
});

test('Two separate resets preserve decisions made between trials', () => {
  const {start, send} = scenario('sandusky');
  start('once');
  send('advance');
  send('reset');
  send('answer','shortcut','Use a highlight');
  start('once');
  send('advance');
  const clean=send('reset');
  assert.equal(clean.items.shortcut.decision.text,'Use a highlight');
  assert.equal(clean.items.campaign.parts,0);
});

test('Reopening a decision holds downstream work through verified sections', () => {
  const {start, send}=scenario();
  start('scheduled');
  send('advance');
  send('advance');
  send('advance');
  assert.equal(send('approve','footsteps').next,'car');
  const held=send('reopen','kiosk');
  assert.equal(held.next,null);
  assert.equal(held.waitingOn,'kiosk');
  assert.equal(send('answer','kiosk','Light the kiosk sign').next,'car');
});
