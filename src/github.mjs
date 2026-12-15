export function repositoryName(input) {
  const name = input
    .trim()
    .replace(/^https:\/\/github\.com\//i, '')
    .replace(/\/$/, '')
    .replace(/\.git$/i, '');
  return /^[a-z0-9-]+\/[a-z0-9._-]+$/i.test(name) && !/\/\.{1,2}$/.test(name) ? name : '';
}

export function githubReader(token, signal) {
  async function get(path) {
    const response = await fetch('https://api.github.com/' + path, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        ...(token && { Authorization: 'Bearer ' + token }),
      },
    });
    if (response.status === 401)
      throw Error('GitHub rejected this token. Check its expiration and access.');
    if (
      response.status === 429 ||
      (response.headers.get('x-ratelimit-remaining') === '0' && !response.ok)
    )
      throw Error('GitHub request limit reached. Try again later or connect a token.');
    if ([403, 404].includes(response.status))
      throw Error('Repository unavailable. Check the name and your GitHub access.');
    if (response.status === 409) return null;
    if (!response.ok) throw Error('GitHub returned ' + response.status + '. Refresh to try again.');
    return response.json();
  }
  return {
    repos: (page) => get('user/repos?sort=pushed&per_page=100&page=' + page),
    async repository(name) {
      const repo = await get('repos/' + name);
      const branches = [];
      for (let page = 1; ; page++) {
        const rows = await get('repos/' + name + '/branches?per_page=100&page=' + page);
        if (!rows) break;
        branches.push(...rows);
        if (rows.length < 100) break;
      }
      branches.sort(
        (a, b) =>
          Number(b.name === repo.default_branch) - Number(a.name === repo.default_branch) ||
          a.name.localeCompare(b.name),
      );
      return { name: repo.full_name, main: repo.default_branch, branches, private: repo.private };
    },
    async details(name, base, head) {
      // Compare immutable tips so a push during loading cannot change the baseline.
      const prefix = 'repos/' + name + '/';
      const [commit, comparison] = await Promise.allSettled([
        get(prefix + 'commits/' + head),
        head === base
          ? { ahead_by: 0, behind_by: 0 }
          : get(prefix + 'compare/' + base + '...' + head + '?per_page=1'),
      ]);
      const details = commit.value?.commit;
      return {
        title: details?.message?.split('\n')[0],
        author: details?.author?.name,
        date: details?.committer?.date,
        ahead: comparison.value?.ahead_by,
        behind: comparison.value?.behind_by,
        error: commit.reason?.message || comparison.reason?.message,
      };
    },
  };
}
