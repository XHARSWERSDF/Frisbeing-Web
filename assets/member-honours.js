/* Public display honours only; permissions always come from the API role. */
(function () {
  'use strict';
  var veterans = new Set(), pending = false, requestId = 0, veteranDialog = null;
  var selector = '[data-member-name], #whoName, #profileName, .preferred-team-member-name';
  function norm(name) { return String(name || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); }
  function isVeteran(user) {
    if (window.FBPreview && FBPreview.active() && FBPreview.veteranSimulation) {
      var simulated = FBPreview.veteranSimulation();
      if (typeof simulated === 'boolean') return simulated;
    }
    return !!user && user.role === 'retired_admin';
  }
  function simulationControl(honour, checked) {
    if (!window.FBPreview || !FBPreview.setVeteranSimulation) return;
    var control = document.getElementById('veteranSimulation');
    if (!control) {
      var controls = document.createElement('div');
      controls.className = 'veteran-simulation-controls';
      controls.innerHTML = '<label for="veteranSimulation"><input type="checkbox" id="veteranSimulation"> Simulate Veteran</label><small>Local preview only</small>';
      control = controls.querySelector('input');
      control.addEventListener('change', function () {
        FBPreview.setVeteranSimulation(control.checked); FBPreview.activate();
        if (window.FBAuth && FBAuth._fire) FBAuth._fire();
        paint();
        if (control.checked) replayVeteran();
      });
      (honour.closest('.career-panel') || honour.parentElement).appendChild(controls);
    }
    control.checked = checked;
  }
  function badge() {
    var tag = document.createElement('button');
    tag.type = 'button'; tag.className = 'veteran-badge'; tag.title = 'Replay Veteran honour';
    tag.setAttribute('aria-label', 'Replay Veteran honour animation');
    tag.setAttribute('aria-haspopup', 'dialog'); tag.setAttribute('aria-controls', 'veteranDialog');
    tag.innerHTML = '<svg viewBox="0 0 20 22" aria-hidden="true" focusable="false"><path d="M10 1 18 4v6c0 5-4 8-8 11C6 18 2 15 2 10V4Z"/><path class="veteran-star" d="m10 5 1.4 3 3.3.4-2.4 2.3.6 3.3-2.9-1.6L7.1 14l.6-3.3-2.4-2.3 3.3-.4Z"/></svg><span>Veteran</span>';
    tag.addEventListener('click', replayVeteran);
    return tag;
  }
  function replayVeteran() {
    var user = window.FBAuth && FBAuth.user();
    if (!isVeteran(user) || document.querySelector('dialog[open]')) return;
    if (!veteranDialog) {
      veteranDialog = document.createElement('dialog');
      veteranDialog.id = 'veteranDialog'; veteranDialog.className = 'passion-star-dialog veteran-award-dialog';
      veteranDialog.setAttribute('aria-labelledby', 'veteranDialogTitle');
      veteranDialog.setAttribute('aria-describedby', 'veteranDialogCopy');
      veteranDialog.innerHTML = '<button type="button" class="passion-star-close" aria-label="Close Veteran honour" autofocus></button>' +
        '<div class="passion-star-scene"><div class="passion-star-sky">' +
        '<div class="passion-star-orbit passion-star-orbit-one" aria-hidden="true"></div>' +
        '<div class="passion-star-orbit passion-star-orbit-two" aria-hidden="true"></div>' +
        '<div class="passion-star-rays" aria-hidden="true"></div>' +
        '<div class="passion-star-emblem" aria-hidden="true"><svg viewBox="0 0 120 120" focusable="false">' +
        '<circle cx="60" cy="60" r="52"/><path class="veteran-shield" d="M60 10 101 26v30c0 24-20 43-41 57C39 99 19 80 19 56V26Z"/>' +
        '<path class="veteran-star-core" d="m60 32 7 15 16 2-12 11 3 17-14-8-14 8 3-17-12-11 16-2Z"/></svg></div></div>' +
        '<p class="passion-star-kicker">FRISBEING UF · LEGACY &amp; LEADERSHIP</p>' +
        '<h2 class="display" id="veteranDialogTitle">Veteran</h2>' +
        '<p class="passion-star-copy" id="veteranDialogCopy">You helped lead this team.<br>Your legacy stays on the field.</p></div>';
      veteranDialog.querySelector('.passion-star-close').addEventListener('click', function () { veteranDialog.close(); });
      veteranDialog.addEventListener('click', function (event) { if (event.target === veteranDialog) veteranDialog.close(); });
      document.body.appendChild(veteranDialog);
    }
    veteranDialog.showModal();
    if (veteranDialog.getAnimations) veteranDialog.getAnimations({subtree:true}).forEach(function (animation) { animation.cancel(); animation.play(); });
  }
  function paint() {
    pending = false;
    var user = window.FBAuth && FBAuth.user();
    document.querySelectorAll(selector).forEach(function (name) {
      var own = name.id === 'whoName' || name.id === 'profileName';
      var text = name.dataset.memberName || Array.from(name.childNodes).filter(function (node) { return node.nodeType === 3; }).map(function (node) { return node.textContent; }).join('');
      var retired = own ? isVeteran(user) : name.dataset.veteran === 'true' || veterans.has(norm(text));
      name.classList.toggle('veteran-name', retired);
      var existing = name.querySelector('.veteran-badge');
      if (existing) existing.remove();
    });
    var honour = document.getElementById('veteranTitle');
    if (honour) {
      var retired = isVeteran(user);
      honour.hidden = !retired;
      if (retired && !honour.querySelector('.veteran-badge')) honour.appendChild(badge());
      else if (!retired && honour.firstChild) honour.replaceChildren();
      simulationControl(honour, retired);
    }
    if (!isVeteran(user) && veteranDialog && veteranDialog.open) veteranDialog.close();
  }
  function schedule() { if (!pending) { pending = true; requestAnimationFrame(paint); } }
  async function refresh() {
    var id = ++requestId, result;
    try {
      if (window.FBPreview && FBPreview.active()) result = await FBPreview.request('GET', '/member-honours');
      else {
        var base = window.FBServer && String(FBServer.apiBase || '').replace(/\/$/, '');
        if (!base) { veterans.clear(); schedule(); return; }
        var response = await fetch(base + '/member-honours', {cache:'no-store'});
        if (!response.ok) return;
        result = await response.json();
      }
      if (id !== requestId) return;
      veterans = new Set((result.veterans || []).map(function (member) { return norm(member.name); }));
      schedule();
    } catch (ignore) { /* Display honours never interrupt the page. */ }
  }
  new MutationObserver(schedule).observe(document.body, {childList:true,subtree:true,characterData:true});
  if (window.FBAuth) FBAuth.onChange(function () { schedule(); refresh(); });
  document.addEventListener('member-roles-changed', function () { veterans.clear(); schedule(); refresh(); });
  window.addEventListener('storage', refresh);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
  setInterval(function () { if (!document.hidden) refresh(); }, 15000);
  schedule(); refresh();
})();
