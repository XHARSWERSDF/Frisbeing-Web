(function () {
  'use strict';
  var preview = window.FBPreview && FBPreview.active();
  var apiBase = (window.FBServer && FBServer.apiBase || '').replace(/\/$/, '');
  var sample = { category: 'Special event', title: 'Inter-Grade Frisbee League', when: '', where: '', message: '', visible: true };
  var notice = Object.assign({}, sample);
  function request(method, body) {
    if (preview) return FBPreview.request(method, '/home-notice', body);
    if (!apiBase) return Promise.resolve({notice:null});
    var headers = {};
    if (method === 'PUT') headers['Content-Type'] = 'application/json';
    var token = window.FBAuth && FBAuth.token();
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(apiBase+'/home-notice', {method:method, headers:headers,
      cache:'no-store', body:body && JSON.stringify(body)}).then(async function (response) {
      if (!response.ok) throw new Error((await response.json()).error || 'Could not load notice.');
      return response.json();
    });
  }
  var editor = document.getElementById('noticeEditor');
  var form = document.getElementById('noticeForm');
  var box = document.getElementById('homeNotice');
  var player = box.querySelector('league-invitation');
  var dayKey = 'frisbeing.league-invitation.day';
  function localDay() { return new Date().toLocaleDateString('en-CA'); }
  var lastDay;
  try { lastDay = localStorage.getItem(dayKey); } catch (ignore) {}
  function render() {
    var league = notice.title === sample.title && notice.category === sample.category &&
      !notice.message && !notice.where && !notice.when;
    box.hidden = !notice.visible;
    box.classList.toggle('league-opening', league);
    player.hidden = !league;
    if (!league || !notice.visible) player.rest();
    document.getElementById('noticeCategory').textContent = notice.category;
    document.getElementById('noticeTitle').textContent = notice.title;
    document.getElementById('noticeMeta').textContent = [notice.when, notice.where].filter(Boolean).join(' · ');
    document.getElementById('noticeMeta').hidden = !notice.when && !notice.where;
    document.getElementById('noticeMessage').textContent = notice.message;
    syncEditor();
  }
  function syncEditor() {
    var admin = (preview || apiBase) && window.FBAuth && FBAuth.isAdmin();
    document.getElementById('editNotice').hidden = !admin;
    document.querySelector('.event-preview').hidden = !admin;
    if (!admin && editor.open) editor.close();
  }
  if (window.FBAuth) FBAuth.onChange(syncEditor);
  function openEditor() {
    ['category', 'title', 'when', 'where', 'message'].forEach(function (key) { form.elements[key].value = notice[key]; });
    form.elements.visible.checked = notice.visible;
    document.getElementById('noticeFormError').hidden = true;
    editor.showModal();
  }
  function toast(message) {
    var el = document.getElementById('noticeToast'); el.textContent = message; el.classList.add('is-visible');
    clearTimeout(toast.timer); toast.timer = setTimeout(function () { el.classList.remove('is-visible'); }, 3500);
  }
  document.getElementById('editNotice').addEventListener('click', openEditor);
  document.getElementById('manageNotice').addEventListener('click', openEditor);
  document.getElementById('closeEditor').addEventListener('click', function () { editor.close(); });
  document.getElementById('cancelNotice').addEventListener('click', function () { editor.close(); });
  editor.addEventListener('click', function (event) {
    if (event.target !== editor) return;
    var bounds = editor.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) editor.close();
  });
  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    var next = {visible:form.elements.visible.checked};
    ['category','title','when','where','message'].forEach(function (key) { next[key] = form.elements[key].value.trim(); });
    var error = document.getElementById('noticeFormError');
    if (!next.title) { error.textContent = 'Please add a title.'; error.hidden = false; return; }
    var submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      notice = (await request('PUT',next)).notice;
      render(); editor.close();
      toast(preview ? 'Demo notice saved in this browser.' : 'Homepage notice saved.');
    } catch (failure) {
      error.textContent = failure.message; error.hidden = false;
    } finally { submit.disabled = false; }
  });
  document.getElementById('resetNotice').addEventListener('click', function () {
    ['category','title','when','where','message'].forEach(function(key){ form.elements[key].value = sample[key]; });
    form.elements.visible.checked = true;
  });
  request('GET').then(function (result) {
    notice = Object.assign({}, sample, result.notice);
    render();
    if (lastDay === localDay() && !location.hash && !box.hidden && !player.hidden &&
        performance.getEntriesByType('navigation')[0]?.type === 'navigate') {
      document.getElementById('club-home').scrollIntoView({behavior:'instant'});
    }
  }).catch(function () { toast('The notice could not be loaded. Refresh to retry.'); });
  new IntersectionObserver(function (entries) {
    if (entries[0].intersectionRatio < .25) { player.rest(); return; }
    if (player.hidden || box.hidden || document.hidden || lastDay === localDay()) return;
    lastDay = localDay();
    try { localStorage.setItem(dayKey,lastDay); } catch (ignore) {}
    player.play();
  }, {threshold:[0,.25]}).observe(player);
  // The original homepage draws its hero and Join link in fixed layers.
  // Move those layers into view with the homepage as the opening scrolls away.
  var home = document.getElementById('club-home');
  function alignHero() {
    var offset = Math.max(0, home.getBoundingClientRect().top);
    document.body.style.setProperty('--hero-entry', offset + 'px');
  }
  function measureOpening() {
    document.body.style.setProperty('--opening-height', box.offsetHeight + 'px');
    alignHero();
    window.dispatchEvent(new Event('resize'));
  }
  new ResizeObserver(measureOpening).observe(box);
  window.addEventListener('scroll', alignHero, { passive: true });
  alignHero();
})();
