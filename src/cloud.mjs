import { initializeApp } from 'firebase/app';
import { subscribeWithFallback } from './realtime.mjs';
import { aggregatePresence, inboxSection, defaultPrefs, onlineMode, presenceExpiresAt, withPause, compareTicketOrder } from '../functions/core/model.mjs';
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  connectAuthEmulator,
} from 'firebase/auth';
const local = import.meta.env.VITE_USE_EMULATORS === '1',
  projectId = local ? 'demo-monexus' : 'monexus-main-db';
const config = {
  apiKey: local ? 'local-test-key' : 'AIzaSyBbpjuMaYQ0PE85bkRjA1UH5aGanbV2J5Y',
  authDomain: projectId + '.firebaseapp.com',
  databaseURL: 'https://' + projectId + '-default-rtdb.firebaseio.com',
  projectId,
  storageBucket: projectId + '.firebasestorage.app',
  messagingSenderId: '723458450728',
  appId: '1:723458450728:web:a411a04e99dc0f69919c1d',
  measurementId: 'G-NX2HSXKKQQ',
};
const app = initializeApp(config),
  auth = getAuth(app);
if (local)
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
export async function authenticate(mode, email, password) {
  if (mode === 'reset') {
    await sendPasswordResetEmail(auth, email);
    return 'Check your email for the password reset link.';
  }
  if (mode === 'register') {
    const { user } = await createUserWithEmailAndPassword(
      auth,
      email,
      password,
    );
    await sendEmailVerification(user);
    await signOut(auth);
    return 'Check your email to verify your account, then ask your workspace admin for access.';
  }
  if (mode === 'signIn')
    await signInWithEmailAndPassword(auth, email, password);
  else await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw Error('Sign in to continue.');
  await user.reload();
  if (!user.emailVerified) {
    await sendEmailVerification(user);
    await signOut(auth);
    throw Error('Verify your email first. A verification link has been sent.');
  }
  await user.getIdToken(true);
  return getWorkspace(user);
}
let services;
async function load() {
  if (!services)
    services = Promise.all([
      import('firebase/firestore'),
      import('firebase/database'),
      import('firebase/functions'),
      import('firebase/storage'),
    ]).then(([f, r, c, s]) => {
      const db = f.getFirestore(app),
        rt = r.getDatabase(app),
        calls = c.getFunctions(app, 'us-central1'),
        store = s.getStorage(app);
      if (local) {
        f.connectFirestoreEmulator(db, '127.0.0.1', 8080);
        r.connectDatabaseEmulator(rt, '127.0.0.1', 9000);
        c.connectFunctionsEmulator(calls, '127.0.0.1', 5001);
        s.connectStorageEmulator(store, '127.0.0.1', 9199);
      }
      return { f, r, c, s, db, rt, calls, store };
    });
  return services;
}
async function getWorkspace(user) {
  const { f, r, c, s, db, rt, calls, store } = await load(),
    uid = user.uid;
  const access = f.doc(db, 'members', uid),
    me = (await f.getDoc(access)).data();
  if (!me?.active) {
    await signOut(auth);
    throw Error(
      'Your account is verified. Ask a workspace admin to approve ' +
        user.email +
        '.',
    );
  }
  const changes = new EventTarget();
  const historyCache = new Map();
  let directory, directoryRequest = 0;
  const command = async (action, p = {}) => {
    if (auth.currentUser?.uid !== uid) throw Error('This workspace session has ended.');
    let timeout = 300000;
    if (action === 'channel.post' || action === 'channel.react') timeout = 30000;
    if (action === 'channel.history' || action.startsWith('presence.')) timeout = 15000;
    // Never let a single stalled request hold up a 90-second meeting lease.
    if (['meeting.pulse','meeting.ice','meeting.signal'].includes(action)) timeout = 12000;
    const call = c.httpsCallable(calls, action.startsWith('vault.') ? 'vault' : 'workspace', { timeout });
    try {
      const listing = action === 'channel.list';
      const sequence = listing ? ++directoryRequest : 0;
      const cached = listing && directory && !p.force && Date.now() < directory.expires ? directory : null;
      const params = listing ? { conditional: true, ...(cached && { known: cached.version }) } : p;
      const result = (await call({ action, p: params })).data;
      if (listing && !Array.isArray(result)) {
        const page = result.unchanged ? cached : result;
        if (sequence === directoryRequest && !result.unchanged)
          directory = page.version ? { ...page, expires: Date.now() + 120000 } : null;
        return page.rows;
      }
      if (action === 'channel.direct' || action === 'channel.save') {
        directoryRequest++; directory = null;
      }
      if (p.channel && /^channel\.(post|edit|delete|vote|pin|react|forward)$/.test(action))
        changes.dispatchEvent(new Event(p.channel));
      return result;
    } catch (error) {
      if (action !== 'meeting.pulse' || error.code !== 'functions/unauthenticated' ||
          auth.currentUser?.uid !== uid) throw error;
      // A laptop can wake with an expired token. Refresh the same account
      // before deciding the user's attendance has ended.
      await user.getIdToken(true);
      if (auth.currentUser?.uid !== uid) throw error;
      return (await call({ action, p })).data;
    }
  };
  const endpoint = local
    ? 'http://127.0.0.1:5001/' + projectId + '/us-central1/'
    : 'https://us-central1-' + projectId + '.cloudfunctions.net/';
  async function response(name, key, signal, version) {
    const part = async (offset) => {
      const res = await fetch(
        endpoint +
          name +
          '?id=' +
          encodeURIComponent(key) +
          (version ? '&version='+encodeURIComponent(version) : '') +
          '&offset=' +
          offset,
        {
          headers: { Authorization: 'Bearer ' + (await user.getIdToken()) },
          cache: 'no-store',
          signal,
        },
      );
      if (!res.ok) throw Error((await res.text()) || 'Access denied.');
      return res;
    };
    let current = await part(0),
      offset = 0;
    if (current.status !== 206) return current;
    const total = Number(current.headers.get('Content-Range')?.split('/')[1]);
    const mime = current.headers.get('Content-Type') || 'application/octet-stream';
    if (!Number.isSafeInteger(total) || total <= 0)
      throw Error('Invalid file size.');
    return new Response(
      new ReadableStream({
        async pull(controller) {
          if (!current) current = await part(offset);
          const bytes = new Uint8Array(await current.arrayBuffer());
          if (!bytes.length || offset + bytes.length > total)
            throw Error('Incomplete file download.');
          offset += bytes.length;
          controller.enqueue(bytes);
          current = null;
          if (offset === total) controller.close();
        },
      }),
      {
        headers: {
          'Content-Length': String(total),
          'Content-Type': mime,
          'Cache-Control': 'no-store',
        },
      },
    );
  }
  let releasePresence = async () => {}, serverOffset = 0;
  const messageEvents = new EventTarget(), noticePosts = new Map();
  const comparePosts = (a,b) => a.at - b.at || a.id.localeCompare(b.id);
  function receiveNotice(channel, post) {
    const rows = noticePosts.get(channel) || [];
    noticePosts.delete(channel);
    noticePosts.set(channel,[...rows.filter(m => m.id !== post.id),post].sort(comparePosts).slice(-50));
    if (noticePosts.size > 20) noticePosts.delete(noticePosts.keys().next().value);
    messageEvents.dispatchEvent(new Event(channel));
  }
  // Scope cached pages to this authenticated session. The server checks
  // current permissions before confirming a version, even on a cache hit.
  async function history(params) {
    const key = JSON.stringify(params), cached = historyCache.get(key);
    const result = await command('channel.history', {
      ...params, conditional: true, ...(cached && { known: cached.version }),
    });
    if (Array.isArray(result)) return result; // Older Functions deployment.
    const page = result.unchanged ? cached : result;
    historyCache.delete(key);
    if (page.version) {
      historyCache.set(key, page);
      if (historyCache.size > 24) historyCache.delete(historyCache.keys().next().value);
    }
    return [...page.rows];
  }
  r.goOnline(rt);
  return {
    uid,
    receiveChatNotice: receiveNotice,
    serverNow: () => Date.now() + serverOffset,
    command,
    async meetingExit(id, session) {
      const token = await user.getIdToken();
      return () => fetch(endpoint + 'workspace', {
        method: 'POST', keepalive: true,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({data:{action:'meeting.leave',p:{id,session}}}),
      }).catch(() => {});
    },
    watchSession(ended) {
      return onAuthStateChanged(auth, current => { if (current?.uid !== uid) ended(); });
    },
    watchIdeas(board, count, update, fail) {
      const ideas = f.collection(db, 'boards', board, 'ideas');
      return f.onSnapshot(f.query(ideas, f.orderBy('at', 'desc'), f.limit(count + 1)),
        snap => update(snap.docs.slice(0, count).map(doc => doc.data()), snap.size > count), fail);
    },
    watchDeliveryPolicy(audience, update, fail) {
      const policy = {};
      function watch(key, path) {
        return f.onSnapshot(f.doc(db, ...path), snap => {
          policy[key] = snap.data() || {};
          if (policy.defaults && policy.group && policy.overrides) update({ ...policy });
        }, fail);
      }
      const defaults = watch('defaults', ['config', 'delivery']);
      const group = watch('group', ['config', 'delivery-' + audience]);
      const overrides = watch('overrides', ['members', uid, 'private', 'policy']);
      return () => { defaults(); group(); overrides(); };
    },
    watchSettings(update, fail) {
      return f.onSnapshot(f.doc(db, 'members', uid, 'private', 'settings'),
        snap => update({ ...defaultPrefs, ...snap.data(), presence: onlineMode(snap.data()?.presence) }), fail);
    },
    mcpUrl: endpoint + 'assistantMcp',
    async logout() {
      let timer;
      try {
        await Promise.race([
          // Disconnect also runs the server-side removal when a write cannot be acknowledged.
          releasePresence().catch(() => {}),
          new Promise((resolve) => {
            timer = setTimeout(resolve, 2500);
          }),
        ]);
      } finally {
        clearTimeout(timer);
        directory = null;
        historyCache.clear();
        r.goOffline(rt);
        await signOut(auth);
      }
    },
    watchWorkspace(cb, fail, { callWindow = false, boardError = fail } = {}) {
      let members = [],
        boards = [],
        boardSub = () => {},
        role = null,
        peopleReady = false,
        boardsReady = false;
      const notify = () => {
        if (peopleReady && boardsReady) cb({ members, boards });
      };
      const self = f.onSnapshot(
        access,
        { includeMetadataChanges: true },
        (snap) => {
          if (snap.metadata.fromCache) return;
          const current = snap.data();
          if (!current?.active) {
            fail(Error('Workspace access has ended.'));
            return;
          }
          if (role === current.role) return;
          role = current.role;
          boardSub();
          boards = [];
          // Changing roles invalidates the board query, not the active call.
          boardsReady = callWindow;
          if (peopleReady) cb({ members: members.map(m => m.id === uid ? current : m), boards });
          if (callWindow) return;
          const all = f.collection(db, 'boards'),
            q = ['owner', 'admin'].includes(role)
              ? all
              : f.query(all, f.where('memberIds', 'array-contains', uid));
          boardSub = f.onSnapshot(
            q,
            (s) => {
              boardsReady = true;
              boards = s.docs.map(d => { const board = d.data(); return { ...board, columns: withPause(board.columns) }; });
              notify();
            },
            error => {
              // A previous role's board query can lose permission before
              // the member snapshot arrives. Only membership decides access.
              boards = [];
              boardsReady = true;
              notify();
              boardError(error);
            },
          );
        },
        fail,
      );
      const people = f.onSnapshot(
        f.collection(db, 'members'),
        { includeMetadataChanges: true },
        (s) => {
          if (s.metadata.fromCache) return;
          peopleReady = true;
          members = s.docs.map((d) => d.data());
          notify();
        },
        fail,
      );
      return () => {
        self();
        people();
        boardSub();
      };
    },
    boardPresence(board, cb, fail) {
      const base = f.collection(db, 'boards', board, 'viewers'),
        ref = f.doc(base);
      let live = true,
        rows = [],
        visible = false;
      const publish = () => {
        if (live)
          cb([
            ...new Set(
              rows.filter((x) => x.at > Date.now() - 75000).map((x) => x.uid),
            ),
          ]);
      };
      const beat = () => {
        if (!live) return;
        const here = !document.hidden;
        if (here) {
          visible = true;
          f.setDoc(ref, { uid, at: f.serverTimestamp() }).catch((e) => {
            if (live) fail(e);
          });
        } else if (visible) {
          visible = false;
          f.deleteDoc(ref).catch(() => {});
        }
        publish();
      };
      const off = f.onSnapshot(
        f.query(
          base,
          f.where('at', '>', f.Timestamp.fromMillis(Date.now() - 75000)),
        ),
        (snap) => {
          rows = snap.docs.map((d) => {
            const x = d.data({ serverTimestamps: 'estimate' });
            return { uid: x.uid, at: x.at?.toMillis() || 0 };
          });
          publish();
        },
        (e) => {
          if (live) fail(e);
        },
      );
      const timer = setInterval(beat, 22000);
      beat();
      window.addEventListener('focus', beat);
      document.addEventListener('visibilitychange', beat);
      return () => {
        live = false;
        off();
        clearInterval(timer);
        window.removeEventListener('focus', beat);
        document.removeEventListener('visibilitychange', beat);
        f.deleteDoc(ref).catch(() => {});
      };
    },
    canvasPresence(board, update, fail) {
      const col = f.collection(db, 'canvases',board,'visitors'), device = f.doc(col), ttl = 45000;
      let rows = [], position = null, timer, live = true, last = 0, offset = 0;
      const clock = r.onValue(r.ref(rt,'.info/serverTimeOffset'), s => { offset = s.val() || 0; });
      const render = () => update(rows.filter(row => row.at > Date.now() + offset - ttl));
      const sub = f.onSnapshot(f.query(col,f.where('at','>',f.Timestamp.fromMillis(Date.now() - ttl - 60000))), snap => {
        rows = snap.docs.filter(d => d.id !== device.id).map(d => {
          const row = d.data({serverTimestamps:'estimate'}); return {...row, device:d.id, at:row.at?.toMillis() || 0};
        }); render();
      }, fail);
      function send() {
        clearTimeout(timer); timer = null;
        if (!live || document.hidden) return;
        last = Date.now();
        f.setDoc(device,{uid, at:f.serverTimestamp(), x:position?.[0] ?? null, y:position?.[1] ?? null}).catch(e => { if (live) fail(e); });
      }
      function cursor(point) {
        position = point?.map(n => Math.max(-100000,Math.min(100000,Math.round(n)))) || null;
        if (!timer) timer = setTimeout(send,Math.max(0,last + 180 - Date.now()));
      }
      const clear = () => f.deleteDoc(device).catch(() => {});
      const wake = () => { if (document.hidden) { position=null; clearTimeout(timer); timer=null; clear(); } else send(); };
      const heartbeat = setInterval(() => { send(); render(); },12000);
      wake(); document.addEventListener('visibilitychange',wake); window.addEventListener('pagehide',clear);
      return { cursor, close() {
        live=false; clearTimeout(timer); clearInterval(heartbeat); sub(); clock(); clear();
        document.removeEventListener('visibilitychange',wake); window.removeEventListener('pagehide',clear);
      }};
    },
    watchInvitationMembers(cb, fail) {
      return f.onSnapshot(f.collection(db, 'members'), s => cb(s.docs.map(d => d.data())), fail);
    },
    watchMeetings(cb, fail) {
      return f.onSnapshot(
        f.query(
          f.collection(db, 'meetings'),
          f.where('invited', 'array-contains', uid),
        ),
        (snap) => cb(snap.docs.map((d) => d.data())),
        fail,
      );
    },
    watchDashboard(layout,activity,fail) {
      const profile=f.doc(db,'members',uid);
      const a=f.onSnapshot(f.doc(profile,'private','dashboard'),s=>layout(s.data() || null),fail);
      const b=f.onSnapshot(f.doc(profile,'private','dashboardActivity'),s=>activity(s.data()?.items || []),fail);
      return () => {a(); b();};
    },
    watchBrainstorm(room, update, fail) {
      return f.onSnapshot(f.doc(db,'meetings',room,'brainstorm','current'),
        snap => update(snap.data() || {rev:0,entries:[]}), fail);
    },
    watchTranscriptLines(run, update, fail) {
      const lines=f.collection(db,'transcriptions',run,'lines');
      return f.onSnapshot(f.query(lines,f.orderBy('at'),f.limitToLast(61)),snap =>
        update(snap.docs.slice(-60).map(d => ({id:d.id,...d.data()})).filter(line => line.text),snap.size>60),fail);
    },
    async earlierTranscriptLines(run,before) {
      const lines=f.collection(db,'transcriptions',run,'lines'), size=60;
      const snap=await f.getDocs(f.query(lines,f.orderBy('at'),f.orderBy(f.documentId()),f.endBefore(before.at,before.id),f.limitToLast(size+1)));
      const batch=snap.docs.slice(-size).map(doc=>({id:doc.id,...doc.data()}));
      return {lines:batch.filter(line=>line.text),first:batch[0] && {at:batch[0].at,id:batch[0].id},more:snap.size>size};
    },
    watchTranscriptions(admin,update,fail) {
      const files=f.collection(db,'transcriptions');
      const queries=[f.where('recipients','array-contains',uid)];
      if (admin) queries.push(f.where('audience','==','leaders'));
      const batches=queries.map(() => []);
      function publish() {
        const all=new Map(batches.flat().map(run=>[run.id,run]));
        update([...all.values()].sort((a,b)=>b.startedAt-a.startedAt));
      }
      const stops=queries.map((filter,i)=>f.onSnapshot(f.query(files,filter),snap=>{
        batches[i]=snap.docs.map(d=>({id:d.id,...d.data()})); publish();
      },error=>{batches[i]=[]; publish(); fail(error);}));
      return () => stops.forEach(stop=>stop());
    },
    watchJoinedMeeting(id, cb, fail) {
      return f.onSnapshot(f.doc(db,'meetings',id), { includeMetadataChanges:true }, snap => {
        if (!snap.metadata.fromCache) cb(snap.data());
      }, fail);
    },
    watchRoom(id, cb, fail) {
      return f.onSnapshot(
        f.collection(db, 'meetings', id, 'peers'),
        { includeMetadataChanges: true },
        (snap) => { if (!snap.metadata.fromCache) cb(snap.docs.map((d) => d.data())); },
        fail,
      );
    },
    watchSignals(id, session, cb, fail, ready) {
      let confirmed = false;
      return f.onSnapshot(
        f.collection(
          db,
          'meetings',
          id,
          'peers',
          uid,
          'sessions',
          session,
          'rtcSignals',
        ),
        { includeMetadataChanges:true },
        (snap) => {
          // A cached offer may describe a connection that has already been
          // replaced. Replay only the latest server-confirmed generations.
          if (snap.metadata.fromCache) { confirmed = false; return; }
          if (!confirmed) {
            confirmed = true;
            ready?.();
            for (const doc of snap.docs) cb(doc.data());
            return;
          }
          for (const change of snap.docChanges())
            if (change.type !== 'removed') cb(change.doc.data());
        },
        fail,
      );
    },
    watchWarnings(update, fail) {
      return f.onSnapshot(f.doc(db,'members',uid,'private','warnings'), snap => update(snap.data()?.ids?.[0] || ''), fail);
    },
    watchEodSchedule(update, fail) {
      return f.onSnapshot(f.doc(db,'config','eodClock'), update, fail);
    },
    watchClock(cb) {
      return r.onValue(r.ref(rt, '.info/serverTimeOffset'), snap => {
        serverOffset = snap.val() || 0;
        cb(serverOffset);
      });
    },
    async boardReferences(board) {
      const stages=board.columns.filter(c=>c.id!=='backlog').map(c=>c.id), items=[];
      const base=f.collection(db,'boards',board.id,'tickets');
      for(let i=0;i<stages.length;i+=30) {
        const rows=await f.getDocs(f.query(base,f.where('column','in',stages.slice(i,i+30))));
        items.push(...rows.docs.map(doc=>doc.data()));
      }
      return items;
    },
    watchBoard(board, count, cb, fail, stages, placedCounts = {}) {
      const base = f.collection(db, 'boards', board, 'tickets');
      const groupIds = [];
      for (let i = 0; i < stages.length; i += 30)
        groupIds.push(stages.slice(i, i + 30));
      const queries = [];
      for (const ids of groupIds) {
        const column = f.where('column', 'in', ids);
        const placed = ids.reduce((n, col) => n + (placedCounts[col] || 0), 0);
        // Moved cards can occupy the front of either index. Include enough untouched
        // sequence numbers to fill the page even when those cards moved to the bottom.
        queries.push(f.query(base, column, f.orderBy('seq', 'desc'), f.limit(count + placed)));
        if (placed) queries.push(f.query(base, column, f.orderBy('orderKey'), f.limit(count)));
      }
      const results = queries.map(() => null);
      if (!groupIds.length) {
        cb([]);
        return () => {};
      }
      const subs = queries.map((query, index) =>
        f.onSnapshot(
          query,
          (snap) => {
            results[index] = snap.docs.map((d) => d.data());
            if (results.some(rows => rows === null)) return;
            const unique = new Map();
            for (const t of results.flat())
              if (!unique.has(t.id) || unique.get(t.id).rev < t.rev) unique.set(t.id,t);
            cb([...unique.values()].sort(compareTicketOrder).slice(0, count));
          },
          fail,
        ),
      );
      return () => subs.forEach((off) => off());
    },
    watchContributions(cb, fail) {
      return f.onSnapshot(
        f.doc(db, 'config', 'contributions'),
        (s) => cb(s.data() || {}),
        fail,
      );
    },
    watchUnread(cb, fail) {
      return f.onSnapshot(
        f.query(
          f.collection(db, 'members', uid, 'inbox'),
          f.where('read', '==', false),
        ),
        (snap) => cb(Math.min(100, snap.docs.filter(d => inboxSection(d.data())).length)),
        fail,
      );
    },
    watchInbox(cb, fail) {
      return f.onSnapshot(f.query(f.collection(db, 'members', uid, 'inbox'),
        f.orderBy('at', 'desc'), f.limit(40)), snap => cb(snap.docs.map(d => d.data()).filter(inboxSection)), fail);
    },
    watchUnreadConversations(cb, fail) {
      return f.onSnapshot(f.collection(db, 'members', uid, 'conversationActivity'),
        {includeMetadataChanges:true}, snap => {
          if (!snap.metadata.fromCache) {
            for (const change of snap.docChanges())
              if (change.type === 'modified' || (change.type === 'added' && change.doc.data().unread))
                changes.dispatchEvent(new Event(change.doc.id));
          }
          cb(snap.docs.map(d => ({ channel: d.id, peer: d.data().peer,
          unread:d.data().unread === true, latest:[d.data().lastActivity,d.data().latest,d.data().readThrough].filter(Boolean).sort().at(-1) || '',
          firstUnread:d.data().unreadPositions?.[0] || d.data().latest, readThrough:d.data().readThrough || '',
          confirmed:!snap.metadata.fromCache,
          count: d.data().unreadPositions?.length || 1 })), !snap.metadata.fromCache);
        }, fail);
    },
    watchMessages(key, cb, fail, { pinned = false, limit = 50 } = {}) {
      const base = r.ref(rt, 'messages/' + key),
        q = pinned
          ? r.query(
              base,
              r.orderByChild('pinned'),
              r.equalTo(true),
              r.limitToLast(limit),
            )
          : r.query(base, r.orderByChild('at'), r.limitToLast(50));
      let current = [], ready = false;
      const renderNotice = () => {
        const rows = new Map([...(noticePosts.get(key) || []),...current].map(m => [m.id,m]));
        if (rows.size) cb([...rows.values()].sort(comparePosts).slice(-50),ready);
      };
      if (!pinned) {
        messageEvents.addEventListener(key, renderNotice);
        renderNotice();
      }
      const stop = subscribeWithFallback({
        watchChanges: wake => {
          changes.addEventListener(key, wake);
          messageEvents.addEventListener(key, wake);
          return () => {
            changes.removeEventListener(key, wake);
            messageEvents.removeEventListener(key, wake);
          };
        },
        watchConnection: notify => r.onValue(r.ref(rt, '.info/connected'), snap => notify(snap.val() === true)),
        watchRows: (notify, reject) => r.onValue(q, snap => {
          const rows = [];
          snap.forEach(child => { rows.push({ ...child.val(), id: child.key }); });
          notify(rows);
        }, reject),
        read: async () => {
          if (!pinned) {
            const before = noticePosts.get(key);
            const rows = await history({channel:key});
            if (before === noticePosts.get(key)) noticePosts.delete(key);
            return rows;
          }
          const rows = [];
          let before;
          while (rows.length < limit) {
            const count = Math.min(100, limit - rows.length);
            const page = await history({ channel: key, pinned: true, limit: count, before });
            rows.push(...page);
            if (page.length < count) break;
            before = page[0].id;
          }
          return rows;
        },
        update: (rows, live) => {
          current = rows.sort(comparePosts);
          ready = live;
          if (!pinned && !live) {
            const pending = (noticePosts.get(key) || []).filter(m =>
              !rows.some(row => row.id === m.id) && m.at > (rows.at(-1)?.at || 0));
            if (pending.length) { noticePosts.set(key,pending); renderNotice(); return; }
            noticePosts.delete(key);
          }
          if (!pinned && live) noticePosts.delete(key);
          cb(current,live);
        },
        fail: error => {
          if (/permission/i.test(error.code || error.message)) historyCache.clear();
          noticePosts.delete(key); current = []; fail(error);
        },
      });
      return () => { stop(); messageEvents.removeEventListener(key,renderNotice); };
    },
    watchMessage(channel, key, cb, fail) {
      return r.onValue(
        r.ref(rt, 'messages/' + channel + '/' + key),
        (s) => cb(s.val()),
        fail,
      );
    },
    watchTyping(key, cb, fail) {
      return r.onValue(
        r.ref(rt, 'typing/' + key),
        (s) => cb(s.val() || {}),
        fail,
      );
    },
    typing(key) {
      const ref = r.ref(rt, 'typing/' + key + '/' + uid);
      const disconnect = r.onDisconnect(ref);
      let last = 0,
        timer;
      function clear() {
        clearTimeout(timer);
        if (!last) return Promise.resolve();
        last = 0;
        return r.remove(ref).catch(() => {});
      }
      return {
        update() {
          if (Date.now() - last > 1800) {
            if (!last) disconnect.remove().catch(() => {});
            last = Date.now();
            r.set(ref, r.serverTimestamp()).catch(() => {});
          }
          clearTimeout(timer);
          timer = setTimeout(clear, 3500);
        },
        clear,
      };
    },
    watchPresence(cb, fail) {
      let sessions = {}, expiry;
      const render = () => {
        clearTimeout(expiry);
        const now = Date.now(), map = {};
        let next = Infinity;
        for (const [member, devices] of Object.entries(sessions)) {
          map[member] = aggregatePresence(devices, true, now);
          for (const [key, device] of Object.entries(devices)) {
            const expires = presenceExpiresAt(key, device);
            if (expires > now) next = Math.min(next, expires);
          }
        }
        cb(map);
        if (Number.isFinite(next)) expiry = setTimeout(render, next - now + 1);
      };
      const stop = subscribeWithFallback({
        watchConnection: notify => r.onValue(r.ref(rt, '.info/connected'), snap => notify(snap.val() === true)),
        watchRows: (notify, reject) => r.onValue(r.ref(rt, 'presence'), snap => notify(snap.val() || {}), reject),
        read: () => command('presence.list'), interval: 15000, maxInterval: 45000,
        update: data => { sessions = data; render(); },
        fail: error => { sessions = {}; render(); fail(error); },
      });
      return () => { stop(); clearTimeout(expiry); };
    },
    watchAlerts(cb, fail) {
      const after = Date.now(),
        seen = new Set();
      let live = true;
      const off = f.onSnapshot(
        f.query(
          f.collection(db, 'members', uid, 'signals'),
          f.where('at', '>=', after),
          f.orderBy('at', 'desc'),
          f.limit(40),
        ),
        (snap) => {
          for (const change of snap.docChanges())
            if (change.type === 'added' && !seen.has(change.doc.id)) {
              seen.add(change.doc.id);
              const e = change.doc.data();
              if (Date.now() - e.at < 120000) {
                if (e.message || e.board || e.type === 'sharing')
                  command('notification.detail', { id: e.id })
                    .then((n) => {
                      if (n && live) cb(n);
                    })
                    .catch(fail);
                else cb(e);
              }
            }
        },
        fail,
      );
      return () => {
        live = false;
        off();
      };
    },
    presence(mode, onState, onError, inMeeting = false) {
      const id = crypto.randomUUID(), state = onlineMode(mode);
      const session = r.ref(rt, 'presence/' + uid + '/' + (inMeeting ? 'meeting-' : '') + id),
        disc = r.onDisconnect(session);
      const params = { id, state, meeting: inMeeting };
      let closed = false, connected = false, sequence = 0, timer, pulse, leased = false;
      const releaseLease = async () => {
        if (pulse) await pulse.catch(() => {});
        if (leased) { leased = false; await command('presence.end', params); }
      };
      const heartbeat = async () => {
        if (closed || connected || pulse) return;
        leased = true;
        pulse = command('presence.pulse', params);
        try { await pulse; } catch (error) { if (!closed) onError(error); }
        finally {
          pulse = null;
          if (!closed && !connected) timer = setTimeout(heartbeat, 35000);
        }
      };
      const off = r.onValue(r.ref(rt, '.info/connected'), async (snap) => {
        const attempt = ++sequence;
        connected = false;
        clearTimeout(timer);
        timer = setTimeout(heartbeat, 2000);
        if (!snap.val()) return;
        try {
          await disc.remove();
          if (closed || attempt !== sequence) return;
          await r.set(session, { state, at: r.serverTimestamp() });
          if (closed) { await r.remove(session); return; }
          if (attempt !== sequence) return;
          connected = true;
          clearTimeout(timer);
          await releaseLease();
        } catch (e) {
          if (!closed) onError(e);
        }
      });
      onState(state);
      const release = async () => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        off();
        await Promise.all([releaseLease(), connected ? r.remove(session).then(() => disc.cancel()) : Promise.resolve()]);
      };
      releasePresence = release;
      return () => {
        release().catch(() => {});
      };
    },
    async upload(scope, file, onProgress, onTask, key = 'f_' + crypto.randomUUID(), onStored) {
      const mime = file.type || 'application/octet-stream';
      const path = await command('file.start', {
        id: key,
        scope,
        name: file.name,
        size: file.size,
        mime,
      });
      if(path?.ready)return key;
      const task = s.uploadBytesResumable(s.ref(store, path), file, {
        contentType: mime,
      });
      onTask?.(task);
      await new Promise((ok, no) =>
        task.on(
          'state_changed',
          (s) =>
            onProgress?.(Math.round((100 * s.bytesTransferred) / s.totalBytes)),
          no,
          ok,
        ),
      );
      onStored?.();
      await command('file.finish', { id: key });
      return key;
    },
    async videoSource(key, signal) {
      const url = new URL(endpoint + 'fileDownload');
      url.searchParams.set('id', key);
      const res = await fetch(url, {
        method: 'POST', headers: { Authorization: 'Bearer ' + await user.getIdToken() }, cache: 'no-store', signal,
      });
      if (!res.ok) throw Error((await res.text()) || 'Could not open this video.');
      const { ticket, expires } = await res.json();
      url.searchParams.set('playback', ticket);
      return { url: url.href, expires };
    },
    fileBlob: async (key, signal) => (await response('fileDownload', key, signal)).blob(),
    fileResponse: (key, signal) => response('fileDownload', key, signal),
    vaultResponse: (key,signal) => response('vaultAccess', key,signal),
    vaultVersion: async (key,version) => (await response('vaultAccess',key,undefined,version)).blob(),
    vaultRead: async (key) => (await response('vaultAccess', key)).blob(),
  };
}
