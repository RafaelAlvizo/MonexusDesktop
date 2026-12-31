const assert = require('node:assert/strict'),
  path = require('node:path');
const deps = require('node:module').createRequire(
  path.resolve('functions/package.json'),
);
Object.assign(process.env, {
  GCLOUD_PROJECT: 'demo-monexus',
  FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9000',
  FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  NO_PROXY: 'localhost,127.0.0.1',
});
const app = deps('firebase-admin/app').initializeApp({
  projectId: 'demo-monexus',
});
const fs = deps('firebase-admin/firestore').getFirestore(app),
  auth = deps('firebase-admin/auth').getAuth(app);
const base = 'http://127.0.0.1:5001/demo-monexus/us-central1/',
  issued = {};
const post = (url, data, token) =>
  fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(data),
  });
async function setup(role) {
  const uid = role + Date.now(),
    email = uid + '@test.invalid',
    password = 'local-emulator-pass';
  await auth.createUser({ uid, email, password, emailVerified: true });
  await fs
    .doc('members/' + uid)
    .set({ id: uid, name: role, role, active: true });
  const res = await post(
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=local',
    { email, password, returnSecureToken: true },
  );
  issued[uid] = (await res.json()).idToken;
  return uid;
}
async function command(uid, action, p = {}) {
  const res = await post(
    base + 'workspace',
    { data: { action, p } },
    issued[uid],
  );
  const obj = await res.json();
  if (!res.ok) throw Error(obj.error?.message);
  return obj.result;
}
const rpc = (token, method, params) =>
  post(base + 'assistantMcp', { jsonrpc: '2.0', id: 1, method, params }, token);
async function tools(token) {
  const res = await rpc(token, 'tools/list');
  assert.equal(res.status, 200);
  return (await res.json()).result.tools.map((x) => x.name);
}
async function call(token, name, args) {
  const res = await rpc(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, name + ' HTTP ' + res.status);
  return (await res.json()).result;
}
async function verifyInboxBadge(uid) {
  const prefs = await command(uid, 'settings.get');
  assert.equal(prefs.showInboxBadge, true);
  const save = prefs => command(uid, 'profile.save', { name: 'Teammate Fixture', prefs });
  await save({ ...prefs, showInboxBadge: false });
  const { showInboxBadge, ...olderClient } = prefs;
  await save(olderClient);
  assert.equal((await command(uid, 'settings.get')).showInboxBadge, false);
  await save(prefs);
  assert.equal((await command(uid, 'settings.get')).showInboxBadge, true);
}
async function verifyVideoPlayback(owner, member, outside, scope) {
  const id = 'video_' + Date.now(), mime = 'video/mp4';
  const bytes = Buffer.from('video range request fixture');
  const up = await command(owner, 'file.uploadSession', { id, scope, name: 'clip.mp4', size: bytes.length, mime });
  assert((await fetch(up.uploadUrl, { method: 'PUT', headers: { 'Content-Type': mime }, body: bytes })).ok);
  await command(owner, 'file.finish', { id });
  const url = base + 'fileDownload?id=' + id;
  const request = uid => fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + issued[uid] } });
  assert.equal((await request(outside)).status, 403);
  const res = await request(member);
  assert.equal(res.status, 200);
  const { ticket } = await res.json();
  const source = url + '&playback=' + encodeURIComponent(ticket);
  const range = header => fetch(source, { headers: { Range: header } });
  const clip = await range('bytes=2-7');
  assert.equal(clip.status, 206);
  assert.equal(clip.headers.get('content-range'), 'bytes 2-7/' + bytes.length);
  assert.equal(clip.headers.get('content-type'), mime);
  assert.deepEqual(Buffer.from(await clip.arrayBuffer()), bytes.subarray(2, 8));
  assert.equal(await (await range('bytes=-3')).text(), bytes.subarray(-3).toString());
  assert.equal((await range('bytes=999-')).status, 416);
  assert.equal((await fetch(source.replace('id=' + id, 'id=another_file'))).status, 403);
  await fs.doc('members/' + member).update({ active: false });
  try { assert.equal((await range('bytes=0-')).status, 403); }
  finally { await fs.doc('members/' + member).update({ active: true }); }
  const ordinary = await fetch(url, { headers: { Authorization: 'Bearer ' + issued[member] } });
  assert.match(ordinary.headers.get('content-disposition'), /^attachment/);
  assert.equal(await ordinary.text(), bytes.toString());
}
async function verifyTeamChanges({use,denied,rtdb,grant}) {
  const admin=await setup('admin'), member=await setup('member'), outsider=await setup('member');
  const adminToken=await grant(admin,['forms.read','forms.write','warnings.read','warnings.write','meetings.read','meetings.write']);
  const token=await grant(member,['forms.read','forms.write','warnings.read','warnings.write','meetings.read','meetings.write']);
  const restricted=await grant(outsider,['team.read','meetings.read']);
  const action=(t,action,parameters={})=>use(t,'workspace_action',{action,parameters});
  const refuse=(t,action,parameters={})=>denied(t,'workspace_action',{action,parameters});
  const form=await action(token,'form.get');
  const questions=[{id:'q1',label:'One'},{id:'q2',label:'Two'}];
  const config={questions,rev:form.formRev};
  await refuse(token,'form.configure',config);
  const {rev:formRev}=await action(adminToken,'form.configure',config);
  await refuse(adminToken,'form.configure',config);
  const response={rev:0,formRev,answers:[{id:'q2',text:'Private'}]};
  await action(token,'form.save',response);
  await refuse(token,'form.save',response);
  await refuse(restricted,'form.get');
  await assert.rejects(command(outsider,'form.get',{member}));
  assert.equal((await command(admin,'form.get',{member})).answers[0].text,'Private');
  await action(adminToken,'form.configure',{rev:formRev,questions:[questions[0],{...questions[1],hidden:true}]});
  await refuse(token,'form.save',{...response,rev:1});
  assert.deepEqual((await action(token,'form.get')).answers,[]);
  const warning={id:'w',member,body:'Review EOD'};
  await refuse(token,'warning.send',{...warning,member:outsider});
  await refuse(token,'warning.history',{member});
  await action(adminToken,'warning.send',warning);
  await command(admin,'warning.send',warning);
  await assert.rejects(command(outsider,'warning.ack',{id:'w'}));
  assert.equal((await action(token,'warning.pending')).body,warning.body);
  await action(token,'warning.ack',{id:'w'});
  const history=await action(adminToken,'warning.history',{member});
  assert.equal(history.items.length,1);
  assert(history.items[0].acknowledged);
  const channel='open_'+Date.now();
  const access=rtdb.ref('channelAccess/'+channel);
  await access.set({kind:'text',users:{[admin]:true,[member]:true},name:'Open room'});
  const room=await use(adminToken,'start_meeting',{channel,inviteChannel:false,auto:true,title:'Open call',duration:null});
  assert.deepEqual(room.invited,[admin]);
  assert.equal((await action(token,'meeting.channel',{channel}))[0].id,room.id);
  await refuse(restricted,'meeting.channel',{channel});
  const join={id:room.id,session:'testGuest',trickle:true};
  await assert.rejects(command(outsider,'meeting.join',join));
  await assert.rejects(command(member,'meeting.decline',{id:room.id,invitationAt:room.start}));
  assert.equal((await action(token,'meeting.join',join)).status,'admitted');
  const seat = fs.doc('meetings/'+room.id+'/peers/'+member);
  await seat.update({seen:Date.now()-110000});
  await assert.rejects(command(member,'meeting.ice',join));
  await refuse(token,'meeting.pulse',{...join,session:'wrong'});
  assert.equal(await action(token,'meeting.pulse',{...join,muted:true}),'admitted');
  assert.equal((await seat.get()).get('muted'),true);
  await seat.update({seen:Date.now()-310000});
  await assert.rejects(command(member,'meeting.pulse',join));
  await refuse(token,'meeting.pulse',{...join,resume:true,session:'otherDevice'});
  assert.equal(await action(token,'meeting.pulse',{...join,resume:true}),'admitted');
  assert.equal((await seat.get()).get('muted'),true);
  await seat.update({seen:Date.now()-31*60000});
  await assert.rejects(command(member,'meeting.pulse',{...join,resume:true}));
  await seat.update({seen:Date.now()-310000,status:'waiting'});
  await refuse(token,'meeting.pulse',{...join,resume:true});
  await seat.update({seen:Date.now()-110000,status:'removed'});
  await refuse(token,'meeting.pulse',{...join,resume:true});
  await seat.update({seen:Date.now()-110000,status:'admitted'});
  assert.equal(await command(member,'meeting.pulse',join),'admitted');
  assert(!(await use(token,'list_meetings')).items.some(r=>r.id===room.id));
  assert.deepEqual((await use(adminToken,'get_meeting',{id:room.id})).invited,[admin]);
  const host = {room:room.id,session:'hostSession'}, guest = {room:room.id,session:join.session};
  const readNotes = uid => fetch('http://127.0.0.1:8080/v1/projects/demo-monexus/databases/(default)/documents/meetings/'+room.id+'/brainstorm/current',
    {headers:{Authorization:'Bearer '+issued[uid]}}).then(r=>r.status);
  await refuse(adminToken,'brainstorm.get',host);
  await command(admin,'meeting.join',{id:room.id,session:host.session,trickle:true});
  const route={id:room.id,session:join.session,target:admin,targetSession:host.session,generation:'first'};
  const offer={...route,type:'offer',sdp:'v=0\r\n'};
  const batch={...route,type:'candidates',candidates:[{candidate:'candidate:1 1 udp 1 192.0.2.1 5000 typ host',sdpMLineIndex:0}]};
  const signal=fs.doc('meetings/'+room.id+'/peers/'+admin+'/sessions/'+host.session+'/rtcSignals/'+join.session);
  assert.equal(await command(member,'meeting.signal',offer),true);
  await refuse(token,'meeting.signal',{...batch,candidates:[{candidate:'invalid',sdpMLineIndex:0}]});
  await refuse(token,'meeting.signal',{...batch,targetSession:'obsolete'});
  assert.equal(await action(token,'meeting.signal',batch),true);
  assert.deepEqual((await signal.get()).get('candidates'),batch.candidates);
  assert.equal((await signal.get()).get('sdp'),offer.sdp);
  await command(member,'meeting.signal',{...offer,generation:'second'});
  assert.equal(await command(member,'meeting.signal',batch),false);
  assert.equal((await signal.get()).get('candidates'),undefined);
  const first = {...host,id:'one',kind:'objective',text:'Agree on dates',rev:0};
  const second = {...guest,id:'two',kind:'idea',text:'Una reunión',rev:0};
  const [one,two] = await Promise.all([command(admin,'brainstorm.save',first), action(token,'brainstorm.save',second)]);
  assert.equal(await readNotes(member),200);
  assert.equal(await readNotes(outsider),403);
  await refuse(restricted,'brainstorm.get',guest);
  await refuse(token,'brainstorm.save',{...first,...guest,rev:one.rev});
  await refuse(token,'brainstorm.delete',{...guest,id:one.id,rev:one.rev});
  await refuse(token,'brainstorm.get',{...guest,session:'stale'});
  const edited = await action(token,'brainstorm.save',{...second,rev:two.rev,text:'Una reunión semanal'});
  await refuse(adminToken,'brainstorm.delete',{...host,id:two.id,rev:two.rev});
  const board=await action(adminToken,'brainstorm.get',host);
  assert.equal(board.entries.length,2);
  assert(board.entries.some(n=>n.rev===edited.rev && n.text===edited.text));
  const listed=await use(adminToken,'get_meeting',{id:room.id});
  assert.equal(listed.brainstorm,true);
  assert.equal((await use(adminToken,'list_meetings')).items.find(m=>m.id===room.id).brainstorm,true);
  const {eventsFor}=await import('../functions/mcp/webhooks.mjs');
  assert.deepEqual(eventsFor('meeting',room,listed,{room:room.id}),[{type:'meeting.updated',meeting:room.id}]);
  await refuse(adminToken,'brainstorm.clear',{room:room.id,rev:board.rev});
  await access.child('users/'+member).remove();
  await assert.rejects(command(member,'meeting.pulse',join));
  await command(member,'meeting.leave',join);
  await command(admin,'meeting.end',{id:room.id});
  await refuse(token,'brainstorm.get',guest);
  assert.equal(await readNotes(member),403);
  assert.equal(await readNotes(admin),200);
  await refuse(adminToken,'brainstorm.save',{...first,text:'Too late',rev:one.rev});
  await command(admin,'brainstorm.delete',{room:room.id,id:two.id,rev:edited.rev});
  await refuse(adminToken,'brainstorm.clear',{room:room.id,rev:board.rev});
  const latest=await action(adminToken,'brainstorm.get',{room:room.id});
  assert.deepEqual(latest.entries,[one]);
  await action(adminToken,'brainstorm.clear',{room:room.id,rev:latest.rev});
  assert.equal((await use(adminToken,'get_meeting',{id:room.id})).brainstorm,false);
  console.log('PASS live and archived brainstorming, permissions, revisions and webhook privacy');
  console.log('PASS form privacy and revisions, scoped warnings, channel membership and silent join');
}

async function verifyRecurringMeetings({t,m,member,use,denied}) {
  const start = Date.now()+3*86400000, weekday = new Date(start).getUTCDay();
  const recurrence = {days:[weekday],timeZone:'UTC'};
  const series = await use(t,'create_meeting',{title:'Weekly sync',start,duration:45,recurrence,invited:[member]});
  const occurrences = async token => (await use(token,'list_meetings',{limit:100})).items
    .filter(r=>r.seriesId === series.id && !r.ended).sort((a,b)=>a.start-b.start);
  const originalOccurrences = await occurrences(m);
  assert.equal(originalOccurrences.length,5);
  assert.deepEqual(originalOccurrences[0],series);
  assert.deepEqual((await use(m,'get_meeting',{id:series.id})).recurrence,recurrence);
  const nextOccurrence=originalOccurrences[1];
  await denied(m,'update_meeting',{id:nextOccurrence.id,rev:0,following:true,title:'Guest edit'});
  const edit=await use(t,'update_meeting',{id:nextOccurrence.id,rev:0,following:true,title:'Updated sync',
    start:nextOccurrence.start+60000,invited:[],recurrence:{days:[weekday,(weekday+1)%7],timeZone:'UTC'}});
  assert.equal(edit.duration,45);
  assert.deepEqual((await occurrences(m)).map(r=>r.id),[series.id]);
  await denied(m,'get_meeting',{id:nextOccurrence.id});
  assert((await occurrences(t)).slice(1).every(r=>r.title==='Updated sync' && r.duration===45));
  await denied(t,'cancel_meeting',{id:nextOccurrence.id,rev:0,following:true});
  await use(t,'cancel_meeting',{id:nextOccurrence.id,rev:edit.rev,following:true});
  assert.deepEqual((await occurrences(t)).map(r=>r.id),[series.id]);
  assert.equal((await fs.doc('meetingSeries/'+series.id).get()).data().renewAfter,null);
  const rolling = await use(t,'create_meeting',{title:'Roll forward',start,duration:null,recurrence});
  const due = (await fs.doc('meetingSeries/'+rolling.id).get()).data().renewAfter;
  const {renewMeetingSeries} = await import('../functions/meetingSeries.mjs');
  await Promise.all([renewMeetingSeries(due),renewMeetingSeries(due)]);
  const extended = (await fs.collection('meetings').where('seriesId','==',rolling.id).get()).docs.map(d=>d.data());
  assert.equal(extended.length,8);
  assert.equal(new Set(extended.map(r=>r.start)).size,8);
  assert(extended.every(r=>r.end===null));
}
async function verifyTicketAndPasswordChanges({owner,member,outside,t,m,o,use,denied}) {
  const {boardTemplate} = await import('../functions/core/model.mjs');
  const orderBoard = 'ordered_' + Date.now();
  await command(owner,'board.create',{id:orderBoard,config:boardTemplate(),members:{[member]:'editor'}});
  const save = args => use(m,'save_ticket',{board:orderBoard,...args});
  await save({id:'first',rev:null,values:{title:'First',assignee:member}});
  await save({id:'second',values:{title:'Second'}});
  let first = await save({id:'first',rev:1,before:'second',assignees:[member,owner]});
  assert.equal(first.seq,1);
  assert.deepEqual(first.assignees,[member,owner]);
  assert.equal(first.values.assignee,member);
  assert.deepEqual((await use(m,'get_ticket',{board:orderBoard,ticket:'first'})),first);
  const columnTickets = async column => (await use(m,'list_tickets',{board:orderBoard,column})).items;
  assert.deepEqual((await columnTickets('todo')).map(t=>t.id),['first','second']);
  await denied(m,'save_ticket',{board:orderBoard,id:'first',rev:1,after:'second'});
  await denied(m,'save_ticket',{board:orderBoard,id:'first',rev:2,assignees:[outside]});
  await denied(m,'save_ticket',{board:orderBoard,id:'first',rev:2,assignees:[member,member]});
  first = await command(member,'ticket.save',{board:orderBoard,id:'first',rev:2,
    values:{title:'Legacy edit',assignee:member},returnTicket:true});
  assert.deepEqual(first.assignees,[member,owner]);
  first = await save({id:'first',rev:3,after:'second',assignees:[]});
  assert.deepEqual(first.assignees,[]);
  assert.deepEqual((await columnTickets('todo')).map(t=>t.id),['second','first']);
  await save({id:'second',rev:1,column:'doing'});
  await save({id:'first',rev:4,column:'doing',before:'second'});
  assert.deepEqual((await columnTickets('doing')).map(t=>t.id),['first','second']);
  await denied(m,'list_tickets',{board:orderBoard,column:'backlog'});
  await denied(o,'save_ticket',{board:orderBoard,id:'first',rev:5,after:'second'});
  const current = await use(t,'get_board',{board:orderBoard});
  const plan = {board:orderBoard,id:'launch',name:'Launch',start:'2026-12-28',weeks:1,
    goal:'Ready for review',deliverables:[{id:'check',title:'Review'}]};
  const act = (token,action,parameters) => use(token,'workspace_action',{action,parameters});
  await denied(t,'workspace_action',{action:'board.sprint',parameters:plan});
  await use(t,'update_board',{board:orderBoard,rev:current.rev,members:current.members,
    config:{...current,features:{...current.features,sprints:true}}});
  await denied(m,'workspace_action',{action:'board.sprint',parameters:plan});
  assert.equal((await act(t,'board.sprint',plan)).end,'2027-01-03');
  assert.equal((await save({id:'second',rev:2,sprint:plan.id})).sprint,plan.id);
  assert.equal((await save({id:'second',rev:3,column:'done'})).sprint,plan.id);
  const change = {board:orderBoard,id:plan.id,rev:1,item:'check',done:true};
  await act(m,'board.deliverable',change);
  await denied(m,'workspace_action',{action:'board.deliverable',parameters:change});
  const closed = await act(t,'board.closeSprint',{board:orderBoard,id:plan.id,rev:2});
  assert.equal(closed.reached,true);
  assert.deepEqual(closed.result,{finished:1,tickets:1,delivered:1,total:1});
  await denied(m,'save_ticket',{board:orderBoard,id:'first',rev:5,sprint:plan.id});
  assert.equal((await save({id:'second',rev:4,sprint:''})).sprint,undefined);
  assert.deepEqual((await use(m,'get_board',{board:orderBoard})).sprints[0],closed);
  const {dispatch} = await import('../functions/mcp/webhooks.mjs');
  const hook = await use(m,'register_webhook',{url:'https://example.com/board-check',events:['ticket.updated']});
  const event = {id:orderBoard+'_update',time:new Date(Date.now()+1000).toISOString(),
    params:{board:orderBoard,ticket:'first'},data:{before:{data:()=>({rev:4})},after:{data:()=>({rev:5})}}};
  let deliveries = 0;
  for(let attempt = 0; attempt < 2; attempt++) await dispatch('ticket',event, async (sub,payload) => {
    assert.equal(sub.id,hook.id);assert.equal(payload.type,'ticket.updated');
    assert.equal(payload.board,orderBoard);assert.equal(payload.ticket,'first');
    assert(!Object.hasOwn(payload,'values'));deliveries++;return 202;
  });
  assert.equal(deliveries,1);
  const {mcpTicketEvent} = await import('../functions/index.mjs');
  assert.equal(deps('@google-cloud/functions-framework/testing').getFunction('mcpTicketEvent'),mcpTicketEvent);
  const source='//firestore.googleapis.com/projects/demo-monexus/databases/(default)';
  const document='boards/'+orderBoard+'/tickets/first', packetId=orderBoard+'_packet';
  const snapshot=rev=>({name:source.slice('//firestore.googleapis.com/'.length)+'/documents/'+document,
    fields:{rev:{integerValue:String(rev)}},createTime:event.time,updateTime:event.time});
  const https=require('node:https'), originalRequest=https.request;
  let posted=0;
  try {
    https.request=function(url,options,callback){
      if(url.hostname!=='example.com')return originalRequest.apply(this,arguments);
      const request=new (require('node:events').EventEmitter)();
      request.end=body=>{
        const payload=JSON.parse(body);
        assert.equal(payload.type,'ticket.updated');assert.equal(payload.ticket,'first');
        assert.equal(payload.board,orderBoard);posted++;callback({statusCode:202,destroy(){}});request.emit('close');
      };
      return request;
    };
    const packet={specversion:'1.0',id:packetId,type:'google.cloud.firestore.document.v1.written',source,time:event.time,
      database:'(default)',namespace:'(default)',project:'demo-monexus',document,datacontenttype:'application/json',
      data:{oldValue:snapshot(4),value:snapshot(5)}};
    await mcpTicketEvent(packet);await mcpTicketEvent(packet);
    assert.equal(posted,1);
  } finally {https.request=originalRequest;}
  await use(m,'delete_webhook',{id:hook.id,rev:1});
  const target = await setup('member'), admin = await setup('admin');
  const reset = (actor,target,password) => command(actor,'member.password',{member:target,password});
  await assert.rejects(reset(member,target,'local-fixture-replacement'));
  await assert.rejects(reset(admin,owner,'local-fixture-replacement'));
  await assert.rejects(reset(admin,admin,'local-fixture-replacement'));
  await assert.rejects(reset(admin,target,'123'));
  await denied(t,'workspace_action',{action:'member.password',parameters:{member:target,password:'local-fixture-replacement'}});
  assert.equal(await reset(admin,target,'local-fixture-replacement'),true);
  const login = password => post('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=local',
    {email:target+'@test.invalid',password,returnSecureToken:true});
  assert(!(await login('local-emulator-pass')).ok);
  assert((await login('local-fixture-replacement')).ok);
  assert(!(await fs.doc('members/'+target).get()).get('password'));
  assert.equal(await reset(owner,admin,'owner-selected-fixture'),true);
}
async function check() {
  const rtdb = deps('firebase-admin/database').getDatabaseWithUrl(
    'http://127.0.0.1:9000/?ns=demo-monexus-default-rtdb',
    app,
  );
  const owner = await setup('owner'),
    member = await setup('member'),
    outside = await setup('member');
  for (const uid of [owner, member, outside]) {
    await fs
      .doc('members/' + uid)
      .update({
        email: uid + '@test.invalid',
        name: uid === owner ? 'Rafa Fixture' : 'Teammate Fixture',
      });
    await rtdb
      .ref('directory/' + uid)
      .set({ active: true, role: uid === owner ? 'owner' : 'member' });
  }
  const grant = async (uid, scopes) =>
    (
      await command(uid, 'mcp.create', {
        permission: 'full',
        lifetime: 'temporary',
        workspaceControl: true,
        ...(scopes && { scopes }),
      })
    ).token;
  await verifyInboxBadge(member);
  const t = await grant(owner),
    m = await grant(member),
    o = await grant(outside);
  const seen = new Set();
  const use = async (token, name, args = {}) => {
    const result = await call(token, name, args);
    assert.ok(
      !result.isError,
      name + ': ' + result.content[0].text?.slice(0, 180),
    );
    seen.add(name);
    return JSON.parse(result.content[0].text);
  };
  const denied = async (token, name, p) =>
    assert.equal((await call(token, name, p)).isError, true, name);
  const named = await command(owner,'mcp.create',{name:'Release test',permission:'read',lifetime:'temporary'});
  const second = await command(owner,'mcp.create',{name:'Second assistant',permission:'read',lifetime:'permanent'});
  const status = await command(owner,'mcp.status');
  assert.deepEqual(new Set(status.tokens.map(key=>key.id)),new Set(['legacy',named.id,second.id]));
  assert.equal(JSON.stringify(status).includes('digest'),false);
  assert.ok((await tools(named.token)).includes('list_members'));
  await command(owner,'mcp.revoke',{id:named.id});
  assert.equal((await rpc(named.token,'ping')).status,401);
  assert.equal((await rpc(second.token,'ping')).status,200);
  const victim=await setup('member');
  await denied(m,'workspace_action',{action:'member.remove',parameters:{member:victim,rev:0}});
  await use(t,'workspace_action',{action:'member.remove',parameters:{member:victim,rev:0}});
  assert.equal((await fs.doc('members/'+victim).get()).exists,false);
  assert.equal((await rtdb.ref('directory/'+victim+'/active').get()).val(),false);
  await verifyTicketAndPasswordChanges({owner,member,outside,t,m,o,use,denied});
  const rootId = 'drive_' + Date.now(), nested = rootId + '_nested', fileId = rootId + '_file';
  const library = (token,action,parameters) => use(token,'workspace_action',{action,parameters});
  await use(t,'save_library_item',{id:rootId,area:'drive',kind:'folder',name:'Location',topLevel:true,acl:{everyone:true}});
  await command(owner,'library.save',{id:nested,folder:rootId,area:'drive',kind:'folder',name:'Nested',acl:{everyone:true}});
  assert((await use(m,'list_documents',{area:'drive',location:'roots'})).items.some(n=>n.id===rootId));
  assert(!(await command(member,'library.list',{area:'drive',location:'drive'})).items.some(n=>n.id===rootId));
  await library(m,'library.save',{id:fileId,area:'drive',kind:'file',name:'Member upload',folder:rootId});
  await library(m,'library.move',{id:fileId,rev:1,folder:nested});
  await assert.rejects(command(member,'library.move',{id:fileId,rev:1,folder:rootId}));
  await assert.rejects(command(owner,'library.move',{id:rootId,rev:1,folder:nested}));
  await assert.rejects(command(outside,'library.remove',{id:rootId,rev:1,recursive:true}));
  await assert.rejects(command(owner,'library.remove',{id:rootId,rev:1}));
  await library(t,'library.remove',{id:rootId,rev:1,recursive:true});
  await assert.rejects(command(member,'library.shared',{id:fileId}));
  for (let i=0;i<100 && (await fs.doc('library/'+fileId).get()).exists;i++)
    await new Promise(resolve=>setTimeout(resolve,200));
  assert.equal((await fs.doc('library/'+fileId).get()).exists,false);
  const dir = await use(t, 'list_members', { query: 'Teammate Fixture' });
  assert.ok(
    dir.items.some((x) => x.id === member && x.name === 'Teammate Fixture'),
  );
  for (const url of ['list_members', 'assistantMcp/list_members']) {
    const resp = await fetch(base + url + '?query=' + owner, {
      headers: { Authorization: 'Bearer ' + t },
    });
    assert.equal(resp.status, 200);
    assert.equal(
      JSON.parse((await resp.json()).result.content[0].text).items[0].id,
      owner,
    );
  }
  assert.equal((await use(t, 'get_member', { id: member })).role, 'member');
  const key = 'msg_' + Date.now(),
    { channel } = await use(t, 'send_message', {
      recipient: member,
      id: key,
      body: 'Root hello',
      mentions: [member],
    });
  const reply = await use(m, 'send_message', {
    channel,
    body: 'Reply fixture',
    reply: key,
  });
  await use(t, 'send_message', {
    channel,
    body: 'Nested hello',
    reply: reply.id,
  });
  const first = await use(t, 'read_messages', { channel, since: 0, limit: 1 }),
    next = await use(t, 'read_messages', {
      channel,
      limit: 1,
      since: 0,
      cursor: first.next,
    });
  assert.notEqual(first.items[0].id, next.items[0].id);
  const directory = await command(owner,'channel.list',{conditional:true});
  assert(directory.rows.some(row => row.id === channel));
  assert((await command(owner,'channel.list',{conditional:true,known:directory.version})).unchanged);
  const conditional = {channel,conditional:true};
  const initial = await command(owner,'channel.history',conditional);
  assert(initial.version && initial.rows.some(row => row.id === key));
  assert.deepEqual(await command(owner,'channel.history',{...conditional,known:initial.version}),
    {unchanged:true,version:initial.version});
  await assert.rejects(command(outside,'channel.history',{...conditional,known:initial.version}));
  assert.deepEqual(await command(owner,'channel.history',{channel}),initial.rows);
  await command(owner,'channel.pin',{channel,id:key,value:true});
  const changed = await command(owner,'channel.history',{...conditional,known:initial.version});
  assert.notEqual(changed.version,initial.version);
  assert(changed.rows.find(row => row.id === key).pinned);
  assert((await command(owner,'channel.history',{channel,pinned:true})).some(row => row.id===key));
  await command(owner,'channel.pin',{channel,id:key,value:false});
  const meta = fs.doc('chatArchive/c_'+channel);
  assert.equal((await meta.get()).get('complete'),true);
  await meta.update({pending:1});
  try {
    const fallback = await command(owner,'channel.history',{...conditional,known:(await meta.get()).get('version')});
    assert(fallback.rows.some(row=>row.id===key));
    assert(!fallback.version);
  } finally { await meta.update({pending:0}); }
  const root = (await use(t, 'read_messages', { channel })).items.find(
    (x) => x.id === key,
  );
  assert.equal(root.author.name, 'Rafa Fixture');
  assert.equal(root.mentions[0].id, member);
  assert.equal(root.sent_by_assistant, true);
  assert.equal(
    (await use(t, 'read_thread', { channel, root: key })).items.length,
    3,
  );
  assert.equal(
    (await use(t, 'search_messages', { channel, query: 'HELLO' })).items.length,
    2,
  );
  assert.ok(
    (await use(m, 'list_mentions', { channel })).items.some(
      (x) => x.id === key,
    ),
  );
  await fs
    .doc('members/' + member + '/conversationActivity/' + channel)
    .set({
      unread: true,
      latest: '999999999999999_z',
      unreadPositions: [String(root.at).padStart(15, '0') + '_' + key],
    });
  assert.equal(
    (await use(m, 'list_conversations')).items.find((c) => c.id === channel)
      .unread_count,
    1,
  );
  assert.ok(
    (await use(m, 'list_unread', { channel })).items.some((x) => x.id === key),
  );
  await use(m, 'mark_read', { channel, id: key });
  await use(t, 'edit_message', {
    channel,
    id: key,
    rev: 0,
    body: 'Updated root',
  });
  await denied(t, 'edit_message', { channel, id: key, rev: 0, body: 'Stale' });
  await denied(t, 'delete_message', { channel, id: reply.id, rev: 0 });
  for (let i = 0; i < 2; i++)
    await use(m, 'add_reaction', { channel, id: key, emoji: '👍' });
  const reacted = (await use(t, 'read_messages', { channel })).items.find(
    (x) => x.id === key,
  );
  assert.equal(reacted.reactions['👍'][member], true);
  await denied(o, 'read_messages', { channel });
  const mime = 'text/markdown',
    bytes = Buffer.from('# Attached fixture'),
    fid = 'file_' + Date.now(),
    scope = { kind: 'channel', container: channel, item: key };
  const up = await command(owner, 'file.uploadSession', {
    id: fid,
    scope,
    name: 'fixture.md',
    size: bytes.length,
    mime,
  });
  assert.ok(
    (
      await fetch(up.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': mime },
        body: bytes,
      })
    ).ok,
  );
  await command(owner, 'file.finish', { id: fid });
  assert.equal(
    (await use(m, 'get_attachment', { id: fid })).text,
    bytes.toString(),
  );
  await denied(o, 'get_attachment', { id: fid });
  const videoPost = await use(t, 'send_message', { channel, body: 'Video preview fixture' });
  await verifyVideoPlayback(owner, member, outside, { ...scope, item: videoPost.id });
  const privateChannel = 'private_' + key;
  const settings = {id:privateChannel,kind:'text',name:'Private fixture',everyone:false,
    users:[member,outside],permissions:{post:'member',react:'member',pin:'admin'}};
  await command(owner,'channel.save',settings);
  assert(!(await command(owner,'channel.list')).some(c => c.id === privateChannel));
  await denied(t,'read_messages',{channel:privateChannel});
  for (const path of ['messages','typing']) {
    const endpoint = 'http://127.0.0.1:9000/'+path+'/'+privateChannel+'.json?ns=demo-monexus-default-rtdb&auth=';
    assert.equal((await fetch(endpoint+issued[owner])).status,401);
    assert.equal((await fetch(endpoint+issued[member])).status,200);
  }
  await assert.rejects(command(owner,'channel.save',{...settings,rev:1,users:[owner]}));
  const mention = await use(m,'send_message',{channel:privateChannel,body:'Hello @all',mentionAll:true});
  const mentionPost = await command(outside,'channel.message',{channel:privateChannel,id:mention.id});
  assert.deepEqual(mentionPost.mentions,[outside]);
  const forward = {channel:privateChannel,sourceChannel:channel,sourceId:key,id:'copy_'+key};
  await denied(t,'forward_message',forward);
  await denied(o,'forward_message',forward);
  assert.equal(await use(m,'forward_message',forward),forward.id);
  assert.equal(await command(member,'channel.forward',forward),forward.id);
  const copy = (await use(o,'read_messages',{channel:privateChannel})).items.find(row => row.id === forward.id);
  assert.equal(copy.forwarded,true);
  assert.equal(copy.attachments.length,1);
  assert.notEqual(copy.attachments[0].id,fid);
  assert.equal((await use(o,'get_attachment',{id:copy.attachments[0].id})).text,bytes.toString());
  await denied(t,'get_attachment',{id:copy.attachments[0].id});
  assert.ok(
    (await use(t, 'read_messages', { channel })).items
      .find((x) => x.id === key)
      .attachments.some((a) => a.id === fid),
  );
  const testBucket = deps('firebase-admin/storage')
      .getStorage(app)
      .bucket('demo-monexus.firebasestorage.app'),
    board = 'board_' + Date.now(),
    note = 'note_' + Date.now(),
    drive = 'drive_' + Date.now();
  const scopes = [
    { kind: 'ticket', container: board, item: 'ticket' },
    { kind: 'note', container: owner, item: note },
    { kind: 'library', container: 'library', item: drive },
  ];
  await fs
    .doc('boards/' + board)
    .set({
      id: board,
      name: 'Fixture',
      columns: [],
      features: { media: true },
      members: { [member]: 'member' },
    });
  await fs
    .doc('boards/' + board + '/tickets/ticket')
    .set({ id: 'ticket', column: 'todo', rev: 1 });
  await fs
    .doc('notes/' + note)
    .set({
      id: note,
      owner,
      shared: [member],
      rich: '<img data-note-image="note_' + fid + '">',
    });
  await fs
    .doc('library/' + drive)
    .set({
      id: drive,
      area: 'drive',
      kind: 'file',
      by: owner,
      ready: true,
      independent: true,
      folder: '',
      acl: { users: [member] },
    });
  for (const attachmentScope of scopes) {
    const id = attachmentScope.kind + '_' + fid;
    await fs
      .doc('files/' + id)
      .set({
        id,
        scope: attachmentScope,
        state: 'ready',
        owner,
        name: 'test.md',
        mime,
        size: bytes.length,
      });
    await testBucket.file('private/' + id).save(bytes, { resumable: false });
    assert.equal(
      (await use(m, 'get_attachment', { id })).text,
      bytes.toString(),
    );
    await denied(o, 'get_attachment', { id });
  }
  await assert.rejects(command(owner,'channel.clear',{channel,confirm:channel}),/retained/);
  assert((await use(t,'read_messages',{channel})).items.some(m=>m.id===key));
  await denied(t, 'delete_message', { channel, id: key, rev: 0 });
  await use(t, 'delete_message', { channel, id: key, rev: 1 });
  const deleted = (await command(member,'channel.history',{channel})).find(row=>row.id===key);
  assert(deleted.deleted && !deleted.body && !deleted.reactions);
  const room = await use(t, 'create_meeting', {
    title: 'Fixture meeting',
    start: Date.now()+86400000, duration:60,
    agenda: 'Agenda',
    notes: 'Notes',
    invited: [member],
  });
  assert.ok(
    (await use(m, 'list_meetings')).items.some(
      (x) => x.id === room.id && x.agenda === 'Agenda',
    ),
  );
  assert.equal((await use(m, 'get_meeting', { id: room.id })).notes, 'Notes');
  const run = 'run_' + Date.now();
  await fs
    .doc('transcriptions/' + run)
    .set({
      id: run,
      room: room.id,
      title: room.title,
      recipients: [owner],
      startedAt: 1,
      stoppedAt: 2,
    });
  await fs
    .doc('transcriptions/' + run + '/lines/one')
    .set({ id: 'one', name: 'Rafa', at: 1, text: 'Transcript fixture' });
  assert.equal(
    (await use(t, 'get_meeting', { id: room.id })).transcripts[0].lines[0].text,
    'Transcript fixture',
  );
  assert.ok(
    (await use(t, 'list_meetings', { include_transcripts: true })).items.find(
      (r) => r.id === room.id,
    ).transcripts[0].lines.length,
  );
  assert.deepEqual(
    (await use(m, 'get_meeting', { id: room.id })).transcripts,
    [],
  );
  await denied(o, 'get_meeting', { id: room.id });
  const removeRun = {run,confirm:room.title};
  await assert.rejects(command(member,'transcript.delete',removeRun));
  await assert.rejects(command(owner,'transcript.delete',{run,confirm:'Wrong'}));
  await use(t,'workspace_action',{action:'transcript.delete',parameters:removeRun});
  assert.equal((await fs.doc('transcriptions/'+run).get()).exists,false);
  assert.equal((await fs.doc('transcriptions/'+run+'/lines/one').get()).exists,false);
  assert.equal(await command(owner,'transcript.delete',removeRun),true);
  const update = await use(t, 'update_meeting', {
    id: room.id,
    rev: 0,
    notes: 'Revised notes',
    duration:null,
  });
  assert.equal(update.rev, 1);
  assert.equal(update.duration,null);
  assert.equal(update.end,null);
  assert.equal((await use(t,'get_meeting',{id:room.id})).duration,null);
  const unlimited=await use(t,'create_meeting',{title:'Unlimited fixture',duration:null});
  assert.equal(unlimited.duration,null);
  assert.equal((await use(t,'list_meetings')).items.find(r=>r.id===unlimited.id).duration,null);
  const shifted=await use(t,'update_meeting',{id:room.id,rev:1,start:room.start+60000,invited:[]});
  assert.equal(shifted.end,null);
  await denied(m,'get_meeting',{id:room.id});
  await denied(m, 'update_meeting', {
    id: room.id,
    rev: 1,
    title: 'Wrong user',
  });
  await denied(t, 'cancel_meeting', { id: room.id, rev: 0 });
  assert.ok(
    (await use(t, 'cancel_meeting', { id: room.id, rev: shifted.rev })).cancelled,
  );
  const preserved={photo:'fixture-photo',groups:['release-test']};
  await fs.doc('members/'+member).update(preserved);
  const access={email:member+'@test.invalid',role:'member',accessOnly:true};
  const memberRev=(await fs.doc('members/'+member).get()).get('rev') || 0;
  await use(t,'set_member_access',{...access,active:false,rev:memberRev});
  await assert.rejects(command(member,'channel.list'));
  const rawChat='http://127.0.0.1:9000/messages/'+channel+'.json?ns=demo-monexus-default-rtdb&auth='+issued[member];
  assert(!(await fetch(rawChat)).ok);
  await denied(m,'list_conversations',{});
  await denied(t,'set_member_access',{...access,active:true,rev:memberRev});
  await use(t,'set_member_access',{...access,active:true,rev:memberRev+1});
  assert((await fetch(rawChat)).ok);
  const restored=(await fs.doc('members/'+member).get()).data();
  assert.equal(restored.photo,preserved.photo);assert.deepEqual(restored.groups,preserved.groups);
  assert((await use(m,'list_conversations')).items.some(c=>c.id===channel));
  await verifyRecurringMeetings({t,m,member,use,denied});
  await verifyTeamChanges({use,denied,rtdb,grant});
  const day = '2025-01-01';
  await command(member, 'eod.save', { day, body: 'EOD fixture', rev: 0 });
  assert.ok(
    (await use(t, 'list_eod_reports', { day })).items.some(
      (x) => x.id === member,
    ),
  );
  assert.equal(
    (await use(t, 'get_eod_report', { day, member })).body,
    'EOD fixture',
  );
  await denied(o, 'get_eod_report', { day, member });
  const fig = 'fig_' + Date.now();
  await command(owner, 'figma.save', {
    id: fig,
    name: 'Fixture board',
    url: 'https://www.figma.com/board/abc123456789/Fixture',
    rev: 0,
  });
  assert.ok(
    (await use(t, 'list_figma_projects', { kind: 'board' })).items.some(
      (x) => x.id === fig,
    ),
  );
  assert.match(
    (await use(t, 'get_figma_board', { id: fig })).original_url,
    /figma.com\/board/,
  );
  await denied(t, 'register_webhook', {
    url: 'https://127.0.0.1/',
    events: ['message.created'],
  });
  const hook = await use(t, 'register_webhook', {
    url: 'https://example.com/monexus-test',
    events: ['eod.submitted'],
  });
  assert.ok(hook.secret);
  const hooks = await use(t, 'list_webhooks');
  assert.ok(hooks.items.some((h) => h.id === hook.id && !h.secret));
  await denied(o, 'delete_webhook', { id: hook.id, rev: 1 });
  const { dispatch } = await import('../functions/mcp/webhooks.mjs');
  const event = {
    time: new Date(Date.now() + 1000).toISOString(),
    id: 'test_' + Date.now(),
    params: { day, member },
    data: { after: { data: () => ({ rev: 1 }) } },
  };
  let deliveries = 0;
  for (let i = 0; i < 2; i++)
    await dispatch('eod', event, async (h, e) => {
      assert.equal(h.id, hook.id);
      assert.equal(e.type, 'eod.submitted');
      deliveries++;
    });
  assert.equal(deliveries, 1);
  await use(t, 'delete_webhook', { id: hook.id, rev: 1 });
  const hookToken=await command(owner,'mcp.create',{name:'Cursor integration',permission:'full',lifetime:'temporary',workspaceControl:true});
  const cursorHook=await use(hookToken.token,'register_webhook',{
    url:'https://api2.cursor.sh/automations/webhook/00000000-0000-0000-0000-000000000000',
    events:['message.created','mention.created']
  });
  assert.equal(cursorHook.signatureFormat,'timestamp-v1');
  const keyFields={id:cursorHook.id,rev:1,key:'Authorization: Bearer local-fixture-key'};
  await assert.rejects(command(outside,'mcp.cursorAuth',keyFields));
  await command(owner,'mcp.cursorAuth',keyFields);
  assert.equal((await command(owner,'mcp.cursorHooks')).find(h=>h.id===cursorHook.id).configured,true);
  assert(!JSON.stringify(await use(t,'list_webhooks')).includes('local-fixture-key'));
  const deliveryTypes=[];
  for(const [i,author] of [owner,member].entries()){
    const created={id:'dm_fixture_'+Date.now()+'_'+i,time:new Date().toISOString(),params:{},
      data:{data:()=>({type:'direct_message',by:author,channel,message:key,mentions:[owner]})}};
    await dispatch('outbox',created,async(h,e)=>{
      assert.equal(h.id,cursorHook.id);deliveryTypes.push(e.type);return 202;
    });
  }
  assert.deepEqual(deliveryTypes,['message.created','mention.created','message.created','mention.created']);
  const {rt}=await import('../functions/platform.mjs');
  const group='qa_channel_'+Date.now();
  await rt().ref('channelAccess/'+group).set({kind:'text',everyone:true,name:'Test channel',permissions:{post:'member'}});
  const channelEvent={id:group,time:new Date().toISOString(),params:{},
    data:{data:()=>({type:'channel_message',by:owner,channel:group,message:key})}};
  let channelDeliveries=0;
  await dispatch('outbox',channelEvent,async(h,e)=>{
    assert.equal(h.id,cursorHook.id);assert.equal(e.type,'message.created');channelDeliveries++;return 204;
  });
  assert.equal(channelDeliveries,1);
  const hidden=await command(member,'channel.direct',{target:outside});
  await dispatch('outbox',{...channelEvent,id:'private_'+group,data:{data:()=>({type:'direct_message',by:member,channel:hidden.id,message:key})}},
    ()=>{throw Error('Unexpected private DM delivery');});
  const { mcpChatEvent }=await import('../functions/index.mjs');
  const https=require('node:https'), {EventEmitter}=require('node:events'), {createHmac}=require('node:crypto');
  const originalRequest=https.request;let posted=0;
  try{
    https.request=function(url,options,callback){
      if(url.hostname!=='api2.cursor.sh')return originalRequest.apply(this,arguments);
      const request=new EventEmitter();
      request.end=body=>{
        const headers=options.headers,stamp=headers['X-Monexus-Timestamp'];
        const payload=JSON.parse(body);
        assert.equal(payload.type,'message.created');assert.equal(payload.message,key);assert.equal(payload.channel,channel);
        assert.equal(headers.Authorization,'Bearer local-fixture-key');
        assert.equal(headers['Content-Type'],'application/json');
        assert.equal(headers['X-Monexus-Signature'],'t='+stamp+',v1='+createHmac('sha256',cursorHook.secret).update(stamp+'.'+body).digest('hex'));
        posted++;callback({statusCode:202,destroy(){}});request.emit('close');
      };
      return request;
    };
    const at=new Date().toISOString(),eventId='wrapper_'+Date.now(),document='outbox/'+eventId;
    const project='demo-monexus',source='//firestore.googleapis.com/projects/'+project+'/databases/(default)';
    const fields=Object.fromEntries(Object.entries({type:'direct_message',channel,message:key,by:owner}).map(([k,v])=>[k,{stringValue:v}]));
    const event={specversion:'1.0',id:eventId,type:'google.cloud.firestore.document.v1.created',source,time:at,project,database:'(default)',namespace:'(default)',document,
      datacontenttype:'application/json',data:{value:{name:source.slice('//firestore.googleapis.com/'.length)+'/documents/'+document,fields,createTime:at,updateTime:at}}};
    await mcpChatEvent(event);await mcpChatEvent(event);
    assert.equal(posted,1);
    const receipts=await fs.collection('mcpWebhookReceipts').where('hook','==',cursorHook.id).get();
    assert(receipts.docs.some(d=>d.get('status')===202));
  }finally{https.request=originalRequest;}
  await command(owner,'mcp.revoke',{id:hookToken.id});
  assert.equal((await use(t,'list_webhooks')).items.find(h=>h.id===cursorHook.id).active,false);
  await dispatch('outbox',{...channelEvent,id:'revoked_'+group},()=>{throw Error('Revoked webhook delivered');});
  await use(t,'delete_webhook',{id:cursorHook.id,rev:2});
  assert.equal((await fs.doc('mcpWebhookCredentials/'+cursorHook.id).get()).exists,false);
  const read = await grant(owner, ['chat.read', 'team.read']);
  assert.ok(!(await tools(read)).includes('send_message'));
  await denied(read, 'send_message', { channel, body: 'Denied' });
  assert.ok(
    (await use(read, 'list_workspace_actions', { area: 'channel' })).every(
      (a) => a.action !== 'channel.post',
    ),
  );
  await use(read, 'workspace_action', { action: 'channel.list' });
  await denied(read, 'workspace_action', { action: 'channel.post' });
  await denied(read, 'read_messages', { channel, unknown: true });
  await fs
    .doc('mcpRate/' + owner)
    .set({ minute: Math.floor(Date.now() / 60000), count: 120 });
  assert.equal((await rpc(read, 'ping')).status, 429);
  await command(owner, 'mcp.revoke');
  assert.equal((await rpc(read, 'ping')).status, 401);
  const { extended } = await import('../functions/mcp/catalog.mjs');
  assert.ok(extended.every((e) => seen.has(e.tool.name)));
  console.log('PASS HTTP tools: ' + [...seen].sort().join(', '));
}
check().then(
  () => process.exit(0),
  (err) => {
    console.error(err.message, err.stack.split('\n').slice(1, 4).join('\n'));
    process.exit(1);
  },
);
