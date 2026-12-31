import { workspaceLink, parseWorkspaceLink, pathName, resolveFolderPath } from '../src/workspaceLinks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { transcriptFile } from '../src/transcriptFile.mjs';
import { attachmentType, identifyPreview } from '../src/attachmentTypes.mjs';
import { boundsOf, resizeFromCorner } from '../src/whiteboardGeometry.mjs';
import { callVideo } from '../src/callVideo.mjs';
import { capturePreferredDevice } from '../src/meetingPreferences.mjs';
import { displayPicker } from '../src/displayPicker.mjs';
import {
  boardTemplate, withPause, updateTicketTimer, inboxSection, deliveryFor, defaultPrefs,
  betweenOrderKeys, compareTicketOrder, ticketOrderKey, ticketAssignees, ticketFieldValue, fieldText,
  aggregatePresence, channelAllows, onlineMode, presenceStates,
  figmaEmbed,cleanAcl,mayContribute,
} from '../functions/core/model.mjs';
import { subscribeWithFallback } from '../src/realtime.mjs';
import { conversationReactions, displayedReactions } from '../src/reactionQueue.mjs';
import { conversationOutbox } from '../src/chatOutbox.mjs';

test('card order can repeatedly split either side of a legacy ticket without changing its number', () => {
  const legacy = {id:'older',seq:1}, newer = {id:'newer',seq:2};
  const prefix = ticketOrderKey(legacy).slice(0,16);
  let lower = '', upper;
  for (let i=0; i<150; i++) {
    const before = betweenOrderKeys(lower,'5'), after = betweenOrderKeys('5',upper);
    assert(lower < before && before < '5' && '5' < after && (!upper || after < upper));
    lower = before; upper = after;
  }
  const above = {id:'above',seq:3,orderKey:prefix+lower}, below = {id:'below',seq:4,orderKey:prefix+upper};
  assert.deepEqual([legacy,above,newer,below].sort(compareTicketOrder).map(t=>t.id), ['newer','above','older','below']);
});

test('assignee display and filtering include every selected member and read older tickets', () => {
  const field = {key:'assignee',kind:'person'}, members = [{id:'a',name:'Ada'},{id:'b',name:'Ben'}];
  const legacy = {values:{assignee:'a'}}, shared = {...legacy,assignees:['a','b']};
  assert.deepEqual(ticketAssignees(legacy),['a']);
  assert.deepEqual(ticketAssignees({values:{}}),[]);
  assert.equal(fieldText(field,ticketFieldValue(shared,field),members),'Ada, Ben');
  assert.equal(fieldText(field,ticketFieldValue(shared,field),members.slice(1)),'Former member, Ben');
});
import { unreadReminderPlan } from '../src/dmReminders.mjs';
import { conversationProgress, validFormat } from '../functions/core/chat.mjs';
import { shiftFormats, textChange, toggleFormat, trimChat } from '../src/chatFormatting.mjs';

test('reactions update locally, preserve other members and serialize rapid changes', async () => {
  const requests = [];
  const api = { uid: 'me', command: (action, payload) => new Promise(resolve => requests.push({action, payload, resolve})) };
  const q = conversationReactions(api, 'chat'), row = {id: 'one', reactions: {'👍': {peer:true}}};
  const displayed = () => displayedReactions(row.reactions, q.snapshot().get(row.id), api.uid)['👍'];
  q.toggle(row, '👍', assert.fail);
  assert.deepEqual(displayed(), {peer:true, me:true});
  q.toggle(row, '👍', assert.fail);
  assert.deepEqual(displayed(), {peer:true});
  assert.equal(requests.length, 1);
  q.observe(new Map([[row.id, {...row, reactions:{'👍':{me:true,peer:true}}}]]));
  requests[0].resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 2);
  requests[1].resolve();
  await new Promise(resolve => setImmediate(resolve));
  q.observe(new Map([[row.id,row]]));
  assert.equal(q.snapshot().size, 0);
});

test('a rejected reaction rolls back without resending a toggle', async () => {
  let calls = 0, failure;
  const api = {uid:'me', async command() { calls++; throw Error('Access changed'); }};
  const q = conversationReactions(api,'dm');
  q.toggle({id:'one'},'👍', e => { failure = e; });
  assert.ok(q.snapshot().get('one').get('👍'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls,1);
  assert.equal(q.snapshot().size,0);
  assert.match(failure.message,/Access changed/);
});

test('a chat send appears immediately, keeps rapid posts ordered and reconciles a live echo before the response', async () => {
  const requests = [];
  const api = {uid:'member', command: (op, payload) => new Promise((resolve,reject) => requests.push({payload,resolve,reject}))};
  const out = conversationOutbox(api,'dm'), tick = () => new Promise(resolve => setImmediate(resolve));
  out.send({body:'One'}); out.send({body:'Two'});
  assert.deepEqual(out.snapshot().map(r => [r.message.body,r.phase]), [['One','sending'],['Two','sending']]);
  await tick();
  assert.equal(requests.length,1);
  const first = {...requests[0].payload,by:api.uid,at:100};
  out.observe([first]);
  await tick();
  assert.equal(requests.length,2);
  requests[0].reject(Error('Late response')); requests[1].resolve();
  await tick();
  assert.equal(conversationOutbox(api,'dm'),out);
  assert.deepEqual(out.snapshot().map(r => r.phase),['sent']);
  assert.deepEqual(conversationOutbox(api,'other').snapshot(),[]);
  out.observe([first,{...requests[1].payload,by:api.uid}]);
  assert.deepEqual(out.snapshot(),[]);
});

test('retry uses the original post ID and a failed file finalization retries only finalization', async () => {
  let posts = 0, uploads = 0, storedId;
  const ids = [], tick = () => new Promise(resolve => setImmediate(resolve));
  const api = { uid:'me', async command(op,p) {
    if (op === 'file.finish') { assert.equal(p.id,storedId); return; }
    ids.push(p.id);
    if (++posts === 1) throw Error('Offline');
  }, async upload(scope,file,progress,task,id,stored) {
    uploads++; storedId=id; progress(100); stored(); throw Error('Response lost');
  }};
  const out = conversationOutbox(api,'channel');
  out.send({body:'Photo'}, {name:'image.png'});
  const id = out.snapshot()[0].message.id;
  await tick();
  assert.equal(out.snapshot()[0].phase,'failed');
  out.retry(id); out.retry(id);
  await tick();
  assert.deepEqual(ids,[id,id]);
  assert.equal(out.snapshot()[0].phase,'uploadFailed');
  out.observe([{id,by:api.uid}]); out.retry(id);
  await tick();
  assert.equal(uploads,1); assert.deepEqual(out.snapshot(),[]);
});

test('read receipts retain concurrent and out-of-order messages until their position is opened', () => {
  let state = { latest: '02', unread: true };
  for (const received of ['04', '03', '03']) state = conversationProgress(state, { received });
  assert.deepEqual(state.unreadPositions, ['02', '03', '04']);
  state = conversationProgress(state, { readThrough: '03' });
  assert.deepEqual(state.unreadPositions, ['04']);
  assert.equal(conversationProgress(state, { readThrough: '04' }).unread, false);
  const readFirst = conversationProgress({}, { readThrough: '05' });
  assert.equal(conversationProgress(readFirst, { received: '05' }).unread, false);
});

test('chat formatting survives typing, trimming and partial removal', () => {
  const initial = [{start:2,end:6,kind:'bold'}];
  const change = textChange('  team', '  steam', 3);
  const moved = shiftFormats(initial, change);
  assert.deepEqual(trimChat('  steam', moved), {body:'steam', formats:[{start:1,end:5,kind:'bold'}]});
  assert.deepEqual(toggleFormat(initial,3,5,'bold'), [{start:2,end:3,kind:'bold'},{start:5,end:6,kind:'bold'}]);
  assert.deepEqual(textChange('aaa','aaaa',1), { start:0,end:0,nextEnd:1 });
  assert.equal(validFormat({start:0,end:2,kind:'link',href:'data:text/plain,hello'}, 2),false);
});

test('a running session is online even with an old Offline preference; disconnected leases expire', () => {
  const now = 800000;
  assert.deepEqual(presenceStates, ['Online', 'Do Not Disturb']);
  assert.equal(onlineMode('Offline'), 'Online');
  assert.equal(aggregatePresence({ desktop: { state: 'Offline' } }), 'Online');
  const meeting = { 'meeting-http-device': { state: 'Online', at: now } };
  assert.equal(aggregatePresence(meeting, true, now), 'In a meeting');
  assert.equal(aggregatePresence(meeting, true, now + 150000), 'Offline');
  assert.equal(aggregatePresence({ ...meeting, desktop: { state: 'Do Not Disturb' } }, true, now + 150000), 'Do Not Disturb');
});

test('a delayed history request cannot replace a newer live message or update a closed channel', async () => {
  let connection, snapshot, resolveRead, started;
  const reading = new Promise(resolve => { started = resolve; });
  const values = [];
  const stop = subscribeWithFallback({
    grace: 0,
    watchConnection: cb => { connection = cb; return () => {}; },
    watchRows: cb => { snapshot = cb; return () => {}; },
    read: () => new Promise(resolve => { resolveRead = resolve; started(); }),
    update: rows => values.push(rows), fail: assert.fail,
  });
  await reading;
  connection(true);
  snapshot(['new']);
  resolveRead(['old']);
  await Promise.resolve();
  stop();
  snapshot(['late']);
  assert.deepEqual(values, [['new']]);
});

test('live chat skips HTTPS at startup and confirms an unchanged reconnect once', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let connection, snapshot, reads = 0;
  const stop = subscribeWithFallback({
    watchConnection: cb => { connection = cb; return () => {}; },
    watchRows: cb => { snapshot = cb; return () => {}; },
    read: async () => { reads++; return []; }, update: () => {}, fail: assert.fail,
  });
  connection(false);
  t.mock.timers.tick(1000);
  connection(true);
  snapshot([]);
  t.mock.timers.tick(60000);
  assert.equal(reads,0);
  connection(false);
  connection(true);
  t.mock.timers.tick(1);
  await Promise.resolve();
  t.mock.timers.tick(60000);
  assert.equal(reads,1);
  stop();
});

test('idle fallback backs off, wakes on changes and stops polling after access denial', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let wake, reads = 0, denied = false, errors = 0;
  const stop = subscribeWithFallback({
    watchConnection: () => () => {}, watchRows: () => () => {},
    watchChanges: cb => { wake = cb; return () => {}; },
    read: async () => {
      reads++;
      if (denied) throw Object.assign(Error('Access revoked'), {code:'functions/permission-denied'});
      return [{ id: 'unchanged' }];
    },
    update: () => {}, fail: () => { errors++; },
  });
  for (let i = 0; i < 600; i++) {
    t.mock.timers.tick(100);
    await Promise.resolve();
  }
  assert.equal(reads,5);
  denied = true;
  wake();
  t.mock.timers.tick(100);
  await Promise.resolve();
  assert.equal(errors,1);
  wake();
  t.mock.timers.tick(60000);
  assert.equal(reads,6);
  stop();
});

test('whiteboard resizing anchors the opposite corner and supports legacy shapes and strokes', () => {
  const oldDiamond = { kind: 'diamond', x: 100, y: 50 };
  const bounds = boundsOf(oldDiamond);
  assert.deepEqual(bounds, { left: 14, right: 186, top: 5, bottom: 95 });
  assert.deepEqual(boundsOf(resizeFromCorner(oldDiamond, 'nw', -40, -20)),
    { left: -40, right: 186, top: -20, bottom: 95 });
  const stroke = { kind: 'pen', points: [[10, 10], [40, 50], [70, 90]] };
  assert.deepEqual(resizeFromCorner(stroke, 'se', 130, 170).points, [[10, 10], [70, 90], [130, 170]]);
  const vertical = { kind: 'pen', points: [[5, 5], [5, 35]] };
  assert.deepEqual(resizeFromCorner(vertical, 'ne', 65, -25).points, [[5, -25], [5, 35]]);
});

test('restoring a missing device falls back once and keeps permission and processing errors visible', async () => {
  const calls = [];
  const missing = Object.assign(new Error('Disconnected'), { name: 'OverconstrainedError', constraint: 'deviceId' });
  const capture = async id => {
    calls.push(id);
    if (id) throw missing;
    return 'system stream';
  };
  assert.equal(await capturePreferredDevice('headset', capture), 'system stream');
  assert.deepEqual(calls, ['headset', '']);
  for (const error of [new DOMException('Denied', 'NotAllowedError'), { ...missing, constraint: 'noiseSuppression' }]) {
    const tried = [];
    await assert.rejects(capturePreferredDevice('headset', async id => { tried.push(id); throw error; }), e => e === error);
    assert.deepEqual(tried, ['headset']);
  }
});

test('a cancelled share keeps the camera and closing during capture releases the late stream', async () => {
  const track = () => ({readyState:'live', stop() { this.readyState='ended'; }});
  const stream = t => ({getTracks:()=>[t], getVideoTracks:()=>[t]});
  const first=track(), late=track();
  let finishCapture, sent, changes=0;
  const devices = {
    getUserMedia: async () => stream(first),
    getDisplayMedia: async () => { throw Error('Cancelled'); },
  };
  const call = callVideo({devices, send: async t => { sent=t; }, changed: () => changes++, failed: assert.fail});
  await call.camera();
  await assert.rejects(call.share(), /Cancelled/);
  assert.equal(sent,first);
  assert.equal(first.readyState,'live');
  devices.getDisplayMedia = () => new Promise(resolve => { finishCapture=resolve; });
  const capture = call.share();
  await Promise.resolve();
  call.close();
  finishCapture(stream(late)); await capture;
  assert.equal(first.readyState,'ended');
  assert.equal(late.readyState,'ended');
  assert.equal(changes,1);
});

test('background changes reuse the camera and restore the selected effect after a presentation', async () => {
  function stream(name) {
    const track = {name, readyState:'live', getSettings:()=>({displaySurface:'window'}), stop() { this.readyState='ended'; }};
    return {getTracks:()=>[track], getVideoTracks:()=>[track]};
  }
  const cameras = [], outputs = [], sent = [], requestedDevices = [];
  const call = callVideo({
    initialDeviceId: 'usb-camera',
    devices: {
      getUserMedia: async ({video}) => {
        requestedDevices.push(video.deviceId.exact);
        const raw=stream('camera'); cameras.push(raw); return raw;
      },
      getDisplayMedia: async () => stream('screen'),
    },
    send: async track => { sent.push(track?.name); }, changed() {}, failed: assert.fail,
    processCamera: async (input, effect) => {
      assert.equal(input.getTracks()[0].readyState,'live');
      if (effect.image === 'unreadable') throw Error('Image failed');
      const output=stream(effect.mode); outputs.push(output);
      return {stream:output, close:()=>output.getTracks()[0].stop()};
    },
  });
  await call.background({mode:'blur'});
  assert.equal(cameras.length,0);
  await call.camera();
  await call.background({mode:'image',image:'valid'});
  assert.equal(cameras.length,1);
  assert.equal(outputs[0].getTracks()[0].readyState,'ended');
  await assert.rejects(call.background({mode:'image',image:'unreadable'}), /Image failed/);
  assert.equal(outputs[1].getTracks()[0].readyState,'live');
  await call.share();
  assert.equal(cameras[0].getTracks()[0].readyState,'ended');
  await call.share();
  assert.equal(cameras.length,2);
  assert.deepEqual(requestedDevices, ['usb-camera', 'usb-camera']);
  await call.background({mode:'none'});
  assert.deepEqual(sent,['blur','image','image','screen','image','camera']);
  call.close();
  assert.ok([...cameras,...outputs].every(s=>s.getTracks()[0].readyState==='ended'));
});

test('older uploads with generic MIME types still select the correct preview', () => {
  const cases = [
    ['Sidney Harbour Waterfront Friends.PNG', 'image'],
    ['recording.webm', 'video'],
    ['voice.wav', 'audio'],
    ['contract.PDF', 'pdf'],
    ['plan.docx', 'office'],
    ['notes.txt', 'text'],
    ['archive.zip', 'archive'],
  ];
  for (const [name, kind] of cases)
    assert.equal(attachmentType({ name, mime: 'application/octet-stream' }).kind, kind);
  assert.equal(attachmentType({ name: 'upload', mime: 'image/jpeg' }).kind, 'image');
});

test('new boards include ticket labels and workflow columns', () => {
  const board = boardTemplate();
  assert.equal(board.fields.find(field => field.key === 'labels').kind, 'multi');
  assert.ok(board.columns.some(column => column.id === 'done'));
});
test('direct conversations are visible only to participants', () => {
  const direct = { kind: 'direct', users: { alice: true }, permissions: { post: 'member' } };
  assert.equal(channelAllows(direct, { id:'alice', active:true }, 'post'), true);
  assert.equal(channelAllows(direct, { id:'other', role:'owner', active:true }), false);
});
test('private channels require an invitation even for workspace admins', () => {
  const ch = {kind:'text',everyone:false,users:{alice:true},permissions:{pin:'admin'}};
  for (const role of ['owner','admin','member']) {
    assert.equal(channelAllows(ch,{id:'other',active:true,role}),false);
    assert.equal(channelAllows(ch,{id:'alice',active:true,role},'pin'),role !== 'member');
  }
});

test('a batch of files retries only unfinished attachments on the same message', async () => {
  const uploaded = [], tick = () => new Promise(resolve => setImmediate(resolve));
  let attempts = 0, posted;
  const api = {uid:'me', async command(action,p) { assert.equal(action,'channel.post'); posted=p; },
    async upload(scope,file) {
      uploaded.push(file.name);
      if (file.name === 'two' && !attempts++) throw Error('Connection lost');
    }};
  const out = conversationOutbox(api,'chat');
  out.send({body:'Together'},[{name:'one'},{name:'two'}]);
  await tick();
  assert.equal(posted.attachmentCount,2);
  assert.equal(out.snapshot()[0].phase,'uploadFailed');
  out.retry(posted.id); await tick();
  out.observe([{id:posted.id,by:'me'}]);
  assert.deepEqual(uploaded,['one','two','two']);
  assert.deepEqual(out.snapshot(),[]);
});

test('Figma embeds preserve the shared view and stay on the official embed origin', () => {
  const embed = new URL(
    figmaEmbed(
      'https://www.figma.com/board/abcdefghijklmnopqrstuv/Planning?node-id=1-2',
    ),
  );
  assert.equal(embed.origin, 'https://embed.figma.com');
  assert.equal(embed.searchParams.get('node-id'), '1-2');
  assert.throws(() =>
    figmaEmbed('https://example.com/board/abcdefghijklmnopqrstuv'),
  );
  assert.throws(() => figmaEmbed('https://www.figma.com/files/team/123'));
});

test('resource contribution policies distinguish roles, members and individual actions', () => {
  const member={id:'alice',role:'member',active:true,groups:['design']};
  const policy={docs:cleanAcl({groups:['design']}),drive:cleanAcl({users:['bob']})};
  assert.equal(mayContribute(policy,'docs',member),true);
  assert.equal(mayContribute(policy,'drive',member),false);
  for (const key of ['drive','docsFiles','vault']) {
    assert.equal(mayContribute({},key,member),true);
    assert.equal(mayContribute({[key]:cleanAcl({everyone:true,exclude:['alice']})},key,member),false);
  }
  assert.equal(mayContribute({},'notes',member),true);
  assert.equal(mayContribute(policy,'docs',{...member,active:false}),false);
  assert.equal(mayContribute({docs:cleanAcl({everyone:true,exclude:['alice']})},'docs',member),false);
});

test('DM reminders wait ten minutes, skip channel posts and restart after a read', () => {
  const row = {channel:'dm',peer:'sam',firstUnread:'000000000010000_msg',readThrough:'',confirmed:true};
  const rows = [row,{...row,peer:'',channel:'group'}];
  const first = unreadReminderPlan(rows,{},609999);
  assert.equal(first.wait,1);
  assert.deepEqual(first.due,[]);
  assert.deepEqual(unreadReminderPlan(rows,first.next,610000).due,[row]);
  first.next.dm.sent=true;
  assert.deepEqual(unreadReminderPlan(rows,first.next,900000).due,[]);
  const next = {...row,readThrough:row.firstUnread,firstUnread:'000000000800000_next'};
  assert.equal(unreadReminderPlan([next],first.next,900000).wait,500000);
  assert.deepEqual(unreadReminderPlan([],first.next,900000).next,{});
});


test('existing boards gain Pause once and only active timing resumes after a pause', () => {
  const board = boardTemplate();
  const legacy = board.columns.filter(c => c.id !== 'pause');
  assert.deepEqual(withPause(withPause(legacy)), board.columns);
  board.timing = { start:'doing', finish:'done', since:100 };
  let ticket;
  function move(column,now) {
    const timer=updateTicketTimer(board,ticket,column,now);
    ticket={column,timer,updatedAt:now};
    return timer;
  }
  assert.equal(move('pause',110).running,null);
  assert.equal(move('review',120).running,null);
  assert.equal(move('doing',130).running,130);
  assert.equal(move('pause',170).elapsed,40);
  assert.equal(move('pause',500).elapsed,40);
  assert.equal(move('review',600).running,600);
  assert.equal(move('pause',630).elapsed,70);
  assert.equal(move('done',800).paused,false);
  assert.equal(move('review',820).running,null);
  assert.equal(move('doing',900).running,900);
  assert.equal(move('done',930).elapsed,100);
  assert.equal(updateTicketTimer(board,{column:'doing',updatedAt:80},'pause',150).elapsed,50);
});

test('inbox categories exclude conversations and meetings, including legacy mention and announcement records', () => {
  for (const n of [{ channel: 'dm', type: 'mention' }, { type: 'direct_message' },
    { type: 'announcement', channel: 'news' }, { type: 'meeting_invite' }, { type: 'eod_report' }])
    assert.equal(inboxSection(n), null);
  assert.equal(inboxSection({ board: 'team', type: 'mention' }), 'Boards');
  assert.equal(inboxSection({ type: 'push' }), 'GitHub');
  assert.equal(inboxSection({ type: 'sharing' }), 'Sharing');
  assert.equal(inboxSection({ type: 'board_activity' }), 'Boards');
  assert.equal(deliveryFor('direct_message', {}, defaultPrefs, 'Online').inbox, false);
});
test('ticket comments inherit legacy board policies and respect explicit member settings', () => {
  const policy = { defaults: { ticket_activity: { banner: false } }, overrides: { ticket_comment: { sound: false } } };
  assert.deepEqual(deliveryFor('ticket_comment', policy, {...defaultPrefs, sound: true}, 'Online'),
    { inbox: true, banner: false, sound: false });
  policy.overrides.ticket_comment.banner = true;
  assert.equal(deliveryFor('ticket_comment', policy, {...defaultPrefs, events: {ticket_comment: { banner: false }}}, 'Online').banner, false);
});

test('per-person exceptions take precedence over role and workspace delivery rules', () => {
  const policy = { defaults: { meeting_call: { banner: true } }, group: { meeting_call: { banner: false } } };
  assert.equal(deliveryFor('meeting_call', policy, defaultPrefs, 'Online').banner, false);
  policy.overrides = { meeting_call: { banner: true } };
  assert.deepEqual(deliveryFor('meeting_call', policy, defaultPrefs, 'Online'), { inbox: false, banner: true, sound: true });
});

test('a screened presentation sends its audio independently and releases every capture on stop', async () => {
  const makeTrack = () => ({readyState:'live', stop() {this.readyState='ended';}});
  const picture=makeTrack(), sound=makeTrack(), sent=[];
  const picked={getVideoTracks:()=>[picture],getAudioTracks:()=>[sound],getTracks:()=>[picture,sound]};
  picture.getSettings=()=>({displaySurface:'window'});
  const call=callVideo({devices:{getDisplayMedia:async options=>{
    assert.equal(options.monitorTypeSurfaces,'exclude');
    assert.equal(options.windowAudio,'window');
    return picked;
  }},send:async()=>{},sendAudio:async t=>sent.push(t),changed:()=>{},failed:assert.fail});
  await call.share();
  assert.equal(sent.at(-1),sound);
  await call.stopScreen();
  assert.equal(sent.at(-1),null); assert.equal(picture.readyState,'ended'); assert.equal(sound.readyState,'ended');
  await call.stopScreen(); call.close();
});

test('a picker that returns a monitor or an unknown surface cannot start a private presentation', async () => {
  for (const surface of ['monitor', undefined]) {
    const track = { getSettings: () => ({displaySurface:surface}), stop() { this.ended = true; } };
    const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
    let released = false;
    const call = callVideo({devices:{getDisplayMedia:async () => stream}, send:assert.fail,
      protect:() => ({ready:Promise.resolve(),release:() => {released=true;}}), changed:assert.fail, failed:assert.fail});
    await assert.rejects(call.share(), /window or tab/);
    assert.ok(released && track.ended);
    call.close();
  }
});

test('cancel and call teardown dismiss an unanswered picker and discard late streams; a retry can share a display', async () => {
  const frames = [], requests = [], sent = [];
  const devices = { getDisplayMedia(options) {
    return new Promise(resolve => requests.push({options, resolve}));
  }};
  const doc = { createElement: () => ({contentWindow:{navigator:{mediaDevices:devices}},remove(){this.removed=true;}}),
    body: {append:frame=>frames.push(frame)} };
  const track = () => ({readyState:'live',getSettings:()=>({displaySurface:'monitor'}),stop(){this.readyState='ended';}});
  const stream = t => ({getTracks:()=>[t], getVideoTracks:()=>[t]});
  let locks = 0;
  const call = callVideo({devices,picker:displayPicker(doc),changed(){},failed:assert.fail,send:async t=>sent.push(t),
    protect:()=>{locks++;return {ready:Promise.resolve(),release:()=>{locks--;}};}});
  const abandoned = call.share();
  await Promise.resolve();
  call.cancelPicker();
  await abandoned;
  assert.equal(locks,0);
  assert.ok(frames[0].removed);
  const active = call.share('monitor');
  await Promise.resolve();
  const late = track(), screen = track();
  requests[0].resolve(stream(late));
  assert.equal(requests[1].options.monitorTypeSurfaces,'include');
  requests[1].resolve(stream(screen));
  await active;
  assert.deepEqual(sent,[screen]);
  assert.equal(late.readyState,'ended');
  await call.stopScreen();
  const closing = call.share();
  await Promise.resolve();
  call.close();
  await closing;
  assert.ok(frames.at(-1).removed);
  assert.equal(screen.readyState,'ended');
  assert.equal(locks,0);
});

test('transcription downloads preserve names, punctuation, chronology and spaced paragraphs', () => {
  const startedAt=Date.UTC(2026,11,1,14), info={title:'Planning / Design',startedAt,endedAt:startedAt+90000};
  const file=transcriptFile(info,[
    {id:'b',at:startedAt+65000,name:'Inés',text:'¡Sí, gracias!'},
    {id:'a',at:startedAt+5400,name:'Rowan',text:' First item. '},
  ]);
  assert.match(file.name,/^2026-12-01 .+ - Transcription\.txt$/);
  assert.doesNotMatch(file.name,/[<>:"/\\|?*]/);
  assert.ok(file.body.endsWith('[00:00:05] Rowan\r\nFirst item.\r\n\r\n[00:01:05] Inés\r\n¡Sí, gracias!\r\n'));
  assert.match(transcriptFile(info,[]).body,/No speech was transcribed/);
});

test('unnamed files can be inspected using their signatures and text encoding', async () => {
  for (const [input, kind] of [
    [new Uint8Array([137, 80, 78, 71, 0]), 'image'],
    ['%PDF-1.7', 'pdf'],
    ['RIFF0000WAVEfmt ', 'audio'],
    [new Uint8Array([80, 75, 3, 4, 0]), 'archive'],
    [new Uint8Array([255, 254, 97, 0]), 'text'],
    ['Unicode meeting notes こんにちは', 'text'],
    [new Uint8Array([0, 1, 2, 129]), 'other'],
  ]) assert.equal((await identifyPreview({}, new Blob([input]))).kind, kind);
});

test('workspace references survive renames and Explorer paths round-trip separator characters',async()=>{
  const label='SH-001 / ready #1', ref=workspaceLink('ticket',['sh','card_1'],label);
  assert.deepEqual(parseWorkspaceLink(ref),{area:'ticket',ids:['sh','card_1'],label});
  assert.equal(parseWorkspaceLink('monexus://ticket/sh/#invalid'),null);
  assert.equal(parseWorkspaceLink('monexus://vault/item#%'),null);
  const parent={id:'folder',name:'Winter / 2026',kind:'folder'},child={id:'file',name:'50% done',kind:'file'};
  const api={command:async(action,p)=>{assert.equal(action,'library.list');return {items:p.folder==='folder'?[child]:p.location==='roots'?[parent]:[],next:null};}};
  assert.deepEqual(await resolveFolderPath(api,'drive','Drive\\'+pathName(parent.name)+'\\'+pathName(child.name),'Drive'),{path:[parent],item:child});
  assert.deepEqual(await resolveFolderPath(api,'drive','..\\'+pathName(parent.name),'Drive',[parent]),{path:[parent],item:null});
});

test('recurring weekdays stay at local time across daylight saving and omit weekends', async () => {
  const { repeatRule,repeatStarts } = await import('../functions/core/recurrence.mjs');
  const start=Date.parse('2027-03-12T11:30:00Z'), zone='America/New_York';
  const recurrence=repeatRule({days:[1,2,3,4,5],timeZone:zone},start,false);
  assert.deepEqual(repeatStarts({start,recurrence},start,start+4*86400000).map(t=>new Date(t).toISOString()),[
    '2027-03-15T10:30:00.000Z','2027-03-16T10:30:00.000Z']);
  assert.throws(()=>repeatRule({days:[2],timeZone:zone},start,false));
  assert.throws(()=>repeatRule(recurrence,start,true));
  assert.throws(()=>repeatRule({days:[5],timeZone:'Nowhere'},start,false));
  const spring=Date.parse('2027-03-07T07:30:00Z'),fall=Date.parse('2027-10-31T05:30:00Z');
  for(const [anchor,expected] of [[spring,'2027-03-14T07:30:00.000Z'],[fall,'2027-11-07T05:30:00.000Z']])
    assert.equal(new Date(repeatStarts({start:anchor,recurrence:{days:[0],timeZone:zone}},anchor,anchor+8*86400000)[0]).toISOString(),expected);
});

test('schedule shows today, one upcoming entry per series and only the selected calendar date', async () => {
  const {scheduleRows,dayKey,firstMeeting}=await import('../src/schedule.mjs');
  const now=new Date(2026,11,15,8).getTime();
  const series=Array.from({length:28},(_,i)=>({seriesId:'daily',id:i,start:new Date(2026,11,15+i,9).getTime(),end:null}));
  const other={id:'other',start:now+3600000};
  const rows=scheduleRows([{...series[0],start:now-86400000},other,...series],now,dayKey(new Date(series[3].start)));
  assert.deepEqual(rows.scheduled,[other,series[0]]);
  assert.deepEqual(rows.upcoming,[other,series[0]]);
  assert.deepEqual(rows.calendar,[series[3]]);
  assert.equal(rows.live.length,0);
  assert.equal(rows.history.length,1);
  assert.equal(firstMeeting('2026-12-19T09:00',[1,2,3,4,5],'UTC',now),Date.parse('2026-12-21T09:00Z'));
  assert.equal(firstMeeting('2026-12-15T07:00',[0,1,2,3,4,5,6],'UTC',Date.parse('2026-12-15T08:00Z')),Date.parse('2026-12-16T07:00Z'));
});

test('a delayed roster preserves live sessions without admitting stale or removed peers', async () => {
  const {meetingRoster}=await import('../src/meetingSession.mjs');
  const now=1000000;
  const row=(uid,age,status='admitted',session=uid)=>({uid,session,seen:now-age,status});
  const rows=[row('me',125000),row('live',110000),row('new',1000),
    row('expired',300000),row('unknown',110000),row('replacement',110000,'admitted','other'),
    row('removed',500,'removed'),row('waiting',500,'waiting'),row('declined',500,'declined')];
  const active=meetingRoster(rows,now,'me',r=>r.session===r.uid && r.uid!=='unknown');
  assert.deepEqual(active.map(r=>r.uid),['me','live','new']);
});

test('voice sends early offers only to compatible peers and applies late routes once per generation', async t => {
  const {voiceRoom}=await import('../src/voice.mjs');
  t.mock.timers.enable({apis:['setTimeout','setInterval']});
  const original={RTCPeerConnection:globalThis.RTCPeerConnection,MediaStream:globalThis.MediaStream};
  t.after(()=>{for(const [key,value] of Object.entries(original)){
    if(value===undefined) delete globalThis[key]; else globalThis[key]=value;
  }});
  const sent=[], peers=[], routes=[];
  let receive;
  globalThis.MediaStream=class {};
  globalThis.RTCPeerConnection=class extends EventTarget {
    constructor(){super();peers.push(this);}
    iceGatheringState='gathering';
    signalingState='have-local-offer';
    connectionState='connected';
    addTransceiver(){return {sender:{replaceTrack:async()=>{}}};}
    async createOffer(){return {type:'offer',sdp:'a=ice-ufrag:current'};}
    async setLocalDescription(description){this.localDescription=description;}
    async setRemoteDescription(){this.signalingState='stable';}
    async addIceCandidate(route){routes.push(route);}
    close(){this.connectionState='closed';}
  };
  const api={uid:'me',watchSignals:(id,session,cb)=>{receive=cb;return ()=>{};},
    command:async(name,p)=>sent.push(p)};
  const room=voiceRoom({api,room:'test',ice:[],session:'a',onRemote:()=>{},onState:()=>{},onError:assert.fail});
  t.after(()=>room.close());
  const tick=async ms=>{t.mock.timers.tick(ms);await new Promise(resolve=>setImmediate(resolve));};
  const rows=['b','c'].map(uid=>({uid,session:uid,status:'admitted',muted:true,trickle:uid==='b'}));
  room.sync(rows);
  await tick(0);
  await tick(250);
  assert.deepEqual(sent.map(s=>s.target),['b']);
  assert(room.connected(rows[0]));
  assert(!room.connected({...rows[0],session:'replaced'}));
  const route={candidate:'candidate:1 1 udp 1 192.0.2.1 3478 typ relay',sdpMLineIndex:0};
  const emit=fragment=>peers[0].dispatchEvent(Object.assign(new Event('icecandidate'),{
    candidate:{...route,usernameFragment:fragment}}));
  emit('obsolete');
  emit('current');
  await tick(100);
  const generation=sent[0].generation;
  assert.equal(sent[1].type,'candidates');
  assert.equal(sent[1].generation,generation);
  assert.deepEqual(sent[1].candidates,[route]);
  const answer={from:'b',session:'b',generation,type:'answer',sdp:'answer',candidates:[route]};
  receive({...answer,generation:'obsolete',candidates:[route,route]});
  receive(answer);
  receive(answer);
  await tick(0);
  assert.deepEqual(routes,[route]);
  peers[1].iceGatheringState='complete';
  peers[1].dispatchEvent(new Event('icegatheringstatechange'));
  await tick(0);
  assert.deepEqual(sent.map(s=>s.target),['b','b','c']);
  room.sync([]);
  emit('current');
  await tick(200);
  assert.equal(sent.length,3);
});

test('voice detects stalled packets on either side, respects mute and limits restarts', async t => {
  const {voiceRoom}=await import('../src/voice.mjs');
  const previous={RTCPeerConnection:globalThis.RTCPeerConnection,MediaStream:globalThis.MediaStream};
  t.after(()=>{for (const [key,value] of Object.entries(previous)) {
    if(value===undefined) delete globalThis[key]; else globalThis[key]=value;
  }});
  let time=1000, tick, receive, micOn=false;
  const sent=[], connections=[];
  t.mock.method(Date,'now',()=>time);
  t.mock.method(globalThis,'setInterval',fn=>{tick=fn;return undefined;});
  globalThis.MediaStream=class {};
  globalThis.RTCPeerConnection=class {
    constructor(){connections.push(this);}
    connectionState='connected';
    iceGatheringState='complete';
    packets=100;
    addTransceiver(kind) {
      const sender={replaceTrack:async track=>{
        if (this.broken) throw Error('Sender closed');
        this[kind] = track;
        sender.track = track;
      },getParameters:()=>({encodings:[{active:this.sending}]}),
      setParameters:async params=>{this.sending=params.encodings[0].active;}};
      return {sender,receiver:{track:this[kind+'Track']={kind},
        getStats:async()=>[{type:'inbound-rtp',packetsReceived:this.packets}]}};
    }
    getTransceivers(){return [this.addTransceiver('audio')];}
    async setRemoteDescription(){}
    async setLocalDescription(description){this.localDescription=description;}
    async createAnswer(){return {type:'answer',sdp:'answer'};}
    async createOffer({iceRestart}){return {type:'offer',sdp:iceRestart?'retry':'initial'};}
    close(){this.connectionState='closed';}
  };
  const api={uid:'me',watchSignals:(room,session,cb)=>{receive=cb;return ()=>{};},
    command:async(name,p)=>{assert.equal(name,'meeting.signal');sent.push(p);}};
  const room=voiceRoom({api,room:'test',ice:[],session:'b',micOn:()=>micOn,onRemote:()=>{},onState:()=>{},onError:assert.fail});
  t.after(()=>room.close());
  const rows=['a','c'].map(uid=>({uid,session:uid,status:'admitted',muted:false}));
  const advance=async ms=>{time+=ms;tick();await new Promise(resolve=>setImmediate(resolve));};
  room.sync(rows);
  receive({from:'a',session:'a',type:'offer',generation:'g',sdp:'offer'});
  await advance(0);
  assert.equal(sent.length,2);
  await advance(2500);
  sent.length=0;
  connections[1].packets++;
  await advance(4600);
  assert.deepEqual(sent.map(s=>s.type),['restart']);
  await advance(1000);
  assert.equal(sent.length,1);
  receive({from:'c',session:'c',type:'restart',generation:'r'});
  await advance(0);
  assert.equal(sent[1].sdp,'retry');
  room.sync(rows.map(r=>({...r,muted:true})));
  await advance(30000);
  assert.equal(sent.length,2);

  // A sender failure should only replace the affected pair. The good
  // connection and its local audio must stay alive.
  connections[1].broken=true;
  const mic={kind:'audio',readyState:'live'};
  await room.microphone(mic);
  await advance(0);
  assert.equal(connections.length,3);
  assert.equal(connections[0].audio,mic);
  assert.equal(connections[1].connectionState,'closed');
  assert.equal(connections[2].audio,mic);
  connections[2].signalingState='stable';
  connections[2].sending=false;
  await advance(1500);
  assert.equal(connections[2].sending,false);
  micOn=true;
  await advance(1500);
  assert.equal(connections[2].sending,true);
  assert.equal(connections.length,3);
  assert.match(sent.at(-1).generation,/^fresh_/);
  assert.equal(sent.at(-1).target,'c');
  const fresh={from:'a',session:'a',type:'offer',generation:'fresh_new',sdp:'offer'};
  receive(fresh);
  await advance(0);
  receive(fresh);
  await advance(0);
  assert.equal(connections.length,4);
  assert.equal(connections[0].connectionState,'closed');
  assert.equal(connections[3].audio,mic);
  assert.equal(sent.filter(s=>s.generation===fresh.generation).length,1);
  room.reconnect();
  await advance(0);
  assert.deepEqual(sent.slice(-2).map(s=>s.type).sort(),['offer','restart']);
  assert(sent.slice(-2).every(s=>s.generation.startsWith('fresh_')));
  room.sync(rows);
  const stable=connections.at(-1);
  stable.signalingState='stable';
  await advance(2500);
  stable.audioTrack.muted=true;
  await advance(11000);
  assert.equal(stable.connectionState,'closed');
  assert.equal(connections.at(-1).audio,mic);
});

test('meeting wakeups coalesce, retry a temporary outage and honor confirmed loss of access', async t => {
  const {meetingHeartbeat}=await import('../src/meetingSession.mjs');
  let time=0, calls=0, unlock, denials=0;
  t.mock.method(Date,'now',()=>time);
  const states=[];
  const heartbeat=meetingHeartbeat(async()=>{
    calls++;
    if(calls===1)await new Promise(resolve=>{unlock=resolve;});
    if(calls===2)throw Error('offline');
    if(calls>=4)throw Object.assign(Error('denied'),{code:'functions/permission-denied'});
  },ok=>states.push(ok),()=>denials++);
  t.after(()=>heartbeat.close());
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  time=20000;
  heartbeat.wake();heartbeat.wake();
  await flush();
  assert.equal(calls,1);
  heartbeat.update();heartbeat.update();
  unlock();
  await flush();
  assert.deepEqual(states,[true,false]);
  time+=1500;
  heartbeat.wake();
  await flush();
  assert.equal(states.at(-1),true);
  await heartbeat.update();
  assert.equal(denials,0);
  await heartbeat.update();
  assert.equal(denials,1);
  await heartbeat.update();
  assert.equal(calls,5);
});

test('roster subscriptions recover after an error and stop retrying after leaving', async t => {
  const {watchMeetingState}=await import('../src/meetingSession.mjs');
  const subscriptions=[], rows=[];
  t.mock.timers.enable({apis:['setTimeout']});
  const close=watchMeetingState((receive,fail)=>{
    const entry={receive,fail};
    subscriptions.push(entry);
    return ()=>{entry.closed=true;};
  },data=>rows.push(data));
  subscriptions[0].fail();
  t.mock.timers.tick(4000);
  assert.equal(subscriptions.length,2);
  subscriptions[1].receive('live');
  subscriptions[1].fail();
  close();
  subscriptions[1].receive('late');
  t.mock.timers.tick(4000);
  assert.equal(subscriptions.length,2);
  assert(subscriptions[1].closed);
  assert.deepEqual(rows,['live']);
});

test('meeting playback recovers blocked and stalled players, keeps levels, and releases removed tracks', async t=>{
  const {meetingPlayback}=await import('../src/meetingPlayback.mjs');
  const audio=[], states=[];
  let deny=true, tick;
  let playback;
  t.after(()=>playback?.close());
  const mocks={
    window:new EventTarget(),document:new EventTarget(),
    MediaStream:class { constructor(tracks){this.getAudioTracks=()=>tracks;} },
    Audio:class {
      constructor(){audio.push(this);}
      paused=true;
      currentTime=0;
      async play(){if(deny) throw Error('Blocked');this.paused=false;}
      pause(){this.paused=true;}
    },
  };
  for (const [key,value] of Object.entries(mocks)) {
    const previous=globalThis[key];
    globalThis[key]=value;
    t.after(()=>{if(previous===undefined) delete globalThis[key]; else globalThis[key]=previous;});
  }
  t.mock.method(globalThis,'setInterval',fn=>{tick=fn;});
  const track=Object.assign(new EventTarget(),{readyState:'live',muted:false});
  playback=meetingPlayback(blocked=>states.push(blocked));
  playback.sync({listener:new MediaStream([track])},()=>0.35);
  await Promise.resolve();
  assert.equal(states.at(-1),true);
  deny=false;
  playback.reconnect();
  await Promise.resolve();
  assert.equal(states.at(-1),false);
  assert.equal(audio[0].srcObject,null);
  const stream=audio[1].srcObject;
  assert.equal(audio[1].volume,0.35);
  tick();tick();
  assert.notEqual(audio.at(-1).srcObject,stream);
  assert.equal(audio.at(-1).srcObject.getAudioTracks()[0],track);
  playback.sync({},()=>1);
  assert(audio.every(a=>a.paused && !a.srcObject));
});

import { sprintEnd, sprintProgress, cleanConfig } from '../functions/core/model.mjs';
import { captionText, speechDecoder } from '../src/speechDecoder.mjs';
import { repositoryName, githubReader } from '../src/github.mjs';

test('sprints are opt-in, keep legacy settings and count inclusive weeks', () => {
  const config = boardTemplate();
  assert.equal(cleanConfig(config).features.sprints,false);
  const enabled = cleanConfig({...config,features:{...config.features,sprints:true}});
  assert.equal(cleanConfig(config,enabled).features.sprints,true);
  assert.throws(()=>cleanConfig({...enabled,sprintFinish:'backlog'}));
  assert.equal(sprintEnd('2028-02-24',1),'2028-03-01');
  assert.equal(sprintEnd('2026-12-28',2),'2027-01-10');
  assert.equal(sprintEnd('2026-02-29',1),'');
  assert.equal(sprintEnd('2026-01-01',3),'');
  assert.deepEqual(sprintProgress({counts:{testing:1,review:3},deliverables:[{done:true},{done:false}]},'review'),
    {tickets:4,finished:3,delivered:1,total:2});
});

test('speech decoder selects English or Spanish and rejects low-confidence or repetitive captions',()=>{
  const config={lang_to_id:{'<|en|>':1,'<|es|>':2},task_to_id:{transcribe:3},no_timestamps_token_id:4,
    decoder_start_token_id:0,begin_suppress_tokens:[],eos_token_id:5};
  for(const [language,expected] of [['auto',2],['english',1],['spanish',2]]) {
    const {options,scores}=speechDecoder(config,language);
    for(const [i,token] of [expected,3,4,0].entries()) {
      const data=Float32Array.from(i===3?[15,1,1,1,1,1]:[0,1,4,2,9,0]);
      options.logits_processor[0]([Array(i+1)],{data});
      assert.equal(data.indexOf(Math.max(...data)),token);
    }
    assert.equal(scores.length,1);
    assert.equal(captionText(' ¿Qué tal? ',scores,1),'¿Qué tal?');
  }
  for(const bad of ['','(Music)','Thanks for watching!','go now go now go now go now','字幕'])
    assert.equal(captionText(bad,[-0.01],5),'(inaudible)');
  assert.equal(captionText('Not clear',[-2,-1],3),'(inaudible)');
});

test('GitHub reads only repository paths and compares branch tips against the selected base',async t=>{
  assert.equal(repositoryName('https://github.com/example/my.repo.git'),'example/my.repo');
  for(const input of ['https://example.com/org/repo','org/..','org/name?foo','org/name/tree/main'])
    assert.equal(repositoryName(input),'');
  const paths=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(options.method ?? 'GET','GET');
    assert.equal(options.redirect,'error');
    assert.equal(new URL(url).origin,'https://api.github.com');
    paths.push(new URL(url).pathname);
    return Response.json(url.includes('compare')?{ahead_by:3,behind_by:5}:{commit:{message:'Latest\nDetails'}});
  });
  const reader=githubReader('',new AbortController().signal);
  const info=await reader.details('org/name','aaa','bbb');
  assert.equal(info.title,'Latest');
  assert.equal(info.ahead,3);assert.equal(info.behind,5);
  assert.ok(paths.includes('/repos/org/name/compare/aaa...bbb'));
  assert.equal((await reader.details('org/name','aaa','aaa')).behind,0);
  assert.equal(paths.length,3);
});

test('live meeting drafts coalesce while saving and preserve the last acknowledged revision', async () => {
  const { noteWriter } = await import('../src/brainstorm.mjs');
  const sent = [];
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  const writer = noteWriter(async note => {
    sent.push(note);
    if (sent.length === 1) await slow;
    return {rev: sent.length * 2};
  }, () => {});
  const base = {id:'a',rev:0};
  writer.write({...base,text:'Unsent'});
  writer.write({...base,text:''});
  await writer.flush();
  assert.equal(sent.length,0);
  writer.write({...base,text:'One'});
  const pending = writer.flush();
  await Promise.resolve();
  writer.write({...base,text:'One tw'});
  writer.write({...base,text:'One two'});
  release();
  await pending;
  writer.write({...base,text:'One two three'});
  await writer.flush();
  writer.reset();
  writer.write({id:'b',rev:7,text:'Edit'});
  await writer.flush();
  assert.deepEqual(sent.map(n=>[n.rev,n.text]), [[0,'One'],[2,'One two'],[4,'One two three'],[7,'Edit']]);
  writer.dispose();
});

test('a failed save leaves the draft available for a retry', async () => {
  const { noteWriter } = await import('../src/brainstorm.mjs');
  let count = 0, last;
  const writer = noteWriter(async note => {
    if (!count++) throw Error('offline');
    assert.equal(note.text,'Keep this');
    return {rev:1};
  }, state => {last=state});
  writer.write({id:'a',rev:0,text:'Keep this'});
  await assert.rejects(writer.flush(), /offline/);
  assert.equal(last.error,'offline');
  await writer.flush();
  assert.equal(last.saved,true);
  writer.dispose();
});
