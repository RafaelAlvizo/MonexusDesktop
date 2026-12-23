import ShareReference from './views/ShareReference.jsx';
import React, { Activity, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import {
  Layers3, LayoutDashboard, Presentation, Puzzle, SquarePen,
  PanelsTopLeft,
  MessagesSquare,
  Inbox,
  BookOpen,
  NotebookPen, Github,
  CalendarCheck, ClipboardList,
  CalendarDays,
  Phone,
  Figma as FigmaIcon,
  FolderClosed,
  Link2,
  KeyRound,
  SlidersHorizontal,
  Settings2,
  ChevronRight,
  Plus,
  PanelLeftClose, PanelLeftOpen,
  Menu,
  LogIn,
  ChevronDown,
  ExternalLink, RefreshCw,
  ShieldCheck,
  ArrowUpRight,
  Download,
} from 'lucide-react';
import '@fontsource-variable/inter/wght.css';
import './style.css';
import { releaseVersion, releaseSections } from './releaseNotes.mjs';

import { QuickActions, useNavigationOrder } from './Navigation.jsx';
import { desktop, nativeAction } from './native.mjs';
import { messageSound, messageVolume, playMessageSound } from './messageSound.mjs';
import { presentationPrivate, usePresentationPrivacy } from './sharePrivacy.mjs';
import { isViewingConversation } from './viewedConversation.mjs';
import { defaultPrefs, isAdmin, deliveryAudience, deliveryFor } from '../functions/core/model.mjs';
import { unreadReminderPlan } from './dmReminders.mjs';
import {
  Avatar,
  Btn,
  IconButton,
  WindowPin,
  Modal,
  Label,
  ErrorText,
  useJob,
  humanError,
} from './ui.jsx';
import { ChatAlert } from './views/ChatAlert.jsx';
import Board from './views/Board.jsx';
import Directory from './views/Directory.jsx';
const Dashboard=lazy(()=>import('./views/Dashboard.jsx'));
const Admin = lazy(() => import('./views/Admin.jsx')),
  Plugins = lazy(() => import('./views/Plugins.jsx')),
  BuddyDetails = lazy(() => import('./views/Plugins.jsx').then(module => ({ default: module.BuddyDetails }))),
  Channels = lazy(() => import('./views/Channels.jsx')),
  FigmaResource = lazy(() => import('./views/Figma.jsx')),
  Meetings = lazy(() => import('./views/Meetings.jsx')),
  TeamForm = lazy(() => import('./views/TeamForm.jsx')),
  Eod = lazy(() => import('./views/Eod.jsx')),
  Canvas = lazy(() => import('./views/Canvas.jsx')),
  GitHubResource = lazy(() => import('./views/GitHub.jsx')),
  Notes = lazy(() => import('./views/Notes.jsx')),
  Resources = lazy(() => import('./views/Resources.jsx')),
  Preferences = lazy(() => import('./views/Preferences.jsx')),
  Vault = lazy(() => import('./views/Vault.jsx')),
  InboxPage = lazy(() => import('./views/Inbox.jsx'));
const nav = [
  ['dashboard', 'Dashboard', LayoutDashboard],
  ['channels', 'Channels', MessagesSquare],
  ['inbox', 'Inbox', Inbox],
  ['github', 'GitHub', Github],
  ['notes', 'Notes', NotebookPen],
  ['meetings', 'Meetings', Phone],
  ['calendar', 'Calendar', CalendarDays],
  ['docs', 'Documentation', BookOpen],
  ['drive', 'Drive', FolderClosed],
  ['vault', 'Sensitive data', KeyRound],
  ['links', 'Apps & links', Link2],
  ['figma', 'Figma', FigmaIcon],
  ['canvas', 'Whiteboards', Presentation],
  ['teamForm', 'Team form', ClipboardList],
  ['eod', 'EOD', CalendarCheck],
  ['plugins', 'Plugin library', Puzzle],
];
const rememberedViews = new Set(['boards','directory','settings','admin','inbox','plugins','figma','canvas','github','notes','vault','docs','drive','links']);
const windowViews = new Set(['notes', 'meetings', 'docs', 'drive', 'vault', 'channels']);
const windowParams = new URLSearchParams(location.search);
const detached = windowViews.has(windowParams.get('window')) && windowParams.get('window');
function SignIn({ onClose, connect }) {
  const [mode, set] = useState('signIn'),
    [email, setEmail] = useState(''),
    [password, setPass] = useState(''),
    [info, setInfo] = useState(''),
    job = useJob();
  return (
    <Modal
      title={
        mode === 'register'
          ? 'Create an account'
          : mode === 'reset'
            ? 'Reset password'
            : 'Sign in to Monexus'
      }
      subtitle="Company workspace"
      onClose={onClose}
    >
      <form
        className="form-body"
        onSubmit={(e) => {
          e.preventDefault();
          job.run(async () => {
            const { authenticate } = await import('./cloud.mjs');
            const result = await authenticate(mode, email, password);
            if (typeof result === 'string') {
              setInfo(result);
              set('signIn');
            } else connect(result);
          });
        }}
      >
        <Label name="Email">
          <input
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Label>
        {mode !== 'reset' && (
          <Label name="Password">
            <input
              type="password"
              required
              minLength={6}
              autoComplete={
                mode === 'register' ? 'new-password' : 'current-password'
              }
              value={password}
              onChange={(e) => setPass(e.target.value)}
            />
          </Label>
        )}
        <ErrorText error={job.error} />
        {info && <p role="status">{info}</p>}
        <button className="btn primary" disabled={job.busy}>
          {job.busy
            ? 'Connecting…'
            : mode === 'register'
              ? 'Register'
              : mode === 'reset'
                ? 'Send reset email'
                : 'Sign in'}
        </button>
        <div className="row spread">
          <button
            type="button"
            className="text-btn"
            onClick={() => set(mode === 'register' ? 'signIn' : 'register')}
          >
            {mode === 'register' ? 'Sign in' : 'Create account'}
          </button>
          <button
            type="button"
            className="text-btn"
            onClick={() => set(mode === 'reset' ? 'signIn' : 'reset')}
          >
            {mode === 'reset' ? 'Back to sign in' : 'Forgot password?'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function SidebarSizer() {
  const handle = useRef(null);
  const [width, setWidth] = useState(() => Number(localStorage.getItem('monexus.sidebarWidth')) || 0);
  const start = useRef(null);
  function resize(value) { setWidth(Math.max(180, Math.min(420, Math.round(value)))); }
  useLayoutEffect(() => {
    const style = handle.current.parentElement.style;
    if (width) style.setProperty('--sidebar-width',width + 'px');
    return () => style.removeProperty('--sidebar-width');
  },[width]);
  return <div ref={handle} role="separator" tabIndex={0} aria-label="Resize sidebar" aria-orientation="vertical"
    aria-valuemin={180} aria-valuemax={420} aria-valuenow={width || 224} className="sidebar-sizer"
    onPointerDown={e => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId);
      start.current = {x:e.clientX,width:e.currentTarget.previousElementSibling.offsetWidth}; }}
    onPointerMove={e => { if (start.current) resize(start.current.width + e.clientX - start.current.x); }}
    onLostPointerCapture={() => { start.current = null; if (width) localStorage.setItem('monexus.sidebarWidth',String(width)); }}
    onKeyDown={e => {
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
      e.preventDefault();
      const current = e.currentTarget.previousElementSibling.offsetWidth;
      const next = Math.max(180,Math.min(420,e.key === 'Home' ? 180 : e.key === 'End' ? 420 : current + (e.key === 'ArrowRight' ? 12 : -12)));
      resize(next); localStorage.setItem('monexus.sidebarWidth',String(next));
    }}/>;
}
function App({ showRelease, showBuddy }) {
  const sharingPrivate = usePresentationPrivacy();
  const [compose, setCompose] = useState(null);
  const [reference,setReference]=useState('');
  const [opened,setOpened]=useState([]), [targets,setTargets]=useState({}), [dashboardChannels,setDashboardChannels]=useState(null);
  const [profileId, setProfileId] = useState('');
  const [meetingRequest, requestMeeting] = useState(null);
  const [inMeeting, setInMeeting] = useState(false);
  const [eodDate,setEodDate]=useState(null);
  const [api, setApi] = useState(null),
    [space, setSpace] = useState({ members: [], boards: [] }),
    [activeBoard, selectBoard] = useState(''),
    [view, setView] = useState(detached || 'dashboard'),
    [showAuth, authDialog] = useState(false),
    [prefs, setPrefs] = useState(defaultPrefs), [prefsAccount, setPrefsAccount] = useState(null),
    [notice, setNotice] = useState(''),
    [rail, setRail] = useState(false),
    [jump, setJump] = useState(null),
    [newBoard, newBoardSet] = useState(0),
    [channelId, setChannelId] = useState(''),
    [inboxMessage, setInboxMessage] = useState(null);
  const [compact,setCompact] = useState(true), [chatsInNav,setChatsInNav] = useState(false);
  const [chatSlot,setChatSlot] = useState(null), [agendaSlot,setAgendaSlot] = useState(null);
  const [maximized,setMaximized] = useState(false), [narrow,setNarrow] = useState(() => innerWidth <= 760);
  useLayoutEffect(() => {
    if (!api) return;
    setCompact(localStorage.getItem('monexus.compact.'+api.uid) !== 'false');
    setChatsInNav(localStorage.getItem('monexus.chatsInNav.'+api.uid) === 'true');
  },[api]);
  function railSize(value) {
    setCompact(value);
    localStorage.setItem('monexus.compact.'+api.uid,String(value));
  }
  function moveChats() {
    setChatsInNav(!chatsInNav);
    localStorage.setItem('monexus.chatsInNav.'+api.uid,String(!chatsInNav));
    if (!chatsInNav) railSize(false);
  }
  useEffect(() => {
    if (detached) return;
    const resize = () => {
      setNarrow(innerWidth <= 760);
      if (!desktop) setMaximized(outerWidth >= screen.availWidth-8 && outerHeight >= screen.availHeight-8);
    };
    const nativeState = e => { if (e.data?.kind === 'window_state') setMaximized(e.data.maximized && e.data.visible); };
    desktop?.addEventListener('message',nativeState);
    nativeAction('window_state'); resize();
    window.addEventListener('resize',resize);
    return () => { window.removeEventListener('resize',resize); desktop?.removeEventListener('message',nativeState); };
  },[]);
  const separateChats = !narrow && !chatsInNav, compactNav = compact && !narrow;
  const [chatAlerts, setChatAlerts] = useState([]);
  const [activity, setActivity] = useState(null);
  useEffect(() => {
    if (!detached) nativeAction('presentation_privacy', { active: sharingPrivate });
    if (sharingPrivate) { setChatAlerts([]); setNotice(''); }
  }, [sharingPrivate]);
  const presence = useRef('Online'),
    settings = useRef(prefs), navigation = useRef(0);
  settings.current = prefs;
  const timer = useRef(),
    mounted = useRef(true),
    restore = useRef(0);
  const tell = (msg) => {
    if (presentationPrivate()) return;
    setNotice(msg?.kind === 'workspace_banner' || typeof msg === 'string' ? msg : humanError(msg));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(''), 6000);
  };
  const navigateOrder = useNavigationOrder(api, tell);
  const [contributions, setContributions] = useState({}),
    [conversationUnread, setConversationUnread] = useState(0),
    [unread, setUnread] = useState(0), [policy, setPolicy] = useState(null), [policyError, setPolicyError] = useState('');
  const inboxBadge = prefsAccount === api?.uid && prefs.showInboxBadge !== false ? unread : 0;
  useEffect(() => api?.watchContributions(setContributions, tell), [api]);
  useEffect(() => {
    setUnread(0);
    if (detached) return;
    return api?.watchUnread(setUnread, tell);
  }, [api]);
  useEffect(() => {
    if (!detached) nativeAction('unread_badge', { count: inboxBadge + conversationUnread });
  }, [inboxBadge, conversationUnread]);
  useEffect(() => { setConversationUnread(0); }, [api]);
  const connect = (next) => {
    restore.current++;
    localStorage.setItem('monexus.live', '1');
    setChannelId(detached ? windowParams.get('channel') || '' : '');
    setSpace({ members: [], boards: [] });
    selectBoard('');
    setView(detached || 'dashboard');
    setOpened(detached && rememberedViews.has(detached) ? [detached] : []);
    setTargets({}); setReference(''); setDashboardChannels(null);
    requestMeeting(null);
    setPrefs(defaultPrefs); setPrefsAccount(null);
    setApi(next);
    authDialog(false);
  };
  const leave = () => {
    if (!detached) nativeAction("invite_receiver", { enabled:false });
    restore.current++;
    if (!detached) localStorage.removeItem('monexus.live');
    setReference(''); setProfileId(''); setChatAlerts([]);
    navigation.current++;
    setCompose(null); setOpened([]); setTargets({}); setDashboardChannels(null); setNotice('');
    setChannelId('');
    setSpace({ members: [], boards: [] });
    setApi(null);
    setPrefs(defaultPrefs);
    selectBoard('');
    setView('dashboard');
  };
  useEffect(() => {
    mounted.current = true;
    localStorage.removeItem('monexus.sample.v1');
    indexedDB.deleteDatabase('monexus-sample-media');
    const token = restore.current;
    if (localStorage.getItem('monexus.live')) {
      import('./cloud.mjs')
        .then((x) => x.authenticate('restore'))
        .then((x) => {
          if (mounted.current && restore.current === token) connect(x);
        })
        .catch((e) => {
          if (mounted.current && restore.current === token) {
            if (!detached) localStorage.removeItem('monexus.live');
            tell(e);
          }
        });
    }
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);
  useEffect(() => {
    if (!api) return;
    let live = true;
    const off = api.watchWorkspace(
      (s) => {
        if (live) setSpace(s);
      },
      (e) => {
        if (live) {
          tell(e);
          if (!detached) api.logout().catch(() => {});
          leave();
        }
      },
      { callWindow: detached === 'meetings' && windowParams.has('room'), boardError: tell },
    );
    const offSettings = api.watchSettings(value => { if (live) { setPrefs(value); setPrefsAccount(api.uid); } }, tell);
    const offAuth = api.watchSession(() => {
      if (live) leave();
    });
    return () => {
      live = false;
      off();
      offSettings();
      offAuth();
    };
  }, [api]);
  const me = space.members.find((m) => m.id === api?.uid),
    boards = navigateOrder.sorted(space.boards, 'Boards', (b) => b.id),
    board = boards.find((b) => b.id === activeBoard) || boards[0];
  useEffect(() => {
    setPolicy(null); setPolicyError('');
    if (!me) return;
    return api.watchDeliveryPolicy(deliveryAudience(me), p => { setPolicy(p); setPolicyError(''); }, e => setPolicyError(e.message));
  }, [api, me?.role]);
  useEffect(() => {
    if (!detached && me && prefsAccount === api.uid) nativeAction('invite_receiver', { enabled:prefs.closedInvites !== false });
  }, [me?.id, prefs.closedInvites, prefsAccount]);
  const profile = space.members.find(person => person.id === profileId);
  useEffect(() => {
    if (detached || !api || activity?.uid !== api.uid || !activity.confirmed || policyError || !policy || prefsAccount !== api.uid) return;
    const key = 'monexus.dmReminders.' + api.uid;
    let active = true, timeout;
    async function check() {
      let history = {};
      try { history = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
      const plan = unreadReminderPlan(activity.rows, history, Date.now());
      const senders = [];
      if (!presentationPrivate() && deliveryFor('direct_message',policy,settings.current,presence.current).banner) {
        for (const row of plan.due) {
          const person = space.members.find(m => m.id === row.peer && m.active);
          if (person && !(await isViewingConversation(api.uid,row.channel))) {
            senders.push(person.name);
            plan.next[row.channel].sent = true;
          }
        }
      }
      if (!active) return;
      localStorage.setItem(key,JSON.stringify(plan.next));
      if (senders.length && !presentationPrivate()) {
        const title = 'Unread direct messages', body = 'You have messages unread from: ' + [...new Set(senders)].join(', ');
        if (desktop) nativeAction('deliver_notification',{title,body,banner:true,sound:false,account:api.uid});
        else tell({kind:'workspace_banner',title,body});
      }
      const wait = Math.min(plan.wait,plan.due.some(r => !plan.next[r.channel].sent) ? 30000 : Infinity);
      if (Number.isFinite(wait)) timeout = setTimeout(check,Math.max(1,Math.min(wait,2147483647)));
    }
    check();
    return () => { active=false; clearTimeout(timeout); };
  },[api,activity,policy,policyError,prefsAccount,space.members,sharingPrivate]);
  function popOut(view, params = {}, name = '') {
    const url = new URL(location.pathname, location.origin);
    url.search = new URLSearchParams({ window: view, ...params }).toString();
    const title = name || nav.find(([key]) => key === view)?.[1];
    if (desktop) nativeAction('open_window', { url: url.href, title });
    else {
      const child = window.open(url.href, '_blank', 'popup,width=960,height=720');
      if (child) child.opener = null;
      else tell('Allow pop-ups for Monexus to open a separate window.');
    }
  }
  useEffect(() => {
    if (detached) document.title = nav.find(([key]) => key === detached)[1] + ' · Monexus';
  }, []);
  useEffect(() => {
    if (!api || !prefs.clickSounds) return;
    let audio;
    function click(event) {
      if (!event.target.closest?.('button:not(:disabled),summary,input[type=checkbox],input[type=radio]')) return;
      try {
        audio ||= new AudioContext();
        if (audio.state === 'suspended') audio.resume().catch(() => {});
        const osc = audio.createOscillator(), gain = audio.createGain();
        osc.frequency.setValueAtTime(660, audio.currentTime);
        osc.frequency.exponentialRampToValueAtTime(330, audio.currentTime + 0.035);
        gain.gain.setValueAtTime(0.04, audio.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.035);
        osc.connect(gain).connect(audio.destination);
        osc.start();
        osc.stop(audio.currentTime + 0.04);
      } catch {}
    }
    document.addEventListener('click', click, true);
    return () => { document.removeEventListener('click', click, true); audio?.close().catch(() => {}); };
  }, [api, prefs.clickSounds]);
  useEffect(() => {
    const meetingTheme = detached === 'meetings' && windowParams.has('room') && prefs.meetingTheme;
    document.documentElement.dataset.theme = meetingTheme && meetingTheme !== 'app' ? meetingTheme : prefs.theme;
    document.documentElement.dataset.palette = prefs.palette || 'forest';
  }, [prefs.theme,prefs.palette,prefs.meetingTheme]);
  useEffect(() => {
    if (!desktop) return;
    const event = (e) => {
      if (typeof e.data === 'string' || e.data?.kind === 'workspace_banner') tell(e.data);
    };
    desktop.addEventListener('message', event);
    return () => desktop.removeEventListener('message', event);
  }, []);
  useEffect(() => {
    presence.current = prefs.presence;
    return api?.presence(
      prefs.presence,
      (v) => {
        presence.current = v;
      },
      tell,
      inMeeting,
    );
  }, [api, prefs.presence, inMeeting]);
  useEffect(
    () => {
      if (detached || !api) return;
      let listening = true;
      const stop = api.watchAlerts(async (e) => {
        if(e.eodDay)window.dispatchEvent(new Event('monexus-eod-update'));
        if (e.channel && e.post) flushSync(() => api.receiveChatNotice(e.channel,e.post));
        if (e.message && e.channel && await isViewingConversation(api.uid, e.channel)) return;
        if (!listening || presentationPrivate() || !['Online', 'Idle'].includes(presence.current)) return;
        const p = settings.current;
        if (desktop) {
          nativeAction('deliver_notification', {
            title: e.title,
            body: e.body,
            banner: !!e.banner && p.banners,
            sound: !!e.sound && p.sound, account: api.uid, signal: e.id,
            messageTone: messageSound(api.uid), messageVolume: messageVolume(api.uid),
            channel:e.message ? e.channel : '', conversation:e.conversation || '',
          });
          return;
        }
        if (e.banner && p.banners) {
          if (e.message && e.channel) setChatAlerts(old => [...old.filter(n => n.id !== e.id),e].slice(-4));
          else tell({kind:'workspace_banner',title:e.title,body:e.body,signal:e.id});
        }
        if (e.sound && p.sound) {
          if (e.message && e.channel) { playMessageSound(messageSound(api.uid), messageVolume(api.uid)); return; }
          try {
            const ctx = new AudioContext(),
              osc = ctx.createOscillator(),
              gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);
            gain.gain.value = 0.06;
            osc.start();
            osc.stop(ctx.currentTime + 0.14);
            osc.onended = () => ctx.close();
          } catch {}
        }
      }, tell);
      return () => { listening = false; stop(); };
    },
    [api],
  );
  function visit(kind,key) {
    if (!api || detached || !key) return;
    api.command('dashboard.visit',{kind,key}).catch(()=>{});
  }
  const go = (v, target) => {
      navigation.current++;
      setView(v);
      setInboxMessage(null);
      if (rememberedViews.has(v)) setOpened(past=>past.includes(v)?past:[...past,v]);
      if (target) setTargets(past=>({...past,[v]:{item:target,sequence:(past[v]?.sequence || 0)+1}}));
      if (v!==view && !['dashboard','boards','channels','settings','admin'].includes(v)) visit('resource',v);
      setRail(false);
      setJump(null);
    },
    choose = (k) => {
      selectBoard(k);
      go('boards'); visit('board',k);
    };
  function openDashboardItem(kind,key) {
    if (kind==='resource') return go(key);
    if (kind==='board') return choose(key);
    if (kind==='contact') { go('channels'); setCompose({peer:key}); return; }
    if (kind==='channel') { go('channels'); setChannelId(key); return; }
    if (key==='message') { go('channels'); setCompose({}); visit('action','message'); }
    else if (key==='call' || key==='schedule') { go('meetings'); requestMeeting({mode:key==='call'?'now':'schedule'}); }
    else return go(key);
  }
  const openNotice = (n) => {
    if (['notes', 'canvas', 'drive', 'docs'].includes(n.resource)) { go(n.resource,n.item); }
    else if (n.eodDay) {go('eod');setEodDate({day:n.eodDay});}
    else if (n.board) {
      go('boards');
      selectBoard(n.board);
      setJump(n.ticket);
    } else if (n.channel) {
      setChannelId(n.channel);
      go('channels');
      setInboxMessage(n.message ? { channel: n.channel, id: n.message } : null);
    }
  };
  const openSignal = async signal => {
    const token = ++navigation.current;
    try {
      const n = await api.command('notification.detail', { id: signal });
      if (token !== navigation.current) return;
      if (n) {
        if (n.board || n.channel || n.resource || n.eodDay) openNotice(n);
        else go('inbox');
      } else tell('This notification is no longer available.');
    } catch (e) { if (token === navigation.current) tell(e); }
  };
  useEffect(() => {
    if (!desktop || !me || detached) return;
    const receive = e => {
      if (e.data?.account !== api.uid) return;
      if (e.data.kind === 'open_meetings') go('meetings');
      if (e.data.kind === 'open_notification') openSignal(e.data.signal);
      if (e.data.kind === 'reply_notification') {
        const {signal,body,requestId} = e.data;
        api.command('notification.detail',{id:signal}).then(n => {
          if (!n?.channel || !n.message) throw Error('This conversation is unavailable.');
          return api.command('channel.post',{channel:n.channel,id:requestId,body});
        }).then(() => nativeAction('reply_result',{signal,account:api.uid,error:''}),
          error => nativeAction('reply_result',{signal,account:api.uid,error:humanError(error)}));
      }
    };
    desktop.addEventListener('message', receive);
    nativeAction('notifications_ready', { account: api.uid });
    return () => { desktop.removeEventListener('message', receive); nativeAction('notifications_ready', { account: '' }); };
  }, [api, me?.id]);
  const title =
    nav.find((n) => n[0] === view)?.[1] ||
    (view === 'directory' || view === 'boards'
      ? 'Boards'
      : view === 'admin'
        ? 'Administration'
        : 'Settings');
  const githubSession = React.useMemo(() => ({}), [api]);
  const resources = navigateOrder.sorted(
    nav.slice(3),
    'Resources',
    (r) => r[0],
  );
  const shared = {
    contributions, policy, policyError, boards, shareReference:setReference,
    openReference:({area,ids}) => {
      if(area==='ticket') {
        if(!boards.some(b=>b.id===ids[0])) return tell('This board is unavailable to your account.');
        choose(ids[0]); setJump(ids[1]);
      } else go(area,ids[0]);
    },
    api,
    me,
    members: space.members,
    prefs,
    onPrefs: setPrefs,
    tell,
    onProfile: person => setProfileId(person.id),
  };
  return !api && detached ? (
    <main className="welcome"><p role="status">{notice || 'Open this window from your signed-in workspace.'}</p></main>
  ) : !api ? (
    <main className="welcome">
      <section>
        <span className="mark">M</span>
        <h1>Monexus Workspace</h1>
        <p>Sign in with your work email to open your team’s workspace.</p>
        <div className="row">
          <Btn kind="primary" icon={LogIn} onClick={() => authDialog(true)}>
            Sign in
          </Btn>
          {desktop && (
            <Btn icon={Download} onClick={() => nativeAction('update')}>
              Update
            </Btn>
          )}
        </div>
        {notice && <p role="status">{notice?.title || notice}</p>}
      </section>
      {showAuth && (
        <SignIn onClose={() => authDialog(false)} connect={connect} />
      )}
    </main>
  ) : !me ? (
    <main className="welcome">
      <p role="status">Opening your workspace…</p>
    </main>
  ) : (
    <div className={'shell' + (detached ? ' detached' : ' workspace-shell')} data-compact={compactNav} data-chats={separateChats} data-agenda={maximized && !narrow}>
      {!detached && <aside className={'sidebar ' + (rail ? 'expanded' : '')}>
        <div className="brand" title="Monexus">
          <span className="mark">M</span>
          <span>Monexus</span>
          {!narrow && <IconButton icon={compactNav ? PanelLeftOpen : PanelLeftClose} label={compactNav ? 'Expand navigation' : 'Collapse navigation'} onClick={() => railSize(!compactNav)}/>}
        </div>
        <div className="nav-group">
          <div className="nav-label">Workspace</div>
          {nav.slice(0, 3).map(([k, n, I]) =>
            k === 'channels' ? (
              separateChats || compactNav ? <button key={k} title="Chats and channels" aria-label="Chats and channels" className={'nav-item '+(view === k ? 'selected' : '')}
                onClick={() => { if (!separateChats) railSize(false); go(k); }}><MessagesSquare/><span>Chats and channels</span></button>
                : <div key={k} ref={setChatSlot}/>
            ) : (
              <button
                className={
                  'nav-item ' +
                  (view === k ? 'selected' : '')
                }
                key={k} title={n} aria-label={n}
                onClick={() => go(k)}
              >
                <I />
                {n}
                {k === 'inbox' && inboxBadge > 0 && (
                  <small className="unread-count">
                    {inboxBadge > 99 ? '99+' : inboxBadge}
                  </small>
                )}
              </button>
            ),
          )}
        </div>
        <div className="nav-group projects">
          <div className="nav-label">
            <button title="Browse project boards" className="board-directory-link" aria-label="Browse project boards" onClick={()=>go('directory')}><PanelsTopLeft size={16}/>Project boards</button>{' '}
            {me && isAdmin(me) && (
              <button
                aria-label="Create board"
                onClick={() => {
                  go('boards');
                  newBoardSet((v) => v + 1);
                }}
              >
                <Plus size={15} />
              </button>
            )}
          </div>
          {boards.map((b) => (
            <button
              key={b.id} title={b.name} aria-label={b.name}
              {...navigateOrder.props(
                'Boards',
                b.id,
                boards.map((b) => b.id),
              )}
              className={
                'nav-item sub ' +
                (view === 'boards' && b.id === board?.id ? 'current' : '')
              }
              onClick={() => choose(b.id)}
            >
              <i className={'dot ' + b.color} />
              {b.name}
            </button>
          ))}
        </div>
        <div className="nav-group">
          <div className="nav-label">Resources</div>
          {resources.map(([k, n, I]) => (
            <button
              className={'nav-item ' + (view === k ? 'selected' : '')}
              key={k} title={n} aria-label={n}
              {...navigateOrder.props(
                'Resources',
                k,
                resources.map((r) => r[0]),
                windowViews.has(k) ? [{ label: 'Open in new window', run: () => popOut(k) }] : [],
              )}
              onClick={() => go(k)}
            >
              <I />
              {n}
            </button>
          ))}
        </div>
        <div className="side-bottom">
          {isAdmin(me) && (
            <button
              className={'nav-item ' + (view === 'admin' ? 'selected' : '')}
              title="Administration" onClick={() => go('admin')}
            >
              <ShieldCheck />
              Administration
            </button>
          )}
          <button
            className={'nav-item ' + (view === 'settings' ? 'selected' : '')}
            title="Settings" onClick={() => go('settings')}
          >
            <Settings2 />
            Settings
          </button>
          <button className="profile" title="My profile" aria-label="My profile" onClick={() => setProfileId(me.id)}>
            <Avatar person={me} />
            <span>
              <b>{me?.name || 'Workspace'}</b>
              <small>{me?.role}</small>
            </span>
            <ChevronRight size={15} />
          </button>
        </div>
      </aside>}
      {!detached && !compactNav && <SidebarSizer/>}
      {!detached && separateChats && <aside className="chat-dock" aria-label="Chats and channels" ref={setChatSlot}/>}
      <QuickActions />
      <main>
        <div className="topbar">
          <div className="crumb">
            {!detached && <span className="mobile-menu">
              <IconButton
                icon={Menu}
                label="Toggle navigation"
                onClick={() => setRail(!rail)}
              />
            </span>}
            <Layers3 size={16} />
            <span>Workspace</span>
            <ChevronRight size={13} />
            <strong>{title}</strong>
          </div>
          {detached && <div className="row"><IconButton icon={RefreshCw} label={'Refresh ' + title}
            onClick={() => window.dispatchEvent(new Event('monexus-refresh-' + view))}/><WindowPin /></div>}
          {!detached && <div className="top-actions">
            {windowViews.has(view) && view !== 'channels' && <Btn icon={ExternalLink}
              onClick={() => popOut(view)}>Open in new window</Btn>}
            {windowViews.has(view) && <IconButton icon={RefreshCw} label={'Refresh ' + title}
              onClick={() => window.dispatchEvent(new Event('monexus-refresh-' + view))}/>}
            {desktop && (
              <Btn icon={Download} onClick={() => nativeAction('update')}>
                Update
              </Btn>
            )}
            <Btn icon={SquarePen} onClick={() => {setCompose({});visit('action','message');}}>New message</Btn>
            <IconButton
              icon={Inbox}
              label="Notification inbox"
              onClick={() => go('inbox')}
            />
          </div>}
        </div>
        {!detached && <Activity mode={view==='dashboard'?'visible':'hidden'}><Suspense fallback={<p className="page">Loading dashboard…</p>}>
          <Dashboard key={api.uid} {...shared} boards={boards} channels={dashboardChannels} resources={nav} open={openDashboardItem}/>
        </Suspense></Activity>}
        {opened.map(place=>{
          const target=targets[place], sharedItem=target?.item;
          return <Activity key={api.uid+':'+place} mode={place===view?'visible':'hidden'}>
          <Suspense key={target?.sequence || 0} fallback={<p className="page">Loading…</p>}>
          {place === 'directory' ? (
            <Directory
              navigateOrder={navigateOrder}
              {...{ boards, me, choose }}
              create={() => {
                go('boards');
                newBoardSet((v) => v + 1);
              }}
            />
          ) : place === 'boards' ? (
            <Board
              key={api.uid + ':' + (board?.id || '')}
              {...shared}
              board={board}
              choose={choose}
              newBoard={newBoard}
              consumeNew={() => newBoardSet(0)}
              jump={jump}
              clearJump={() => setJump(null)}
            />
          ) : place === 'settings' ? (
            <Preferences
              {...shared}
              signOut={async () => {
                await api.logout();
                leave();
              }}
            />
          ) : place === 'admin' && isAdmin(me) ? (
            <Admin {...shared} navigate={go} />
          ) : place === 'inbox' ? (
            <InboxPage {...shared} open={openNotice} showRelease={showRelease} />
          ) : place === 'plugins' ? (
            <Plugins showDetails={showBuddy}/>
          ) : place === 'figma' ? (
            <FigmaResource {...shared} />
          ) : place === 'canvas' ? (
            <Canvas key={sharedItem} {...shared} initialId={sharedItem} />
          ) : place === 'github' ? (
            <GitHubResource key={api.uid} api={api} me={me} session={githubSession}/>
          ) : place === 'notes' ? (
            <Notes {...shared} key={sharedItem} initialNote={sharedItem || (detached && windowParams.get('note'))}
              singleNote={detached === 'notes' && !!windowParams.get('note')}
              initialScope={sharedItem ? 'shared' : detached && windowParams.get('scope')} popOut={detached ? null : popOut} />
          ) : place === 'vault' ? (
            <Vault {...shared} sharedId={sharedItem} />
          ) : ['docs', 'drive', 'links'].includes(place) ? (
            <Resources key={place + (sharedItem || '')} {...shared} area={place} sharedId={sharedItem} />
          ) : null}
        </Suspense></Activity>;})}
        <Suspense fallback={null}>
          {(!detached || ['meetings', 'channels'].includes(detached)) && <Meetings
            key={api.uid}
            {...shared}
            prefs={prefs}
            agendaSlot={agendaSlot} openCalendar={() => go('calendar')}
            hub={view === 'meetings'}
            onAttendance={setInMeeting} onPlan={mode=>visit('action',mode==='now'?'call':'schedule')}
            visible={view === 'calendar' || view === 'meetings'}
            request={meetingRequest}
            reminders={!detached && prefsAccount === api.uid}
            callRoom={detached === 'meetings' ? windowParams.get('room') || '' : ''}
          />}
        </Suspense>
        <Suspense fallback={null}>
          {view === 'teamForm' && <TeamForm key={api.uid + me.role} {...shared} />}
          {!detached && <Eod
            key={api.uid}
            {...shared}
            visible={view === 'eod'}
            openBoards={() => go('directory')} requested={eodDate}
          />}
        </Suspense>
        <Suspense fallback={null}>
          {(!detached || detached === 'channels') && <Channels
            key={api.uid}
            {...shared}
            rail={chatSlot} moveChats={narrow ? null : moveChats} separateChats={separateChats}
            onDirectory={setDashboardChannels} onVisit={visit}
            onUnread={setConversationUnread}
            onActivity={detached ? undefined : setActivity}
            showing={view === 'channels'}
            meeting={(ch, mode) => requestMeeting({ ch, mode })}
            selected={channelId}
            compose={compose} closeCompose={() => setCompose(null)} inboxMessage={inboxMessage}
            initialPeer={detached ? windowParams.get('peer') : ''}
            popOut={detached ? null : popOut}
            onSelect={(id) => {
              setChannelId(id);
              go('channels');
            }}
          />}
        </Suspense>
      </main>
      {!detached && maximized && !narrow && <aside className="agenda-dock" aria-label="Upcoming scheduled meetings" ref={setAgendaSlot}/>}
      {reference && <ShareReference {...shared} link={reference} close={()=>setReference('')}/>}
      {profile && <Modal title="Member profile" onClose={() => setProfileId('')}>
        <div className="form-body member-profile">
          <Avatar person={profile} />
          <div><h3>{profile.name}</h3><p>{profile.email}</p>
            <span className="chip neutral">{profile.role}</span></div>
        </div>
        {profile.id !== me.id && profile.active && <footer><Btn kind="primary" icon={SquarePen} onClick={() => {
          setProfileId('');
          if (detached && detached !== 'channels') popOut('channels', { peer: profile.id }, profile.name);
          else setCompose({ peer: profile.id });
        }}>Message {profile.name}</Btn></footer>}
      </Modal>}
      {showAuth && (
        <SignIn onClose={() => authDialog(false)} connect={connect} />
      )}
      {!sharingPrivate && !!chatAlerts.length && <aside className="chat-alerts" aria-label="Message notifications">
        {chatAlerts.map(n => <ChatAlert key={n.id} notice={n} person={space.members.find(p => p.id === n.sender)}
          close={() => setChatAlerts(old => old.filter(x => x.id !== n.id))}
          open={() => openSignal(n.id)} reply={(body,id) => api.command('channel.post',{channel:n.channel,body,id})}/>)}
      </aside>}
      {!sharingPrivate && notice && (
        <div
          className="toast"
          role="status"
          style={{
            borderLeftColor:
              prefs.preset === 'custom'
                ? prefs.color
                : prefs.preset === 'indigo'
                  ? '#7161ae'
                  : '#3b916f',
          }}
        >
          {notice.kind === 'workspace_banner' ? (
            <div className="notice-message">
              <strong>{notice.title}</strong>
              <p>{notice.body}</p>
              {notice.signal && <button className="text-btn" onClick={() => { setNotice(''); openSignal(notice.signal); }}>Open</button>}
            </div>
          ) : (
            notice
          )}
          <button
            onClick={() => setNotice('')}
            aria-label="Dismiss notification"
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
function Workspace() {
  const [release, show] = useState(false);
  const [installing,setInstalling]=useState(false);
  const [available, setAvailable] = useState(''), [dismissed, dismiss] = useState('');
  const [buddy, setBuddy] = useState(false);
  const sharingPrivate = usePresentationPrivacy();
  useEffect(() => {
    if (detached) return;
    const key = 'monexus.release.seen';
    function check(upgraded) {
      const previous = localStorage.getItem(key);
      if (previous !== releaseVersion && (previous || upgraded)) show(true);
      localStorage.setItem(key, releaseVersion);
    }
    if (!desktop) { check(false); return; }
    const checkUpdate = () => nativeAction('check_update');
    const receive = e => {
      if (e.data?.kind === 'release_status') check(e.data.upgraded);
      if (e.data?.kind === 'update_finished') setInstalling(false);
      if (e.data?.kind === 'available_update') setAvailable(e.data.version);
      if (e.data?.kind === 'workspace_reopened') { dismiss(''); checkUpdate(); }
      if (e.data?.kind === 'open_plugin_details') setBuddy(true);
    };
    desktop.addEventListener('message', receive);
    nativeAction('release_status');
    nativeAction('workspace_ready');
    checkUpdate();
    const timer = setInterval(checkUpdate, 60000);
    window.addEventListener('focus', checkUpdate);
    return () => { clearInterval(timer); window.removeEventListener('focus', checkUpdate); desktop.removeEventListener('message', receive); };
  }, []);
  const prompt = (installing || available && available !== dismissed) && !sharingPrivate;
  return <><App showRelease={() => show(true)} showBuddy={() => setBuddy(true)}/>
    {buddy && <Suspense fallback={null}><BuddyDetails close={() => setBuddy(false)}/></Suspense>}
    {prompt && <Modal title={installing ? "Updating Monexus" : "A Monexus update is ready"} onClose={() => !installing && dismiss(available)}>
      <div className="form-body">{installing ? <div className="stack" role="status"><progress aria-label="Update in progress"/><p>Downloading and verifying the update. Monexus will restart when it’s ready.</p></div> : <p>Version {available} is ready to install. Save your work before Monexus restarts.</p>}</div>
      <footer><Btn disabled={installing} onClick={() => dismiss(available)}>Later</Btn><Btn kind="primary" icon={Download}
        disabled={installing} onClick={() => { setInstalling(true); nativeAction('update',{version:available}); }}>Install update</Btn></footer>
    </Modal>}
    {release && !prompt && !sharingPrivate && <Modal className="release-dialog" title="What’s new in Monexus" subtitle={'Installed version '+releaseVersion} onClose={() => show(false)}>
    <div className="form-body release-notes">
      {releaseSections.map(section => <section key={section.title}><h3>{section.title}</h3><ul>
        {section.items.map(item => <li key={item}>{item}</li>)}</ul></section>)}</div>
    <footer><small>Find these notes in Inbox → Updates.</small><Btn kind="primary" onClick={() => show(false)}>Got it</Btn></footer>
  </Modal>}</>;
}
function InviteReceiver() {
  const [api, connect] = useState(null), [members, setMembers] = useState([]),
    [prefs, setPrefs] = useState(null), [policy, setPolicy] = useState(null);
  const done = () => nativeAction('receiver_done');
  useEffect(() => {
    let live = true, retry;
    async function restore() {
      if (!localStorage.getItem('monexus.live')) { done(); return; }
      try {
        const { authenticate } = await import('./cloud.mjs');
        const session = await authenticate('restore');
        if (live) connect(session);
      } catch (e) {
        if (!live) return;
        if (/sign in to continue|approve|verify your email/i.test(e.message) || e.code === 'auth/user-disabled') done();
        else retry = setTimeout(restore, 30000);
      }
    }
    restore();
    return () => { live = false; clearTimeout(retry); };
  }, []);
  const me = members.find(member => member.id === api?.uid);
  useEffect(() => {
    if (!api) return;
    const fail = e => { if (/permission-denied|unauthenticated/.test(e.code)) done(); };
    const stops = [api.watchSession(done), api.watchInvitationMembers(setMembers, fail),
      api.watchSettings(value => { setPrefs(value); if (value.closedInvites === false) done(); }, fail)];
    return () => stops.forEach(stop => stop());
  }, [api]);
  useEffect(() => {
    if (!me) return;
    if (!me.active) { done(); return; }
    return api.watchDeliveryPolicy(deliveryAudience(me), setPolicy, () => setPolicy(null));
  }, [me?.id, me?.active, me?.role]);
  return me && prefs && policy && <Suspense fallback={null}><Meetings {...{api,me,members,prefs,policy}} receiver tell={() => {}} /></Suspense>;
}
function SetupCheck() {
  useEffect(() => { window.chrome?.webview?.postMessage('monexus-setup-ready'); }, []);
  return <main>Monexus Workspace</main>;
}
createRoot(document.getElementById('root')).render(
  windowParams.get('setup-check') === '1' ? <SetupCheck /> : desktop && windowParams.get('receiver') === 'meetings' ? <InviteReceiver/> : <Workspace />,
);
