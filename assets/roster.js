/* ==========================================================================
   FRISBEING UF - members page
   ========================================================================== */
(function () {
  "use strict";

  if (!(window.FBAuth && FBAuth.user()) && !(window.FBPreview && FBPreview.signedIn && FBPreview.signedIn())) {
    window.location.replace("admin.html");
    return;
  }

  var el = function (id) { return document.getElementById(id); };
  var roster = [];
  var newTier = "I";
  var newGender = "";
  var newPosition = "c";
  var tierFilter = "all";
  var attendanceCounts = Object.create(null);
  var walkInCounts = Object.create(null);
  var attendanceFrequencies = Object.create(null);
  var suspensionStates = Object.create(null);
  var filterRequest = 0;
  var displayedTier = Object.create(null);
  var statusSaving = 0, statusRevision = 0, statusRefreshing = false;

  var isAdmin = function () { return window.FBAuth && FBAuth.isAdmin(); };

  var listEl = el("memberList"),
      headingEl = el("squadHeading"),
      rosInput = el("rosterInput"),
      rosReport = el("rosterReport"),
      addReport = el("addReport");
  var existingTeamsPanel = el("existingTeamsPanel");
  var existingTeamsList = el("existingTeamsList");
  var existingTeamsReport = el("existingTeamsReport");

  function loadExistingTeams() {
    if (!existingTeamsPanel || !isAdmin()) {
      if (existingTeamsPanel) existingTeamsPanel.hidden = true;
      return;
    }
    existingTeamsPanel.hidden = false;
    var hadContent = existingTeamsList.children.length > 0;
    if (!hadContent) existingTeamsList.innerHTML = '<div class="empty">Loading teams…</div>';
    existingTeamsReport.innerHTML = "";
    FBStore._request("/teammate-groups").then(function (data) {
      var teams = Array.isArray(data.teams) ? data.teams : [];
      existingTeamsList.innerHTML = "";
      if (!teams.length) {
        existingTeamsList.innerHTML = '<div class="empty">There are no teams yet.</div>';
        return;
      }
      teams.forEach(function (team, index) {
        var row = document.createElement("div");
        row.className = "existing-team-row";
        var title = document.createElement("span");
        title.className = "existing-team-title";
        title.textContent = "Team " + (index + 1);
        var names = document.createElement("span");
        names.className = "existing-team-members";
        names.textContent = (team.members || []).map(function (member) { return member.name; }).join(" · ");
        row.appendChild(title);
        row.appendChild(names);
        existingTeamsList.appendChild(row);
      });
    }).catch(function (err) {
      if (!hadContent) existingTeamsList.innerHTML = "";
      existingTeamsReport.innerHTML = '<div class="rep bad"><b>Could not load teams.</b> ' +
        esc(err && err.message ? err.message : "The server did not respond.") + "</div>";
    });
  }

  if (el("refreshExistingTeams")) el("refreshExistingTeams").addEventListener("click", loadExistingTeams);

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function say(target, entries) {
    target.innerHTML = "";
    entries.forEach(function (e) {
      var d = document.createElement("div");
      d.className = "rep " + (e.kind || "good");
      d.innerHTML = e.html;
      target.appendChild(d);
    });
  }

  function list(items, max) {
    max = max || 12;
    var shown = items.slice(0, max).map(function (i) { return "<li>" + esc(i) + "</li>"; }).join("");
    if (items.length > max) shown += "<li>and " + (items.length - max) + " more</li>";
    return "<ul>" + shown + "</ul>";
  }

  function rosterToText(list_) {
    var word = FB.TIER_NAME;
    var gword = { f: "girl", m: "boy" };
    return list_.map(function (m) {
      /* keep gender in the export so it round-trips through load / paste */
      return m.name + (m.gender && gword[m.gender] ? "_" + gword[m.gender] : "") + "_" + word[m.tier] + "_" + FB.POSITION_NAME[FB.position(m)];
    }).join("\n");
  }

  function memberKey(member) { return FB.norm(member.name); }

  /* Keep a row in its current tier group while its controls are being edited.
     Refresh list is the explicit point at which the visible order is updated. */
  function syncDisplayedTiers() {
    var present = Object.create(null);
    roster.forEach(function (member) {
      var key = memberKey(member);
      present[key] = true;
      if (!(key in displayedTier)) displayedTier[key] = member.tier;
    });
    Object.keys(displayedTier).forEach(function (key) {
      if (!present[key]) delete displayedTier[key];
    });
  }

  function refreshDisplayedTiers() {
    displayedTier = Object.create(null);
    syncDisplayedTiers();
  }

  function sortedMembers() {
    syncDisplayedTiers();
    var rank = { A: 0, I: 1, B: 2, U: 3 };
    return roster.filter(function (member) {
      return tierFilter === "all" || tierFilter === "tier" || ((tierFilter === "attendance" || tierFilter === "rate" || tierFilter === "status") && isAdmin()) || displayedTier[memberKey(member)] === tierFilter;
    }).sort(function (a, b) {
      var attendanceOrder = tierFilter === "attendance" && isAdmin()
        ? (attendanceCounts[memberKey(b)] || 0) - (attendanceCounts[memberKey(a)] || 0) : 0;
      var tierOrder = tierFilter === "tier"
        ? (rank[displayedTier[memberKey(a)]] ?? 4) - (rank[displayedTier[memberKey(b)]] ?? 4)
        : 0;
      var rateOrder = 0;
      if (tierFilter === "rate" && isAdmin()) {
        var aRate = attendanceFrequencies[memberKey(a)], bRate = attendanceFrequencies[memberKey(b)];
        var aValid = !!aRate && aRate.total > 0, bValid = !!bRate && bRate.total > 0;
        rateOrder = Number(bValid) - Number(aValid) || (aValid && bValid ? bRate.joined * aRate.total - aRate.joined * bRate.total : 0);
      }
      return rateOrder || attendanceOrder || tierOrder || a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
  }

  var filterEl = el("rosterFilters");
  function applyMemberDetails(data) {
    attendanceCounts = Object.create(null);
    (data.members || []).forEach(function (member) {
      attendanceFrequencies[memberKey(member)] = member.attendanceFrequency || null;
      suspensionStates[memberKey(member)] = { canSuspend: !!member.canSuspend, suspended: !!member.gameSuspended };
      attendanceCounts[memberKey(member)] = Math.max(0, Number(member.attendanceCount) || 0);
      walkInCounts[memberKey(member)] = Math.max(0, Number(member.walkInCount) || 0);
    });
  }
  function statusReport(message, error) {
    var report = el("memberStatusReport");
    report.hidden = !message; report.textContent = message || "";
    report.classList.toggle("is-error", !!error);
  }
  function updateStatusSummary() {
    var suspended = roster.filter(function(m) { return (suspensionStates[memberKey(m)] || {}).suspended; }).length;
    el("memberStatusSummary").textContent = (roster.length - suspended) + " Active · " + suspended + " Suspended";
  }
  function refreshMemberStatuses() {
    if (tierFilter !== "status" || !isAdmin() || statusSaving || statusRefreshing || (document.activeElement && document.activeElement.matches(".member-status-select"))) return;
    var request = filterRequest, revision = statusRevision;
    statusRefreshing = true;
    FBStore._request("/roster-attendance").then(function(data) {
      if (request !== filterRequest || revision !== statusRevision || statusSaving || tierFilter !== "status" || !isAdmin() || (document.activeElement && document.activeElement.matches(".member-status-select"))) return;
      applyMemberDetails(data); paint();
    }).catch(function(error) {
      if (tierFilter === "status" && isAdmin()) statusReport(error.message || "Could not refresh member statuses.", true);
    }).finally(function() { statusRefreshing = false; });
  }
  filterEl.addEventListener("click", function (event) {
    var button = event.target.closest("button[data-tier-filter]");
    if (!button || !isAdmin()) return;
    var requestId = ++filterRequest;
    var selected = button.getAttribute("data-tier-filter");
    if (statusSaving) return;
    if (selected !== "attendance" && selected !== "rate" && selected !== "status") { tierFilter = selected; paint(); return; }
    button.disabled = true;
    FBStore._request("/roster-attendance").then(function (data) {
      if (requestId !== filterRequest || !isAdmin()) return;
      applyMemberDetails(data);
      statusReport("");
      tierFilter = selected;
      paint();
    }).catch(function (error) {
      if (requestId === filterRequest) {
        if (selected === "status") statusReport(error.message || "Could not load member statuses.", true);
        else say(rosReport, [{ kind: "bad", html: esc(error.message || "Could not load attendance.") }]);
      }
    }).finally(function () { button.disabled = false; });
  });
  el("refreshMemberOrder").addEventListener("click", function () {
    refreshDisplayedTiers();
    if (tierFilter === "status") { refreshMemberStatuses(); return; }
    paint();
  });

  function save(report) {
    paint();
    return FBStore.saveRoster(roster).then(function (r) {
      if (report && FBStore.serverMode()) {
        say(report, [{ html: "<b>Saved to the server.</b> Everyone sees it within a few seconds." }]);
      }
      paint();
      return r;
    }, function (err) {
      say(report || rosReport, [{ kind: "bad",
        html: "<b>Could not save.</b> " + esc(err && err.message ? err.message : "The server did not respond.") }]);
      throw err;
    });
  }

  /* ------------------------------------------------------------- paint -- */

  function paint() {
    if (!isAdmin()) { tierFilter = "all"; attendanceCounts = Object.create(null); }
    el("memberStatusInfo").hidden = tierFilter !== "status" || !isAdmin();
    if (!isAdmin()) statusReport("");
    if (tierFilter === "status") updateStatusSummary();
    var n = roster.length;

    /* A leader can edit all day and wonder why nobody else sees it. Say so. */
    var warn = el("unpublished");
    if (warn) {
      var pending = isAdmin() && !FBStore.serverMode() && FBStore.hasLocalEdits();
      warn.hidden = !pending;
      if (pending) {
        warn.innerHTML = '<div class="rep warn"><b>These changes are only on this device.</b> ' +
          'They will not appear to other members until the website roster is updated.</div>';
      }
    }

    var by = { A: 0, I: 0, B: 0, U: 0 };
    var gcount = { f: 0, m: 0, u: 0 };
    roster.forEach(function (m) {
      by[m.tier]++;
      gcount[m.gender === "f" ? "f" : m.gender === "m" ? "m" : "u"]++;
    });
    headingEl.textContent = n
      ? n + "+" + (n === 1 ? " member" : " members")
      : "Nobody yet";

    /* Tell the leader whether gender-balancing can actually run yet. */
    var gnote = el("genderNote");
    if (gnote) {
      if (!n || !isAdmin()) { gnote.hidden = true; }
      else if (gcount.u === 0) {
        gnote.hidden = false;
        gnote.innerHTML = '<div class="rep good">Gender is set for everyone (' +
          gcount.f + ' girls, ' + gcount.m + ' boys). The sorter balances size, skill, gender and position.</div>';
      } else if (gcount.u === n) {
        gnote.hidden = false;
        gnote.innerHTML = '<div class="rep warn"><b>No genders set yet.</b> ' +
          'Tap &#9792; or &#9794; on each member so the sorter can balance boys and girls. ' +
          'Until then it balances by skill only.</div>';
      } else {
        gnote.hidden = false;
        gnote.innerHTML = '<div class="rep warn"><b>' + gcount.u + ' of ' + n +
          ' still need a gender</b> (' + gcount.f + ' girls, ' + gcount.m + ' boys set). ' +
          'Members without one are spread evenly but not counted as boys or girls.</div>';
      }
    }

    listEl.innerHTML = "";
    if (!n) {
      var e = document.createElement("div");
      e.className = "empty";
      e.textContent = "No members yet. Paste your roster above, or load the demo squad to try the sorter.";
      listEl.appendChild(e);
      return;
    }

    Array.prototype.forEach.call(filterEl.querySelectorAll("button[data-tier-filter]"), function (button) {
      button.setAttribute("aria-pressed", String(button.getAttribute("data-tier-filter") === tierFilter));
    });
    var shownMembers = sortedMembers();
    if (!shownMembers.length) {
      var empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "No members in this tier.";
      listEl.appendChild(empty);
    }
    shownMembers.forEach(function (m) {
      var row = document.createElement("div");
      row.className = "member" + (isAdmin() && (tierFilter === "attendance" || tierFilter === "rate") ? " attendance-row" : "");

      var nm = document.createElement("span");
      nm.className = "nm";
      nm.setAttribute("data-member-name", m.name);
      nm.textContent = m.name;
      if (isAdmin() && (tierFilter === "attendance" || tierFilter === "rate")) {
        var count = attendanceCounts[memberKey(m)] || 0;
        var attendance = document.createElement("small");
        attendance.style.cssText = "display:block;color:var(--mist);font-size:12px;font-weight:400";
        attendance.textContent = count + " present";
        if (tierFilter === "rate") {
          var frequency = attendanceFrequencies[memberKey(m)] || { joined: 0, total: 0 };
          var percent = frequency.total ? (frequency.joined / frequency.total * 100).toFixed(1).replace(/\.0$/, "") : "0";
          attendance.textContent = percent + "% · " + frequency.joined + "/" + frequency.total;
          attendance.title = "Sessions joined / completed sessions since account creation";
        }
        nm.appendChild(attendance);
      }
      row.appendChild(nm);
      if (isAdmin() && tierFilter === "status") {
        row.classList.add("member-status-row");
        var currentStatus = suspensionStates[memberKey(m)] || {canSuspend:false,suspended:false};
        row.classList.toggle("is-suspended", currentStatus.suspended);
        var choice = document.createElement("div"); choice.className = "member-status-choice";
        var select = document.createElement("select"); select.className = "member-status-select";
        select.setAttribute("aria-label", "Member status for " + m.name);
        [["active", "Active"], ["suspended", "Suspended"]].forEach(function(spec) {
          var option = document.createElement("option"); option.value = spec[0]; option.textContent = spec[1]; select.appendChild(option);
        });
        select.value = currentStatus.suspended ? "suspended" : "active";
        select.disabled = !currentStatus.canSuspend;
        choice.appendChild(select);
        if (!currentStatus.canSuspend) { var note = document.createElement("small"); note.textContent = "Protected admin account"; choice.appendChild(note); }
        select.addEventListener("change", function() {
          var suspended = select.value === "suspended";
          statusSaving++; statusRevision++; select.disabled = true; statusReport("Saving status for " + m.name + "…");
          FBStore._request("/game-suspension", {method:"PUT", body:{name:m.name,suspended:suspended}}).then(function(data) {
            currentStatus.suspended = !!data.gameSuspended;
            select.value = currentStatus.suspended ? "suspended" : "active";
            row.classList.toggle("is-suspended", currentStatus.suspended); updateStatusSummary();
            statusReport(m.name + " is now " + (currentStatus.suspended ? "Suspended." : "Active."));
          }).catch(function(error) { select.value = currentStatus.suspended ? "suspended" : "active"; statusReport(error.message || "Could not update member status.", true); })
            .finally(function() { statusSaving--; select.disabled = !currentStatus.canSuspend; });
        });
        row.appendChild(choice); listEl.appendChild(row); return;
      }
      if (isAdmin() && tierFilter === "rate") {
        listEl.appendChild(row);
        return;
      }
      if (isAdmin() && tierFilter === "attendance") {
        var counter = document.createElement("div");
        counter.className = "attendance-stepper";
        counter.setAttribute("aria-label", m.name + ": attended without signing up");
        var output = document.createElement("output");
        output.textContent = String(walkInCounts[memberKey(m)] || 0);
        [-1, 1].forEach(function (delta) {
          var button = document.createElement("button");
          button.type = "button";
          button.textContent = delta < 0 ? "−" : "+";
          button.setAttribute("aria-label", m.name + (delta < 0 ? ": subtract one walk-in" : ": add one walk-in"));
          button.addEventListener("click", function () {
            counter.querySelectorAll("button").forEach(function (b) { b.disabled = true; });
            FBStore._request("/roster-attendance", { method: "PUT", body: { name: m.name, delta: delta } }).then(function (data) {
              walkInCounts[memberKey(m)] = data.walkInCount;
              output.textContent = String(data.walkInCount);
            }).catch(function (error) { say(rosReport, [{ kind: "bad", html: esc(error.message) }]); })
              .finally(function () { counter.querySelectorAll("button").forEach(function (b) { b.disabled = false; }); });
          });
          counter.appendChild(button);
          if (delta < 0) counter.appendChild(output);
        });
        row.appendChild(counter);
        var status = suspensionStates[memberKey(m)];
        if (status && status.canSuspend) {
          var suspension = document.createElement("label");
          suspension.className = "game-suspension-control";
          var checkbox = document.createElement("input");
          checkbox.type = "checkbox"; checkbox.checked = status.suspended;
          checkbox.setAttribute("aria-label", "Suspend " + m.name + " from games");
          suspension.appendChild(checkbox);
          var caption = document.createElement("span"); caption.textContent = "Suspend"; suspension.appendChild(caption);
          checkbox.addEventListener("change", function() {
            checkbox.disabled = true;
            FBStore._request("/game-suspension", { method: "PUT", body: { name: m.name, suspended: checkbox.checked } }).then(function(data) {
              status.suspended = data.gameSuspended; checkbox.checked = status.suspended;
            }).catch(function(error) { checkbox.checked = status.suspended; say(rosReport, [{ kind: "bad", html: esc(error.message) }]); }).finally(function() { checkbox.disabled = false; });
          });
          row.appendChild(suspension);
        } else {
          var spacer = document.createElement("span"); spacer.className = "game-suspension-spacer"; spacer.setAttribute("aria-hidden", "true"); row.appendChild(spacer);
        }
        listEl.appendChild(row);
        return;
      }

      if (isAdmin()) {
        var position = document.createElement("div");
        position.className = "position-buttons";
        position.setAttribute("role", "group");
        position.setAttribute("aria-label", m.name + ": position");
        [["h", "H", "Handle"], ["c", "C", "Cutter"]].forEach(function (spec) {
          var button = document.createElement("button");
          button.type = "button";
          button.innerHTML = "<span>" + spec[1] + "</span>";
          button.title = spec[2];
          button.setAttribute("aria-label", m.name + ": " + spec[2]);
          button.setAttribute("aria-pressed", FB.position(m) === spec[0] ? "true" : "false");
          button.addEventListener("click", function () {
            var target = roster.filter(function (x) { return FB.norm(x.name) === FB.norm(m.name); })[0];
            if (target && FB.position(target) !== spec[0]) { target.position = spec[0]; save(); }
          });
          position.appendChild(button);
        });
        row.appendChild(position);
      }

      /* Skill levels are a leader tool: members see names only. */
      if (!window.FBAuth || !FBAuth.isAdmin()) {
        listEl.appendChild(row);
        return;
      }

      /* Gender toggle: girl / boy. Click the active one again to clear it
         back to unknown. Used only to balance teams. */
      var gen = document.createElement("div");
      gen.className = "gen";
      [["f", "♀", "Girl"], ["m", "♂", "Boy"]].forEach(function (spec) {
        var b = document.createElement("button");
        b.type = "button";
        b.innerHTML = "<span>" + spec[1] + "</span>";
        b.title = spec[2];
        b.setAttribute("aria-label", m.name + ": " + spec[2]);
        b.setAttribute("aria-pressed", m.gender === spec[0] ? "true" : "false");
        b.addEventListener("click", function () {
          var target = roster.filter(function (x) { return FB.norm(x.name) === FB.norm(m.name); })[0];
          if (target) { target.gender = (target.gender === spec[0]) ? "" : spec[0]; save(); }
        });
        gen.appendChild(b);
      });
      row.appendChild(gen);

      var lvl = document.createElement("div");
      lvl.className = "lvl";
      ["A", "I", "B", "U"].forEach(function (t) {
        var b = document.createElement("button");
        b.type = "button";
        b.innerHTML = "<span>" + FB.TIER_NAME[t] + "</span>";
        b.title = FB.TIER_NAME[t];
        b.setAttribute("aria-label", m.name + ": " + FB.TIER_NAME[t]);
        b.setAttribute("aria-pressed", m.tier === t ? "true" : "false");
        b.addEventListener("click", function () {
          var target = roster.filter(function (x) { return FB.norm(x.name) === FB.norm(m.name); })[0];
          if (target) { target.tier = t; save(); }
        });
        lvl.appendChild(b);
      });
      row.appendChild(lvl);

      var del = document.createElement("button");
      del.className = "del";
      del.type = "button";
      del.innerHTML = "&times;";
      del.title = "Remove " + m.name;
      del.setAttribute("aria-label", "Remove " + m.name);
      del.addEventListener("click", function () {
        roster = roster.filter(function (x) { return FB.norm(x.name) !== FB.norm(m.name); });
        save();
      });
      row.appendChild(del);

      listEl.appendChild(row);
    });
  }

  /* -------------------------------------------------------- paste save -- */

  el("saveRoster").addEventListener("click", function () {
    var res = FB.parseRoster(rosInput.value);
    if (!res.members.length) {
      say(rosReport, [{ kind: "bad", html: "<b>Nothing saved.</b> No lines were in the <code>Name_level</code> format." }]);
      return;
    }
    roster = res.members;
    refreshDisplayedTiers();
    save(rosReport);

    var by = { A: 0, I: 0, B: 0, U: 0 };
    roster.forEach(function (m) { by[m.tier]++; });
    var out = [{
      kind: "good",
      html: "<b>Saved " + roster.length + " members.</b> " +
        by.A + " T1, " + by.I + " T2, " + by.B + " T3" + (by.U ? ", " + by.U + " T4" : "") + "."
    }];
    if (res.duplicates.length) {
      out.push({ kind: "warn", html: "<b>" + res.duplicates.length + " duplicate name" +
        (res.duplicates.length === 1 ? "" : "s") + "</b> &mdash; the first entry was kept." + list(res.duplicates) });
    }
    if (res.errors.length) {
      out.push({ kind: "warn", html: "<b>" + res.errors.length + " line" +
        (res.errors.length === 1 ? "" : "s") + " skipped.</b>" +
        list(res.errors.map(function (e) { return "Line " + e.line + ": " + e.text + " — " + e.reason; })) });
    }
    say(rosReport, out);
  });

  el("loadCurrent").addEventListener("click", function () {
    rosInput.value = rosterToText(roster);
    say(rosReport, roster.length
      ? [{ html: "Loaded the current roster into the box. Edit it, then save." }]
      : [{ kind: "warn", html: "There is no roster saved yet." }]);
  });

  /* ----------------------------------------------------------- add one -- */

  var onePositionEl = el("onePosition");
  [["h", "H", "Handle"], ["c", "C", "Cutter"]].forEach(function (spec) {
    var b = document.createElement("button");
    b.type = "button";
    b.innerHTML = "<span>" + spec[1] + "</span>";
    b.title = spec[2];
    b.setAttribute("aria-label", spec[2]);
    b.setAttribute("aria-pressed", spec[0] === newPosition ? "true" : "false");
    b.addEventListener("click", function () {
      newPosition = spec[0];
      Array.prototype.forEach.call(onePositionEl.children, function (button, index) {
        button.setAttribute("aria-pressed", ["h", "c"][index] === newPosition ? "true" : "false");
      });
    });
    onePositionEl.appendChild(b);
  });

  var oneTierEl = el("oneTier");
  ["A", "I", "B", "U"].forEach(function (t) {
    var b = document.createElement("button");
    b.type = "button";
    b.innerHTML = "<span>" + FB.TIER_NAME[t] + "</span>";
    b.setAttribute("aria-pressed", t === newTier ? "true" : "false");
    b.addEventListener("click", function () {
      newTier = t;
      Array.prototype.forEach.call(oneTierEl.children, function (c, i) {
        c.setAttribute("aria-pressed", ["A", "I", "B", "U"][i] === t ? "true" : "false");
      });
    });
    oneTierEl.appendChild(b);
  });

  var oneGenEl = el("oneGender");
  if (oneGenEl) {
    [["f", "♀", "Girl"], ["m", "♂", "Boy"]].forEach(function (spec) {
      var b = document.createElement("button");
      b.type = "button";
      b.innerHTML = "<span>" + spec[1] + "</span>";
      b.title = spec[2];
      b.setAttribute("aria-label", spec[2]);
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", function () {
        newGender = (newGender === spec[0]) ? "" : spec[0];
        Array.prototype.forEach.call(oneGenEl.children, function (c, i) {
          c.setAttribute("aria-pressed", ["f", "m"][i] === newGender ? "true" : "false");
        });
      });
      oneGenEl.appendChild(b);
    });
  }

  function addOne() {
    var name = el("oneName").value.replace(/\s+/g, " ").trim();
    if (!name) {
      say(addReport, [{ kind: "bad", html: "Type a name first." }]);
      return;
    }
    if (roster.some(function (m) { return FB.norm(m.name) === FB.norm(name); })) {
      say(addReport, [{ kind: "warn", html: "<b>" + esc(name) + "</b> is already on the roster." }]);
      return;
    }
    roster.push({ name: name, tier: newTier, gender: newGender, position: newPosition });
    el("oneName").value = "";
    say(addReport, [{ html: "Added <b>" + esc(name) + "</b> as " +
      (newGender ? FB.GENDER_NAME[newGender].toLowerCase() + ", " : "") +
      FB.TIER_NAME[newTier].toLowerCase() + "." }]);
    save(addReport);
  }

  el("addOne").addEventListener("click", addOne);
  el("oneName").addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); addOne(); }
  });

  if (window.FBAuth) {
    FBAuth.applyBodyState();
    FBAuth.onChange(function () {
      roster = FBStore.getRoster();
      paint();
      loadExistingTeams();
    });
  }

  FBStore.init().then(function () {
    roster = FBStore.getRoster();
    paint();
    loadExistingTeams();
    FBStore.startSync();
  });

  window.setInterval(function () {
    if (document.visibilityState === "visible" && isAdmin()) { loadExistingTeams(); refreshMemberStatuses(); }
  }, 20000);

  /* Someone else added a member: fold it in without losing what is on screen. */
  FBStore.onChange(function (status) {
    var incoming = FBStore.getRoster();
    var a = roster.map(function (m) { return [m.name, m.tier, m.gender, m.position].join("|"); }).sort().join(",");
    var b = incoming.map(function (m) { return [m.name, m.tier, m.gender, m.position].join("|"); }).sort().join(",");
    if (a !== b) { roster = incoming; paint(); }
    var badge = el("syncState");
    if (badge) {
      badge.textContent = status.mode === "server"
        ? (status.online ? "Live \u00b7 " + status.count + " members" : "Offline \u00b7 showing last known")
        : status.count + " members";
    }
  });
})();
