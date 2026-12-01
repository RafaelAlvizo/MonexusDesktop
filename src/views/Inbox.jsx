import React, { useEffect, useState } from 'react';
import { Github, PanelsTopLeft, MailOpen, Sparkles, Inbox as Tray, ChevronRight } from 'lucide-react';
import { Empty, Tabs, More, ErrorText, usePages } from '../ui.jsx';
import { eventNames, inboxSection } from '../../functions/core/model.mjs';
import { releaseVersion } from '../releaseNotes.mjs';

const icons = { GitHub: Github, Boards: PanelsTopLeft, Sharing: MailOpen, Updates: Sparkles };

export default function Inbox({ api, open, showRelease }) {
  const [section, choose] = useState('General'), [error, setError] = useState('');
  const page = usePages(api, 'inbox.list', { section });
  useEffect(() => {
    let active = true, last, reading = false, pending = false;
    async function markRead() {
      pending = true;
      if (reading) return;
      reading = true;
      try {
        while (active && pending) {
          pending = false;
          await api.command('inbox.readAll');
        }
        if (active) setError('');
      } catch (e) { if (active) setError(e.message); }
      finally { reading = false; }
    }
    markRead();
    const stop = api.watchInbox(rows => {
      const signature = rows.map(n => n.id).join(',');
      if (last === undefined || signature !== last) {
        if (last !== undefined) page.refresh();
        if (rows.some(n => !n.read)) markRead();
      }
      last = signature;
    }, e => setError(e.message));
    window.addEventListener('focus', markRead);
    return () => { active = false; stop(); window.removeEventListener('focus', markRead); };
  }, [api]);
  const rows = page.items.filter(n => inboxSection(n) && (section === 'General' || inboxSection(n) === section));
  const release = section === 'General' || section === 'Updates';
  return <div className="page inbox-page">
    <div className="page-head"><div><div className="eyebrow">Workspace</div><h1>Inbox</h1></div></div>
    <Tabs values={['General', 'GitHub', 'Boards', 'Sharing', 'Meetings', 'Updates']} value={section} onChange={choose}/>
    <section className="panel notice-list" aria-label={section + ' notifications'}>
      {release && <button className="activity-row release-link" onClick={showRelease}>
        <span className="activity-icon"><Sparkles size={19}/></span>
        <span className="grow"><small>Developer update</small><strong>What’s new in Monexus {releaseVersion}</strong></span><ChevronRight size={17}/>
      </button>}
      {rows.map(n => {
        const category = inboxSection(n), Icon = icons[category] || Tray;
        const actionable = !!(n.board || n.resource || category === 'Updates');
        const Row = actionable ? 'button' : 'article';
        return <Row key={n.id} className="activity-row" onClick={actionable ? () => category === 'Updates' ? showRelease() : open(n) : undefined}>
          <span className="activity-icon"><Icon size={18}/></span>
          <span className="grow"><small>{eventNames[n.type] || category} · {new Date(n.at).toLocaleString()}</small>
            <strong>{n.title}</strong><span>{n.body}</span></span>{actionable && <ChevronRight size={17}/>}
        </Row>;
      })}
      {!release && !rows.length && !page.loading && !page.next && <Empty>No {section.toLowerCase()} notifications yet.</Empty>}
      <More page={page}/><ErrorText error={error}/>
    </section>
  </div>;
}
