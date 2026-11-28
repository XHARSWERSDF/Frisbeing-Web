/* ==========================================================================
   FRISBEING UF - accounts panel on the members page

   Leaders and admins see everyone who has signed up, which squad-list entry
   each account is linked to, and can fix a link or remove an account. The
   server decides what is allowed; this only draws it.
   ========================================================================== */
(function () {
  "use strict";

  var el = function (id) { return document.getElementById(id); };
  var panel = el("accountsPanel");
  if (!panel) return;

  var listEl = el("accountList"), report = el("accountsReport");
  var accounts = [];
  var rosterNames = "";

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function say(kind, html) {
    report.innerHTML = html ? '<div class="rep ' + kind + '">' + html + "</div>" : "";
  }

  function allowed() {
    if (window.FBPreview && FBPreview.active && FBPreview.active()) {
      var previewRole = FBPreview.role && FBPreview.role();
      return previewRole === "leader" || previewRole === "admin";
    }
    return FBStore.serverMode() && window.FBAuth && FBAuth.isAdmin();
  }

  function load() {
    if (!allowed()) {
      panel.hidden = true;
      accounts = [];
      return;
    }
    panel.hidden = false;
    FBStore._request("/accounts").then(function (d) {
      accounts = d.accounts || [];
      paint();
    }, function (err) {
      say("bad", "<b>Could not load accounts.</b> " + esc(err && err.message ? err.message : ""));
    });
  }

  /* Mirrors the server's rule, which is the one that actually decides. */
  function canRemove(a) {
    if (a.role === "leader") return false;
    if (a.role === "admin") return FBAuth.isSupremeLeader();
    return true;
  }

  function paint() {
    var roster = FBStore.getRoster().slice().sort(function (x, y) { return x.name.localeCompare(y.name); });
    var owner = {};
    accounts.forEach(function (a) { if (a.member) owner[FB.norm(a.member)] = a.id; });

    listEl.innerHTML = "";
    if (!accounts.length) {
      var e = document.createElement("div");
      e.className = "empty";
      e.textContent = "Nobody has signed up yet.";
      listEl.appendChild(e);
      return;
    }

    /* Unlinked accounts first: they are the ones that need a leader. */
    var rank = { leader: 0, admin: 1, retired_admin: 2, player: 3 };
    accounts.slice().sort(function (a, b) {
      return (a.member ? 1 : 0) - (b.member ? 1 : 0) ||
        rank[a.role] - rank[b.role] || a.name.localeCompare(b.name);
    }).forEach(function (a) {
      var row = document.createElement("div");
      row.className = "member account";

      var who = document.createElement("span");
      who.className = "nm";
      who.innerHTML = '<span class="account-name" data-member-name="' + esc(a.member || a.name) + '"' + (a.role === "retired_admin" ? ' data-veteran="true"' : '') + '>' + esc(a.name) + '</span>' +
        '<span class="sub">' + esc(a.email) + " · " + esc(FBAuth.ROLE_NAME[a.role] || a.role) + "</span>";
      row.appendChild(who);

      var controls = document.createElement("div");
      controls.className = "account-controls";
      if (FBAuth.isSupremeLeader() && a.role !== "leader") {
        var rolePick = document.createElement("select");
        rolePick.className = "account-role";
        rolePick.setAttribute("aria-label", "Role for " + a.name);
        [["player", "Member"], ["admin", "Admin"], ["retired_admin", "Retired Admin · Veteran"]].forEach(function (spec) {
          var option = document.createElement("option");
          option.value = spec[0]; option.textContent = spec[1]; option.selected = spec[0] === a.role;
          rolePick.appendChild(option);
        });
        rolePick.addEventListener("change", function () { changeRole(a, rolePick.value, rolePick); });
        controls.appendChild(rolePick);
      }

      var pick = document.createElement("select");
      pick.setAttribute("aria-label", "Squad-list entry for " + a.name);
      var none = document.createElement("option");
      none.value = "";
      none.textContent = "Not linked";
      pick.appendChild(none);
      roster.forEach(function (m) {
        var taken = owner[FB.norm(m.name)];
        if (taken && taken !== a.id) return;   /* already someone else's */
        var o = document.createElement("option");
        o.value = m.name;
        o.textContent = m.name;
        if (a.member && FB.norm(a.member) === FB.norm(m.name)) o.selected = true;
        pick.appendChild(o);
      });
      pick.addEventListener("change", function () { link(a, pick.value); });
      controls.appendChild(pick);

      var del = document.createElement("button");
      del.className = "del";
      del.type = "button";
      del.innerHTML = "&times;";
      if (canRemove(a)) {
        del.title = "Remove the account for " + a.name;
        del.setAttribute("aria-label", del.title);
        del.addEventListener("click", function () { remove(a); });
      } else {
        del.disabled = true;
        del.style.visibility = "hidden";
      }
      controls.appendChild(del);
      row.appendChild(controls);

      listEl.appendChild(row);
    });
  }

  function changeRole(a, role, pick) {
    pick.disabled = true;
    FBStore._request("/accounts/" + a.id + "/role", { method:"PUT", body:{role:role} }).then(function () {
      say("good", "<b>" + esc(a.name) + "</b> is now <b>" + esc(FBAuth.ROLE_NAME[role]) + "</b>." + (role === "retired_admin" ? " Veteran recognition is shown; admin permissions are removed." : ""));
      document.dispatchEvent(new Event("member-roles-changed"));
      load();
    }, function (err) {
      say("bad", "<b>Could not change the role.</b> " + esc(err && err.message ? err.message : ""));
      load();
    });
  }

  function link(a, member) {
    FBStore._request("/accounts/" + a.id, { method: "PUT", body: { member: member || null } }).then(function () {
      say("good", member
        ? "<b>" + esc(a.name) + "</b> is linked to <b>" + esc(member) + "</b>."
        : "<b>" + esc(a.name) + "</b> is no longer linked to the squad list.");
      load();
    }, function (err) {
      say("bad", "<b>Could not change the link.</b> " + esc(err && err.message ? err.message : ""));
      load();
    });
  }

  function remove(a) {
    if (!window.confirm("Remove the account for " + a.name + " (" + a.email + ")? They can sign up again afterwards.")) return;
    FBStore._request("/accounts/" + a.id, { method: "DELETE" }).then(function () {
      say("warn", "<b>Removed</b> the account for " + esc(a.name) + ".");
      load();
    }, function (err) {
      say("bad", "<b>Could not remove it.</b> " + esc(err && err.message ? err.message : ""));
    });
  }

  if (window.FBAuth) FBAuth.onChange(load);

  /* A changed squad list changes the names to pick from, and the server may
     have linked accounts to new entries - so fetch again. The store also
     reports every quiet poll, which must not rebuild a menu someone has open. */
  FBStore.onChange(function () {
    var names = FBStore.getRoster().map(function (m) { return m.name; }).sort().join("|");
    if (names === rosterNames) return;
    rosterNames = names;
    load();
  });
})();
