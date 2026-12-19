(() => {
  'use strict';

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* 下载地址跟着线上清单走：发新版本不用改页面。 */
  (async () => {
    const meta = document.querySelector('[data-role="meta"]');
    try {
      const response = await fetch('/stepframe-updates/latest.json', { cache: 'no-store' });
      if (!response.ok) return;
      const manifest = await response.json();
      for (const key of ['arm64', 'x64', 'win32-x64']) {
        const item = manifest.downloads?.[key];
        if (!item?.url) continue;
        document.querySelectorAll(`[data-arch="${key}"]`).forEach((link) => {
          link.href = item.url;
        });
        if (item.size) {
          const mb = `${Math.round(Number(item.size) / 1048576)} MB`;
          document.querySelectorAll(`[data-size="${key}"]`).forEach((node) => {
            node.textContent = mb;
          });
        }
      }
      if (meta && manifest.version) {
        const mac = manifest.minSystemVersion ? `macOS ${manifest.minSystemVersion}+` : 'macOS';
        meta.textContent = `版本 ${manifest.version} · ${mac} · Windows 10 / 11（64 位）`;
      }
    } catch {
      /* 离线或清单不可读：保留默认版本 */
    }
  })();

  /* macOS 下载选择器：点开选芯片，点空白或按 Esc 收起，且同时只开一个。 */
  (() => {
    const pickers = [...document.querySelectorAll('.dl-picker')];
    if (!pickers.length) return;
    pickers.forEach((picker) => {
      picker.addEventListener('toggle', () => {
        if (!picker.open) return;
        pickers.forEach((other) => {
          if (other !== picker) other.open = false;
        });
      });
      picker.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || !picker.open) return;
        picker.open = false;
        picker.querySelector('summary')?.focus();
      });
    });
    document.addEventListener('click', (event) => {
      pickers.forEach((picker) => {
        if (picker.open && !picker.contains(event.target)) picker.open = false;
      });
    });
  })();

  /* 滚动进入时逐个浮现；关掉动效或脚本没跑时，内容本来就是可见的。 */
  const revealTargets = [...document.querySelectorAll('.reveal')];

  const countUp = (scope) => {
    if (reducedMotion) return;
    for (const node of scope.querySelectorAll('[data-count]')) {
      const target = Number(node.dataset.count);
      if (!Number.isFinite(target)) continue;
      const start = performance.now();
      const span = 900;
      const tick = (now) => {
        const p = Math.min(1, (now - start) / span);
        const eased = 1 - Math.pow(1 - p, 3);
        node.textContent = String(Math.round(target * eased));
        if (p < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
  };

  if (!reducedMotion && 'IntersectionObserver' in window) {
    const seen = new WeakSet();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target;
          const group = revealTargets.filter((t) => t.parentElement === el.parentElement);
          const index = Math.max(0, group.indexOf(el));
          el.style.setProperty('--i', String(Math.min(index, 6)));
          el.classList.add('is-in');
          if (el.querySelector('[data-count]')) countUp(el);
          seen.add(el);
          observer.unobserve(el);
        }
      },
      { rootMargin: '0px 0px -10% 0px', threshold: 0.12 },
    );
    revealTargets.forEach((el) => observer.observe(el));
  } else {
    revealTargets.forEach((el) => el.classList.add('is-in'));
  }

  window.addEventListener('error', () => {
    revealTargets.forEach((el) => el.classList.add('is-in'));
  });

  /* 导航高亮当前可见的区块。 */
  (() => {
    const links = [...document.querySelectorAll('.nav__links a[data-nav]')];
    if (!links.length) return;
    const sections = links
      .map((link) => ({ link, el: document.getElementById(link.dataset.nav) }))
      .filter((item) => item.el);
    let ticking = false;

    const update = () => {
      ticking = false;
      const marker = window.scrollY + 140;
      let current = null;
      for (const item of sections) {
        const top = item.el.getBoundingClientRect().top + window.scrollY;
        if (top <= marker) current = item;
      }
      links.forEach((link) => {
        const on = current && link === current.link;
        link.classList.toggle('is-current', Boolean(on));
        if (on) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      });
    };

    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(update);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    update();
  })();

  /* 工作台：四步流水线自动轮播，也可以点选任意一步。 */
  (() => {
    const workbench = document.querySelector('.workbench');
    if (!workbench) return;
    const steps = [...document.querySelectorAll('.workflow__step')];
    const panels = [...document.querySelectorAll('.stage-panel')];
    const dots = [...document.querySelectorAll('.workbench__dots i')];
    const label = document.querySelector('[data-step-label]');
    const labels = ['说清想法', '确认分镜', '逐镜制作', '时间轴导出'];
    const total = Math.max(steps.length, panels.length);
    if (!total) return;

    let active = 0;
    let visible = false;
    let hovering = false;
    let manualUntil = 0;
    let timer = 0;

    const apply = (index) => {
      active = Math.max(0, Math.min(total - 1, index));
      steps.forEach((step, i) => {
        const on = i === active;
        step.classList.toggle('is-active', on);
        step.setAttribute('aria-current', on ? 'step' : 'false');
      });
      panels.forEach((panel, i) => panel.classList.toggle('is-active', i === active));
      dots.forEach((dot, i) => dot.classList.toggle('is-on', i === active));
      if (label) {
        label.textContent = `${String(active + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')} · ${labels[active] || ''}`;
      }
    };

    const select = (index, manual = true) => {
      if (manual) manualUntil = Date.now() + 10000;
      apply(index);
    };

    steps.forEach((step, i) => {
      step.addEventListener('click', () => select(i));
      step.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          select(i);
        }
      });
    });

    workbench.addEventListener('pointerenter', () => { hovering = true; });
    workbench.addEventListener('pointerleave', () => { hovering = false; });

    if (!reducedMotion && 'IntersectionObserver' in window) {
      const watcher = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) visible = entry.isIntersecting;
        },
        { threshold: 0.25 },
      );
      watcher.observe(workbench);
    } else {
      visible = true;
    }

    timer = window.setInterval(() => {
      if (!visible || hovering || document.hidden) return;
      if (Date.now() < manualUntil) return;
      apply((active + 1) % total);
    }, 5200);

    apply(0);
    void timer;
  })();

  /* 三种创作引擎：分段控制台切换。 */
  (() => {
    const tabs = [...document.querySelectorAll('[data-engine-tab]')];
    const panels = [...document.querySelectorAll('[data-engine-panel]')];
    if (!tabs.length || !panels.length) return;
    const consoleEl = document.querySelector('.engine-console');

    const activate = (key, focus = false) => {
      tabs.forEach((tab) => {
        const on = tab.dataset.engineTab === key;
        tab.classList.toggle('is-active', on);
        tab.setAttribute('aria-selected', String(on));
        tab.tabIndex = on ? 0 : -1;
        if (on && focus) tab.focus();
      });
      panels.forEach((panel) => {
        panel.classList.toggle('is-active', panel.dataset.enginePanel === key);
      });
      if (consoleEl) consoleEl.dataset.engine = key;
    };

    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => activate(tab.dataset.engineTab));
      tab.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        event.preventDefault();
        const dir = event.key === 'ArrowRight' ? 1 : -1;
        const next = tabs[(i + dir + tabs.length) % tabs.length];
        activate(next.dataset.engineTab, true);
      });
    });

    activate(tabs.find((tab) => tab.classList.contains('is-active'))?.dataset.engineTab || tabs[0].dataset.engineTab);
  })();

  /* 声音与时间轴：波形与逐字字幕跟着同一段虚拟配音走。 */
  (() => {
    const stage = document.querySelector('[data-voice-stage]');
    if (!stage) return;
    const wave = stage.querySelector('[data-voice-wave]');
    const caption = stage.querySelector('[data-voice-caption]');
    const timeNode = stage.querySelector('.voice-time');
    const footSpans = [...stage.querySelectorAll('.voice-stage__foot span')];
    if (!wave || !caption) return;

    const chars = [...caption.querySelectorAll('span')];
    const bars = [];
    const barCount = 64;
    for (let i = 0; i < barCount; i += 1) {
      const bar = document.createElement('i');
      bar.style.height = '14%';
      wave.appendChild(bar);
      bars.push(bar);
    }

    const perChar = 215;
    const speakMs = chars.length * perChar;
    const holdMs = 1900;
    const resetMs = 1200;
    const cycleMs = speakMs + holdMs + resetMs;

    const setBarHeight = (bar, ratio) => {
      bar.style.height = `${Math.max(6, Math.round(ratio * 100))}%`;
    };

    if (reducedMotion) {
      bars.forEach((bar, i) => {
        const ratio = 0.2 + 0.55 * Math.abs(Math.sin(i * 0.37) * Math.cos(i * 0.11));
        setBarHeight(bar, ratio);
      });
      chars.forEach((ch) => ch.classList.add('is-said'));
      if (timeNode) timeNode.textContent = '00:00:03:00 / 00:00:06:00';
      return;
    }

    let visible = true;
    let start = performance.now();

    if ('IntersectionObserver' in window) {
      const watcher = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting && !visible) start = performance.now() - 0;
            visible = entry.isIntersecting;
          }
        },
        { threshold: 0.15 },
      );
      watcher.observe(stage);
    }

    let lastPhaseKey = '';
    let lastCurrentIndex = -1;
    let lastWaveTick = 0;

    const renderCaption = (phase, now) => {
      let cursor = -1;
      let allSaid = false;
      let mode = 'reset';

      if (phase < speakMs) {
        cursor = Math.min(chars.length - 1, Math.floor(phase / perChar));
        mode = 'speak';
      } else if (phase < speakMs + holdMs) {
        allSaid = true;
        mode = 'hold';
      }

      const phaseKey = `${mode}:${cursor}`;
      if (phaseKey !== lastPhaseKey) {
        chars.forEach((ch, i) => {
          ch.classList.toggle('is-said', allSaid || (cursor >= 0 && i < cursor));
          ch.classList.toggle('is-speaking', cursor === i);
        });
        lastPhaseKey = phaseKey;
      }

      let currentIndex = 0;
      if (mode === 'speak') currentIndex = 2;
      else if (mode === 'hold') currentIndex = 3;
      else if (phase - speakMs - holdMs < resetMs * 0.5) currentIndex = 0;
      else currentIndex = 1;
      if (currentIndex !== lastCurrentIndex) {
        footSpans.forEach((span, i) => span.classList.toggle('is-current', i === currentIndex));
        lastCurrentIndex = currentIndex;
      }

      const cursorRatio = mode === 'speak' ? (cursor + 1) / chars.length : 1;
      if (mode !== 'speak') {
        const pulse = Math.max(0, Math.sin(now / 260));
        bars.forEach((bar, i) => {
          const base = 0.12 + 0.34 * Math.abs(Math.sin(i * 0.37 + now / 900) * Math.cos(i * 0.11 - now / 1400));
          setBarHeight(bar, mode === 'hold' ? base * (0.75 + pulse * 0.25) : base);
          bar.classList.remove('is-hot');
        });
      } else {
        const hotCenter = cursorRatio * (barCount - 1);
        bars.forEach((bar, i) => {
          const dist = Math.abs(i - hotCenter);
          const env = Math.exp(-(dist * dist) / 34);
          const base =
            0.14 +
            0.32 * Math.abs(Math.sin(i * 0.31 + now / 360) * Math.cos(i * 0.09 - now / 520)) +
            0.42 * env * (0.65 + 0.35 * Math.abs(Math.sin(now / 150 + i * 0.7)));
          setBarHeight(bar, Math.min(0.96, base));
          bar.classList.toggle('is-hot', i <= hotCenter + 2 && i >= hotCenter - 5);
        });
      }

      return cursor;
    };

    const tick = (now) => {
      if (!document.hidden) {
        if (!visible) {
          start = now;
        }
        const elapsed = now - start;
        const phase = elapsed % cycleMs;

        const cursor = renderCaption(phase, now);

        if (now - lastWaveTick > 105) {
          lastWaveTick = now;
          if (timeNode) {
            const secs = Math.min(6, (elapsed / 1000) % 6.7);
            const s = Math.floor(secs);
            const f = Math.floor((secs - s) * 30);
            timeNode.textContent = `00:00:0${s}:${String(f).padStart(2, '0')} / 00:00:06:00`;
          }
          void cursor;
        }
      }
      requestAnimationFrame(tick);
    };

    requestAnimationFrame(tick);
  })();
})();
