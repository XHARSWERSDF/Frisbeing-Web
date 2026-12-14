/* ==========================================================================
   FRISBEING UF - tonight's game

   PLAYERS see one big message about tonight:
     no game          "No Current Scheduled Games For Tonight"
     game, no answer  "TONIGHT" with Join / I'll pass
     answered         "You're In!" or "It's alr, Cya another day!"
     teams drawn      a disc to spin - "See Your TEAM!!!" - then their team

   LEADERS AND ADMINS also get the calendar (every Tuesday and Thursday by
   default; tap a day to add a session or call one off) and, for tonight,
   who joined and who passed. A leader or admin spins the disc to draw the
   teams; the server balances size, tier, gender and positions and
   sends each of them a push notification.

   Everything here needs the club server. The server decides what "tonight"
   is and who may see what: a player's browser never receives a tier or
   anyone else's team.
   ========================================================================== */
(function () {
  "use strict";

  var SRV = window.FBServer || { apiBase: "", syncSeconds: 10 };
  var el = function (id) { return document.getElementById(id); };
  var tonightEl = el("tonight"), bandEl = el("leaderBand"), gridEl = el("calGrid"),
      monthEl = el("calMonth"), subEl = el("calSub"), dayEl = el("dayPanel"),
      toggleEl = el("tiersToggle"), indexToggleEl = el("indexToggle"), todayParticipantsEl = el("todayParticipants"),
      upcomingEl = el("upcoming"), upcomingBandEl = el("upcomingBand");
  var reduce = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);

  var MONTHS = ["January", "February", "March", "April", "May", "June", "July",
                "August", "September", "October", "November", "December"];
  var DOW = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  var DAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var LETTERS = "ABCDEFGHIJKL";
  var SPIN_MS = 1900;                       /* matches the throw animation in brand.css */
  var REVEAL_KEY = "frisbeing.revealed.v1";
  var TIERS_KEY = "frisbeing.showTiers.v1";
  var INDEX_KEY = "frisbeing.showIndex.v1";

  var DISC = '<span class="disc-inner"><span class="disc-mark" aria-hidden="true"></span></span><span class="disc-ring"></span>';
  var BARS = "<i></i><i></i><i></i><i></i><i></i><i></i>";

  var state = {
    tonight: null,      /* the server's view of today, for whoever is asking */
    upcoming: null,     /* tomorrow has its own attendance and answer */
    changingUpcoming: false,
    loadRequest: 0,
    games: null,        /* last seen sessions counter - polling compares it */
    rosterVersion: null,
    loadedAt: 0,
    changing: false,    /* player asked to change their answer */
    month: null,        /* "YYYY-MM" in the calendar */
    schedule: null,
    selected: null,     /* "YYYY-MM-DD" picked in the calendar */
    day: null,          /* the server's view of the selected day */
    teamsWanted: null,  /* the leader's chosen number of teams */
    notified: null,     /* devices told about the last draw */
    landed: false,      /* play the landing pulse on the next render */
    busy: false,
    spinning: false     /* a throw is in the air - do not redraw under it */
  };
  var push = { subscribed: false, key: null };
  var simulateBeforeStart = false;
  var simulateAfterStart = false;
  var previewClockStarted = 0;

  /* Local visual preview only. Never expose the switch on the live domain. */
  if (location.protocol === "file:" || ["localhost", "127.0.0.1", "::1"].indexOf(location.hostname) >= 0) {
    var timePreviews = document.createElement("div");
    timePreviews.className = "dev-time-controls";
    [
      { label: "Preview Before 19:55", get: function () { return simulateBeforeStart; }, set: function (v) { simulateBeforeStart = v; simulateAfterStart = false; } },
      { label: "Preview After 19:55", get: function () { return simulateAfterStart; }, set: function (v) { simulateAfterStart = v; simulateBeforeStart = false; } }
    ].forEach(function (preview) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "dev-time-toggle";
      button.setAttribute("data-time-preview", "");
      button.setAttribute("aria-pressed", "false");
      button.textContent = preview.label;
      button.addEventListener("click", function () {
        preview.set(!preview.get());
        previewClockStarted = performance.now();
        if (isPreview() && FBPreview.setSessionTime) FBPreview.setSessionTime(simulateBeforeStart ? "before" : simulateAfterStart ? "after" : null);
        timePreviews.querySelectorAll("[data-time-preview]").forEach(function (item, index) {
          var active = index === 0 ? simulateBeforeStart : simulateAfterStart;
          item.setAttribute("aria-pressed", String(active));
          item.textContent = active ? (index === 0 ? "Exit before preview" : "Exit after preview") :
            (index === 0 ? "Preview Before 19:55" : "Preview After 19:55");
        });
        renderTonight();
        updateCountdown();
      });
      timePreviews.appendChild(button);
    });
    var friendsPreview = document.createElement("button");
    friendsPreview.type = "button";
    friendsPreview.className = "dev-time-toggle";
    friendsPreview.textContent = "Preview friend sign-ups";
    friendsPreview.addEventListener("click", function () {
      if (!window.FBPreview || !FBPreview.simulateFriends) return;
      state.changing = false; state.changingUpcoming = false;
      FBPreview.simulateFriends();
      FBPreview.activate();
      simulateBeforeStart = true; simulateAfterStart = false;
      previewClockStarted = performance.now();
      FBPreview.setSessionTime("before");
      boot();
    });
    timePreviews.appendChild(friendsPreview);
    var pairPreview = document.createElement("button");
    var pairActive = !!(window.FBPreview && FBPreview.hasSessionPair && FBPreview.hasSessionPair());
    pairPreview.type = "button";
    pairPreview.className = "dev-time-toggle";
    pairPreview.setAttribute("aria-pressed", String(pairActive));
    pairPreview.textContent = pairActive ? "Exit teammate pair preview" : "Simulate teammate pair";
    pairPreview.addEventListener("click", function () {
      if (!window.FBPreview || !FBPreview.simulateTeammates) return;
      FBPreview.simulateTeammates(pairActive ? "session-pair-reset" : "session-pair");
      window.location.reload();
    });
    timePreviews.appendChild(pairPreview);
    if (window.FBPreview && FBPreview.simulateSignups) {
      var signupsPreview = document.createElement("button");
      signupsPreview.type = "button";
      signupsPreview.className = "dev-time-toggle";
      signupsPreview.textContent = "Simulate 24 sign-ups";
      signupsPreview.addEventListener("click", function () {
        FBPreview.simulateSignups();
        window.location.reload();
      });
      timePreviews.appendChild(signupsPreview);
    }
    // Keep the local simulation controls clear of the team lists on phones.
    var tools = document.createElement("details");
    tools.className = "sort-preview-tools";
    tools.innerHTML = "<summary>Preview tools</summary>";
    tools.appendChild(timePreviews);
    document.querySelectorAll("body > :is(.dev-superman-controls, .dev-passion-star-global, .dev-invitation-controls, .dev-suspension-preview)").forEach(function (control) {
      tools.appendChild(control);
    });
    tools.addEventListener("click", function (e) {
      if (e.target.closest("button")) tools.open = false;
    });
    document.body.appendChild(tools);
  }

  /* ------------------------------------------------------------ basics -- */

  function serverMode() { return !isPreview() && !!(SRV.apiBase && String(SRV.apiBase).trim()); }
  function isPreview() { return !!(window.FBPreview && FBPreview.active()); }
  function signedIn() { return isPreview() ? (FBPreview.signedIn ? FBPreview.signedIn() : true) : !!(window.FBAuth && FBAuth.user()); }
  function isAdmin() { return !!(window.FBAuth && FBAuth.isAdmin()); }
  function myName() { var u = window.FBAuth && FBAuth.user(); return u ? u.name : ""; }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function weekday(date) { return new Date(date + "T12:00:00Z").getUTCDay(); }
  function longDate(date) {
    var p = date.split("-");
    return DAY_LONG[weekday(date)] + " " + (+p[2]) + " " + MONTHS[+p[1] - 1];
  }
  function shiftMonth(month, n) {
    var p = month.split("-");
    return new Date(Date.UTC(+p[0], +p[1] - 1 + n, 1)).toISOString().slice(0, 7);
  }

  function readPref(key) { try { return window.localStorage.getItem(key); } catch (e) { return null; } }
  function writePref(key, v) { try { window.localStorage.setItem(key, v); } catch (e) { /* private mode */ } }

  function api(method, path, body) {
    if (isPreview()) return FBPreview.request(method, path, body);
    var headers = { "Accept": "application/json" };
    var token = window.FBAuth && FBAuth.token();
    if (token) headers.Authorization = "Bearer " + token;
    if (body) headers["Content-Type"] = "application/json";
    return fetch(String(SRV.apiBase).replace(/\/$/, "") + path, {
      method: method, headers: headers, cache: "no-store",
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (r.ok) return d;
        /* A sign-in the server no longer knows: let auth.js end it here too. */
        if (r.status === 401 && token && window.FBAuth) FBAuth.refreshAccount();
        var e = new Error(d.error || "Something went wrong. Try again.");
        e.status = r.status;
        throw e;
      });
    }, function () {
      throw new Error("Could not reach the club server. Check your connection.");
    });
  }

  /* ------------------------------------------------------------ tonight -- */

  var countdownEl = document.createElement('div');
  countdownEl.className = 'signup-countdown';
  countdownEl.hidden = true;
  tonightEl.parentNode.insertBefore(countdownEl, tonightEl);
  function clubNow() {
    return state.clockReceived ? state.clockServer + performance.now() - state.clockReceived : Date.now();
  }
  function updateCountdown() {
    var t = state.tonight;
    var countdownSession = t && (simulateBeforeStart || (t.nextSignup && t.nextSignup.date === t.date)) ? t : state.upcoming && t && t.nextSignup && t.nextSignup.date === state.upcoming.date ? state.upcoming : null;
    var changingCountdownAnswer = countdownSession === state.upcoming ? state.changingUpcoming : state.changing;
    if (countdownSession && countdownSession.me && (countdownSession.me.rsvp === 'in' || countdownSession.me.rsvp === 'out') && !changingCountdownAnswer) { countdownEl.hidden = true; return; }
    if ((t && t.gameSuspended) || simulateAfterStart || (t && t.isGame && sessionStarted(t))) { countdownEl.hidden = true; return; }
    if (simulateBeforeStart || simulateAfterStart) {
      countdownEl.hidden = false;
      var remaining = simulateAfterStart ? 0 : Math.max(0, 300 - Math.floor((performance.now() - previewClockStarted) / 1000));
      countdownEl.textContent = remaining ? 'Sign-ups close in 00:' + String(Math.floor(remaining / 60)).padStart(2, '0') + ':' + String(remaining % 60).padStart(2, '0') : 'Session Started';
      return;
    }
    var next = t && t.nextSignup;
    if (!next && t && isPreview()) {
      var v = t.isGame && !sessionStarted(t) ? t : state.upcoming;
      if (v && v.isGame) next = { date: v.date, closesAt: Date.parse(v.date + 'T19:55:00+08:00') };
    }
    countdownEl.hidden = !next;
    if (!next) return;
    var seconds = Math.max(0, Math.ceil((next.closesAt - clubNow()) / 1000));
    var days = Math.floor(seconds / 86400);
    var clock = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60].map(function(n) { return String(n).padStart(2, '0'); }).join(':');
    countdownEl.textContent = 'Sign-ups close in ' + (days ? days + 'd ' : '') + clock;
    if (!seconds && !state.countdownReloading) {
      state.countdownReloading = true;
      loadTonight().then(function() { state.countdownReloading = false; });
    }
  }
  window.setInterval(function() {
    updateCountdown();
    if (state.tonight && sessionStarted(state.tonight) !== state.sessionStartedShown) renderTonight();
  }, 1000);

  function paint(html) { tonightEl.innerHTML = html + (state.changing ? "" : friendsHtml(state.tonight)); }

  function noGameHtml() {
    return '<h2 class="tn-big">No session for tonight</h2>' +
      '<p class="tn-small">' + (state.upcoming && state.upcoming.isGame
        ? 'Tomorrow’s session is open for sign-ups below.' : 'Stay tuned next day!') + '</p>' +
      '<div class="tn-discs" aria-hidden="true"><span class="emoji">🥏</span>' +
      '<span class="emoji">🥏</span><span class="emoji">🥏</span></div>';
  }

  function gameHtml() {
    return '<h2 class="tn-big tn-fire"><span class="emoji">🔥</span> TONIGHT ' +
      '<span class="emoji">🔥</span></h2>' +
      '<p class="tn-game">20:00 @sportsfield</p>';
  }

  function sessionStarted(t) {
    if (t && t.date === t.today) {
      if (simulateBeforeStart) return performance.now() - previewClockStarted >= 300000;
      if (simulateAfterStart) return true;
    }
    if (!t || !t.isGame || t.date !== t.today) return false;
    if (!t.canJoin) return true;
    if (t.signupClosesAt && state.clockReceived) return clubNow() >= t.signupClosesAt;
    var now = new Date();
    var zone = t.tz || "Asia/Shanghai";
    var today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    if (today > t.date) return true;
    if (today < t.date) return false;
    var parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
    var hour = Number(parts.find(function (part) { return part.type === "hour"; }).value);
    var minute = Number(parts.find(function (part) { return part.type === "minute"; }).value);
    return hour * 60 + minute >= 19 * 60 + 55;
  }

  function startedHtml() { return '<h2 class="tn-big tn-answer">Session Started</h2>'; }

  function choiceHtml(tomorrow) {
    return '<div class="tn-actions">' +
      '<button class="btn solid big" data-act="join" type="button"><span>' + (tomorrow ? 'Join tomorrow' : 'Join') + '</span></button>' +
      '<button class="btn big" data-act="pass" type="button"><span>I’ll pass</span></button>' +
      '</div><p class="tn-error" id="' + (tomorrow ? 'upcomingError' : 'tnError') + '"></p>';
  }

  function participantsHtml(v, heading) {
    if (!v.signedIn) return '';
    var people = v.participants || [];
    return '<h3 class="attendance-heading">' + esc(heading) + ' <span class="attendance-count">' + people.length + '</span></h3>' +
      (people.length ? '<ul class="participant-list">' + people.map(function (p) {
        return '<li><span data-member-name="' + esc(p.name) + '">' + esc(p.name) + '</span></li>';
      }).join('') + '</ul>' : '<p class="tn-note">Nobody has joined yet. Be the first!</p>');
  }

  var friendPanels = Object.create(null);
  function friendsHtml(v) {
    if (!v || v.date !== v.today || v.gameSuspended || !v.canJoin || sessionStarted(v) || !v.me || v.me.rsvp !== 'in') return '';
    var count = (v.friendSignups || []).length;
    var panels = friendPanels[v.date] || {};
    return '<section class="friend-signup"><details class="friend-panel" data-friend-panel="accounts" data-date="' + esc(v.date) + '"' + (panels.accounts ? ' open' : '') + '><summary aria-label="Sign up for friend"><span>Sign up for friend</span></summary><div class="friend-panel-body"><button class="btn" type="button" data-act="friend-open"><span>Choose friends</span></button>' +
      '<ul class="account-friend-signups">' + (v.accountFriendSignups || []).map(function(g) { return '<li>' + esc(g.name) + ' <button class="tn-link" type="button" data-act="friend-remove" data-id="' + esc(g.id) + '">Remove</button></li>'; }).join('') + '</ul>' +
      '<div class="friend-temporary"><div class="friend-temporary-heading"><h3>无账号接龙</h3><span class="friend-limit">' + count + ' / 2 added</span></div><form class="friend-form"><fieldset class="friend-grades"><legend>Grade</legend><label><input type="radio" name="friendGrade" value="MS" required><span>MS</span></label><label><input type="radio" name="friendGrade" value="G9" required><span>G9</span></label><label><input type="radio" name="friendGrade" value="G10" required><span>G10</span></label><label><input type="radio" name="friendGrade" value="G11" required><span>G11</span></label><label><input type="radio" name="friendGrade" value="G12" required><span>G12</span></label><label><input type="radio" name="friendGrade" value="Alumni" required><span>Alumni</span></label></fieldset><label>Full name<input name="friendName" maxlength="80" required autocomplete="off"></label>' +
      '<button class="btn solid" type="submit"><span>Add player</span></button></form>' +
      '<ul>' + (v.friendSignups || []).map(function(g) { return '<li>' + esc(g.name) + ' <button class="tn-link" type="button" data-act="friend-remove" data-id="' + esc(g.id) + '">Remove</button></li>'; }).join('') +
      '</ul></div></div></details><p class="friend-feedback" role="status"></p></section>';
  }

  var friendDialog = document.createElement('dialog');
  friendDialog.className = 'preferred-dialog';
  friendDialog.setAttribute('aria-labelledby', 'friendPickerTitle');
  friendDialog.innerHTML = '<div class="preferred-dialog-head"><h2 id="friendPickerTitle">Choose friends</h2><button class="preferred-close" type="button" aria-label="Close">&times;</button></div><p class="preferred-count"></p><div class="preferred-list" role="group" aria-label="Friends with accounts"></div><p class="preferred-status" role="status"></p><div class="preferred-dialog-actions"><button class="btn solid friend-save" type="button"><span>Join for friends</span></button></div>';
  document.body.appendChild(friendDialog);
  var friendChoices = [], friendSelected = [], friendPickerDate = null, friendPickerUpcoming = false;
  function paintFriendChoices() {
    friendDialog.querySelector('.preferred-count').textContent = friendSelected.length + ' selected';
    friendDialog.querySelector('.friend-save').disabled = !friendSelected.length;
    var list = friendDialog.querySelector('.preferred-list');
    list.innerHTML = '';
    friendChoices.forEach(function(friend) {
      var choice = document.createElement('button');
      choice.type = 'button'; choice.className = 'preferred-choice';
      var checked = friendSelected.indexOf(friend.id) >= 0;
      choice.setAttribute('aria-pressed', String(checked));
      choice.innerHTML = '<span class="preferred-check" aria-hidden="true">' + (checked ? '✓' : '') + '</span><span>' + esc(friend.name) + '</span>';
      choice.addEventListener('click', function() {
        var i = friendSelected.indexOf(friend.id);
        if (i >= 0) friendSelected.splice(i, 1); else friendSelected.push(friend.id);
        var scroll = list.scrollTop; paintFriendChoices(); list.scrollTop = scroll;
        Array.from(list.children)[friendChoices.indexOf(friend)].focus({ preventScroll: true });
      });
      list.appendChild(choice);
    });
    if (!friendChoices.length) list.textContent = 'No other accounts available.';
  }
  function openFriendPicker(friends, upcoming, date) {
    friendChoices = friends; friendSelected = []; friendPickerDate = date; friendPickerUpcoming = upcoming;
    friendDialog.querySelector('.preferred-status').textContent = '';
    paintFriendChoices(); friendDialog.showModal();
  }
  friendDialog.querySelector('.preferred-close').addEventListener('click', function() { if (!state.busy) friendDialog.close(); });
  friendDialog.addEventListener('cancel', function(e) { if (state.busy) e.preventDefault(); });
  friendDialog.querySelector('.friend-save').addEventListener('click', function() {
    if (state.busy || !friendSelected.length) return;
    state.busy = true; ++state.loadRequest;
    friendDialog.querySelector('.friend-save').disabled = true;
    api('POST', '/game/' + friendPickerDate + '/friends', { userIds: friendSelected.slice() }).then(function(v) {
      state.busy = false;
      if (friendPickerUpcoming) state.upcoming = v; else state.tonight = v;
      friendDialog.close(); renderTonight(); renderUpcoming();
      if (isAdmin()) refreshLeader();
    }, function(err) {
      state.busy = false;
      friendDialog.querySelector('.preferred-status').textContent = err.message;
      friendDialog.querySelector('.friend-save').disabled = false;
    });
  });

  [tonightEl, upcomingEl].forEach(function(container) {
    container.addEventListener('toggle', function(e) {
      var panel = e.target;
      if (!panel.matches('.friend-panel') || !panel.isConnected) return;
      var date = panel.getAttribute('data-date');
      friendPanels[date] = friendPanels[date] || {};
      friendPanels[date][panel.getAttribute('data-friend-panel')] = panel.open;
    }, true);
    var upcoming = container === upcomingEl;
    function request(method, body, section) {
      if (state.busy) return;
      var v = upcoming ? state.upcoming : state.tonight;
      state.busy = true;
      ++state.loadRequest;
      api(method, '/game/' + v.date + '/friends', body).then(function(result) {
        state.busy = false;
        if (method === 'GET') {
          openFriendPicker(result.friends, upcoming, v.date);
        } else {
          if (upcoming) state.upcoming = result; else state.tonight = result;
          renderTonight(); renderUpcoming();
          if (isAdmin()) refreshLeader();
        }
      }, function(err) { state.busy = false; section.querySelector('.friend-feedback').textContent = err.message; });
    }
    container.addEventListener('submit', function(e) {
      if (!e.target.matches('.friend-form')) return;
      e.preventDefault();
      request('POST', { fullName: e.target.elements.friendName.value, grade: e.target.elements.friendGrade.value }, e.target.closest('.friend-signup'));
    });
    container.addEventListener('click', function(e) {
      var b = e.target.closest('[data-act]');
      if (!b || state.busy) return;
      var section = b.closest('.friend-signup');
      if (!section) return;
      var act = b.getAttribute('data-act');
      if (act === 'friend-open') request('GET', undefined, section);
      if (act === 'friend-remove') request('DELETE', { id: b.getAttribute('data-id') }, section);
    });
  });

  function changeAnswerHtml() {
    return '<div class="tn-actions"><button class="btn session-secondary" data-act="change" type="button"><span>Change my answer</span></button></div>';
  }

  function renderUpcoming() {
    var v = state.upcoming;
    upcomingBandEl.hidden = !!(state.tonight && state.tonight.gameSuspended) || (!serverMode() && !isPreview()) || !v || !v.isGame;
    if (upcomingBandEl.hidden) { upcomingEl.innerHTML = ''; return; }
    var h = '<h2 class="tn-big tn-answer">' + esc(longDate(v.date)) + '</h2>';
    if (!v.signedIn || state.changingUpcoming || !v.me || !v.me.rsvp) h += '<p class="tn-small">Sign up a day ahead.</p>';
    if (!v.signedIn) h += signInHtml();
    else if (state.changingUpcoming || !v.me || !v.me.rsvp) h += choiceHtml(true);
    else {
      h += '<p class="upcoming-answer">' + (v.me.rsvp === 'in' ? 'Session Joined' : 'Passed') + '</p>' +
        changeAnswerHtml() + '<p class="tn-error" id="upcomingError"></p>';
    }
    upcomingEl.innerHTML = h + (state.changingUpcoming ? '' : friendsHtml(v)) + (v.signedIn ? '<div class="session-attendance">' + participantsHtml(v, 'Player List') + '</div>' : '');
  }

  function inHtml() {
    return '<h2 class="tn-big tn-answer">You’re in!</h2>' +
      '<p class="tn-small">Stay tuned for the team selection!</p>' +
      changeAnswerHtml() +
      '<p class="tn-error" id="tnError"></p>';
  }

  function outHtml(canChange) {
    return '<h2 class="tn-big tn-answer">Passed</h2>' +
      (canChange ? changeAnswerHtml() : '') +
      '<p class="tn-error" id="tnError"></p>';
  }

  function seeYourTeamHtml() {
    return '<h2 class="see-your">See Your</h2>' +
      '<button class="fdisc beckon" data-act="reveal" type="button" aria-label="Spin the disc to see your team">' +
      DISC + '</button>' +
      '<h2 class="see-team">TEAM!!!</h2>' +
      '<div class="progress" id="tnProg" aria-hidden="true">' + BARS + '</div>' + (sessionStarted(state.tonight) ? '' : changeAnswerHtml());
  }

  function revealHtml(mine) {
    var me = myName();
    var names = (mine.players || mine.members.map(function (n) { return { name: n, position: "c" }; })).slice().sort(function (a, b) {
      return (b.name === me) - (a.name === me) || a.name.localeCompare(b.name);
    });
    /* Same sizes as the "See Your / TEAM!!!" screen it replaces, so the
       words land where the last ones were and the letter drops in below. */
    /* The spaces between the spans are invisible but make screen readers say
       "You are on Team A" rather than "You are onTeamA". */
    return '<h2 class="reveal-head"><span class="see-your">You are on</span> ' +
      '<span class="see-team">Team</span> ' +
      '<span class="team-letter">' + esc(mine.letter) + '</span></h2>' +
      '<ul class="mates">' + names.map(function (p, i) {
        return '<li' + ' class="' + (p.name === me ? 'me ' : '') + (p.lateJoin ? 'late-join' : '') + '"' + ' style="animation-delay:' +
          (reduce ? 0 : 750 + i * 60) + 'ms"><span data-member-name="' + esc(p.name) + '">' + esc(p.name) + '</span>' + (p.lateJoin ? '<small class="late-join-label">New</small>' : '') + '</li>';
      }).join("") + '</ul>' + (sessionStarted(state.tonight) ? '' : '<button class="tn-link" data-act="pass" type="button">Leave this session</button>') +
      '<p class="tn-error" id="tnError"></p>';
  }

  function signInHtml() {
    return '<div class="tn-actions"><a class="btn solid big" href="admin.html"><span>Sign in to join</span></a></div>';
  }

  function renderTonight() {
    updateCountdown();
    if (state.spinning) return;
    var t = state.tonight;
    if ((simulateBeforeStart || simulateAfterStart) && t) t = Object.assign({}, t, { isGame: true, canJoin: simulateBeforeStart && performance.now() - previewClockStarted < 300000 });
    state.sessionStartedShown = sessionStarted(t);
    todayParticipantsEl.hidden = (!serverMode() && !isPreview()) || !t || !t.isGame || !t.signedIn;
    todayParticipantsEl.innerHTML = todayParticipantsEl.hidden ? '' : participantsHtml(t, 'Player List');
    if (simulateAfterStart && (!t || !t.isGame)) return paint(startedHtml());
    if (!serverMode() && !isPreview()) {
      return paint('<p class="eyebrow dim tn-eyebrow">Tonight</p>' +
        '<h2 class="tn-big">Sessions are switched off</h2>' +
        '<p class="tn-small">Game nights need the club server, which this copy of the site is running without.</p>');
    }
    if (!t) return paint('<p class="tn-small">Checking tonight&hellip;</p>');
    if (t.gameSuspended) return paint('<h2 class="tn-big tn-answer">Game unavailable</h2>');
    if (!t.isGame) return paint(noGameHtml());
    if (state.sessionStartedShown) {
      if (t.drawn && t.mine) return paint(revealedAlready(t) ? revealHtml(t.mine) : seeYourTeamHtml());
      return paint(startedHtml());
    }
    if (!t.signedIn) return paint(gameHtml() + signInHtml());

    if (state.changing) return paint(gameHtml() + choiceHtml());
    if (t.drawn) {
      if (!t.mine) return paint(gameHtml() + choiceHtml());
      return paint(revealedAlready(t) ? revealHtml(t.mine) : seeYourTeamHtml());
    }
    if (state.changing || !t.me || !t.me.rsvp) return paint(gameHtml() + choiceHtml());
    return paint(t.me.rsvp === "in" ? inHtml() : outHtml(true));
  }

  function showError(msg, upcoming) {
    var e = el(upcoming ? "upcomingError" : "tnError");
    if (e) e.textContent = msg;
  }

  /* Per person as well as per draw, so a second account on the same phone
     still gets its own spin. */
  function revealId(t) {
    var u = window.FBAuth && FBAuth.user();
    return (u ? u.email : "") + "|" + t.date + ":" + t.draw.at + ":" + (t.mine ? t.mine.letter : "");
  }
  function revealedAlready(t) { return readPref(REVEAL_KEY) === revealId(t); }
  function rememberReveal(t) { writePref(REVEAL_KEY, revealId(t)); }

  function loadTonight() {
    var request = ++state.loadRequest;
    return api("GET", "/game").then(function (v) {
      if (request !== state.loadRequest) return;
      var before = state.tonight && state.tonight.today;
      state.tonight = v;
      state.clockServer = v.serverNow || Date.now();
      state.clockReceived = performance.now();
      state.upcoming = v.upcoming || null;
      state.games = v.games;
      state.loadedAt = Date.now();
      updateCountdown();
      /* Past midnight "tonight" is a new day. A leader who was looking at
         tonight moves on with it instead of staring at yesterday. */
      if (before && v.today !== before) {
        state.changing = false;
        state.changingUpcoming = false;
        if (isAdmin() && state.selected === before) {
          state.selected = v.today;
          state.month = v.today.slice(0, 7);
          refreshLeader();
        }
      }
      renderTonight();
      renderUpcoming();
    }, function (err) {
      if (request !== state.loadRequest) return;
      if (!state.tonight) {
        paint('<h2 class="tn-big">Can’t reach the club</h2><p class="tn-small">' + esc(err.message) + '</p>');
      }
    });
  }

  function answer(status, upcoming) {
    var t = upcoming ? state.upcoming : state.tonight;
    if (!t || !t.canJoin || (!upcoming && sessionStarted(t))) return;
    ++state.loadRequest;   /* discard any read started before this answer */
    /* Asking for notification permission has to start inside the tap itself,
       so it is kicked off before the answer goes to the server. */
    var asking = status === "in" && !isPreview() ? turnOnPush(true) : null;
    state.busy = true;
    api("PUT", "/game/" + t.date + "/rsvp", { status: status }).then(function (v) {
      state.busy = false;
      if (upcoming) { state.changingUpcoming = false; state.upcoming = v; }
      else { state.changing = false; state.tonight = v; }
      state.games = v.games;
      renderTonight();
      renderUpcoming();
      if (asking) asking.then(function () { renderTonight(); });
      loadTonight();  /* update both lists, including any simultaneous joins */
      if (isAdmin()) refreshLeader();
    }, function (err) {
      state.busy = false;
      showError(err.message, upcoming);
      if (err.status === 409) loadTonight();   /* the teams came out meanwhile */
    });
  }

  function spinReveal(disc) {
    var t = state.tonight;
    state.spinning = true;
    if (!reduce) {
      disc.classList.remove("beckon");
      disc.classList.add("spinning");
      var prog = el("tnProg");
      if (prog) prog.classList.add("on");
    }
    window.setTimeout(function () {
      state.spinning = false;
      rememberReveal(t);
      renderTonight();
      /* If a reshuffle landed mid-spin, the page is back on "See Your
         TEAM!!!" for the new draw - no rain over that. */
      var now = state.tonight;
      if (now && now.drawn && now.mine && revealedAlready(now)) discRain();
    }, reduce ? 0 : SPIN_MS);
  }

  /* ------------------------------------------------------------ disc rain --
     The reveal ends with frisbees raining over the whole screen. They pile
     up along the bottom; grab one and throw it, or tap it to flick it back
     into the air. Only the discs catch the pointer, so the page underneath
     stays usable, and after ten seconds they fade and are gone. */

  var raining = false;

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function discRain() {
    if (reduce || raining) return;
    raining = true;
    var LIFE = 10000, FADE = 900, SPAWN_FOR = 4200, GRAVITY = 1900, BOUNCE = 0.42;
    var layer = document.createElement("div");
    layer.className = "rain";
    layer.setAttribute("aria-hidden", "true");
    document.body.appendChild(layer);

    var W = window.innerWidth, H = window.innerHeight;
    var total = Math.round(clamp(W * H / 15000, 28, 70));
    var discs = [], t0 = performance.now(), last = t0;

    function spawn() {
      var size = 30 + Math.random() * 30;
      var d = {
        el: document.createElement("span"), size: size, r: size * 0.42,
        x: Math.random() * W, y: -size - Math.random() * 60,
        vx: (Math.random() - 0.5) * 160, vy: 150 + Math.random() * 250,
        rot: Math.random() * 360, spin: (Math.random() - 0.5) * 540, held: false
      };
      d.el.className = "rain-disc emoji";
      d.el.textContent = "🥏";
      d.el.style.fontSize = d.el.style.width = d.el.style.height = size + "px";
      handle(d);
      layer.appendChild(d.el);
      discs.push(d);
    }

    /* Drag to throw; a tap with no drag flicks it straight up. */
    function handle(d) {
      var trail = [], moved = 0, pid = null;
      d.el.addEventListener("pointerdown", function (e) {
        e.preventDefault();
        pid = e.pointerId;
        try { d.el.setPointerCapture(pid); } catch (err) { /* old browsers */ }
        d.held = true;
        moved = 0;
        d.ox = e.clientX - d.x;
        d.oy = e.clientY - d.y;
        trail = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
        d.el.classList.add("held");
      });
      d.el.addEventListener("pointermove", function (e) {
        if (!d.held || e.pointerId !== pid) return;
        var p = trail[trail.length - 1];
        moved += Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y);
        d.x = e.clientX - d.ox;
        d.y = e.clientY - d.oy;
        trail.push({ x: e.clientX, y: e.clientY, t: performance.now() });
        if (trail.length > 8) trail.shift();
      });
      function release(e) {
        if (!d.held || e.pointerId !== pid) return;
        d.held = false;
        d.el.classList.remove("held");
        if (moved < 8) {
          d.vy = -(1000 + Math.random() * 500);
          d.vx = (Math.random() - 0.5) * 500;
          d.spin = (Math.random() < 0.5 ? -1 : 1) * (720 + Math.random() * 720);
          return;
        }
        /* Throw speed from the last tenth of a second of the drag, so a
           drag that stops before letting go drops rather than flies. */
        var now = performance.now();
        var recent = trail.filter(function (p) { return now - p.t < 100; });
        if (recent.length < 2) { d.vx = d.vy = 0; return; }
        var a = recent[0], b = recent[recent.length - 1], dt = Math.max(16, b.t - a.t) / 1000;
        d.vx = clamp((b.x - a.x) / dt, -3200, 3200);
        d.vy = clamp((b.y - a.y) / dt, -3200, 3200);
        d.spin = d.vx * 0.6;
      }
      d.el.addEventListener("pointerup", release);
      d.el.addEventListener("pointercancel", release);
    }

    /* Discs knock into each other, so they stack instead of overlapping.
       A held disc does not move for anyone - it shoves. */
    function collide() {
      for (var i = 0; i < discs.length; i++) {
        var a = discs[i];
        for (var j = i + 1; j < discs.length; j++) {
          var b = discs[j], dx = b.x - a.x, dy = b.y - a.y, min = a.r + b.r, d2 = dx * dx + dy * dy;
          if (d2 >= min * min || d2 === 0) continue;
          var ia = a.held ? 0 : 1, ib = b.held ? 0 : 1, sum = ia + ib;
          if (!sum) continue;
          var dist = Math.sqrt(d2), nx = dx / dist, ny = dy / dist, overlap = min - dist;
          a.x -= nx * overlap * ia / sum; a.y -= ny * overlap * ia / sum;
          b.x += nx * overlap * ib / sum; b.y += ny * overlap * ib / sum;
          var rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
          if (rel < 0) {
            var imp = -1.35 * rel / sum;
            a.vx -= imp * ia * nx; a.vy -= imp * ia * ny;
            b.vx += imp * ib * nx; b.vy += imp * ib * ny;
          }
        }
      }
    }

    function step(now) {
      var dt = Math.min(0.033, (now - last) / 1000), age = now - t0;
      last = now;
      while (discs.length < total && age >= discs.length / total * SPAWN_FOR) spawn();

      discs.forEach(function (d) {
        if (d.held) { d.vx = d.vy = 0; return; }
        d.vy += GRAVITY * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.rot += d.spin * dt;
        if (d.y + d.r > H) {
          d.y = H - d.r;
          d.vy = Math.abs(d.vy) < 60 ? 0 : -d.vy * BOUNCE;
          d.vx *= 0.94;
          d.spin = d.vx / d.r * 57.3;          /* roll along the floor */
        }
        if (d.x - d.r < 0) { d.x = d.r; d.vx = Math.abs(d.vx) * 0.6; }
        if (d.x + d.r > W) { d.x = W - d.r; d.vx = -Math.abs(d.vx) * 0.6; }
      });
      collide();
      collide();

      discs.forEach(function (d) {
        /* A shove from a neighbour can push a disc through the floor or a
           wall; put it back before it is drawn there. */
        if (!d.held) {
          if (d.y + d.r > H) d.y = H - d.r;
          if (d.x - d.r < 0) d.x = d.r;
          if (d.x + d.r > W) d.x = W - d.r;
        }
        d.el.style.transform = "translate3d(" + (d.x - d.size / 2) + "px," + (d.y - d.size / 2) +
          "px,0) rotate(" + d.rot + "deg)";
      });
      layer.style.opacity = age > LIFE - FADE ? Math.max(0, (LIFE - age) / FADE) : 1;

      if (age >= LIFE) {
        window.removeEventListener("resize", onResize);
        layer.remove();
        raining = false;
        return;
      }
      window.requestAnimationFrame(step);
    }

    function onResize() { W = window.innerWidth; H = window.innerHeight; }
    window.addEventListener("resize", onResize);
    window.requestAnimationFrame(step);
  }

  tonightEl.addEventListener("click", function (e) {
    var b = e.target.closest("[data-act]");
    if (!b || state.busy || state.spinning) return;
    var act = b.getAttribute("data-act");
    if (act === "join") answer("in");
    else if (act === "pass") answer("out");
    else if (act === "change") { state.changing = true; renderTonight(); }
    else if (act === "reveal") spinReveal(b);
  });

  upcomingEl.addEventListener("click", function (e) {
    var b = e.target.closest('[data-act]');
    if (!b || b.disabled || state.busy || state.spinning) return;
    var act = b.getAttribute('data-act');
    if (act === 'join') answer('in', true);
    else if (act === 'pass') answer('out', true);
    else if (act === 'change') { state.changingUpcoming = true; renderUpcoming(); }
  });

  /* ------------------------------------------------------ notifications --
     Web Push: the browser gives us an address at its push service (Google's
     for Chrome, Apple's for Safari), we hand it to the club server, and the
     server pings it when the teams are drawn. On iPhone this only works once
     the site has been added to the Home Screen and opened from there. */

  function pushSupported() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }
  function b64ToBytes(s) {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function askPermission() {
    /* Older Safari takes a callback instead of returning a promise. */
    return new Promise(function (resolve) {
      var r = Notification.requestPermission(resolve);
      if (r && r.then) r.then(resolve);
    });
  }

  function workerReady() {
    return Promise.race([
      navigator.serviceWorker.ready,
      new Promise(function (_, reject) { window.setTimeout(function () { reject(new Error("no worker")); }, 8000); })
    ]);
  }

  function subscribePush() {
    var keyP = push.key ? Promise.resolve(push.key)
      : api("GET", "/push/key").then(function (d) { push.key = d.publicKey; return push.key; });
    return Promise.all([workerReady(), keyP]).then(function (r) {
      var reg = r[0], key = r[1];
      return reg.pushManager.getSubscription().then(function (sub) {
        /* A subscription made for an older server key would be refused by the
           push service, so swap it for a fresh one. */
        var k = sub && sub.options && sub.options.applicationServerKey;
        if (sub && k && bytesToB64(new Uint8Array(k)) !== key) {
          return sub.unsubscribe().then(function () { return null; });
        }
        return sub;
      }).then(function (sub) {
        return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
      });
    }).then(function (sub) {
      return api("POST", "/push/subscribe", { subscription: sub.toJSON() });
    });
  }

  function turnOnPush(fromTap) {
    if (!pushSupported() || !serverMode() || !signedIn()) return Promise.resolve(false);
    var perm = Notification.permission;
    var ask = perm === "default" && fromTap ? askPermission() : Promise.resolve(perm);
    return ask.then(function (p) {
      if (p !== "granted") return false;
      return subscribePush().then(function () { push.subscribed = true; return true; });
    }).catch(function () { return false; });
  }

  /* ----------------------------------------------------------- calendar -- */

  function loadMonth(month) {
    state.month = month;
    return api("GET", "/schedule?month=" + month).then(function (s) {
      if (s.month !== state.month) return;         /* moved on meanwhile */
      state.schedule = s;
      renderCalendar();
    }, function (err) { subEl.textContent = err.message; });
  }

  function renderCalendar() {
    var s = state.schedule;
    if (!s) return;
    var p = s.month.split("-"), y = +p[0], m = +p[1];
    monthEl.textContent = MONTHS[m - 1] + " " + y;
    var count = s.sessions.length;
    subEl.textContent = count ? count + " session" + (count === 1 ? "" : "s") + " this month" : "No sessions this month";

    var byDate = {};
    s.sessions.forEach(function (x) { byDate[x.date] = x; });
    var first = weekday(s.month + "-01");
    var days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    var prevDays = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
    var cells = Math.ceil((first + days) / 7) * 7;

    var html = DOW.map(function (d) { return '<div class="cal-dow" aria-hidden="true">' + d + '</div>'; }).join("");
    for (var i = 0; i < cells; i++) {
      var n = i - first + 1;
      if (n < 1 || n > days) {
        html += '<span class="cal-day out" aria-hidden="true">' + (n < 1 ? prevDays + n : n - days) + '</span>';
        continue;
      }
      var date = s.month + "-" + pad(n), sess = byDate[date], cls = ["cal-day"];
      if (sess) cls.push("s-" + sess.kind);
      if (sess && sess.drawn) cls.push("drawn");
      if (date === s.today) cls.push("today");
      if (date < s.today) cls.push("past");
      if (date === state.selected) cls.push("sel");
      var label = longDate(date) +
        (sess ? (sess.kind === "extra" ? ", extra session" : ", session") +
          (sess.joined ? ", " + sess.joined + " joined" : "") + (sess.drawn ? ", teams drawn" : "")
          : ", no session") + (date === s.today ? ", today" : "");
      html += '<button type="button" class="' + cls.join(" ") + '" data-date="' + date + '" aria-label="' +
        esc(label) + '" aria-pressed="' + (date === state.selected) + '">' + n + '</button>';
    }
    gridEl.innerHTML = html;
  }

  gridEl.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-date]");
    if (!b) return;
    state.selected = b.getAttribute("data-date");
    state.notified = null;
    renderCalendar();
    loadDay();
  });
  el("calPrev").addEventListener("click", function () { loadMonth(shiftMonth(state.month, -1)); });
  el("calNext").addEventListener("click", function () { loadMonth(shiftMonth(state.month, 1)); });
  el("calToday").addEventListener("click", function () {
    var today = state.tonight && state.tonight.today;
    if (!today) return;
    state.selected = today;
    loadMonth(today.slice(0, 7));
    loadDay();
  });

  /* -------------------------------------------------------- selected day -- */

  var dayRequest = 0;
  function loadDay() {
    if (!state.selected) return Promise.resolve();
    var date = state.selected, request = ++dayRequest;
    if (state.day && state.day.date !== date) {
      state.day = null;
      dayEl.innerHTML = '<p class="day-msg">Loading session…</p>';
    }
    return api("GET", "/game?date=" + date).then(function (v) {
      if (request !== dayRequest || v.date !== state.selected || (state.day && state.day.games > v.games)) return;
      state.day = v;
      renderDay();
    }, function (err) {
      if (request === dayRequest && date === state.selected) dayEl.innerHTML = '<p class="day-msg">' + esc(err.message) + '</p>';
    });
  }

  function refreshLeader() {
    if (!isAdmin() || !state.month) return;
    loadMonth(state.month);
    loadDay();
  }

  function genderMark(g) { return g === "f" ? "♀" : g === "m" ? "♂" : "·"; }

  /* Leaders see nicknames next to the real name on the squad list, so
     "Hustin Je" is still recognisably Justin He. */
  function nameHtml(p) {
    var real = p.member && FB.norm(p.member) !== FB.norm(p.name)
      ? ' <span class="real">' + esc(p.member) + '</span>' : '';
    return '<span data-member-name="' + esc(p.member || p.name) + '">' + esc(p.name) + real + '</span>';
  }
  function tierHtml(t) {
    var name = FB.TIER_NAME[t];
    return '<span class="tier ' + esc(t) + '" title="' + esc(name) + '">' + esc(FB.TIER_NAME[t] || t) + '</span>';
  }

  function whoHtml(title, list, passed) {
    var body = list.length
      ? '<ul class="who-list' + (passed ? " passed" : "") + '">' + list.map(function (p) {
          return '<li>' + (passed ? "" : '<span class="g" aria-hidden="true">' + genderMark(p.gender) + '</span>' + tierHtml(p.tier)) +
            nameHtml(p) +
            (!passed && !p.member ? '<span class="unl" title="Not linked to the squad list yet, so they play as unclassified">not on squad list</span>' : '') +
            '</li>';
        }).join("") + '</ul>'
      : '<p class="who-empty">Nobody yet.</p>';
    return '<div><p class="who-hd"><span>' + title + '</span><b>' + list.length + '</b></p>' + body + '</div>';
  }

  function teamLabel(i, labels) {
    return "Team " + LETTERS[i] + (labels && labels[i] ? " · " + labels[i] : "");
  }

  function moveMenu(player, source, teams, labels) {
    if (!isAdmin()) return "";
    return '<select class="move-player" data-assignment="move" data-id="' + esc(player.id) +
      '" aria-label="Move ' + esc(player.name) + ' from ' + esc(teamLabel(source, labels)) + '">' +
      '<option value="">Move</option>' + teams.map(function (_, target) {
        return target === source ? "" : '<option value="' + target + '">' + esc(teamLabel(target, labels)) + '</option>';
      }).join("") + '</select>';
  }

  function teamsHtml(teams, labels) {
    return (Array.isArray(teams) ? teams : []).map(function (team, i) {
      team = Array.isArray(team) ? team.filter(function (player) { return player && typeof player === "object"; }) : [];
      var ordered = team.slice().sort(function (a, b) {
        return a.name.localeCompare(b.name);
      });
      var groups = new Map(), used = new Set(), units = [];
      ordered.forEach(function (p) {
        if (!p.teammateGroupId) return;
        if (!groups.has(p.teammateGroupId)) groups.set(p.teammateGroupId, []);
        groups.get(p.teammateGroupId).push(p);
      });
      ordered.forEach(function (p) {
        if (used.has(p.id)) return;
        var group = p.teammateGroupId && groups.get(p.teammateGroupId);
        var unit = group && group.length > 1 ? group : [p];
        unit.forEach(function (member) { used.add(member.id); });
        units.push(unit);
      });
      var rows = units.map(function (unit) {
        var grouped = unit.length > 1;
        return '<li class="assignment-row' + (grouped ? ' teammate-unit' : '') + '"' + (isAdmin()
          ? ' data-drag-player-id="' + esc(unit[0].id) + '" data-source-team="' + i + '"'
          : '') + '>' + unit.map(function (p) {
            var grade = labels && isAdmin() ? '<small class="player-grade">' + esc(p.grade || "No grade") + '</small>' : '';
            return '<div class="assignment-name' + (p.lateJoin ? ' late-join' : '') + '">' + tierHtml(p.tier) +
              '<div class="assignment-person">' + nameHtml(p) + grade + (p.lateJoin ? '<small class="late-join-label">New</small>' : '') +
              '</div>' + moveMenu(p, i, teams, labels) + '</div>';
          }).join("") + '</li>';
      }).join("");
      var score = isAdmin() ? FB.frisIndex(team) : 0;
      return '<div class="team"' + (isAdmin() ? ' data-team-index="' + i + '"' : '') + ' style="animation-delay:' + (reduce ? 0 : i * 70) + 'ms">' +
        '<div class="team-hd"><span class="nm">' + esc(teamLabel(i, labels)) + '</span><span class="ct">' + team.length + (team.length === 1 ? ' player' : ' players') + '</span><span class="team-index" aria-label="Fris Index ' + score + '">Index ' + score + '</span></div>' +
        '<ol>' + rows + '</ol>' + (team.length ? '' : '<p class="who-empty">Drop a player here</p>') + '</div>';
    }).join("");
  }

  var sortModes = Object.create(null), gradeChoices = Object.create(null);
  function byGrade(v) { return sortModes[v.date] ? sortModes[v.date] === "grade" : !!v.gradeLabels; }
  function gradeEdits(v) {
    var edits = gradeChoices[v.date] || {};
    return v.joined.filter(function (p) { return edits[p.id] && edits[p.id] !== p.grade; })
      .map(function (p) { return { id: p.id, grade: edits[p.id] }; });
  }
  function gradeSummary(draft) {
    var counts = draft.gradeLabels.map(function (grade, i) {
      return '<span>' + esc(grade) + ' <b>' + draft.teams[i].length + '</b></span>';
    }).join("");
    return (counts ? '<div class="grade-counts"><small>Next draw</small>' + counts + '</div>' : '') +
      (draft.error ? '<p>' + esc(draft.error) + '</p>' : '<p>One team per grade. Teammate and separation rules apply only to Balanced.</p>') +
      (draft.missing ? '<p>' + draft.missing + ' without a grade. They’ll join the smallest teams.</p>' : '');
  }
  function gradeEditor(v, draft) {
    var edits = gradeChoices[v.date] || {};
    return '<div class="grade-summary" aria-live="polite">' + gradeSummary(draft) + '</div>' +
      '<details class="grade-editor"' + (draft.error && v.joined.length ? ' open' : '') + '><summary>Review grades · ' + v.joined.length + ' joined</summary>' +
      '<p>Changes apply to this session when you spin the disc.</p><div>' +
      v.joined.map(function (p) {
        var selected = edits[p.id] || p.grade;
        return '<label><span>' + esc(p.name) + '</span><select data-grade-id="' + esc(p.id) + '">' +
          (!p.grade ? '<option value="">No grade</option>' : '') +
          FB.gradeLevels.map(function (level) {
            return '<option' + (selected === level ? ' selected' : '') + '>' + level + '</option>';
          }).join("") + '</select></label>';
      }).join("") + '</div></details>';
  }

  // The balanced draw retains its two- and four-team options.
  function suggestedTeams(joined) { return joined >= 20 ? 4 : 2; }

  function teamCount(joined) {
    var n = state.teamsWanted || suggestedTeams(joined);
    return n === 4 ? 4 : 2;
  }

  function previewText(joined, n) {
    if (joined < n) return joined + " joined — not enough for " + n + " teams";
    var base = Math.floor(joined / n), extra = joined % n, sizes = [];
    for (var i = 0; i < n; i++) sizes.push(base + (i < extra ? 1 : 0));
    return joined + " joined → " + sizes.join(" / ") + " per team";
  }

  var separateChoices = Object.create(null);
  function separatePairs(v) { return separateChoices[v.date] || v.separatePairs || []; }
  function separationHtml(v) {
    var people = v.joined || [], pairs = separatePairs(v);
    var options = '<option value="">Choose player</option>' + people.map(function(p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('');
    return '<div class="separate-teams"><h4>不同队</h4><div class="separate-controls"><select aria-label="First player" data-separate-first>' + options + '</select><select aria-label="Keep separate from" data-separate-second>' + options + '</select><button type="button" data-act="separate-add">Add</button></div><ul>' + pairs.map(function(pair, i) { return '<li>' + pair.map(function(id) { var p = people.find(function(p) { return p.id === id; }); return esc(p ? p.name : 'Not attending'); }).join(' / ') + ' <button type="button" data-act="separate-remove" data-pair="' + i + '">Remove</button></li>'; }).join('') + '</ul><p class="separate-error" role="status"></p></div>';
  }
  var preferredTeamChoices = Object.create(null);
  function preferredTeamsEnabled(v) { return Object.prototype.hasOwnProperty.call(preferredTeamChoices, v.date) ? preferredTeamChoices[v.date] : !!v.gradeLabels || v.preferredTeamsEnabled !== false; }
  function drawZoneHtml(v) {
    var joined = (v.joined || []).length;
    var h = '<div class="draw-zone">';
    var hasTeams = !!(v.drawn || v.hasDraft);

    if (!isAdmin()) {
      if (v.drawn && v.teams) {
        return h + '<p class="eyebrow">Tonight’s teams</p><div class="teams-grid">' + teamsHtml(v.teams, v.gradeLabels) + '</div></div>';
      }
      return h + '<p class="day-msg">An admin spins the disc to draw tonight’s teams. ' +
        'Everyone who joined gets a notification when they do.</p></div>';
    }

    var draft = byGrade(v) ? FB.gradeDraft(v.joined, gradeEdits(v)) : null;
    var n = draft ? draft.teams.length : teamCount(joined);
    var disabled = draft ? draft.error : joined < n;
    h += '<div class="sort-label">' + (hasTeams ? "Reshuffle" : "Sort teams") + '</div>' +
      '<div class="sort-modes" role="group" aria-label="Sort teams by">' +
      '<button type="button" data-act="mode" data-mode="fair" aria-pressed="' + !draft + '">Balanced</button>' +
      '<button type="button" data-act="mode" data-mode="grade" aria-pressed="' + !!draft + '">By grade</button></div>' +
      '<button class="fdisc' + (state.landed ? " landed" : "") + '" data-act="draw" type="button" aria-label="' +
      (draft ? "Draw teams by grade" : (hasTeams ? "Create a new draft of " : "Draw ") + n + " teams") +
      '"' + (disabled ? " disabled" : "") + '>' + DISC + '</button>' +
      '<div class="progress" id="drawProg" aria-hidden="true">' + BARS + '</div>';
    if (draft) {
      h += gradeEditor(v, draft);
    } else {
      h += '<p class="draw-preview">' + esc(previewText(joined, n)) + '</p>' +
        '<div class="steps" role="group" aria-label="Choose 2 or 4 teams">';
      [2, 4].forEach(function (k) {
        h += '<button type="button" data-act="n" data-n="' + k + '" aria-pressed="' + (k === n) + '"' + (joined < k ? ' disabled' : '') + '><span>' + k + '</span></button>';
      });
      h += '</div>';
      h += '<button type="button" class="preferred-team-toggle" data-act="preferred-team-toggle" role="switch" aria-checked="' + preferredTeamsEnabled(v) + '"><span>Preferred Teammate</span><span class="preferred-team-track" aria-hidden="true"></span></button>';
      h += separationHtml(v);
    }
    h += '<p class="tn-error" id="drawError" role="alert"></p>';

    if (hasTeams && v.teams) {
      if (v.hasDraft) {
        h += '<p class="shared-banner"><b>Unpublished draft.</b> Only admins can see these teams. Publish when ready to notify players.</p>';
      } else {
        h += '<p class="shared-banner"><b>Teams are published.</b> ' +
          (state.notified == null ? "Players can see their teams"
            : state.notified === 0 ? "No player devices were notified"
            : state.notified + " device" + (state.notified === 1 ? "" : "s") + " notified") + '</p>';
      }
      h += '<p class="move-hint">Drag a row between teams or use Move for one player.' +
        (v.drawn ? ' Moving a player returns the teams to draft.' : '') + '</p>';
      h += '<div class="teams-grid">' + teamsHtml(v.teams, v.gradeLabels) + '</div><div class="row draw-actions">';
      if (v.hasDraft) {
        h += '<button class="btn solid" data-act="publish" type="button"' + '' + '><span>Publish teams</span></button>';
      } else {
        h += '<button class="btn danger" data-act="undraw" type="button"><span>Take teams back</span></button>';
      }
      h += '</div>';
    }
    return h + '</div>';
  }

  function renderDay() {
    if (state.spinning && state.busy) return;
    if (memberDrag) { pendingDayRender = true; return; }
    pendingDayRender = false;
    var v = state.day;
    if (!v) return;
    var past = v.date < v.today, isToday = v.date === v.today;
    var tag = !v.isGame ? '<span class="stag">No session</span>'
      : v.kind === "extra" ? '<span class="stag extra">Extra session</span>'
      : '<span class="stag regular">Tue / Thu</span>';
    if (v.drawn) tag += ' <span class="stag">Teams out</span>';
    else if (v.hasDraft) tag += ' <span class="stag">Draft</span>';
    var h = '<div class="day-hd"><h3 class="day-title">' + (isToday ? "Tonight &middot; " : "") + esc(longDate(v.date)) +
      '</h3><div>' + tag + '</div></div>';

    if (!v.isGame) {
      if (!past) h += '<div class="row day-actions"><button class="btn solid" data-act="add" type="button"><span>Schedule a session</span></button></div>';
    } else {
      h += '<div class="day-cols">' + whoHtml("Joined", v.joined || [], false) + whoHtml("Passing", v.passed || [], true) + '</div>';
      if (isToday) h += drawZoneHtml(v);
      else if (past && isAdmin() && v.teams) {
        h += '<div class="draw-zone"><div class="teams-grid">' + teamsHtml(v.teams, v.gradeLabels) + '</div><p class="tn-error" id="drawError"></p></div>';
      }
      if (!past) h += '<div class="row day-actions"><button class="btn danger" data-act="remove" type="button"><span>Call off this session</span></button></div>';
    }
    dayEl.innerHTML = h;
    state.landed = false;
  }

  function scheduleChange(action) {
    var v = state.day;
    if (action === "remove") {
      var j = (v.joined || []).length;
      var msg = "Call off the session on " + longDate(v.date) + "?";
      if (j) msg += "\n\n" + j + (j === 1 ? " player has" : " players have") + " joined. Their answers" +
        (v.drawn ? " and the teams" : "") + " will be deleted.";
      if (!window.confirm(msg)) return;
    }
    state.busy = true;
    api("POST", "/schedule", { date: v.date, action: action }).then(function () {
      state.busy = false;
      refreshLeader();
      loadTonight();
    }, function (err) {
      state.busy = false;
      window.alert(err.message);
    });
  }

  // The calendar can change while a draw spins or a save is in flight.
  // An older response must never replace another date's session controls.
  function finishTeamChange(view, landed) {
    state.busy = false;
    if (state.selected === view.date && (!state.day || state.day.games <= view.games)) {
      state.day = view;
      state.games = view.games;
      state.notified = view.notifying == null ? null : view.notifying;
      state.landed = !!landed;
    }
    renderDay();
    loadMonth(state.month);
    loadTonight();
  }

  function throwDisc(disc) {
    var v = state.day, grades = byGrade(v), edits = gradeEdits(v);
    var n = grades ? FB.gradeDraft(v.joined, edits).teams.length : teamCount(v.joined.length);
    if ((v.drawn || v.hasDraft) && !window.confirm("Create a new unpublished draft of " + n + " teams? Players will only see the teams after you publish.")) return;
    state.busy = true;
    state.spinning = true;
    disc.classList.remove("landed");
    disc.classList.add("spinning");
    var prog = el("drawProg");
    if (prog) prog.classList.add("on");
    var started = Date.now();
    function settle() {
      var left = reduce ? 0 : SPIN_MS - (Date.now() - started);
      return new Promise(function (r) { window.setTimeout(r, Math.max(0, left)); });
    }
    var request = grades ? { mode: "grade", gradeEdits: edits } : {
      n: n, preferredTeamsEnabled: preferredTeamsEnabled(v),
      separatePairs: separatePairs(v).filter(function (pair) {
        return pair.every(function (id) { return v.joined.some(function (p) { return p.id === id; }); });
      })
    };
    api("POST", "/game/" + v.date + "/draw", request).then(function (res) {
      if (grades) delete gradeChoices[v.date];
      settle().then(function () {
        state.spinning = false;
        finishTeamChange(res, true);
      });
    }, function (err) {
      settle().then(function () {
        state.busy = false;
        state.spinning = false;
        renderDay();
        var e = el("drawError");
        if (e && v.date === state.selected) e.textContent = err.message;
      });
    });
  }

  function publishTeams() {
    if (!isAdmin() || state.busy || state.spinning || !state.day || !state.day.hasDraft) return;
    state.busy = true;
    api("POST", "/game/" + state.day.date + "/publish", {}).then(function (v) {
      finishTeamChange(v);
    }, function (err) {
      state.busy = false;
      loadDay().then(function () {
        var error = el("drawError");
        if (error) error.textContent = err.message;
      });
    });
  }

  function takeBack() {
    var isDraft = !!(state.day && state.day.hasDraft);
    if (!window.confirm(isDraft ? "Discard this unpublished draft? Players have not been notified." : "Take tonight’s teams back? Join / I’ll pass opens again for everyone.")) return;
    state.busy = true;
    api("DELETE", "/game/" + state.day.date + "/draw").then(function (v) {
      finishTeamChange(v);
    }, function (err) {
      state.busy = false;
      window.alert(err.message);
    });
  }

  dayEl.addEventListener("click", function (e) {
    var b = e.target.closest("[data-act]");
    if (!b || b.disabled || state.busy || state.spinning) return;
    var act = b.getAttribute("data-act");
    if (act === "add" || act === "remove") scheduleChange(act);
    else if (act === "separate-add") {
      var first = dayEl.querySelector('[data-separate-first]').value, second = dayEl.querySelector('[data-separate-second]').value;
      var pairs = separatePairs(state.day).slice();
      if (!first || !second || first === second) { dayEl.querySelector('.separate-error').textContent = '请选择两个不同的人'; return; }
      if (!pairs.some(function(pair) { return pair.indexOf(first) >= 0 && pair.indexOf(second) >= 0; })) pairs.push([first, second]);
      separateChoices[state.day.date] = pairs; renderDay();
    }
    else if (act === "separate-remove") { separateChoices[state.day.date] = separatePairs(state.day).filter(function(_, i) { return i !== +b.getAttribute('data-pair'); }); renderDay(); }
    else if (act === "preferred-team-toggle") { preferredTeamChoices[state.day.date] = !preferredTeamsEnabled(state.day); renderDay(); }
    else if (act === "mode") {
      sortModes[state.day.date] = b.getAttribute("data-mode");
      renderDay();
      dayEl.querySelector('.sort-modes [aria-pressed="true"]').focus({ preventScroll: true });
    }
    else if (act === "draw") throwDisc(b);
    else if (act === "publish") publishTeams();
    else if (act === "undraw") takeBack();
    else if (act === "n") { state.teamsWanted = +b.getAttribute("data-n"); renderDay(); }
  });

  dayEl.addEventListener("change", function (e) {
    var input = e.target, v = state.day;
    if (!input.matches("[data-grade-id], [data-assignment]") || !isAdmin() || !v) return;
    if (state.busy || state.spinning) {
      input.value = input.dataset.gradeId ? (gradeChoices[v.date] || {})[input.dataset.gradeId] ||
        v.joined.find(function (p) { return p.id === input.dataset.gradeId; }).grade || "" : "";
      return;
    }
    if (input.matches("[data-grade-id]")) {
      if (!gradeChoices[v.date]) gradeChoices[v.date] = Object.create(null);
      gradeChoices[v.date][input.dataset.gradeId] = input.value;
      var draft = FB.gradeDraft(v.joined, gradeEdits(v));
      dayEl.querySelector(".grade-summary").innerHTML = gradeSummary(draft);
      dayEl.querySelector('[data-act="draw"]').disabled = !!draft.error;
    } else if (input.matches('[data-assignment="move"]') && input.value !== "") {
      updateAssignment({ id: input.dataset.id, team: Number(input.value), individual: true });
    }
  });

  function updateAssignment(body) {
    if (!isAdmin() || state.busy || state.spinning || !state.day) return;
    var date = state.day.date;
    state.busy = true;
    dayEl.querySelectorAll('[data-assignment]').forEach(function (button) { button.disabled = true; });
    api("PUT", "/game/" + date + "/assignment", body).then(function (v) {
      finishTeamChange(v);
    }, function (err) {
      state.busy = false;
      loadDay().then(function () {
        var error = el("drawError");
        if (error) error.textContent = err.message;
      });
    });
  }

  dayEl.addEventListener("click", function (e) {
    var button = e.target.closest('button[data-assignment="position"]');
    if (!button || button.disabled) return;
    if (button.getAttribute("aria-pressed") === "true") return;
    updateAssignment({ id: button.getAttribute("data-id"), position: button.getAttribute("data-position") });
  });

  var memberDrag = null, pendingDayRender = false;
  function clearDropTargets() {
    dayEl.querySelectorAll(".team.drop-target").forEach(function (node) {
      node.classList.remove("drop-target");
    });
  }
  function finishMemberDrag() {
    var drag = memberDrag;
    memberDrag = null;
    clearDropTargets();
    if (!drag) return null;
    drag.row.classList.remove("dragging");
    if (drag.ghost) drag.ghost.remove();
    try {
      if (drag.row.hasPointerCapture && drag.row.hasPointerCapture(drag.pointer)) drag.row.releasePointerCapture(drag.pointer);
    } catch (ignore) { /* Pointer may already have been released by the browser. */ }
    return drag;
  }
  function teamAtPoint(x, y) {
    var hit = document.elementFromPoint(x, y);
    var team = hit && hit.closest(".team[data-team-index]");
    return team && dayEl.contains(team) ? Number(team.getAttribute("data-team-index")) : null;
  }
  function cancelMemberDrag(e) {
    if (e && memberDrag && e.pointerId !== undefined && e.pointerId !== memberDrag.pointer) return;
    finishMemberDrag();
    if (pendingDayRender) renderDay();
  }
  // Pointer events work in embedded browsers and on touch screens without native drag conflicts.
  dayEl.addEventListener("dragstart", function (e) {
    if (e.target.closest(".assignment-row")) e.preventDefault();
  });
  dayEl.addEventListener("pointerdown", function (e) {
    if (e.target.closest("select, button")) return;
    var row = e.target.closest('.assignment-row[data-drag-player-id]');
    if (!row || e.button !== 0 || !e.isPrimary || !isAdmin() || state.busy || state.spinning) return;
    e.preventDefault();
    finishMemberDrag();
    memberDrag = { row: row, pointer: e.pointerId, id: row.getAttribute("data-drag-player-id"),
      source: Number(row.getAttribute("data-source-team")), x: e.clientX, y: e.clientY, target: null };
    try { if (row.setPointerCapture) row.setPointerCapture(e.pointerId); } catch (ignore) { /* Window listeners still track the drag. */ }
  });
  window.addEventListener("pointermove", function (e) {
    var drag = memberDrag;
    if (!drag || e.pointerId !== drag.pointer) return;
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      drag.ghost = document.createElement("div");
      drag.ghost.className = "assignment-drag-preview";
      drag.ghost.textContent = Array.from(drag.row.querySelectorAll(".assignment-person [data-member-name]"))
        .map(function (name) { return name.textContent; }).join(" + ");
      drag.ghost.setAttribute("aria-hidden", "true");
      document.body.appendChild(drag.ghost);
      drag.row.classList.add("dragging");
    }
    e.preventDefault();
    drag.ghost.style.left = (e.clientX + 12) + "px";
    drag.ghost.style.top = (e.clientY + 12) + "px";
    clearDropTargets();
    drag.target = teamAtPoint(e.clientX, e.clientY);
    if (drag.target === drag.source) drag.target = null;
    if (drag.target !== null) {
      var targetTeam = dayEl.querySelector('.team[data-team-index="' + drag.target + '"]');
      if (targetTeam) targetTeam.classList.add("drop-target");
    }
  });
  window.addEventListener("pointerup", function (e) {
    if (!memberDrag || e.pointerId !== memberDrag.pointer) return;
    var target = teamAtPoint(e.clientX, e.clientY);
    var drag = finishMemberDrag();
    if (drag.ghost && target !== null && target !== drag.source) updateAssignment({ id: drag.id, team: target });
    else if (pendingDayRender) renderDay();
  });
  window.addEventListener("pointercancel", cancelMemberDrag);
  window.addEventListener("blur", cancelMemberDrag);

  /* "Show skill levels" - a leader's own choice, remembered on this device. */
  function applyTiers(on) {
    bandEl.classList.toggle("tiers-on", on);
    toggleEl.checked = on;
  }
  function applyIndex(on) {
    bandEl.classList.toggle("indexes-on", on);
    indexToggleEl.checked = on;
  }
  function syncTierVisibility() {
    var allowed = isAdmin();
    toggleEl.closest("label").hidden = !allowed;
    indexToggleEl.closest("label").hidden = !allowed;
    applyTiers(allowed && readPref(TIERS_KEY) === "1");
    applyIndex(allowed && readPref(INDEX_KEY) === "1");
  }
  toggleEl.addEventListener("change", function () {
    if (!isAdmin()) { syncTierVisibility(); return; }
    var on = toggleEl.checked;
    writePref(TIERS_KEY, on ? "1" : "0");
    applyTiers(on);
  });
  indexToggleEl.addEventListener("change", function () {
    if (!isAdmin()) { syncTierVisibility(); return; }
    var on = indexToggleEl.checked;
    writePref(INDEX_KEY, on ? "1" : "0");
    applyIndex(on);
  });
  syncTierVisibility();

  /* ------------------------------------------------------------- polling --
     Every few seconds ask only for the counters. When the sessions counter
     moves - someone answered, the teams were drawn, a date changed - fetch
     the details again. A player looking at "You're In!" flips to the disc
     on their own, no reload needed. */

  function refreshAll() {
    loadTonight();
    if (isAdmin()) refreshLeader();
  }

  function poll() {
    if (state.tonight && sessionStarted(state.tonight) !== state.sessionStartedShown) {
      renderTonight();
      if (serverMode()) loadTonight();
    }
    if (!serverMode() || document.hidden) return;
    /* Past midnight, "tonight" is a different day even if nothing changed. */
    if (Date.now() - state.loadedAt > 5 * 60 * 1000) return refreshAll();
    api("GET", "/version").then(function (d) {
      if (d.games !== state.games || d.version !== state.rosterVersion) {
        state.games = d.games;
        state.rosterVersion = d.version;
        refreshAll();
      }
    }, function () { /* offline: try again next time */ });
  }

  /* --------------------------------------------------------------- start -- */

  function boot() {
    syncTierVisibility();
    if (isPreview()) {
      bandEl.hidden = !isAdmin();
      loadTonight().then(function () {
        if (!isAdmin() || !state.tonight) return;
        state.selected = state.selected || state.tonight.today;
        state.month = state.month || state.tonight.today.slice(0, 7);
        refreshLeader();
      });
      return;
    }
    var leader = serverMode() && isAdmin();
    bandEl.hidden = !leader;
    if (!serverMode()) { renderTonight(); renderUpcoming(); return; }
    state.changing = false;
    state.changingUpcoming = false;
    loadTonight().then(function () {
      if (!leader || !state.tonight) return;
      if (!state.month) {
        state.selected = state.tonight.today;
        state.month = state.tonight.today.slice(0, 7);
      }
      refreshLeader();
    });
    /* Fetch the push key now, not after the tap: Safari only lets a page
       subscribe close to the tap itself, and a network wait in between can
       lose it. */
    if (signedIn() && pushSupported() && Notification.permission !== "denied" && !push.key) {
      api("GET", "/push/key").then(function (d) { push.key = d.publicKey; }, function () { /* fetched on tap instead */ });
    }
    /* Already allowed on this device: quietly make sure the server has it. */
    if (signedIn() && pushSupported() && Notification.permission === "granted") {
      turnOnPush(false).then(function () { renderTonight(); });
    }
  }

  if (window.FBAuth) FBAuth.onChange(boot);
  window.setInterval(poll, Math.max(3, SRV.syncSeconds || 10) * 1000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) poll(); });
  boot();
})();
