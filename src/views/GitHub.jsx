import React, { useEffect, useState } from 'react';
import {
  GitBranch,
  GitCommitHorizontal,
  ExternalLink,
  RefreshCw,
  LockKeyhole,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { Btn, ErrorText, Label, Modal, openLink, useJob } from '../ui.jsx';
import { isAdmin } from '../../functions/core/model.mjs';
import { githubReader, repositoryName } from '../github.mjs';

function Connect({ connect, close }) {
  const [key, setKey] = useState('');
  const job = useJob();
  const [controller] = useState(() => new AbortController());
  useEffect(() => () => controller.abort(), [controller]);
  return (
    <Modal title="Connect GitHub" onClose={close}>
      <div className="form-body stack">
        <p>
          Create a fine-grained personal access token for the repositories you want to browse. Give
          it read-only access to Contents and Metadata.
        </p>
        <Btn
          icon={ExternalLink}
          onClick={() => openLink('https://github.com/settings/personal-access-tokens/new')}
        >
          Create token on GitHub
        </Btn>
        <Label name="Personal access token">
          <input
            autoComplete="off"
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
        </Label>
        <small>
          Sent only to GitHub. Kept in memory until you disconnect, sign out or close this window.
        </small>
        <ErrorText error={job.error} />
      </div>
      <footer>
        <Btn onClick={close}>Cancel</Btn>
        <Btn
          kind="primary"
          disabled={!key.trim() || job.busy}
          onClick={() =>
            job.run(async () => {
              const token = key.trim();
              const list = await githubReader(token, controller.signal).repos(1);
              if (!controller.signal.aborted) connect(token, list);
            })
          }
        >
          Connect
        </Btn>
      </footer>
    </Modal>
  );
}

const pageSize = 8;
function Branches({ repo, token }) {
  const [base, compare] = useState(repo.branches[0]?.name),
    [search, find] = useState(''),
    [page, go] = useState(0);
  const [details, update] = useState({});
  const baseline = repo.branches.find((b) => b.name === base)?.commit.sha;
  const matches = repo.branches.filter((b) =>
    b.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const visible = matches.slice(page * pageSize, (page + 1) * pageSize);
  const tips = JSON.stringify([...new Set(visible.map((b) => b.commit.sha))]);
  useEffect(() => {
    const controller = new AbortController(),
      { signal } = controller;
    const client = githubReader(token, signal);
    const queue = JSON.parse(tips).filter((sha) => !details[baseline + sha]);
    async function load() {
      while (queue.length && !signal.aborted) {
        const sha = queue.shift(),
          result = await client.details(repo.name, baseline, sha);
        if (!signal.aborted) update((old) => ({ ...old, [baseline + sha]: result }));
      }
    }
    load();
    load();
    return () => controller.abort();
  }, [repo, token, baseline, tips]);
  const url = 'https://github.com/' + repo.name;
  return (
    <section className="git-repo">
      <header className="git-tools">
        <div className="grow">
          <div className="eyebrow">
            {repo.private ? 'Private' : 'Public'} · {repo.branches.length}{' '}
            {repo.branches.length === 1 ? 'branch' : 'branches'}
          </div>
          <h2>{repo.name}</h2>
        </div>
        <Btn icon={ExternalLink} onClick={() => openLink(url)}>
          Open on GitHub
        </Btn>
      </header>
      {!repo.branches.length ? (
        <p>This repository has no branches yet.</p>
      ) : (
        <>
          <div className="git-tools">
            <Label name="Compare against">
              <select value={base} onChange={(e) => compare(e.target.value)}>
                {repo.branches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                    {b.name === repo.main ? ' · default' : ''}
                  </option>
                ))}
              </select>
            </Label>
            <Label name="Find a branch">
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  find(e.target.value);
                  go(0);
                }}
                placeholder="Branch name"
              />
            </Label>
          </div>
          <div className="git-table">
            <table>
              <thead>
                <tr>
                  <th>Branch</th>
                  <th>Compared with {base}</th>
                  <th>Latest commit</th>
                </tr>
              </thead>
              <tbody>
                {visible.map(({ name, commit: { sha }, protected: locked }) => {
                  const info = details[baseline + sha];
                  return (
                    <tr key={name}>
                      <td>
                        <button
                          className="git-link"
                          onClick={() =>
                            openLink(
                              url + '/tree/' + name.split('/').map(encodeURIComponent).join('/'),
                            )
                          }
                        >
                          <GitBranch size={15} />
                          {name}
                        </button>
                        <small>
                          {[name === repo.main && 'Default', locked && 'Protected']
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </td>
                      <td>
                        {name === base ? (
                          'Base branch'
                        ) : !info ? (
                          'Comparing…'
                        ) : info.ahead == null ? (
                          'Unavailable'
                        ) : !info.ahead && !info.behind ? (
                          'Up to date'
                        ) : (
                          <div className="git-delta">
                            <span>
                              <ArrowUp size={14} />
                              {info.ahead} ahead
                            </span>
                            <span>
                              <ArrowDown size={14} />
                              {info.behind} behind
                            </span>
                          </div>
                        )}
                      </td>
                      <td>
                        <button
                          className="git-link"
                          onClick={() => openLink(url + '/commit/' + sha)}
                        >
                          <GitCommitHorizontal size={16} />
                          <code>{sha.slice(0, 7)}</code>
                          {info?.title || (info ? 'View commit' : 'Loading…')}
                        </button>
                        <small>
                          {info?.author}
                          {info?.date && ' · ' + new Date(info.date).toLocaleString()}
                        </small>
                        {info?.error && <small>{info.error}</small>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!matches.length && <p>No branches match your search.</p>}
          {matches.length > pageSize && (
            <div className="git-tools">
              <Btn disabled={!page} onClick={() => go(page - 1)}>
                Previous
              </Btn>
              <span>
                Page {page + 1} of {Math.ceil(matches.length / pageSize)}
              </span>
              <Btn disabled={(page + 1) * pageSize >= matches.length} onClick={() => go(page + 1)}>
                Next
              </Btn>
            </div>
          )}
        </>
      )}
    </section>
  );
}
export default function GitHub({ me, api, session }) {
  const [modal, show] = useState(false),
    [names, setNames] = useState(session.names || []),
    [workspace, setWorkspace] = useState([]);
  const [input, type] = useState(''),
    [name, select] = useState(session.name || ''),
    [refresh, reload] = useState(0);
  const [repo, setRepo] = useState(null),
    [error, fail] = useState(''),
    [token, auth] = useState(session.token || '');
  const job = useJob();
  useEffect(() => {
    if (isAdmin(me))
      api
        .command('repositories.get')
        .then((rows) => setWorkspace(rows.map((r) => repositoryName(r.name)).filter(Boolean)))
        .catch(() => {});
  }, [api, me.role]);
  useEffect(() => {
    setRepo(null);
    fail('');
    if (!name) return;
    const controller = new AbortController();
    githubReader(token, controller.signal)
      .repository(name)
      .then((result) => {
        if (!controller.signal.aborted) setRepo(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [name, token, refresh]);
  function choose(value) {
    session.name = value;
    select(value);
    type('');
    reload((x) => x + 1);
  }
  function connect(value, list) {
    session.token = value;
    session.page = 1;
    session.more = list.length === 100;
    session.names = list.map((r) => r.full_name);
    auth(value);
    setNames(session.names);
    choose('');
    show(false);
  }
  const options = [
    ...new Set([...names, ...workspace, ...(name ? [name] : []), 'RafaelAlvizo/MonexusDesktop']),
  ];
  return (
    <div className="page git-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Resources · Read only</div>
          <h1>GitHub</h1>
        </div>
        <Btn icon={LockKeyhole} onClick={() => (token ? connect('', []) : show(true))}>
          {token ? 'Disconnect GitHub' : 'Connect GitHub'}
        </Btn>
      </div>
      <form
        className="git-tools"
        onSubmit={(e) => {
          e.preventDefault();
          if (repositoryName(input)) choose(repositoryName(input));
        }}
      >
        <Label name="Repository">
          <select value={name} onChange={(e) => choose(e.target.value)}>
            <option value="">Select a repository</option>
            {options.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </Label>
        {session.more && (
          <Btn
            disabled={job.busy}
            onClick={() =>
              job.run(async () => {
                const page = session.page + 1;
                const rows = await githubReader(token, new AbortController().signal).repos(page);
                if (token !== session.token) return;
                session.page = page;
                session.more = rows.length === 100;
                session.names = [...names, ...rows.map((r) => r.full_name)];
                setNames(session.names);
              })
            }
          >
            Load more
          </Btn>
        )}
        <Label name="Or enter a repository">
          <input
            placeholder="owner/repo or GitHub URL"
            value={input}
            onChange={(e) => type(e.target.value)}
          />
        </Label>
        <button className="btn primary" disabled={!repositoryName(input)}>
          Browse
        </button>
        {name && (
          <Btn icon={RefreshCw} onClick={() => reload((x) => x + 1)}>
            Refresh
          </Btn>
        )}
      </form>
      <ErrorText error={job.error || error} />
      {repo ? (
        <Branches key={name + refresh} {...{ repo, token }} />
      ) : (
        !error &&
        (name ? (
          <p role="status">Loading branches…</p>
        ) : (
          <section className="git-empty">
            <GitBranch size={32} />
            <h2>Explore branches</h2>
            <p>
              Choose a repository to see its latest commits and compare branches.
              {!token && ' Connect GitHub to browse your private repositories.'}
            </p>
          </section>
        ))
      )}
      {modal && <Connect connect={connect} close={() => show(false)} />}
    </div>
  );
}
