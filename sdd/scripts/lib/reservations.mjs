export const MAX_ID = 9999;
export const CLOSED_SPEC_STATUSES = new Set(['completed', 'cancelled']);
export const POLICIES = ['warn', 'error'];

export const KINDS = {
  ep: { prefix: 'EP', list: 'endpoints', file: 'api.json', label: 'endpoint' },
  comp: { prefix: 'COMP', list: 'components', file: 'components.json', label: 'component' },
};

const APP_ROOT_RE = /^(apps|libs|tools)\//;
const REGISTRY_META_RE = /^[_$]/;

export const appName = (key) => String(key ?? '').replace(APP_ROOT_RE, '');

export const sameApp = (a, b) => appName(a) === appName(b);

export const formatId = (kind, number) => `${KINDS[kind].prefix}-${String(number).padStart(3, '0')}`;

export function numberOfId(kind, id) {
  const match = new RegExp(`^${KINDS[kind].prefix}-(\\d{3,4})$`).exec(String(id));
  return match ? Number(match[1]) : null;
}

export function registryItems(doc, kind) {
  const { list } = KINDS[kind];
  return Object.entries(doc ?? {})
    .filter(([key, value]) => !REGISTRY_META_RE.test(key) && value && typeof value === 'object')
    .flatMap(([app, value]) =>
      (Array.isArray(value[list]) ? value[list] : []).map((entry) => ({
        app,
        id: entry?.id,
        number: numberOfId(kind, entry?.id),
        spec: entry?.spec ?? null,
      })),
    );
}

export function usedNumbers(doc, kind, app) {
  return new Set(
    registryItems(doc, kind)
      .filter((item) => sameApp(item.app, app) && item.number !== null)
      .map((item) => item.number),
  );
}

export const isOpenStatus = (status) => status !== undefined && status !== null && !CLOSED_SPEC_STATUSES.has(status);

export function openReservations(reservations, statusBySpec) {
  return (reservations ?? []).filter((reservation) => isOpenStatus(statusBySpec.get(reservation.spec)));
}

export function closedReservations(reservations, statusBySpec) {
  return (reservations ?? []).filter((reservation) => !isOpenStatus(statusBySpec.get(reservation.spec)));
}

export function reservedNumbers(reservations, kind, app) {
  const taken = new Set();
  for (const reservation of reservations ?? []) {
    const range = reservation[kind];
    if (!range || !sameApp(reservation.app, app)) continue;
    for (let number = range.from; number <= range.to; number++) taken.add(number);
  }
  return taken;
}

export function firstFreeRange(taken, count, max = MAX_ID) {
  if (!Number.isInteger(count) || count < 1) return null;
  let start = 1;
  while (start + count - 1 <= max) {
    let blocked = null;
    for (let number = start; number < start + count; number++) {
      if (taken.has(number)) blocked = number;
    }
    if (blocked === null) return { from: start, to: start + count - 1 };
    start = blocked + 1;
  }
  return null;
}

export function describeRange(kind, range) {
  const first = formatId(kind, range.from);
  return range.from === range.to ? first : `${first}..${formatId(kind, range.to)}`;
}

export const rangesOverlap = (a, b) => a.from <= b.to && b.from <= a.to;

export const inRange = (range, number) => range.from <= number && number <= range.to;

export function migrationPrefixOf(name) {
  const match = /^(\d+)/.exec(String(name));
  return match ? match[1] : null;
}

const pad2 = (value) => String(value).padStart(2, '0');

export function timestampPrefix(now) {
  return `${now.getUTCFullYear()}${pad2(now.getUTCMonth() + 1)}${pad2(now.getUTCDate())}${pad2(now.getUTCHours())}${pad2(now.getUTCMinutes())}${pad2(now.getUTCSeconds())}`;
}

export function nextMigrationPrefix(existingPrefixes, reservedPrefixes, now = new Date()) {
  const known = [...existingPrefixes, ...reservedPrefixes].filter((prefix) => /^\d+$/.test(prefix));
  if (known.length === 0) return '001';
  const highest = known.reduce((best, prefix) => (BigInt(prefix) > BigInt(best) ? prefix : best));
  const width = Math.max(...known.map((prefix) => prefix.length));
  const next = (BigInt(highest) + 1n).toString().padStart(width, '0');
  if (width !== 14) return next;
  const stamp = timestampPrefix(now);
  return BigInt(stamp) > BigInt(next) ? stamp : next;
}

export function reservationFor(reservations, spec, app) {
  return (reservations ?? []).find((reservation) => reservation.spec === spec && sameApp(reservation.app, app)) ?? null;
}

export function upsertReservation(reservations, spec, app, createdAt, parts) {
  const current = reservationFor(reservations, spec, app);
  if (!current) return [...reservations, { spec, app, created_at: createdAt, ...parts }];
  return reservations.map((reservation) => (reservation === current ? { ...reservation, ...parts } : reservation));
}

export const dropReservations = (reservations, predicate) => reservations.filter((reservation) => !predicate(reservation));

export function overlapProblems(reservations, statusBySpec) {
  const open = openReservations(reservations, statusBySpec);
  const problems = [];
  for (let i = 0; i < open.length; i++) {
    for (let j = i + 1; j < open.length; j++) {
      const [a, b] = [open[i], open[j]];
      if (a.spec === b.spec) continue;
      for (const kind of Object.keys(KINDS)) {
        if (a[kind] && b[kind] && sameApp(a.app, b.app) && rangesOverlap(a[kind], b[kind])) {
          problems.push(`${a.spec} and ${b.spec} both reserve ${describeRange(kind, a[kind])} / ${describeRange(kind, b[kind])} in ${appName(a.app)}`);
        }
      }
      if (a.migration && a.migration === b.migration) problems.push(`${a.spec} and ${b.spec} both reserve migration prefix ${a.migration}`);
    }
  }
  return problems;
}

function violationFor(reservations, statusBySpec, kind, item) {
  const own = reservationFor(reservations, item.spec, item.app);
  if (own?.[kind] && !inRange(own[kind], item.number)) return `${item.id} is outside the ${describeRange(kind, own[kind])} reserved for it`;
  const foreign = openReservations(reservations, statusBySpec).find(
    (reservation) => reservation.spec !== item.spec && sameApp(reservation.app, item.app) && reservation[kind] && inRange(reservation[kind], item.number),
  );
  return foreign ? `${item.id} falls inside ${describeRange(kind, foreign[kind])} reserved for ${foreign.spec}` : null;
}

export function usageProblems({ reservations, statusBySpec, specByFolder, items }) {
  const grouped = new Map();
  for (const { kind, ...item } of items) {
    const spec = specByFolder.get(item.spec);
    if (!spec || !isOpenStatus(statusBySpec.get(spec)) || item.number === null) continue;
    const problem = violationFor(reservations, statusBySpec, kind, { ...item, spec });
    if (problem) grouped.set(spec, [...(grouped.get(spec) ?? []), problem]);
  }
  return [...grouped].map(([spec, problems]) => ({ spec, problems }));
}
