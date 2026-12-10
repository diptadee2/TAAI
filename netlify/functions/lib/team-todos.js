// Team to-dos (2026-12-10): one to-do calendar per /team member.
//
// Who is above whom comes from site_settings.team_people
// ({ email: { name, reports_to } }, edited by owners in /team > To-dos >
// People). Owners (lib/team-access.js isOwner) are above everyone.
//
// Visibility of one to-do (column `visibility`):
//   'private' -> only the person whose calendar it is. Only they can create
//                one, on their own calendar.
//   'up'      -> that person, whoever added it, and everyone above that
//                person (their manager, their manager's manager, owners).
//   'team'    -> everyone who can open /team.
// Actions:
//   add to X's calendar     -> X, anyone above X, owners.
//   tick done / not done    -> anyone who can see it.
//   edit / move / delete    -> whoever added it, or anyone above them
//                              (so a manager's task can't be deleted by the
//                              person it was given to). A private one only
//                              by its owner.
// Whose calendar you can open: your own, everyone below you; owners: all.
import { isOwner } from './team-access.js';

export const VISIBILITIES = ['private', 'up', 'team'];
export const norm = e => String(e || '').trim().toLowerCase();

// Chain of people above `email` (nearest first). Stops on loops.
export function superiorsOf(email, people) {
  const out = [];
  const seen = new Set([norm(email)]);
  let cur = people[norm(email)];
  while (cur && cur.reports_to) {
    const up = norm(cur.reports_to);
    if (seen.has(up)) break;
    seen.add(up); out.push(up);
    cur = people[up];
  }
  return out;
}

export function makeRules(meEmail, people, ownerFn = isOwner) {
  const me = norm(meEmail);
  const owner = ownerFn(me);
  // a is above b (strictly)
  const above = (a, b) => {
    a = norm(a); b = norm(b);
    if (!a || a === b) return false;
    if (ownerFn(a) && !ownerFn(b)) return true;
    return superiorsOf(b, people).includes(a);
  };
  const canOpen = who => norm(who) === me || owner || above(me, who);
  const canSee = t => {
    const o = norm(t.owner_email);
    if (o === me) return true;
    if (t.visibility === 'private') return false;
    if (t.visibility === 'team') return true;
    return norm(t.created_by) === me || owner || above(me, o);
  };
  const canAdd = (who, visibility) => {
    if (visibility === 'private') return norm(who) === me;
    return norm(who) === me || owner || above(me, who);
  };
  const canEdit = t => {
    if (!canSee(t)) return false;
    if (t.visibility === 'private') return norm(t.owner_email) === me;
    const c = norm(t.created_by);
    return c === me || above(me, c);
  };
  // Everyone whose calendar I can open, me first.
  const openable = () => {
    const all = new Set([me, ...Object.keys(people).map(norm)]);
    Object.values(people).forEach(p => p && p.reports_to && all.add(norm(p.reports_to)));
    return [...all].filter(e => e && canOpen(e));
  };
  return { me, owner, above, canOpen, canSee, canAdd, canEdit, openable };
}
