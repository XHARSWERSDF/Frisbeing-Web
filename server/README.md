# The Frisbeing API

What the website needs from a server. Hand this to whoever is setting it up.

`server.js` next to this file is a working implementation in plain Node — no
npm install, no framework. If the host runs Node, just run it. If it runs PHP,
Python or anything else, treat `server.js` as the spec: the endpoints and JSON
shapes below are all the website cares about.

## Run the reference server

Run `node server/preview.cjs` from the website folder and open
`http://localhost:8931/index.html`. My Profile remains the normal profile page.
The removed `/__demo` account chooser now redirects to My Profile. Browser-only
preview controls are available locally on My Profile; production hosts do not
activate them.

Known genders are sourced from the GitHub roster and applied once per
`genderRevision` in `roster-update.json`. Confirmed renames retain their
original gender. New names remain unset; later admin edits are preserved.

From the website folder — the server borrows `assets/engine.js` to match
names the same way the sorter does. Give it the two Microsoft Entra IDs from
the app registration (see the main `README.md`, *Microsoft sign-in*):

```bash
ENTRA_TENANT_ID=your-tenant-id ENTRA_CLIENT_ID=your-client-id node server/server.js
```

The same two IDs go into `assets/auth-config.js` for the page. Without them the
server runs but rejects every sign-in, and the Account page says so.

Settings:

| Variable | Default | What it does |
|---|---|---|
| `ENTRA_TENANT_ID` | — | **Required.** Directory (tenant) ID of the Tsinglan organisation. The server only accepts logins from this tenant |
| `ENTRA_CLIENT_ID` | — | **Required.** Application (client) ID of the app registration. The server only accepts tokens issued for this app |
| `ENTRA_JWKS_URL` | Microsoft's keys for the tenant | Where the server fetches Microsoft's public signing keys. Leave it; override only for local testing |
| `PORT` | `8080` | Port to listen on |
| `CLUB_TZ` | `Asia/Shanghai` | The club's timezone. Decides which date counts as "tonight" |
| `PUSH_CONTACT` | `mailto:` + the supreme leader | Contact address sent to the browsers' push services with each notification, as Web Push requires |
| `PUSH_TEST_HOSTS` | — | Local testing only: extra hosts notifications may be sent to over plain http. Leave unset in production |
| `DATA_FILE` | `server/data.json` | Where the data is kept |
| `ORIGIN` | `*` | Set to the website's address to lock down CORS |

On first run it seeds itself from the `roster.json` shipped with the website,
so it starts with the squad already in it.

## Who is who

Harry Xu's Admin Manager role is fixed to his verified school address. Other
roles are appointed by Harry in **Member → Accounts**, using the role dropdown
next to each account. The server checks this permission on every role change:

- `LEADER_EMAIL` — the supreme leader
- `ADMIN_EMAILS` — initial admins, until Harry changes their appointment
- `admin` — an appointed admin with the existing admin permissions
- `retired_admin` — a Veteran with regular member permissions, a dark-gold
  name and a shield/star **Veteran** badge
- `player` — a regular member

Harry can designate former admins as Veterans without temporarily granting
admin access. He may reappoint a Veteran, or select Member to remove
admin access without Veteran recognition.
His own Admin Manager role cannot be changed or removed through these controls.
Appointments are saved by email in `roleAssignments`, with a `roleHistory`
audit record in the private data file. Overrides survive server restarts,
sign-ins and account deletion/recreation; an initial admin who is removed does
not regain privileges from `ADMIN_EMAILS`. Already-issued tokens immediately
use the updated server role. Open pages refresh their role when brought to the
foreground and every 15 seconds. No account is changed simply by deploying this
feature.

`GET /member-honours` supplies public Veteran display names only, with no email
addresses, account IDs or tiers. Dark-gold names appear in Accounts, the member
roster, profiles, teammate chips and game player/team lists. The Veteran badge
appears in My Profile's honours area alongside the attendance awards.
Clicking Veteran replays a dark-gold shield reveal using the same visual style
as the attendance honours. It supports the close button, Escape and reduced
motion preferences.
On localhost, **Simulate Veteran** in the profile panel toggles the Veteran
appearance on/off; switching it on also plays the reveal. This is a browser-only
visual override: it does not change account roles or admin permissions. Exiting
preview clears it, and production hosts never expose or apply this simulation.

## Member status on the roster

Admins and the Admin Manager can open **Member → Member status** to see every
roster member as Active or Suspended and change that status with a dropdown.
Suspension restricts game access, removes the member from current/unfinalized
future signups and team assignments, and blocks friend signup on their behalf.
Accounts and finalized attendance remain available. Restoring Active reopens
game access; it does not automatically sign the member up again.

Status also works before account registration. Roster-level suspension is kept
in the private data file's `memberSuspensions` map and applies when a member's
account links to that roster name. Admin and Admin Manager accounts are
protected from suspension. The existing By attendance checkbox uses the same
status. The roster view refreshes in the background and with **Refresh list**.

`GET /roster-attendance` includes `canSuspend` and `gameSuspended` for admins;
`PUT /game-suspension` accepts `{ name, suspended: true | false }`. Members and
visitors cannot access the status administration endpoints.

## The member directory

`directory.json` next to `server.js` is the club's own list of who is who,
keyed by school email. It is **optional** — the server runs fine without it —
but with it, a Microsoft sign-in is recognised by address rather than by
guessing a name out of the email, and each member is greeted by the name they
like to be called.

```json
{
  "harry.xu_27@tsinglan.org": { "name": "Harry Xu", "preferred": "Maguire", "grade": "G12" }
}
```

- `name` is the member's full name, and is what gets matched to their entry on
  the squad list (which carries the skill tier).
- `preferred` is what they like to be called; it becomes their display name.
  Leave it `""` to fall back to the full name.
- `grade` is used for guest matching and the admin grade draw. Use `MS`, a grade such as `G11`, or `Alumni`. The existing `Graduated Folks` label maps to `Alumni`.

On each sign-in the server looks the address up here: the display name is
`preferred` (or `name`), and the squad match tries `name` first, then falls
back to the name read from the address. An address that is not in the directory
still signs in — as a player, matched by the old address-guess — so newcomers
are not locked out.

**`directory.json` is gitignored and must never be committed**: it holds real
school email addresses. `directory.example.json` shows the format and is safe
to commit. Copy it to `directory.json`, fill in the real people, and keep that
file on the server only.

## Point the website at it

In `assets/server-config.js`:

```js
apiBase: "https://your-server-address/api"
```

That single line is the switch. Empty means file mode (no server); filled in
means server mode. Nothing else changes.

## Endpoints

All paths are under `apiBase`. Everything is JSON. Signed-in requests carry
`Authorization: Bearer <token>`.

### Open to everyone

`GET /version` → `{ "version": 7, "games": 31 }`

The whole point of this one is to be tiny. Open pages call it every 10
seconds; if the numbers have not changed they do nothing. `version` moves with
the roster, `games` with every answer, draw and calendar change. They are kept
apart so a Join does not make every open page refetch the whole squad.

`GET /state` → the lot:

```json
{
  "version": 7,
  "roster": [{ "name": "Harry Xu", "tier": "A", "gender": "m" }],
  "teams": { "mode": "fair", "at": 1788083183273, "teams": [["Harry Xu"], ["Eli Liang"]] },
  "updatedAt": 1788083183273
}
```

`tier` is the internal skill code `A`, `I`, `B` or `U` (T1, T2, T3 or
unclassified), and is **sent only to leaders and admins**. Players and visitors get
`{ "name", "gender", "position" }` for each member. Position is `h` (Handle)
or `c` (Cutter). `teams` is `null` when no draw has been
posted.

### Accounts

`POST /login/microsoft` with `{ "idToken": "..." }` →
`{ "token": "...", "account": { "email", "name", "role", "member" } }`

- `idToken` is the OpenID Connect ID token the page got from Microsoft. The
  server verifies its RS256 signature against Microsoft's published keys, and
  that it was issued for this app (`ENTRA_CLIENT_ID`) by this tenant
  (`ENTRA_TENANT_ID`), and is unexpired
- The address inside the token must end in `@tsinglan.org`
- `role` is `leader`, `admin` or `player`; `member` is the linked roster name, or `null`
- First login for an address creates the account and matches it to the squad
  list; later logins return the existing account
- A token that fails verification → `401`; a valid non-Tsinglan account → `403`

There is no password or passcode endpoint: Microsoft is the only way in.

`GET /me` returns the signed-in account, its teammate group, incoming
invitations and pending invitations it sent. `attendanceCount` is the number
of sessions the member was marked in for at the 9pm China-time cutoff.

`GET /gear-products` returns the GearHub catalog. Admins and the Admin Manager
can add, edit, or remove products with `POST /gear-products`,
`PUT /gear-products/:id`, and `DELETE /gear-products/:id`. Product images are
optional; uploaded images are resized in the browser and stored as JPEG data
URLs with the product record.

`PUT /me/preferences` accepts `{ "preferredTeammates": ["Name", "Name"] }`
and sends invitations to at most two roster members. The captain of a
two-person group can invite one more member with `POST /me/teammate-invitations`
and `{ "member": "Name" }`. Invitees respond at
`POST /me/teammate-invitations/:id/respond` with `{ "response": "accept" }` or
`{ "response": "decline" }`. Incoming invitations include a `kind`:
`invite` offers membership, while `invite-back` asks a grouped recipient to
invite the ungrouped sender into their existing team. Clients include the
shown kind as `expectedKind` when responding; a changed meaning returns `409`
so the member can review the new action.

For example, ungrouped A sends an invitation to grouped B. A sees that B
already has a team; B sees “Invite them to your team?”. B's acceptance sends
A a new invitation (`invitationAction: "invited-back"`), without changing
any membership. A must accept that new invitation to join B's team. B may
approve this request even if B is not the captain. The existing captain is
preserved. Sending invitations directly from an existing team remains a
captain action.

Each account can belong to only one group, with at most three members per
group. Both rules are rechecked at acceptance using current state; no group
merges or automatic departures occur. Invitations sent while ungrouped are
reinterpreted after another acceptance: if A invites B and B invites C,
B accepting A first lets C join their team; C accepting B first makes A's
invitation to B an `invite-back` request. Invitations between members of two
existing teams, or into full teams, are unavailable. Sent invitations expose
`kind` and `message` to explain these conflicts. Invitations sent from an
existing group are bound to that group, and cannot follow the sender into
a different group.

The captain can remove another member with `DELETE
/me/teammate-group/members/:memberId`; any member can use the same endpoint
for their own ID to leave. If the captain leaves a group of three, the next
member becomes captain; groups with fewer than two people are dissolved.

`POST /logout` with the token in the header. Always `200`.

### Leaders and admins only

**Check these on the server.** This is the whole reason the server exists —
without it anyone could edit the roster, or read the tiers, from their
browser's developer tools. No token → `401`; a player's token → `403`.

| Request | Body | Returns |
|---|---|---|
| `PUT /roster` | `{ "roster": [...] }` | `{ "version": 8, "count": 40 }` |
| `PUT /teams` | `{ "mode": "fair", "at": 123, "teams": [["Name"]] }` | `{ "version": 9 }` |
| `DELETE /teams` | — | `{ "version": 10 }` |
| `GET /accounts` | — | `{ "accounts": [{ "id", "email", "name", "role", "member", "linkedByHand", "createdAt" }] }` |
| `PUT /accounts/:id` | `{ "member": "Name" }`, or `null` to unlink | the updated account; `409` if that name is linked to someone else |
| `PUT /accounts/:id/role` | `{ "role": "admin" \| "player" \| "retired_admin" }` | **Admin Manager only**; persists the appointment, returns the updated account; Harry's role is protected |
| `DELETE /accounts/:id` | — | `{}`; the supreme leader's account cannot be removed, and only the supreme leader can remove an admin's |

A `PUT /roster` in which any member has no valid tier is refused with `400`:
that is a page which never received the tiers, not a leader clearing them.

### Game nights

Dates are `YYYY-MM-DD` in the club's timezone (`CLUB_TZ`). A date is a session
if it is a Tuesday or Thursday on or after the day the calendar was first
switched on (`schedule.since`), or a leader added it, and it has not been
called off.

| Request | Who | Body | Returns |
|---|---|---|---|
| `GET /schedule?month=2026-09` | anyone | — | `{ month, today, sessions: [{ date, kind, drawn, joined? }] }` — `kind` is `regular` or `extra`; `joined` counts only go to leaders and admins |
| `POST /schedule` | leaders, admins | `{ "date", "action": "add" \| "remove" }` | `{ date, kind }`. Past days are refused. Removing a day deletes its answers and teams |
| `GET /game?date=…` | anyone | — | That day as the asker may see it (defaults to today). Everyone: `{ date, today, isGame, kind, canJoin, participants: [{ name }] }`. Without a `date` query, also includes `upcoming`, tomorrow’s view. Signed in, also: `me.rsvp`, `drawn`, and `mine: { letter, members: [names] }` once teams are out. Leaders and admins, also: `joined` (with tier and gender), `passed`, and every team in `teams` |
| `PUT /game/:date/rsvp` | signed in | `{ "status": "in" \| "out" }` | the updated view. Available on the session day and the previous calendar day in `CLUB_TZ`; tonight's answers close at 19:55. Each date has its own answer. Updates the attendance list. Automatically inserts new attendees and removes departures, preserving existing assignments and marking late arrivals. Repeating the same answer is a no-op |
| `POST /game/:date/draw` | leaders, admins | `{ "n": 3 }` | the updated view, plus `notifying`: how many devices are being told |
| `DELETE /game/:date/draw` | leaders, admins | — | takes the teams back and reopens answers |
| `PUT /game/:date/assignment` | leaders, admins | `{ "id": "player-id", "team": 0, "position": "h" }` (team or position may be omitted) | updated view. Moves the player and their attending registered teammates to an existing zero-based team and/or changes their session position; `409` if no draw exists. Admins may override size/Index limits; registered teammates move together. Rejected moves do not change saved assignments |

A draw is always **Fair teams** over everyone who answered `in`, using the
shared `assets/engine.js` in the server and local preview. T1/T2/T3/T4 have
base values 4/3/2/1. Members without a linked roster entry use T4. Registered
teammates who attend are indivisible units; absent teammates contribute
neither headcount nor points.

Each field team receives a +2 bonus when it has at least two attending T1
players, whether or not they are registered teammates. T2, T3 and T4 players
do not add a bonus.
Thus T1+T1+T2 scores 13, and a T2 pair plus solo T1/T3/T3 scores 14.

The sum is the field team's **Fris Index**. Automatic draws keep total
headcounts within 1 and Index values within 2. Inside these limits, the solver
jointly minimizes pairwise squared Index differences (normalized by the
2-point allowance), per-tier headcount differences and total headcount
differences. Handle/Cutter distribution breaks ties. Gender is ignored.
Registered teammates remain indivisible. A bounded search returns the best
valid allocation found, or an error without overwriting the previous draw.

Until 19:55, members may change their answers even after teams are published.
Late arrivals are automatically placed by tier, Index and headcount; existing
assignments stay in place. Departures are removed immediately. These attendance
updates do not demand a redraw even if a hard draw limit becomes impossible.
Late arrivals have `lateJoin: true` and a highlighted name. A fresh sort clears
the marker, creates a private draft, and still requires Publish to notify
members. Members only see their own published team, with safe fields
`id`, `name`, `position` and `lateJoin`; tiers and group identifiers are admin-only.

In Member's By attendance view, the left side still shows the member's name
and cumulative sessions. Admin-only +/- controls on the right maintain a
separate `walkInCount` (minimum 0) for attending without signing up. These
counters are persisted independently and never change My Profile attendance.
`GET /roster-attendance` includes the counters for admins;
`PUT /roster-attendance` accepts `{ name, delta: 1 | -1 }` for admins only.

Public `participants` contains display names only, including after a draw;
it excludes tiers, positions, account identifiers, emails, passing lists and
team assignments. Today and tomorrow have independent attendance. Team
draws are restricted to the session day. Canceling a session removes its
attendance and hides its card on the next poll. At 9pm `CLUB_TZ`, the server
freezes each session's `in` answers as present and adds one to those members'
attendance totals. Finalization is idempotent across restarts; canceling a
session after finalization also removes its attendance from those totals.

On startup, `roster-update.json` merges the newest supplied list once per
revision into the persisted roster. Blank tiers retain existing values or
become U for new names; positions default to Cutter. Do not omit this file
when deploying the server. `directory.json` contains the updated email/name
matching data locally and remains ignored by Git.

### Push notifications

| Request | Who | Body | Returns |
|---|---|---|---|
| `GET /push/key` | anyone | — | `{ "publicKey" }` — the VAPID key the browser subscribes with |
| `POST /push/subscribe` | signed in | `{ "subscription": { "endpoint", … } }` | `{ ok, devices }`. Up to 5 devices per account |

When an admin draws, everyone on a team except the admin is sent an
**empty** Web Push: no payload, so nothing to encrypt. The service worker
(`sw.js`) turns it into "Teams are out! Tap to see which team you're on".
The VAPID key pair is generated on first use and stored in the data file.
Subscriptions the push service reports as gone (`404` / `410`) are dropped.

**Only real push services are accepted** (Google, Apple, Mozilla, Microsoft).
The browser chooses a subscription's address, so without that list anyone
signed in could make the server send requests anywhere.

## Rules the server must follow

- **`version` increases on every roster or teams write.** Polling depends on
  it. If it does not change, open pages will never notice the update.
- **Reject writes without a leader's or admin's token.** Not optional.
- **Never send tiers to anyone else**, players included.
- **Verify the Microsoft ID token** on every sign-in — signature, audience,
  issuer, tenant and expiry — before trusting the address inside it. Never
  trust an address a client simply claims.
- **Clean the roster on the way in** — trim names, drop duplicate names. The
  sorter assumes names are unique.
- **CORS** — if the API is on a different address from the website, it needs
  `Access-Control-Allow-Origin` and must answer `OPTIONS`.

## Things worth knowing

- Data is one JSON file, written to a temp file and renamed. A crash mid-write
  cannot leave a half-written roster.
- Accounts and sign-ins live in the same file, so nobody is signed out by a
  restart. Only a SHA-256 hash of each sign-in token is stored.
- The data file also holds the **push notification private key**, so keep it
  private (it is gitignored) and back it up. If it is lost, a new key is made
  and each phone re-subscribes on its next visit to the Sorter page.
- **Sign-in has no attempt limit.** There is no password to guess: a token is
  either signed by Microsoft for this app or refused. Limits are never counted
  per network address, because the whole school shares one public address and
  would be locked out together. The one limit left is per account: 60 Join /
  I'll pass changes in 10 minutes, in memory. A restart resets it.
- Microsoft's signing keys are cached for an hour. A token naming an unknown
  key refetches them at most once a minute, so junk tokens cannot make the
  server hammer Microsoft.
- The website keeps its own copy of the last known roster, so the sorter still
  works on a field with no signal. Draws made offline are not posted until the
  connection returns — the leader is told when that happens.

Completed sessions retain their attendance snapshots and team assignments
without an age-based purge. Admins can select an earlier date in Game and drag
members between the saved teams. Editing a past/finalized session preserves its
publication state and does not send new team notifications.

Signed-in members who have joined can use `GET /game/:date/friends` for available account names and IDs, then `POST` with `{ userId }` to sign up that account or `{ fullName, grade }` for a temporary T3 Cutter. Temporary guests belong only to this session; the creator may remove them with `DELETE` and `{ id }`. Existing accounts keep their roster tier, teammate group, attendance credit, and ability to change their own RSVP. These friend signup routes are available only on the session day before 19:55 China time; signing yourself up a day ahead remains available.

Each member may have at most two temporary guests per session. Removing one frees a slot. Signing up existing accounts has no headcount cap.

`POST /game/:date/friends` also accepts `{ userIds: [...] }` for an unlimited account selection; validation runs for the whole selection before any RSVP changes.

Admin and Admin Manager accounts can use `PUT /game-suspension` with `{ name, suspended: true | false }` for linked Member accounts. `GET /roster-attendance` includes `canSuspend` and `gameSuspended`. Suspended Members retain their other account functions but cannot RSVP, sign up friends, or be signed up by another account; eligible account lists exclude them. Suspension removes their active and future signups while preserving friends they previously signed up. Historical finalized attendance is retained. `/me` includes the flag so the Game navigation can be hidden.

Passion Star eligibility is re-evaluated on `/me`: at least 8 cumulative attended sessions or a current streak of 6 consecutive completed scheduled sessions. Ineligible legacy honours are revoked, including their seen flags. Super Passion Star (`passionUltra`) requires at least 20 attended sessions. `POST /me/passion-ultra/seen` acknowledges its profile notification and is idempotent. Both honours are replayable from the profile badge without modifying attendance or seen state. Fris Star uses the top three participation frequencies, with the existing weekly notification reset.

Participation frequency is `joined / total`: completed, non-cancelled scheduled sessions from the account creation date, inclusive, through the latest completed session (21:00 club time). Joined days come from per-session finalized RSVP history; future signups, walk-in counters and imported cumulative attendance do not inflate the ratio. Extra sessions count. Accounts without creation metadata use the calendar tracking start. `/me.account.attendanceFrequency` and each linked `/roster-attendance` member expose `{ joined, total, rate }`. Fris Star uses competition ranks by exact rate (1, 1, 3), and every account tied in the top three places qualifies. Names only provide a stable display order; accounts with zero attended sessions do not qualify.

No-account signup requires Grade and Full name. Grades accept 11, G11 or Grade 11. An exact normalized name and grade match signs up the existing account, preserving its tier and suspension rules without consuming a temporary guest slot. Ambiguous matches or existing names with a different or missing grade must use the account picker. Unmatched players use a temporary T3 slot.

Account friend signups expose `accountFriendSignups` to their sponsor, separately from temporary guests. DELETE `/game/:date/friends` accepts the sponsored account ID to cancel its RSVP before cutoff. Only the original sponsor may remove it; a friend who leaves and rejoins independently takes control of their own signup. The sponsor leaving does not cancel their friends.

Admin draw requests accept `separatePairs: [[playerId, playerId], ...]` for distinct currently joined players. The fair search enforces these pairs alongside team size, Index, Tier and Preferred Teammate rules; conflicting constraints fail without replacing the existing draw. Rules are stored with the draw and returned only in the admin view. Manual moves cannot put a restricted pair together.

### Sorting by grade

In Game, an admin can choose **By grade** for today's session and review grades before spinning the disc. The draw needs at least two grades. A grade correction is saved for this session only when the draw succeeds. Alumni have their own column after the school grades when present. Players with unknown grades join the smallest teams. Team letters stay fixed when players move, and later sign-ups join their grade's team. A new grade adds a team up to the 12-team limit.

`POST /game/:date/draw` accepts `{"mode":"grade","gradeEdits":[{"id":"player-id","grade":"G11"}]}`. Only admins receive grade labels and player grades. The balanced draw retains its teammate and separation rules. Dragging keeps grouped players together. The Move menu sends `individual: true` to `PUT /game/:date/assignment` to move one player. The change preserves the player's saved teammate preferences. Publish the updated draft to share it with players.
