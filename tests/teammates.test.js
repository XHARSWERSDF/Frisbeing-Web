const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { spawn } = require('node:child_process');
const vm = require('node:vm');

async function serverFixture(t, seed, localTime = '12:00:00') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frisbeing-teammates-'));
  const file = path.join(dir, 'data.json');
  const users = Array.from({ length: 6 }, (_, i) => ({ id: (i + 1).toString(16).padStart(16, '0'),
    name: `Test ${String.fromCharCode(65 + i)}`, member: `Test ${String.fromCharCode(65 + i)}`, email: `teammate${i}@tsinglan.org` }));
  const data = { users, roster: users.map(u => ({ name: u.member, tier: 'I', gender: '', position: 'c' })),
    sessions: Object.fromEntries(users.map((u, i) => [crypto.createHash('sha256').update(`test-${i}`).digest('hex'), { userId: u.id, until: Date.now() + 86400000 }])),
    teammateGroups: [], teammateInvitations: [] };
  if (seed) seed(data);
  fs.writeFileSync(file, JSON.stringify(data));
  const listener = net.createServer();
  await new Promise((resolve, reject) => { listener.once('error', reject); listener.listen(0, '127.0.0.1', resolve); });
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const clockFile = path.join(dir, 'clock.cjs');
  const clubToday = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const clockTime = Date.parse(clubToday + 'T' + localTime + '+08:00');
  fs.writeFileSync(clockFile, `const RealDate=Date;global.Date=class extends RealDate {constructor(...args){super(...(args.length?args:[${clockTime}]));}static now(){return ${clockTime};}};`);
  const child = spawn(process.execPath, ['--require', clockFile, path.resolve('server/server.js')], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_FILE: file }, stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(async () => { if (child.exitCode === null) await new Promise(r => { child.once('exit', r); child.kill(); }); fs.rmSync(dir, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => {
    let output = '';
    const timeout = setTimeout(() => reject(new Error('Server start timed out: ' + output)), 10000);
    child.stdout.on('data', data => { output += data; if (output.includes('listening on')) { clearTimeout(timeout); resolve(); } });
    child.stderr.on('data', data => { output += data; });
    child.once('exit', code => { clearTimeout(timeout); reject(new Error(`Server exited ${code}: ${output}`)); });
  });
  const api = async (i, method, route, body, expected = 200) => {
    const response = await fetch(`http://127.0.0.1:${port}/api${route}`, { method,
      headers: { Authorization: `Bearer test-${i}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const result = await response.json();
    if (Array.isArray(expected)) assert.ok(expected.includes(response.status), JSON.stringify(result));
    else assert.equal(response.status, expected, JSON.stringify(result));
    return Object.assign({ httpStatus: response.status }, result);
  };
  return {
    api, users, me: i => api(i, 'GET', '/me'),
    invite: (i, j) => api(i, 'PUT', '/me/preferences', { preferredTeammates: [users[j].member], confirmJoinRequests: [users[j].member] }),
    respond: (i, invitation, response = 'accept', status = 200) => api(i, 'POST', `/me/teammate-invitations/${invitation.id}/respond`, { response, expectedKind: invitation.kind }, status),
    saved: () => JSON.parse(fs.readFileSync(file))
  };
}

test('joining an existing team requires confirmation and reports rejections until dismissed', async t => {
  const f = await serverFixture(t);
  await f.invite(1, 2);
  await f.respond(2, (await f.me(2)).teammateInvitations[0]);
  const check = await f.api(0, 'PUT', '/me/preferences', { preferredTeammates: [f.users[2].member] });
  assert.deepEqual(check.confirmationRequired, [f.users[2].member]);
  assert.equal((await f.me(2)).teammateInvitations.length, 0);
  await f.invite(0, 2);
  let request = (await f.me(2)).teammateInvitations[0];
  await f.respond(2, request, 'decline');
  const declined = (await f.me(0)).teammateInvitationsSent.find(entry => entry.kind === 'declined');
  assert.ok(declined);
  await f.api(1, 'POST', `/me/teammate-invitations/${declined.id}/dismiss`, {}, 404);
  await f.api(0, 'POST', `/me/teammate-invitations/${declined.id}/dismiss`, {});
  assert.equal((await f.me(0)).teammateInvitationsSent.length, 0);
  await f.invite(0, 2);
  request = (await f.me(2)).teammateInvitations[0];
  const result = await f.respond(2, request);
  assert.equal(result.invitationAction, 'accepted');
  assert.equal((await f.me(0)).teammateGroup.members.length, 3);
  assert.equal(f.saved().teammateGroups.length, 1);
});

test('A invites B and B invites C: both acceptance orders use the latest memberships', async t => {
  for (const first of ['B', 'C']) await t.test(first + ' accepts first', async t => {
    const f = await serverFixture(t);
    await f.invite(0, 1); await f.invite(1, 2);
    const bInvitation = (await f.me(1)).teammateInvitations[0];
    const cInvitation = (await f.me(2)).teammateInvitations[0];
    if (first === 'B') {
      await f.respond(1, bInvitation);
      await f.respond(2, cInvitation);
    } else {
      await f.respond(2, cInvitation);
      await f.respond(1, bInvitation, 'accept', 409); // stale accept must not silently change meaning
      const updated = (await f.me(1)).teammateInvitations[0];
      assert.equal(updated.kind, 'invite-back');
      await f.respond(1, updated);
      assert.equal((await f.me(0)).teammateGroup.members.length, 3);
    }
    const groups = f.saved().teammateGroups;
    assert.equal(groups.length, 1);
    assert.equal(groups[0].members.length, 3);
    assert.equal(new Set(groups[0].members).size, 3);
  });
});

test('different teams are blocked and concurrent acceptances cannot exceed three members', async t => {
  const f = await serverFixture(t);
  await f.invite(0, 1); await f.respond(1, (await f.me(1)).teammateInvitations[0]);
  await f.invite(2, 3); await f.respond(3, (await f.me(3)).teammateInvitations[0]);
  await f.api(0, 'POST', '/me/teammate-invitations', { member: f.users[2].member }, 409);
  await f.invite(4, 1); await f.invite(5, 1);
  const requests = (await f.me(1)).teammateInvitations;
  const results = await Promise.all(requests.map(inv => f.respond(1, inv, 'accept', [200, 409])));
  assert.deepEqual(results.map(r => r.httpStatus).sort(), [200, 409]);
  const groups = f.saved().teammateGroups;
  assert.ok(groups.every(g => g.members.length <= 3));
  const all = groups.flatMap(g => g.members);
  assert.equal(new Set(all).size, all.length);
  assert.equal(all.length, 5);
});

test('a join request cannot merge teams if the applicant joins elsewhere first', async t => {
  const f = await serverFixture(t);
  await f.invite(1, 2); await f.respond(2, (await f.me(2)).teammateInvitations[0]);
  await f.invite(0, 1);
  const request = (await f.me(1)).teammateInvitations[0];
  await f.invite(3, 0); await f.respond(0, (await f.me(0)).teammateInvitations[0]);
  await f.respond(1, request, 'accept', 409);
  assert.deepEqual(f.saved().teammateGroups.map(g => g.members.length), [2, 2]);
});

function previewFixture(seed, withEngine = true, sharedStorage) {
  const storage = sharedStorage || new Map([['frisbeing.ui-preview.v1', '1'], ['frisbeing.ui-preview.role', 'player']]);
  if (seed) storage.set('frisbeing.ui-preview.data.v1', JSON.stringify(seed));
  const node = () => ({ classList: { add() {} }, querySelector: () => ({ addEventListener() {} }), set innerHTML(v) {} });
  const events = {};
  const context = vm.createContext({ console, URL, Intl, Date, Math, JSON, addEventListener(type, callback) { events[type] = callback; },
    FB: withEngine ? require('../assets/engine.js') : undefined, location: { protocol: 'file:', hostname: '', assign() {} },
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) },
    document: { getElementById: () => null, createElement: node, body: { appendChild() {}, classList: { add() {} } } }
  });
  context.window = context;
  for (const file of ['assets/teammate-rules.js', 'assets/attendance-awards.js', 'assets/preview-mode.js']) vm.runInContext(fs.readFileSync(file, 'utf8'), context);
  const roles = ['player', 'admin', 'leader'];
  const api = async (i, method, route, body) => { storage.set('frisbeing.ui-preview.role', roles[i]); return context.FBPreview.request(method, route, body); };
  api.storage = storage;
  api.preview = context.FBPreview;
  api.storageChanged = () => events.storage({ key: 'frisbeing.ui-preview.data.v1' });
  return api;
}

test('local preview follows the same reverse invitation flow and identifies senders correctly', async () => {
  const api = previewFixture(undefined, false);
  await api(1, 'PUT', '/me/preferences', { preferredTeammates: ['Demo Taylor'] });
  let invitation = (await api(2, 'GET', '/me')).teammateInvitations[0];
  await api(2, 'POST', `/me/teammate-invitations/${invitation.id}/respond`, { response: 'accept', expectedKind: 'invite' });
  const request = await api(0, 'PUT', '/me/preferences', { preferredTeammates: ['Demo Taylor'] });
  assert.deepEqual(Array.from(request.confirmationRequired), ['Demo Taylor']);
  await api(0, 'PUT', '/me/preferences', { preferredTeammates: ['Demo Taylor'], confirmJoinRequests: ['Demo Taylor'] });
  invitation = (await api(2, 'GET', '/me')).teammateInvitations[0];
  assert.equal(invitation.kind, 'invite-back');
  await api(2, 'POST', `/me/teammate-invitations/${invitation.id}/respond`, { response: 'accept', expectedKind: 'invite-back' });
  const result = await api(0, 'GET', '/me');
  assert.equal(result.teammateGroup.members.length, 3);
  assert.equal(result.teammateGroup.leaderId, 'preview-admin@tsinglan.org');
});


test('server draw attaches only attending teammates and persists their Fris Index group identity', async t => {
  const FB = require('../assets/engine.js');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const f = await serverFixture(t, data => {
    data.users[0].email = 'justin.he_27@tsinglan.org';
    data.roster.forEach((p, i) => { p.tier = ['A', 'A', 'I', 'B', 'B', 'U'][i]; });
    data.teammateGroups = [{ id: 'registered-team', leaderId: data.users[1].id, members: [1, 2, 3].map(i => data.users[i].id) }];
    data.schedule = { weekdays: [], added: [today], removed: [], since: today };
    data.games = { [today]: { rsvps: Object.fromEntries(data.users.map((p, i) => [p.id, i === 3 ? 'out' : 'in'])), draw: null } };
  });
  const result = await f.api(0, 'POST', `/game/${today}/draw`, { n: 2 });
  assert.equal(FB.drawError(result.teams), null);
  assert.equal(result.teams.flat().length, 5);
  assert.ok(result.teams.some(team => [1, 2].every(i => team.some(p => p.id === f.users[i].id))));
  assert.deepEqual(result.teams.map(FB.score).sort((a, b) => a - b), [7, 7]);
  assert.equal(f.saved().games[today].draw.teams.flat().filter(p => p.teammateGroupId).length, 2);
  const source = result.teams.findIndex(team => team.some(p => p.id === f.users[1].id));
  const moved = await f.api(0, 'PUT', `/game/${today}/assignment`, { id: f.users[1].id, team: 1 - source });
  assert.ok(moved.teams[1 - source].some(p => p.id === f.users[1].id));
  assert.ok(moved.teams[1 - source].some(p => p.id === f.users[2].id), 'attending teammate moves with them');
  assert.equal(moved.drawn, false);
  const solo = await f.api(0, 'PUT', `/game/${today}/assignment`, { id: f.users[1].id, team: source, individual: true });
  assert.ok(solo.teams[source].some(p => p.id === f.users[1].id));
  assert.ok(solo.teams[1 - source].some(p => p.id === f.users[2].id));
  await f.api(1, 'POST', `/game/${today}/draw`, { n: 2, preferredTeamsEnabled: false }, 403);
  const independent = await f.api(0, 'POST', `/game/${today}/draw`, { n: 2, preferredTeamsEnabled: false });
  assert.equal(independent.preferredTeamsEnabled, false);
  assert.ok(independent.teams.flat().every(p => !p.teammateGroupId));
  assert.equal(FB.drawError(independent.teams), null);
  assert.equal(f.saved().games[today].draw.preferredTeamsEnabled, false);
  const refreshed = await f.api(0, 'GET', `/game?date=${today}`);
  assert.ok(refreshed.teams.flat().every(p => !p.teammateGroupId));
  const restored = await f.api(0, 'POST', `/game/${today}/draw`, { n: 2, preferredTeamsEnabled: true });
  assert.equal(restored.preferredTeamsEnabled, true);
  assert.ok(restored.teams.some(team => [1, 2].every(i => team.some(p => p.id === f.users[i].id))));
});

test('preview draw uses registered teammates and allows unrestricted private draft moves', async () => {
  const FB = require('../assets/engine.js');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const people = ['A', 'A', 'I', 'B', 'B', 'U'].map((tier, i) => ({ id: 'p' + i, name: 'Person ' + i, tier, gender: '', position: 'c' }));
  const seed = { version: 1, roster: people, accounts: [], added: [today], removed: [],
    teammateGroups: [{ id: 'g', leaderId: 'p1', members: [1, 2, 3].map(i => ({ id: people[i].id, name: people[i].name })) }],
    games: { [today]: { joined: people.filter((_, i) => i !== 3), passed: [people[3]], draw: null } } };
  const api = previewFixture(seed);
  const result = await api(1, 'POST', `/game/${today}/draw`, { n: 2 });
  assert.deepEqual(Array.from(result.teams.map(FB.score)).sort((a, b) => a - b), [7, 7]);
  const source = result.teams.findIndex(team => team.some(p => p.id === 'p1'));
  const moved = await api(1, 'PUT', `/game/${today}/assignment`, { id: 'p1', team: 1 - source });
  assert.equal(moved.drawn, false);
  assert.equal(moved.hasDraft, true);
  assert.ok(moved.teams[1 - source].some(p => p.id === 'p1'));
  assert.ok(moved.teams[1 - source].some(p => p.id === 'p2'), 'attending teammate moves with them');
  const after = await api(1, 'GET', `/game?date=${today}`);
  assert.ok(after.teams[1 - source].some(p => p.id === 'p1'));
  const memberView = await api(0, 'GET', `/game?date=${today}`);
  assert.equal(memberView.drawn, false);
  assert.ok(!('teams' in memberView));
});


test('an already open preview profile receives an invite-back after another tab updates storage', async () => {
  const first = previewFixture(undefined, false);
  await first(1, 'PUT', '/me/preferences', { preferredTeammates: ['Demo Taylor'] });
  const invitation = (await first(2, 'GET', '/me')).teammateInvitations[0];
  await first(2, 'POST', `/me/teammate-invitations/${invitation.id}/respond`, { response: 'accept' });
  const second = previewFixture(undefined, false, first.storage);
  assert.equal((await second(2, 'GET', '/me')).teammateInvitations.length, 0);
  await first(0, 'PUT', '/me/preferences', { preferredTeammates: ['Demo Taylor'], confirmJoinRequests: ['Demo Taylor'] });
  second.storageChanged();
  const inbox = (await second(2, 'GET', '/me')).teammateInvitations;
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].kind, 'invite-back');
});


test('admins retain old session attendance and can edit archived teams without unpublishing', async t => {
  const date = '2024-01-02';
  const f = await serverFixture(t, data => {
    data.users[0].email = 'justin.he_27@tsinglan.org';
    const players = data.users.slice(0, 4).map(u => ({ id: u.id, name: u.name, member: u.member, tier: 'I', position: 'c', teammateGroupId: null }));
    data.schedule = { weekdays: [], added: [date], removed: [], since: date };
    data.games = { [date]: { rsvps: Object.fromEntries(players.map(p => [p.id, 'in'])),
      attendance: players.map(p => p.id), attendanceSnapshot: players, attendanceFinalizedAt: 1704200400000,
      draw: { at: 1704196800000, published: true, publishedAt: 1704196900000, teams: [players.slice(0, 2), players.slice(2)] } } };
  });
  let view = await f.api(0, 'GET', `/game?date=${date}`);
  assert.equal(view.joined.length, 4);
  assert.equal(view.teams.flat().length, 4);
  await f.api(1, 'PUT', `/game/${date}/assignment`, { id: f.users[0].id, team: 1 }, 403);
  view = await f.api(0, 'PUT', `/game/${date}/assignment`, { id: f.users[0].id, team: 1 });
  assert.ok(view.teams[1].some(p => p.id === f.users[0].id));
  assert.equal(view.drawn, true);
  assert.equal(view.hasDraft, false);
  assert.equal(f.saved().games[date].attendanceSnapshot.length, 4);
  assert.ok(f.saved().games[date].draw.teams[1].some(p => p.id === f.users[0].id));
  assert.equal((await f.api(0, 'GET', '/schedule?month=2024-01')).sessions[0].joined, 4);
});

test('anonymous feedback persists without identity and is readable only by admins', async t => {
  const f = await serverFixture(t, data => { data.users[0].email = 'justin.he_27@tsinglan.org'; });
  await f.api(1, 'GET', '/feedback', undefined, 403);
  await f.api(1, 'POST', '/feedback', { message: '  Please improve session reminders.  ', email: 'forged@example.com', userId: 'forged' }, 201);
  const inbox = await f.api(0, 'GET', '/feedback');
  assert.equal(inbox.feedback.length, 1);
  assert.equal(inbox.feedback[0].message, 'Please improve session reminders.');
  assert.deepEqual(Object.keys(inbox.feedback[0]).sort(), ['createdAt', 'id', 'message']);
  assert.deepEqual(Object.keys(f.saved().feedback[0]).sort(), ['createdAt', 'id', 'message']);
  await f.api(1, 'POST', '/feedback', { message: ' ' }, 400);
  await f.api(1, 'POST', '/feedback', { message: 'x'.repeat(4001) }, 400);
  await f.api(1, 'GET', '/feedback', undefined, 403);
});

test('preview feedback can be submitted by members and read only by managers', async () => {
  const api = previewFixture(undefined, false);
  await api(0, 'POST', '/feedback', { message: 'More club sessions please.' });
  await assert.rejects(api(0, 'GET', '/feedback'), /Only Admin/);
  for (const role of [1, 2]) {
    const inbox = await api(role, 'GET', '/feedback');
    assert.equal(inbox.feedback[0].message, 'More club sessions please.');
    assert.deepEqual(Object.keys(inbox.feedback[0]).sort(), ['createdAt', 'id', 'message']);
  }
});

test('preview sender can cancel a pending invitation and invite someone else', async () => {
  const api = previewFixture(undefined, false);
  await api(0, 'PUT', '/me/preferences', { preferredTeammates: ['Demo Jamie'] });
  const invitation = (await api(1, 'GET', '/me')).teammateInvitations[0];
  const route = `/me/teammate-invitations/${invitation.id}/cancel`;
  await assert.rejects(api(1, 'POST', route, {}), /no longer pending/);
  await api(0, 'POST', route, {});
  assert.equal((await api(0, 'GET', '/me')).teammateInvitationsSent.length, 0);
  assert.equal((await api(0, 'GET', '/me')).account.preferredTeammates.length, 0);
  assert.equal((await api(1, 'GET', '/me')).teammateInvitations.length, 0);
  await assert.rejects(api(1, 'POST', `/me/teammate-invitations/${invitation.id}/respond`, { response: 'accept', expectedKind: invitation.kind }));
  await api(0, 'PUT', '/me/preferences', { preferredTeammates: ['Demo Taylor'] });
  assert.equal((await api(2, 'GET', '/me')).teammateInvitations.length, 1);
});

test('server cancellation is sender-only and prevents later acceptance', async t => {
  const f = await serverFixture(t);
  await f.invite(0, 1);
  const invitation = (await f.me(1)).teammateInvitations[0];
  const route = `/me/teammate-invitations/${invitation.id}/cancel`;
  await f.api(1, 'POST', route, {}, 404);
  await f.api(0, 'POST', route, {});
  assert.equal((await f.me(0)).teammateInvitationsSent.length, 0);
  assert.equal((await f.me(0)).account.preferredTeammates.length, 0);
  assert.equal((await f.me(1)).teammateInvitations.length, 0);
  await f.respond(1, invitation, 'accept', 404);
  await f.invite(0, 2);
  const next = (await f.me(2)).teammateInvitations[0];
  await f.respond(2, next);
  await f.api(0, 'POST', `/me/teammate-invitations/${next.id}/cancel`, {}, 404);
  assert.equal((await f.me(0)).teammateGroup.members.length, 2);
});


test('all preview roles can sign up friends; sponsor leaving preserves friends and temporary slots are capped', async () => {
  for (const role of [0, 1, 2]) {
    const api = previewFixture();
    await api(role, 'GET', '/game');
    api.preview.simulateFriends();
    api.preview.setSessionTime('before');
    const today = (await api(role, 'GET', '/game')).date;
    const route = `/game/${today}`;
    const choices = await api(role, 'GET', route + '/friends');
    const account = choices.friends.find(p => p.name === 'Demo Friend');
    assert.ok(account);
    await api(role, 'POST', route + '/friends', { userId: account.id });
    let view = await api(role, 'POST', route + '/friends', { name: 'Temporary One' , grade: 'G11' });
    assert.ok(view.participants.some(p => p.name === 'Temporary One'));
    await api(role, 'POST', route + '/friends', { name: 'Temporary Two' , grade: 'G11' });
    await assert.rejects(api(role, 'POST', route + '/friends', { name: 'Temporary Three' , grade: 'G11' }), /at most two/);
    view = await api(role, 'PUT', route + '/rsvp', { status: 'out' });
    assert.equal(view.me.rsvp, 'out');
    for (const name of ['Temporary One', 'Temporary Two', 'Demo Friend']) assert.ok(view.participants.some(p => p.name === name));
    await api(role, 'PUT', route + '/rsvp', { status: 'in' });
    view = await api(role, 'DELETE', route + '/friends', { id: view.friendSignups[0].id });
    assert.equal(view.friendSignups.length, 1);
    await api(role, 'POST', route + '/friends', { name: 'Replacement' , grade: 'G11' });
    api.preview.setSessionTime('after');
    await assert.rejects(api(role, 'POST', route + '/friends', { name: 'Closed' , grade: 'G11' }), /closed/);
  }
});


test('suspended preview members keep account access but cannot join or be signed up in a batch', async () => {
  const api = previewFixture();
  api.preview.simulateFriends(); api.preview.setSessionTime('before');
  const today = (await api(1, 'GET', '/game')).date;
  await api(1, 'PUT', '/game-suspension', { name: 'Demo Alex', suspended: true });
  assert.equal((await api(0, 'GET', '/me')).account.gameSuspended, true);
  assert.equal((await api(0, 'GET', '/game')).canJoin, false);
  await assert.rejects(api(0, 'PUT', `/game/${today}/rsvp`, { status: 'in' }), /unavailable/);
  await api(1, 'PUT', `/game/${today}/rsvp`, { status: 'in' });
  assert.ok(!(await api(1, 'GET', `/game/${today}/friends`)).friends.some(p => p.id === 'player'));
  await assert.rejects(api(1, 'POST', `/game/${today}/friends`, { userIds: ['friend-demo', 'player'] }), /suspended/);
  assert.ok(!(await api(1, 'GET', '/game')).participants.some(p => p.name === 'Demo Friend'));
  await api(1, 'PUT', '/game-suspension', { name: 'Demo Alex', suspended: false });
  await api(1, 'POST', `/game/${today}/friends`, { userIds: ['friend-demo', 'player'] });
  assert.equal((await api(0, 'GET', '/game')).me.rsvp, 'in');
  await assert.rejects(api(0, 'PUT', '/game-suspension', { name: 'Demo Alex', suspended: true }), /Admin/);
  await assert.rejects(api(1, 'PUT', '/game-suspension', { name: 'Demo Jamie', suspended: true }), /Member/);
});

test('personal award APIs revoke legacy stars and unlock ultra at 20 sessions', async t => {
  const f = await serverFixture(t, data => {
    [5,8,19,20].forEach((count,i) => { data.users[i].attendanceCount = count; });
    data.users[0].passionStarUnlockedAt = 100;
    data.users[0].passionStarSeenAt = 101;
  });
  assert.equal((await f.me(0)).passionStar.unlocked,false);
  assert.equal(f.saved().users[0].passionStarUnlockedAt,undefined);
  assert.equal((await f.me(1)).passionStar.unlocked,true);
  assert.equal((await f.me(2)).passionUltra.unlocked,false);
  await f.api(2,'POST','/me/passion-ultra/seen',{},409);
  assert.equal((await f.me(3)).passionUltra.unseen,true);
  assert.equal((await f.api(3,'POST','/me/passion-ultra/seen',{})).alreadySeen,false);
  assert.equal((await f.me(3)).passionUltra.unseen,false);
  assert.equal((await f.api(3,'POST','/me/passion-ultra/seen',{})).alreadySeen,true);
});

test('ultra preview uses the shared thresholds and preserves seen state', async () => {
  const api=previewFixture();
  api.preview.simulateUltra();
  assert.equal((await api(0,'GET','/me')).passionUltra.unlocked,true);
  assert.equal((await api(0,'POST','/me/passion-ultra/seen',{})).alreadySeen,false);
  assert.equal((await api(0,'GET','/me')).passionUltra.unseen,false);
});

test('API attendance ratios and Fris Star ranking use session history since each account creation', async t => {
  const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const dateAt = offset => { const date=new Date(today+'T12:00:00Z'); date.setUTCDate(date.getUTCDate()+offset); return date.toISOString().slice(0,10); };
  const days=[-4,-3,-2,-1].map(dateAt);
  const f=await serverFixture(t,data=>{
    data.users.forEach(u=>{u.createdAt=Date.parse(dateAt(-5)+'T00:00:00+08:00');});
    data.users[0].attendanceCount=100;
    data.users[1].attendanceCount=2;
    data.users[1].createdAt=Date.parse(dateAt(-2)+'T00:00:00+08:00');
    data.users[5].email='justin.he_27@tsinglan.org';
    data.schedule={weekdays:[],added:days.concat(dateAt(1)),removed:[],since:dateAt(-5)};
    data.games=Object.fromEntries(days.map((date,i)=>{
      const ids=[]; if(i!==1)ids.push(data.users[0].id);if(i>=2)ids.push(data.users[1].id);
      return [date,{rsvps:Object.fromEntries(ids.map(id=>[id,'in'])),attendance:ids,attendanceSnapshot:[],attendanceFinalizedAt:Date.now()}];
    }));
  });
  const old=await f.me(0), newcomer=await f.me(1);
  assert.deepEqual(old.account.attendanceFrequency,{joined:3,total:4,rate:.75});
  assert.deepEqual(newcomer.account.attendanceFrequency,{joined:2,total:2,rate:1});
  assert.equal(newcomer.passionSuperman.rank,1);assert.equal(old.passionSuperman.rank,2);
  const roster=await f.api(5,'GET','/roster-attendance');
  assert.deepEqual(roster.members.find(m=>m.name===f.users[1].member).attendanceFrequency,newcomer.account.attendanceFrequency);
});

test('Fris Star previews can gain, lose and regain an award with tied frequency ranks', async () => {
  const api=previewFixture();
  api.preview.simulateSuperman(false);
  assert.equal((await api(0,'GET','/me')).passionSuperman.unlocked,true);
  api.preview.simulateSuperman(true);
  assert.equal((await api(0,'GET','/me')).passionSuperman.unlocked,false);
  api.preview.simulateSuperman(false);
  assert.equal((await api(0,'GET','/me')).passionSuperman.unlocked,true);
});

test('grade and full name auto-join matching accounts and keep temporary guest limits and suspension enforcement', async t => {
  const tomorrow=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const f=await serverFixture(t,data=>{
    data.schedule={weekdays:[],since:tomorrow,added:[tomorrow],removed:[]};
    data.users[1].grade='G11';data.users[1].fullName='Test B';
    data.users[2].grade='G12';data.users[2].gameSuspended=true;
  });
  const route=`/game/${tomorrow}`;
  await f.api(0,'PUT',route+'/rsvp',{status:'in'});
  await f.api(0,'POST',route+'/friends',{fullName:'Unknown Person'},400);
  await f.api(0,'POST',route+'/friends',{fullName:'Unknown Person',grade:'G13'},400);
  await f.api(0,'POST',route+'/friends',{fullName:'Test B',grade:'G10'},409);
  await f.api(0,'POST',route+'/friends',{fullName:'Guest One',grade:'G11'});
  await f.api(0,'POST',route+'/friends',{fullName:'Guest Two',grade:'G12'});
  await f.api(0,'POST',route+'/friends',{fullName:'Guest Three',grade:'G11'},400);
  const matched=await f.api(0,'POST',route+'/friends',{fullName:' test  b ',grade:'Grade 11'});
  assert.equal(matched.friendSignups.length,2,'matching account does not use a temporary slot');
  assert.equal((await f.api(1,'GET',`/game?date=${tomorrow}`)).me.rsvp,'in');
  assert.equal(f.saved().games[tomorrow].guests.length,2);
  assert.equal(f.saved().games[tomorrow].guests[0].grade,'G11');
  await f.api(0,'POST',route+'/friends',{fullName:'Test B',grade:'11'},409);
  await f.api(0,'POST',route+'/friends',{fullName:'Test C',grade:'G12'},403);
});

test('preview no-account form matches full name and grade to an existing account', async () => {
  const api=previewFixture();api.preview.simulateFriends();api.preview.setSessionTime('before');
  const today=(await api(0,'GET','/game')).date;
  const joined=await api(0,'POST',`/game/${today}/friends`,{fullName:'Demo Friend',grade:'11'});
  assert.ok(joined.participants.some(p=>p.name==='Demo Friend'));
  assert.equal(joined.friendSignups.length,0);
  assert.equal(joined.accountFriendSignups.length,1);
  const removed = await api(0,'DELETE',`/game/${today}/friends`,{id:joined.accountFriendSignups[0].id});
  assert.equal(removed.accountFriendSignups.length,0);
  assert.ok(!removed.participants.some(p=>p.name==='Demo Friend'));
  await assert.rejects(api(0,'POST',`/game/${today}/friends`,{fullName:'Guest Without Grade'}),/grade/);
});


test('account sponsors can list and remove their own signups without controlling independently rejoined accounts', async t => {
  const date = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const f = await serverFixture(t, data => { data.schedule = {weekdays:[],since:date,added:[date],removed:[]}; });
  const route = `/game/${date}`;
  await f.api(0,'PUT',route+'/rsvp',{status:'in'});
  await f.api(2,'PUT',route+'/rsvp',{status:'in'});
  let view = await f.api(0,'POST',route+'/friends',{userIds:[f.users[1].id,f.users[3].id]});
  assert.equal(view.accountFriendSignups.length,2);
  assert.equal(view.friendSignups.length,0);
  await f.api(2,'DELETE',route+'/friends',{id:f.users[1].id},403);
  view = await f.api(0,'DELETE',route+'/friends',{id:f.users[1].id});
  assert.equal(view.accountFriendSignups.length,1);
  assert.equal((await f.api(1,'GET',`/game?date=${date}`)).me.rsvp,'out');
  await f.api(0,'PUT',route+'/rsvp',{status:'out'});
  assert.equal((await f.api(3,'GET',`/game?date=${date}`)).me.rsvp,'in','sponsor leaving retains friends');
  await f.api(0,'PUT',route+'/rsvp',{status:'in'});
  await f.api(3,'PUT',route+'/rsvp',{status:'out'});
  await f.api(3,'PUT',route+'/rsvp',{status:'in'});
  await f.api(0,'DELETE',route+'/friends',{id:f.users[3].id},403);
  assert.equal((await f.api(0,'GET',`/game?date=${date}`)).accountFriendSignups.length,0);
});

test('admins draw with separate pairs, persist them, reject invalid pairs and prevent conflicting manual moves', async t => {
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const f=await serverFixture(t,data=>{
    data.users[0].email='justin.he_27@tsinglan.org';
    data.schedule={weekdays:[],added:[date],removed:[],since:date};
    data.games={[date]:{rsvps:Object.fromEntries(data.users.map(p=>[p.id,'in'])),draw:null}};
  });
  const route=`/game/${date}/draw`, pair=[f.users[1].id,f.users[2].id];
  await f.api(1,'POST',route,{n:2,separatePairs:[pair]},403);
  await f.api(0,'POST',route,{n:2,separatePairs:[[pair[0],pair[0]]]},400);
  const result=await f.api(0,'POST',route,{n:2,separatePairs:[pair]});
  assert.deepEqual(result.separatePairs,[pair]);
  const first=result.teams.findIndex(team=>team.some(p=>p.id===pair[0]));
  const second=result.teams.findIndex(team=>team.some(p=>p.id===pair[1]));
  assert.notEqual(first,second);
  assert.deepEqual(f.saved().games[date].draw.separatePairs,[pair]);
  await f.api(0,'PUT',`/game/${date}/assignment`,{id:pair[0],team:second},409);
  const after=await f.api(0,'GET',`/game?date=${date}`);
  assert.deepEqual(after.separatePairs,[pair]);
  assert.equal(after.teams[first].some(p=>p.id===pair[0]),true);
});

test('grade draw handles missing grades, rejects invalid edits and keeps manual moves through attendance changes', () => {
  const FB = require('../assets/engine.js');
  const players = ['G11', 'G9', 'G11', null, 'G12', 'G11'].map((grade, id) => ({
    id: String(id), grade, teammateGroupId: 'same-group', separateFrom: ['1']
  }));
  const draft = FB.gradeDraft(players);
  assert.deepEqual(draft.gradeLabels, ['G9', 'G11', 'G12']);
  assert.deepEqual(draft.teams.map(team => team.length), [2, 3, 1]);
  assert.equal(draft.missing, 1);
  assert.ok(draft.teams.flat().every(p => !p.teammateGroupId && !p.separateFrom.length));
  assert.ok(FB.gradeDraft(players.slice(0, 1)).error);
  assert.ok(FB.gradeDraft(players, [{id:'3', grade:'G20'}]).error);
  assert.ok(FB.gradeDraft(players, [{id:'7', grade:'G11'}]).error);
  const moved = FB.moveTeamMember(draft.teams, '2', 0);
  const next = FB.refreshDrawAttendance(moved.teams, players.slice(0, 5).concat(
    {id:'6', grade:'G12'}, {id:'7', grade:'G10'}), draft.gradeLabels);
  assert.ok(next.teams[0].some(p => p.id === '2'));
  assert.ok(next.teams[2].some(p => p.id === '6' && p.lateJoin));
  assert.equal(draft.gradeLabels[3], 'G10');
  assert.equal(next.teams[3][0].id, '7');
  assert.deepEqual(next.teams.flat().map(p => p.id).sort(), ['0','1','2','3','4','6','7']);
});

test('admins can draft by grade, edit grades for one session, move and republish without leaking grades', async t => {
  const date = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const f = await serverFixture(t, data => {
    data.users[0].email = 'justin.he_27@tsinglan.org';
    data.users.forEach((u,i) => { u.grade = ['Grade 12', 'G9', '11', 'G11', null, 'G9'][i]; });
    data.schedule = { weekdays: [], added: [date], removed: [], since: date };
    data.teammateGroups = [{id:'cross-grade', leaderId:data.users[1].id, members:[data.users[1].id,data.users[2].id]}];
    data.games = { [date]: { rsvps: Object.fromEntries(data.users.slice(0,5).map(p => [p.id, 'in'])),
      guests:[{id:'guest-1',name:'Test Guest',grade:'G10',ownerId:data.users[0].id}] } };
  });
  const path = '/game/' + date, read = () => f.api(0,'GET','/game?date=' + date);
  const body = { mode:'grade', gradeEdits:[{id:f.users[4].id,grade:'G12'}] };
  await f.api(1,'POST',path+'/draw',body,403);
  await f.api(0,'POST',path+'/draw',{mode:'grade',gradeEdits:[{id:'missing',grade:'G9'}]},400);
  let v = await f.api(0,'POST',path+'/draw',body);
  assert.deepEqual(v.gradeLabels,['G9','G10','G11','G12']);
  assert.deepEqual(v.teams.map(t => t.length),[1,1,2,2]);
  assert.equal(v.teams[1][0].id,'guest-1');
  assert.ok(v.teams.every((t,i) => t.every(p => !p.teammateGroupId && p.grade === v.gradeLabels[i])));
  assert.equal(f.saved().users[4].grade, null);
  assert.equal((await read()).joined.find(p=>p.id===f.users[4].id).grade,'G12');
  await f.api(0,'POST',path+'/publish',{});
  const move = {id:f.users[2].id,team:0,individual:true};
  await f.api(1,'PUT',path+'/assignment',move,403);
  v = await f.api(0,'PUT',path+'/assignment',move);
  assert.equal(v.hasDraft,true);
  await f.api(5,'PUT',path+'/rsvp',{status:'in'});
  v = await read();
  assert.equal(v.teams[0].length,3);
  assert.ok(v.teams[0].some(p=>p.id===move.id && p.grade==='G11'));
  assert.ok(v.teams[0].some(p=>p.id===f.users[5].id && p.lateJoin));
  await f.api(0,'POST',path+'/publish',{});
  const member = await f.api(2,'GET','/game?date='+date);
  assert.equal(member.mine.letter,'A');
  assert.ok(!('teams' in member) && !('gradeLabels' in member));
  assert.ok(member.mine.players.every(p => !('grade' in p)));
});

test('preview grade teams support individual moves and persist the draft across refresh', async () => {
  const api = previewFixture();
  const date = (await api(1, 'GET', '/game')).date;
  const first = await api(1,'POST','/game/'+date+'/draw',{mode:'grade',gradeEdits:[{id:'demo-0',grade:'G10'}]});
  assert.deepEqual(Array.from(first.gradeLabels),['G9','G10','G11','G12']);
  assert.ok(first.teams[1].some(p=>p.id==='demo-0'));
  await api(1,'PUT','/game/'+date+'/assignment',{id:'demo-0',team:3,individual:true});
  const reopened = previewFixture(undefined,true,api.storage);
  const v = await reopened(1,'GET','/game?date='+date);
  assert.equal(v.hasDraft,true);
  assert.ok(v.teams[3].some(p=>p.id==='demo-0' && p.grade==='G10'));
});

test('Alumni is a grade team for graduated accounts, session edits and late guest signups', async t => {
  const date = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const f = await serverFixture(t, data => {
    data.users[0].email = 'justin.he_27@tsinglan.org';
    data.users[0].grade = 'G12';
    data.users[1].grade = 'Graduated Folks';
    data.users[2].grade = 'G9';
    data.schedule = { weekdays: [], added: [date], removed: [], since: date };
    data.games = { [date]: { rsvps: Object.fromEntries(data.users.slice(0,4).map(p => [p.id, 'in'])) } };
  });
  const path = '/game/' + date;
  const draft = await f.api(0,'POST',path+'/draw',{mode:'grade',gradeEdits:[{id:f.users[3].id,grade:'Alumni'}]});
  assert.deepEqual(draft.gradeLabels,['G9','G12','Alumni']);
  assert.deepEqual(draft.teams[2].map(p => p.id).sort(), [f.users[1].id,f.users[3].id]);
  const next = await f.api(0,'POST',path+'/friends',{fullName:'Visiting alum',grade:'Alumni'});
  assert.ok(next.teams[2].some(p => p.name === 'Visiting alum' && p.grade === 'Alumni' && p.lateJoin));
  const adjusted = await f.api(0,'PUT',path+'/assignment',{id:f.users[1].id,team:0,individual:true});
  assert.ok(adjusted.teams[0].some(p => p.id === f.users[1].id && p.grade === 'Alumni'));
  assert.equal(adjusted.teams.flat().length,5);
});

const fiveGrades = ['G9', 'G10', 'G11', 'G12', 'Alumni'];

test('five grades keep A–E for all 120 sign-up orders and every directional transfer', () => {
  const FB = require('../assets/engine.js');
  function orders(items) {
    if (!items.length) return [[]];
    return items.flatMap((item, i) => orders(items.filter((_, j) => i !== j)).map(rest => [item, ...rest]));
  }
  const groups = fiveGrades.map((grade, i) => Array.from({length:[9, 3, 7, 4, 1][i]}, (_, j) => ({
    id:grade + '-' + j, name:'Same Name', grade, teammateGroupId:'cross-grade', tier:'I', position:'c'
  })));
  const ids = groups.flat().map(p => p.id).sort();
  for (const players of orders(groups)) {
    const draft = FB.gradeDraft(players.flat());
    assert.equal(draft.error, null);
    assert.deepEqual(draft.gradeLabels, fiveGrades);
    assert.deepEqual(draft.teams.map(team => team.map(p => p.id)), groups.map(team => team.map(p => p.id)));
    assert.ok(draft.teams.flat().every(p => !p.teammateGroupId));
    for (let from = 0; from < 5; from++) for (let to = 0; to < 5; to++) {
      if (from === to) continue;
      const id = groups[from][0].id;
      const moved = FB.moveTeamMember(draft.teams, id, to);
      assert.deepEqual(moved.movedIds, [id]);
      assert.deepEqual(moved.teams.flat().map(p => p.id).sort(), ids);
      assert.ok(moved.teams[to].some(p => p.id === id && p.grade === fiveGrades[from]));
    }
  }
});

function seedFiveGrades(data, date) {
  data.users[0].email = 'justin.he_27@tsinglan.org';
  data.users.forEach((u, i) => { u.grade = ['Grade 12', 'Graduated Folks', '9', 'G10', 'Grade 11', '校友'][i]; });
  data.schedule = { weekdays: [], added: [date], removed: [], since:date };
  data.games = { [date]: { rsvps:Object.fromEntries(data.users.slice(0,5).map(p => [p.id, 'in'])) } };
  data.teammateGroups = [{id:'pair', leaderId:data.users[1].id, members:[data.users[1].id,data.users[2].id]}];
}

test('five-grade server draw keeps late arrivals, manual moves and Team E through departures and republishing', async t => {
  const date = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const f = await serverFixture(t, data => seedFiveGrades(data, date));
  const route = '/game/' + date;
  const read = (i=0) => f.api(i, 'GET', '/game?date='+date);
  const draw = await f.api(0, 'POST', route+'/draw', {mode:'grade'});
  assert.deepEqual(draw.gradeLabels, fiveGrades);
  assert.deepEqual(draw.teams.map(team => team[0].id), [2,3,4,0,1].map(i => f.users[i].id));
  assert.equal((await read(1)).mine, null);
  await f.api(0, 'POST', route+'/publish', {});
  for (const [i,letter] of ['D','E','A','B','C'].entries()) {
    const member = await read(i);
    assert.equal(member.mine.letter,letter);
    if (i) assert.ok(!member.teams && !member.gradeLabels && !member.joined);
  }
  await f.api(0,'PUT',route+'/assignment',{id:f.users[1].id,team:1});
  assert.equal((await read(1)).mine, null);
  await f.api(5,'PUT',route+'/rsvp',{status:'in'});
  await f.api(0,'POST',route+'/friends',{fullName:'Same Name',grade:'Alumni'});
  await f.api(0,'POST',route+'/friends',{fullName:'Same Name',grade:'G11'});
  await f.api(2,'PUT',route+'/rsvp',{status:'out'});
  await f.api(2,'PUT',route+'/rsvp',{status:'in'});
  const v = await read();
  assert.deepEqual(v.gradeLabels,fiveGrades);
  assert.deepEqual(v.teams.map(team=>team.length),[1,2,2,1,2]);
  assert.deepEqual(v.teams.flat().map(p=>p.id).sort(),v.joined.map(p=>p.id).sort());
  assert.ok(v.teams[1].some(p=>p.id===f.users[1].id && p.grade==='Alumni'));
  assert.ok(v.teams[4].every(p=>p.lateJoin && p.grade==='Alumni'));
  await f.api(0,'POST',route+'/publish',{});
  assert.equal((await read(1)).mine.letter,'B');
  assert.equal((await read(5)).mine.letter,'E');
  assert.deepEqual(f.saved().games[date].draw.gradeLabels, fiveGrades);
});

test('same-day transfers stay private until republished even after attendance freezes at 21:00', async t => {
  const date = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const f = await serverFixture(t, data => seedFiveGrades(data, date), '21:01:00');
  const path = '/game/'+date;
  const before = await f.api(0,'GET','/game');
  assert.equal(before.canJoin,false);
  const attendance = f.saved().games[date].attendanceSnapshot;
  assert.equal(attendance.length,5);
  const draft = await f.api(0,'POST',path+'/draw',{mode:'grade'});
  assert.deepEqual(draft.gradeLabels, fiveGrades);
  await f.api(0,'POST',path+'/publish',{});
  assert.equal((await f.api(1,'GET','/game')).mine.letter, 'E');
  const moved = await f.api(0,'PUT',path+'/assignment',{id:f.users[2].id,team:4,individual:true});
  assert.equal(moved.hasDraft,true);
  assert.equal((await f.api(2,'GET','/game')).mine,null);
  await f.api(0,'POST',path+'/publish',{});
  assert.equal((await f.api(2,'GET','/game')).mine.letter, 'E');
  assert.deepEqual(f.saved().games[date].attendanceSnapshot,attendance);
});

test('rerunning the sign-up simulation upgrades an older four-grade demo without resetting saved assignments', async () => {
  const api = previewFixture();
  const date = (await api(1,'GET','/game')).date;
  api.preview.simulateSignups();
  const dataKey = 'frisbeing.ui-preview.data.v1';
  const old = JSON.parse(api.storage.get(dataKey));
  const g = old.games[date];
  g.joined.forEach((player, i) => { player.grade = 'G' + (9 + i % 4); });
  g.sessionGrades = { 'demo-signup-14':'G11' };
  const restored = previewFixture(old);
  const saved = await restored(1, 'POST', '/game/'+date+'/draw', {mode:'grade'});
  assert.equal(saved.teams.length,4);
  restored.preview.simulateSignups();
  const refreshed = await restored(1,'GET','/game');
  assert.equal(refreshed.joined.length,24);
  assert.deepEqual(refreshed.teams.map(team => team.map(p => p.id)),saved.teams.map(team => team.map(p => p.id)));
  const draft = await restored(1, 'POST', '/game/'+date+'/draw', {mode:'grade'});
  assert.deepEqual(Array.from(draft.gradeLabels),fiveGrades);
  assert.equal(draft.teams[4].length,3);
  assert.ok(draft.teams[2].some(player => player.id === 'demo-signup-14'));
});
