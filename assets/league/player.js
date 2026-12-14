(() => {
  'use strict';
  const assets = new URL('.', document.currentScript.src);
  const titles = ['LADIES AND\nGENTLEMEN!', 'IT’S TIME', 'THE INTER-GRADE\nFRISBEE LEAGUE', 'IS HERE…', 'YOU’RE\nINVITED!!!'];
  const times = [0, 1850, 3400, 6550, 8700];
  // invitation.wav mixes original bass, risers and a closing chord with
  // Iwan Sounds and DIY's CC0 recording https://commons.wikimedia.org/wiki/File:Drum_Roll_Intro.ogg
  class LeagueInvitation extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      const root = this.attachShadow({mode:'open'});
      root.innerHTML = `<link rel="stylesheet" href="${new URL('player.css',assets)}">
        <div class="stage invited" data-beat="4">
          <div class="field" aria-hidden="true"><img class="disc left" src="${new URL('disc-face-light.svg',assets)}" alt=""><img class="disc right" src="${new URL('disc-face-dark.svg',assets)}" alt=""></div>
          <canvas aria-hidden="true"></canvas>
          <div class="title"><h2></h2><a class="signup" href="https://wrldgew5.jsjform.com/f/MMVTL9" target="_blank" rel="noopener">Sign up on Jinshuju ↗</a></div>
          <button class="sound" type="button" aria-pressed="false">Sound off</button>
          <button class="advance" type="button">Replay ↻</button><div class="progress" aria-hidden="true"></div>
        </div>`;
      const stage = root.querySelector('.stage'), line = root.querySelector('h2');
      const canvas = root.querySelector('canvas'), signup = root.querySelector('.signup');
      const advance = root.querySelector('.advance'), sound = root.querySelector('.sound');
      const reduced = matchMedia('(prefers-reduced-motion: reduce)');
      const score = new Audio(new URL('invitation.wav', assets));
      score.preload = 'none';
      let frame, timers = [], started, beat = 4, audible = false, audioRequest = 0;
      let correctedRequest;
      score.addEventListener('playing', () => {
        if (correctedRequest === audioRequest) return;
        correctedRequest = audioRequest;
        if (!audible || started === undefined) return;
        const elapsed = (performance.now()-started)/1000;
        if (elapsed >= score.duration) { score.pause(); return; }
        if (Math.abs(score.currentTime-elapsed) > .15) score.currentTime = elapsed;
      });
      // The cannons cross behind the title, then foil and streamers fall from above.
      function invitationConfetti() {
        const w = canvas.clientWidth, h = canvas.clientHeight;
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(w * ratio);
        canvas.height = Math.round(h * ratio);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        const palette = ['#ddfa93', '#ffffff', '#337657', '#f8cc5d', '#c58040', '#184630'];
        const count = Math.round(Math.min(480, Math.max(165, w * .29)));
        const pieces = Array.from({length: count}, (_, i) => {
          const shower = i % 5 >= 3, side = i % 2 ? 1 : -1;
          const ribbon = i % 11 === 0;
          return {
            shower, ribbon, size: (2.5 + Math.random() * 5) * (w < 600 ? .8 : 1),
            x: shower ? Math.random() * w : side === 1 ? 0 : w,
            y: shower ? -24 : h * (.72 + Math.random() * .16),
            vx: shower ? (Math.random() - .5) * w * .14 : side * w * (.19 + Math.random() * .59),
            vy: shower ? h * (.07 + Math.random() * .08) : -h * (.55 + Math.random() * .67),
            delay: shower ? .62 + Math.random() * 1.12 : (i % 3) * .16 + Math.random() * .08,
            spin: 2 + Math.random() * 5, phase: Math.random() * Math.PI * 2,
            color: palette[Math.floor(Math.random() * palette.length)]
          };
        });
        const start = performance.now();
        function render(now) {
          const t = (now - start) / 1000;
          ctx.clearRect(0, 0, w, h);
          for (const p of pieces) {
            const age = t - p.delay;
            if (age < 0) continue;
            const angle = p.phase + age * p.spin;
            const x = p.x + p.vx * (1 - Math.exp(-age)) + Math.sin(angle) * 9 * Math.min(age, 1);
            const y = p.y + p.vy * age + h * age * age * (p.shower ? .13 : .38);
            if (y > h + 25 || y < -30) continue;
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(p.ribbon ? Math.sin(angle) * .8 : angle);
            if (p.ribbon) {
              const bend = Math.sin(angle) * p.size * 1.5;
              ctx.strokeStyle = p.color;
              ctx.lineWidth = p.size * .45;
              ctx.beginPath();
              ctx.moveTo(0, -p.size * 2.4);
              ctx.bezierCurveTo(bend * 3, -p.size, -bend * 3, p.size, 0, p.size * 2.4);
              ctx.stroke();
            } else {
              ctx.fillStyle = p.color;
              ctx.fillRect(-p.size / 2, -p.size / 3, p.size, (.16 + Math.abs(Math.cos(angle)) * .7) * p.size);
            }
            ctx.restore();
          }
          if (t < 5) frame = requestAnimationFrame(render);
          else ctx.clearRect(0, 0, w, h);
        }
        frame = requestAnimationFrame(render);
      }

      const splitEntrances = [
        ['translateY(-.24em) scale(1.10)', 'translateY(.025em) scale(1.025,.96)', 'scale(.985,1.025)'],
        ['scale(.67,1.15)', 'scale(1.075,.95)', 'scale(.975,1.02)'],
        ['translateY(.16em) scale(.94)', 'translateY(-.015em) scale(1.018)', 'scale(.993)'],
        ['scale(1.18)', 'scale(.96)', 'scale(1.015)'],
        ['scale(.53)', 'scale(1.105)', 'scale(.955)']
      ];
      function clear() {
        timers.forEach(clearTimeout);
        timers = [];
        cancelAnimationFrame(frame);
        canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
        line.getAnimations().forEach(animation => animation.cancel());
        signup.getAnimations().forEach(animation => animation.cancel());
        audioRequest++;
        score.pause();
        started = undefined;
      }
      function setSound(on) {
        audible = on;
        sound.textContent = on ? 'Sound on' : 'Sound off';
        sound.setAttribute('aria-pressed',String(on));
      }
      function syncSound() {
        const request = ++audioRequest;
        if (!audible || started === undefined) { score.pause(); return; }
        const offset = Math.max(0, (performance.now() - started) / 1000);
        if (offset >= 12) return;
        score.currentTime = offset;
        score.play().catch(() => { if (request === audioRequest) setSound(false); });
      }
      function show(index, animate) {
        beat = index;
        const end = index === 4;
        stage.dataset.beat = index;
        stage.classList.toggle('invited',end);
        stage.classList.toggle('celebrate',end && animate);
        line.textContent = titles[index];
        signup.hidden = !end;
        advance.textContent = end ? 'Replay ↻' : 'Skip to invitation →';
        root.querySelector('.progress').style.width = (index+1)*20+'%';
        line.getAnimations().forEach(animation => animation.cancel());
        if (!animate) return;
        const [entry, impact, rebound] = splitEntrances[index];
        line.animate([{opacity:0,transform:entry,easing:'ease-out'},
          {opacity:1,transform:impact,offset:.32,easing:'ease-in-out'},
          {transform:rebound,offset:.61,easing:'ease-out'}, {transform:'none'}],
          {duration:[470,430,580,490,680][index]});
        if (end) {
          invitationConfetti();
          signup.animate([{opacity:0},{opacity:1}],{duration:280,delay:220,fill:'backwards'});
        }
      }
      this.rest = () => { clear(); show(4,false); };
      this.play = (withSound = audible) => {
        clear();
        const variant = this.getAttribute('soundtrack');
        if (variant) {
          const url = new URL(variant, document.baseURI).href;
          if (score.src !== url) score.src = url;
        }
        setSound(withSound);
        if (reduced.matches) {
          show(4,false);
          if (variant && withSound) { started = performance.now(); syncSound(); }
          return;
        }
        started = performance.now();
        syncSound();
        show(0,true);
        times.slice(1).forEach((ms,i) => {
          timers.push(setTimeout(() => line.animate([{opacity:1},{opacity:0}],{duration:140,fill:'forwards'}),ms-170));
          timers.push(setTimeout(() => show(i+1,true),ms));
        });
      };
      advance.onclick = () => {
        if (beat === 4) { this.play(); return; }
        clear();
        started = performance.now()-times[4];
        syncSound();
        show(4,!reduced.matches);
      };
      sound.onclick = () => {
        setSound(!audible);
        if (audible && beat === 4 && !reduced.matches && (started === undefined || performance.now()-started>12000)) this.play();
        else syncSound();
      };
      reduced.addEventListener('change', () => { if (reduced.matches) this.rest(); });
      document.addEventListener('visibilitychange', () => { if (document.hidden) this.rest(); });
      this.rest();
    }
  }
  customElements.define('league-invitation',LeagueInvitation);
})();
