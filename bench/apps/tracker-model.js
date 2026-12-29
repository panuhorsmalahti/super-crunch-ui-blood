// Data and logic of the issue tracker, shared by the React and Solid versions.
// examples/tracker/model.blood is the same thing in Blood: every version works
// on the same issues, with the same algorithms, and renders the same page.

export const STATUSES = ['Backlog', 'Todo', 'In progress', 'In review', 'Done'];
export const PRIORITIES = ['Urgent', 'High', 'Medium', 'Low'];
export const LABELS = ['bug', 'feature', 'ui', 'api', 'docs', 'perf', 'infra', 'security', 'mobile', 'billing'];
export const POINTS = [1, 2, 3, 5, 8, 13];
// In alphabetical order, so that sorting by assignee is sorting by index.
export const PEOPLE = [
  'Aino Korhonen', 'Alex Chen', 'Amara Okafor', 'Ben Carter', 'Chloe Martin', 'Daniel Kim', 'Elena Petrova', 'Farid Rahimi',
  'Grace Liu', 'Hugo Lindqvist', 'Ines Costa', 'Jonas Weber', 'Kaisa Virtanen', 'Liam Murphy', 'Maya Patel', 'Noah Silva',
  'Olga Novak', 'Pedro Alves', 'Quinn Taylor', 'Rosa Jimenez', 'Sami Laine', 'Tara Singh', 'Uma Reddy', 'Viktor Hansen',
];
export const INITIALS = PEOPLE.map((name) => name.split(' ').map((word) => word[0]).join(''));
export const COLUMNS = [
  ['id', 'ID'], ['title', 'Title'], ['status', 'Status'], ['priority', 'Priority'], ['assignee', 'Assignee'], ['points', 'Points'], ['updated', 'Updated'],
];
/** Rows on a page of the list. */
export const PAGE = 100;
/** Cards shown per column of the board. */
export const CARDS = 25;
/** Changes per tick of simulated updates from a server. */
export const TICK = 200;
/** Time is counted in minutes. */
export const NOW = 30_000_000;
export const DEFAULT_SORT = { column: 'updated', desc: true };

const VERBS = ['Fix', 'Add', 'Remove', 'Refactor', 'Investigate', 'Improve', 'Update', 'Document', 'Redesign', 'Speed up', 'Migrate', 'Test'];
const THINGS = [
  'login redirect', 'password reset', 'search results', 'invoice export', 'dark mode', 'push notifications', 'file upload',
  'rate limiter', 'audit log', 'onboarding flow', 'billing page', 'user avatar', 'session timeout', 'webhook retries',
  'date picker', 'access tokens', 'error messages', 'cache invalidation', 'email templates', 'payment form',
];
const CONTEXTS = [
  'on mobile', 'in Safari', 'for admins', 'after signup', 'in the API', 'on slow networks', 'for large teams', 'in the dashboard',
  'during checkout', 'for guests', 'in settings', 'on the homepage',
];
const STATUS_WEIGHTS = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 4];
const PRIORITY_WEIGHTS = [0, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3];
const LABEL_COUNTS = [0, 0, 1, 1, 1, 2, 2, 3];
const OPENERS = ['Reported by a customer', 'Found during testing', 'Came up in the retro', 'Flagged by monitoring', 'Requested by sales', 'Spotted in code review'];
const DETAILS = [
  'it happens about once a day', 'it blocks the next release', 'there is a workaround for now', 'the logs show nothing unusual',
  'it only affects new accounts', 'the fix looks small', 'it needs a design decision first', 'support has three tickets about it',
];
const COMMENTS = [
  'I can reproduce this.', 'Looking into it now.', 'This is related to the last deploy.', 'Can we get a second opinion?',
  'A fix is on the way.', 'Moved to the next sprint.', 'Works for me on the latest build.', 'Added more details above.',
  'Needs a test before merging.', 'Thanks, that helps.',
];

/** The generator of the other benchmarks: `next()` gives 24 random bits. */
function random(seed) {
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed >>> 8;
  };
  next.seed = () => seed;
  return next;
}

/** Issue `id` is at index `id - 1`, always. */
export function generate(count) {
  const next = random(1);
  const issues = new Array(count);
  for (let i = 0; i < count; i++) {
    const verb = VERBS[next() % VERBS.length];
    const thing = THINGS[next() % THINGS.length];
    const title = `${verb} ${thing} ${CONTEXTS[next() % CONTEXTS.length]}`;
    const status = STATUS_WEIGHTS[next() % STATUS_WEIGHTS.length];
    const priority = PRIORITY_WEIGHTS[next() % PRIORITY_WEIGHTS.length];
    const assignee = next() % PEOPLE.length;
    let labels = 0;
    for (let k = LABEL_COUNTS[next() % LABEL_COUNTS.length]; k > 0; k--) labels |= 1 << (next() % LABELS.length);
    const points = POINTS[next() % POINTS.length];
    const updated = NOW - 1 - (next() % 129600);
    const comments = next() % 7;
    issues[i] = { id: i + 1, title, titleLc: title.toLowerCase(), status, priority, assignee, labels, points, updated, comments };
  }
  return issues;
}

/** How many issues to work with: `?n=50000` in the address, or 20,000. */
export const issueCount = () => Number(new URLSearchParams(location.search).get('n')) || 20000;

const KEYS = {
  id: (i) => i.id,
  title: (i) => i.title,
  status: (i) => i.status,
  priority: (i) => i.priority,
  assignee: (i) => i.assignee,
  points: (i) => i.points,
  updated: (i) => i.updated,
};

/** All issues in display order. Equal ones are ordered by id. */
export function sortIssues(issues, { column, desc }) {
  const key = KEYS[column];
  const sign = desc ? -1 : 1;
  return issues.slice().sort((a, b) => {
    const x = key(a), y = key(b);
    return x < y ? -sign : x > y ? sign : a.id - b.id;
  });
}

export const searchTerms = (query) => query.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * The issues that pass the filters, in order, with the sum of their points.
 * `facets` counts per status what the other filters let through, so that the
 * sidebar can show what each status would add.
 */
export function match(sorted, terms, statusMask, priority, assignee) {
  const facets = [0, 0, 0, 0, 0];
  const matched = [];
  let points = 0;
  outer: for (const issue of sorted) {
    if (priority >= 0 && issue.priority !== priority) continue;
    if (assignee >= 0 && issue.assignee !== assignee) continue;
    for (const term of terms) if (!issue.titleLc.includes(term)) continue outer;
    facets[issue.status]++;
    if (statusMask === 0 || statusMask & (1 << issue.status)) {
      matched.push(issue);
      points += issue.points;
    }
  }
  return { matched, facets, points };
}

/** The first cards of each column of the board, and how many it has in all. */
export function boardColumns(matched) {
  const columns = STATUSES.map(() => ({ cards: [], count: 0 }));
  for (const issue of matched) {
    const column = columns[issue.status];
    if (column.count++ < CARDS) column.cards.push(issue);
  }
  return columns;
}

/** A batch of changes as a server would push them. Returns new issues and seed. */
export function tick(issues, seed, now) {
  const next = random(seed);
  const out = issues.slice();
  for (let k = 0; k < TICK; k++) {
    const at = next() % out.length;
    const issue = { ...out[at], updated: now };
    switch (next() % 4) {
      case 0: issue.status = (issue.status + 1) % STATUSES.length; break;
      case 1: issue.priority = next() % PRIORITIES.length; break;
      case 2: issue.assignee = next() % PEOPLE.length; break;
      default: issue.comments = Math.min(issue.comments + 1, 8);
    }
    out[at] = issue;
  }
  return { issues: out, seed: next.seed() };
}

/** Change one issue; `patch` holds the new fields. */
export function edit(issues, id, patch) {
  const out = issues.slice();
  const issue = { ...out[id - 1], ...patch };
  if (patch.title !== undefined) issue.titleLc = patch.title.toLowerCase();
  out[id - 1] = issue;
  return out;
}

/** Set every given issue to Done. */
export function closeAll(issues, matched, now) {
  const out = issues.slice();
  const done = STATUSES.length - 1;
  for (const issue of matched) {
    if (issue.status !== done) out[issue.id - 1] = { ...issue, status: done, updated: now };
  }
  return out;
}

/** 1234567 as "1,234,567". */
export function fmt(n) {
  let s = String(n);
  for (let i = s.length - 3; i > 0; i -= 3) s = `${s.slice(0, i)},${s.slice(i)}`;
  return s;
}

export function ago(now, then) {
  const minutes = now - then;
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}

export const labelsOf = (mask) => LABELS.map((name, index) => ({ name, index })).filter((l) => mask & (1 << l.index));

export const description = (issue) =>
  `${OPENERS[issue.id % OPENERS.length]}: ${DETAILS[(issue.id * 7) % DETAILS.length]}, and ${DETAILS[(issue.id * 3 + 1) % DETAILS.length]}.`;

export function activity(issue) {
  const out = [];
  for (let k = 0; k < issue.comments; k++) {
    out.push({
      key: k,
      author: (issue.id * 7 + k * 13) % PEOPLE.length,
      at: NOW - 1 - ((issue.id * 97 + k * 389) % 129600),
      text: COMMENTS[(issue.id + k * 3) % COMMENTS.length],
    });
  }
  return out;
}
