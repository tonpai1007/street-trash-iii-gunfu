/**
 * Dirty-checked DOM HUD controller + floating 3D-projected callouts.
 */
import { JAM_QTE_DURATION, STYLE_VERBS } from '../systems/style.js';
import { getMeleePropById } from '../systems/weapons.js';

export class GunFuHudController {
  constructor() {
    this.cache = {};
    this.callouts = [];
    this.lastState = null;
    this.lastWave = 1;
    this.lastAct = 1;
    this.lastPauseCircuitLen = -1;
    this.chainTimer = 0;
    this.bannerTimer = 0;
    this.hitMarkerTimer = 0;
    this.selectedCircuitIdx = null;
    this.onCircuitSwap = null;
    this.touchMode = false;
    this.touchLeftHanded = false;

    this.el = {
      hudLayer: document.getElementById('hudLayer'),
      calloutLayer: document.getElementById('calloutLayer'),
      cqcPrompt: document.getElementById('cqcPrompt'),
      hitMarker: document.getElementById('hitMarker'),
      titleRecords: document.getElementById('titleRecords'),
      pauseCircuitHint: document.getElementById('pauseCircuitHint'),
      draftCircuitHint: document.getElementById('draftCircuitHint'),
      hudWeaponSlots: Array.from(document.querySelectorAll('.hud-weapon-slot')),
      diegeticPlayerHud: document.getElementById('diegeticPlayerHud'),
      diegeticReload: document.getElementById('diegeticReload'),
      diegeticReloadCursor: document.getElementById('diegeticReloadCursor'),
      diegeticAmmo: document.getElementById('diegeticAmmo'),
      diegeticSlideDot: document.getElementById('diegeticSlideDot'),
      diegeticCqcDot: document.getElementById('diegeticCqcDot'),
      objectiveArrow: document.getElementById('objectiveArrow'),
      objectiveArrowIcon: document.getElementById('objectiveArrowIcon'),
      objectiveArrowLabel: document.getElementById('objectiveArrowLabel'),
      bossHpBarWrap: document.getElementById('bossHpBarWrap'),
      bossHpText: document.getElementById('bossHpText'),
      bossHpFill: document.getElementById('bossHpFill'),
      actBanner: document.getElementById('actBanner'),
      actBannerTitle: document.getElementById('actBannerTitle'),
      actBannerSub: document.getElementById('actBannerSub'),
      liveChainTicker: document.getElementById('liveChainTicker'),
      hudWeaponName: document.getElementById('hudWeaponName'),
      lowHpVignette: document.getElementById('lowHpVignette'),
      srAnnouncer: document.getElementById('srAnnouncer'),
      titleScreen: document.getElementById('titleScreen'),
      pauseModal: document.getElementById('pauseModal'),
      pauseCircuitStrip: document.getElementById('pauseCircuitStrip'),
      bindList: document.getElementById('bindList'),
      bindHint: document.getElementById('bindHint'),
      toggleGuideBtn: document.getElementById('toggleGuideBtn'),
      draftModal: document.getElementById('draftModal'),
      draftCircuitStrip: document.getElementById('draftCircuitStrip'),
      draftCardsContainer: document.getElementById('draftCardsContainer'),
      rerollBtn: document.getElementById('rerollBtn'),
      buildSheet: document.getElementById('buildSheet'),
      objectiveCard: document.getElementById('objectiveCard'),
      objectiveCardTitle: document.getElementById('objectiveCardTitle'),
      objectiveCardSub: document.getElementById('objectiveCardSub'),
      endScreenModal: document.getElementById('endScreenModal'),
      endlessBtn: document.getElementById('endlessBtn'),
      vitalsPanel: document.querySelector('.vitals-panel'),
      hudHpText: document.getElementById('hudHpText'),
      hudHpBar: document.getElementById('hudHpBar'),
      hudWoundText: document.getElementById('hudWoundText'),
      hudShieldRow: document.getElementById('hudShieldRow'),
      hudShieldText: document.getElementById('hudShieldText'),
      hudAmmoText: document.getElementById('hudAmmoText'),
      hudBottleText: document.getElementById('hudBottleText'),
      hudAmmoBar: document.getElementById('hudAmmoBar'),
      activeReloadTrack: document.getElementById('activeReloadTrack'),
      activeReloadCursor: document.getElementById('activeReloadCursor'),
      activeReloadHint: document.getElementById('activeReloadHint'),
      hudLevel: document.getElementById('hudLevel'),
      hudXpText: document.getElementById('hudXpText'),
      hudXpBar: document.getElementById('hudXpBar'),
      hudFlowLabel: document.getElementById('hudFlowLabel'),
      hudFlowText: document.getElementById('hudFlowText'),
      hudFlowBar: document.getElementById('hudFlowBar'),
      hudVerbWheel: document.getElementById('hudVerbWheel'),
      hudMinimap: document.getElementById('hudMinimap'),
      rankStamp: document.getElementById('rankStamp'),
      witchTimeOverlay: document.getElementById('witchTimeOverlay'),
      extractionModal: document.getElementById('extractionModal'),
      extractionScore: document.getElementById('extractionScore'),
      extractionMult: document.getElementById('extractionMult'),
      hudActGoal: document.getElementById('hudActGoal'),
      hudWave: document.getElementById('hudWave'),
      hudTime: document.getElementById('hudTime'),
      hudKills: document.getElementById('hudKills'),
      hudScore: document.getElementById('hudScore'),
      hudBarricadeText: document.getElementById('hudBarricadeText'),
      guideCard: document.getElementById('guideCard'),
      guideStepText: document.getElementById('guideStepText'),
      endTitle: document.getElementById('endTitle'),
      endActLine: document.getElementById('endActLine'),
      endBonusLine: document.getElementById('endBonusLine'),
      modifierLine: document.getElementById('modifierLine'),
      bankBtn: document.getElementById('bankBtn'),
      endCircuitSummary: document.getElementById('endCircuitSummary'),
      statTime: document.getElementById('statTime'),
      statWave: document.getElementById('statWave'),
      statKills: document.getElementById('statKills'),
      statSlams: document.getElementById('statSlams'),
      statDominos: document.getElementById('statDominos'),
      statNodes: document.getElementById('statNodes'),
    };
  }

  setTouchMode(mode) {
    this.touchMode = Boolean(mode);
    if (!this.touchMode) return;
    const hint = 'TAP 2 NODES TO REWIRE CHAIN ORDER';
    if (this.el.pauseCircuitHint) this.el.pauseCircuitHint.textContent = hint;
    if (this.el.draftCircuitHint) this.el.draftCircuitHint.textContent = hint;
  }

  setText(key, el, text) {
    if (!el || this.cache[key] === text) return;
    this.cache[key] = text;
    el.textContent = text;
  }

  announce(message) {
    if (!this.el.srAnnouncer || !message) return;
    if (this.cache.sr === message) return;
    this.cache.sr = message;
    this.el.srAnnouncer.textContent = message;
  }

  formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  spawnCallout(worldX, worldZ, text, color) {
    if (this.callouts.length >= 4) {
      const oldest = this.callouts.shift();
      oldest.el.remove();
    }
    const div = document.createElement('div');
    div.className = 'callout-text';
    div.textContent = text;
    div.style.color = color;
    this.el.calloutLayer.appendChild(div);
    this.callouts.push({
      el: div,
      x: worldX,
      y: 1.7,
      z: worldZ,
      life: 0,
      duration: 0.6,
    });
  }

  updateCallouts(dt, isoRenderer) {
    for (let i = this.callouts.length - 1; i >= 0; i -= 1) {
      const c = this.callouts[i];
      c.life += dt;
      c.y += dt * 1.5;
      const t = c.life / c.duration;
      if (t >= 1) {
        c.el.remove();
        this.callouts.splice(i, 1);
        continue;
      }
      const pos = isoRenderer.projectToScreen(c.x, c.y, c.z);
      c.el.style.left = `${pos.x.toFixed(1)}px`;
      c.el.style.top = `${pos.y.toFixed(1)}px`;
      c.el.style.opacity = String(1 - t);
    }
  }

  clearCallouts() {
    for (const c of this.callouts) c.el.remove();
    this.callouts = [];
  }

  updateTimers(dt) {
    if (this.chainTimer > 0) {
      this.chainTimer = Math.max(0, this.chainTimer - dt);
      if (this.chainTimer === 0 && this.el.liveChainTicker) {
        this.el.liveChainTicker.classList.add('hidden');
      }
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer = Math.max(0, this.bannerTimer - dt);
      if (this.bannerTimer === 0 && this.el.actBanner) {
        this.el.actBanner.classList.add('hidden');
      }
    }
    if (this.hitMarkerTimer > 0) {
      this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - dt);
      if (this.hitMarkerTimer === 0 && this.el.hitMarker) {
        this.el.hitMarker.classList.add('hidden');
      }
    }
  }

  flashHitMarker(killed, screenX, screenY) {
    const hm = this.el.hitMarker;
    if (!hm) return;
    hm.style.left = `${screenX.toFixed(1)}px`;
    hm.style.top = `${screenY.toFixed(1)}px`;
    hm.classList.toggle('is-kill', Boolean(killed));
    hm.classList.remove('hidden');
    this.hitMarkerTimer = killed ? 0.16 : 0.11;
  }

  renderRecords(records) {
    if (!this.el.titleRecords) return;
    if (!records || records.runs === 0) {
      this.el.titleRecords.classList.add('hidden');
      return;
    }
    const ext =
      records.bestExtractionSec !== null
        ? `FASTEST EXTRACT ${this.formatTime(records.bestExtractionSec)}`
        : 'NO EXTRACTION YET';
    this.el.titleRecords.textContent = `RUNS: ${records.runs}  ·  BEST WAVE ${records.bestWave}  ·  BEST KILLS ${records.bestKills}  ·  ${ext}`;
    this.el.titleRecords.classList.remove('hidden');
  }

  flashCircuitChain(nodes) {
    if (!this.el.liveChainTicker || !nodes || nodes.length === 0) return;
    this.el.liveChainTicker.innerHTML = '';
    nodes.forEach((n, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'live-chain-sep';
        sep.textContent = '->';
        this.el.liveChainTicker.appendChild(sep);
      }
      const item = document.createElement('span');
      item.textContent = `▶ ${n.family || n.tag} · ${n.title}`;
      this.el.liveChainTicker.appendChild(item);
    });
    this.el.liveChainTicker.classList.remove('hidden');
    this.chainTimer = 2.6;
  }

  showActBanner(title, sub) {
    if (!this.el.actBanner) return;
    if (this.el.actBannerTitle) this.el.actBannerTitle.textContent = title;
    if (this.el.actBannerSub) this.el.actBannerSub.textContent = sub;
    this.el.actBanner.classList.remove('hidden');
    this.bannerTimer = 2.0;
  }

  updateDiegetic(sim, isoRenderer) {
    if (!this.el.diegeticPlayerHud) return;
    if (sim.state !== 'PLAYING') {
      this.el.diegeticPlayerHud.classList.add('hidden');
      this.updateObjectiveArrow(sim, isoRenderer);
      return;
    }

    const p = sim.player;
    const pos = isoRenderer.projectToScreen(p.x, 0.05, p.z);
    this.el.diegeticPlayerHud.classList.remove('hidden');
    this.el.diegeticPlayerHud.style.left = `${pos.x.toFixed(1)}px`;
    this.el.diegeticPlayerHud.style.top = `${(pos.y + 28).toFixed(1)}px`;

    const reloading = p.reloadTimer > 0;
    const jammed = Boolean(p.jammed);
    const showBar = reloading || jammed;
    this.el.diegeticReload.classList.toggle('hidden', !showBar);
    if (jammed) {
      const prog = 1 - p.jamTimer / Math.max(0.01, JAM_QTE_DURATION);
      this.el.diegeticReloadCursor.style.left = `${Math.max(0, Math.min(98, prog * 100)).toFixed(1)}%`;
    } else if (reloading) {
      const prog = 1 - p.reloadTimer / Math.max(0.01, p.reloadDuration);
      this.el.diegeticReloadCursor.style.left = `${Math.max(0, Math.min(98, prog * 100)).toFixed(1)}%`;
    }

    const dAmmo = jammed
      ? this.touchMode
        ? 'CLEAR JAM'
        : 'JAMMED [R]'
      : reloading
        ? this.touchMode
          ? 'RELOAD'
          : 'RELOAD [R]'
        : p.overPressuredMag
          ? `+FMJ ${p.ammo}`
          : `${p.ammo}`;
    this.setText('diegeticAmmo', this.el.diegeticAmmo, dAmmo);
    this.el.diegeticSlideDot.classList.toggle('is-cooling', p.slideCooldown > 0);
    this.el.diegeticCqcDot.classList.toggle('is-cooling', p.cqcCooldown > 0);
    this.updateObjectiveArrow(sim, isoRenderer);
    this.updateCqcPrompt(sim, isoRenderer);
  }

  updateCqcPrompt(sim, isoRenderer) {
    const el = this.el.cqcPrompt;
    if (!el) return;
    const target = sim.getCqcPromptTarget();
    if (!target) {
      el.classList.add('hidden');
      return;
    }
    const pos = isoRenderer.projectToScreen(target.enemy.x, 1.9, target.enemy.z);
    el.style.left = `${pos.x.toFixed(1)}px`;
    el.style.top = `${pos.y.toFixed(1)}px`;
    el.classList.toggle('is-finisher', target.kind === 'finisher');
    this.setText('cqcPrompt', el, target.label);
    el.classList.remove('hidden');
  }

  updateObjectiveArrow(sim, isoRenderer) {
    const arrow = this.el.objectiveArrow;
    if (!arrow) return;
    if (sim.state !== 'PLAYING') {
      arrow.classList.add('hidden');
      return;
    }
    const target = sim.getPrimaryObjectiveTarget();
    if (!target) {
      arrow.classList.add('hidden');
      return;
    }

    const pos = isoRenderer.projectToScreen(target.x, 0.5, target.z);
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (pos.x >= 56 && pos.x <= w - 56 && pos.y >= 56 && pos.y <= h - 56) {
      arrow.classList.add('hidden');
      return;
    }

    const cx = w / 2;
    const cy = h / 2;
    const dx = pos.x - cx;
    const dy = pos.y - cy;
    const halfW = Math.max(40, cx - 78);
    const halfH = Math.max(40, cy - 68);
    const scale = Math.min(
      halfW / Math.max(1, Math.abs(dx)),
      halfH / Math.max(1, Math.abs(dy))
    );
    const ex = cx + dx * scale;
    const ey = cy + dy * scale;

    arrow.classList.remove('hidden');
    arrow.classList.toggle('is-lift', target.kind === 'lift');
    arrow.style.left = `${ex.toFixed(1)}px`;
    arrow.style.top = `${ey.toFixed(1)}px`;
    if (this.el.objectiveArrowIcon) {
      this.el.objectiveArrowIcon.style.transform = `rotate(${Math.atan2(dy, dx).toFixed(3)}rad)`;
    }
    this.setText(
      'objectiveArrow',
      this.el.objectiveArrowLabel,
      `${target.label} ${Math.round(target.dist)}m`
    );
  }

  renderCircuitStrip(containerEl, nodes, highlightCard = null, onSwap = null) {
    if (!containerEl) return;
    containerEl.innerHTML = '';

    if (!nodes || nodes.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'circuit-empty';
      empty.textContent = 'CIRCUIT EMPTY // INSTALL NODES ON LEVEL UP';
      containerEl.appendChild(empty);
      return;
    }

    const canSwap = Boolean(onSwap && nodes.length >= 2);
    nodes.forEach((node, idx) => {
      const chip = document.createElement(canSwap ? 'button' : 'div');
      if (canSwap) chip.type = 'button';
      chip.className = 'circuit-chip';
      if (canSwap) chip.classList.add('is-interactive');
      if (canSwap && this.selectedCircuitIdx === idx) chip.classList.add('is-selected');

      const isLinked =
        highlightCard &&
        ((highlightCard.emitsEvent && node.triggerId === highlightCard.emitsEvent) ||
          (node.emitsEvent && highlightCard.triggerId === node.emitsEvent));
      if (isLinked) chip.classList.add('is-linked');
      chip.title = node.description || node.title;

      const slot = document.createElement('span');
      slot.className = 'circuit-chip-slot';
      slot.textContent = `#${idx + 1} [${node.tag}]`;

      const name = document.createElement('span');
      name.textContent = node.title;

      chip.appendChild(slot);
      chip.appendChild(name);

      if (canSwap) {
        chip.addEventListener('click', () => {
          if (this.selectedCircuitIdx === null) {
            this.selectedCircuitIdx = idx;
            this.renderCircuitStrip(containerEl, nodes, highlightCard, onSwap);
          } else if (this.selectedCircuitIdx === idx) {
            this.selectedCircuitIdx = null;
            this.renderCircuitStrip(containerEl, nodes, highlightCard, onSwap);
          } else {
            const first = this.selectedCircuitIdx;
            this.selectedCircuitIdx = null;
            onSwap(first, idx);
          }
        });
      }

      containerEl.appendChild(chip);
    });
  }

  renderDraft(cards, equippedNodes, onPick, onSwap = null) {
    this.selectedCircuitIdx = null;
    if (onSwap) this.onCircuitSwap = onSwap;
    const swapCb = onSwap || this.onCircuitSwap;
    if (this.el.draftCircuitHint) {
      this.el.draftCircuitHint.classList.toggle('hidden', !equippedNodes || equippedNodes.length < 2);
    }
    this.renderCircuitStrip(this.el.draftCircuitStrip, equippedNodes, null, swapCb);
    this.el.draftCardsContainer.innerHTML = '';

    cards.forEach((card, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'draft-card';
      btn.innerHTML = `
        <div>
          <div class="draft-tag-row">
            <span class="draft-tag">[${idx + 1}] ${card.family || card.tag}</span>
            <span class="draft-rarity is-${card.rarity || 'common'}">${(card.rarity || 'common').toUpperCase()}</span>
            ${card.isUpgrade ? '<span class="draft-upgrade">UPGRADE</span>' : ''}
          </div>
          ${card.synergyLabel ? `<div class="draft-synergy">[${card.synergyLabel}]</div>` : ''}
          <div class="draft-name">${card.title}</div>
          <div class="draft-desc">${card.description}</div>
          ${card.drawbackLabel ? `<div class="draft-tradeoff">${card.drawbackLabel}</div>` : ''}
        </div>
      `;
      btn.addEventListener('click', () => onPick(idx));
      btn.addEventListener('mouseenter', () => {
        this.renderCircuitStrip(this.el.draftCircuitStrip, equippedNodes, card, swapCb);
      });
      btn.addEventListener('focus', () => {
        this.renderCircuitStrip(this.el.draftCircuitStrip, equippedNodes, card, swapCb);
      });
      btn.addEventListener('mouseleave', () => {
        this.renderCircuitStrip(this.el.draftCircuitStrip, equippedNodes, null, swapCb);
      });
      btn.addEventListener('blur', () => {
        this.renderCircuitStrip(this.el.draftCircuitStrip, equippedNodes, null, swapCb);
      });
      this.el.draftCardsContainer.appendChild(btn);
    });
  }

  renderMinimap(sim) {
    const el = this.el.hudMinimap;
    if (!el) return;
    if (sim.act === 3) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    if (!this.minimapBuilt) {
      this.minimapBuilt = true;
      for (let i = 0; i < 6; i += 1) {
        const cell = document.createElement('span');
        cell.className = 'minimap-cell';
        el.appendChild(cell);
      }
      const dot = document.createElement('span');
      dot.className = 'minimap-dot';
      el.appendChild(dot);
      this.minimapCells = Array.from(el.querySelectorAll('.minimap-cell'));
      this.minimapDot = dot;
    }
    const col = sim.roomIndex % 3;
    const row = Math.floor(sim.roomIndex / 3);
    this.minimapCells.forEach((cell, i) => {
      cell.classList.toggle('is-active', i === sim.roomIndex);
      cell.classList.toggle('is-hot', sim.isHotZone(i));
    });
    const lx = Math.max(0, Math.min(1, sim.player.x / (sim.arenaHalf * 2) + 0.5));
    const lz = Math.max(0, Math.min(1, sim.player.z / (sim.arenaHalf * 2) + 0.5));
    this.minimapDot.style.left = `${((col + lx) / 3) * 100}%`;
    this.minimapDot.style.top = `${((row + lz) / 2) * 100}%`;
  }

  renderBinds(defs, binds, onRebind) {
    const el = this.el.bindList;
    if (!el) return;
    el.innerHTML = '';
    for (const [action, label] of defs) {
      const row = document.createElement('div');
      row.className = 'bind-row';
      const name = document.createElement('span');
      name.textContent = label;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'icon-btn';
      btn.textContent = binds[action] ? binds[action].replace(/^(Key|Digit)/, '') : 'UNBOUND';
      btn.addEventListener('click', () => onRebind(action));
      row.append(name, btn);
      el.appendChild(row);
    }
  }

  renderVerbWheel(sim) {
    const el = this.el.hudVerbWheel;
    if (!el) return;
    const states = sim.getStyleVerbStates(STYLE_VERBS.map((v) => v.id));
    const key = states.map((s) => s.state).join(',');
    if (this.cache.verbKey === key) return;
    this.cache.verbKey = key;
    el.innerHTML = '';
    states.forEach((s, i) => {
      if (s.state === 'fresh') return;
      const chip = document.createElement('span');
      chip.className = `verb-chip is-${s.state}`;
      chip.textContent = STYLE_VERBS[i].short;
      el.appendChild(chip);
    });
    el.classList.toggle('hidden', el.childElementCount === 0);
  }

  showRankStamp(rank, dropped = false) {
    const el = this.el.rankStamp;
    if (!el) return;
    el.textContent = `${dropped ? 'DOWN' : 'RANK'} // ${rank}`;
    el.className = `rank-stamp ${dropped ? 'is-drop' : 'is-up'}`;
    void el.offsetWidth;
    el.classList.add('is-active');
    clearTimeout(this.rankTimer);
    this.rankTimer = setTimeout(() => el.classList.remove('is-active'), 900);
  }

  showWitchTime(durationMs = 450) {
    const el = this.el.witchTimeOverlay;
    if (!el) return;
    el.classList.remove('hidden');
    clearTimeout(this.witchTimer);
    this.witchTimer = setTimeout(() => el.classList.add('hidden'), durationMs);
  }

  showObjectiveCard(title, sub) {
    const el = this.el.objectiveCard;
    if (!el) return;
    if (this.el.objectiveCardTitle) this.el.objectiveCardTitle.textContent = title;
    if (this.el.objectiveCardSub) this.el.objectiveCardSub.textContent = sub;
    el.classList.remove('hidden');
    void el.offsetWidth;
    el.classList.add('is-active');
    clearTimeout(this.objectiveTimer);
    this.objectiveTimer = setTimeout(() => {
      el.classList.remove('is-active');
      el.classList.add('hidden');
    }, 3200);
  }

  renderBuildSheet(sim) {
    const el = this.el.buildSheet;
    if (!el) return;
    const s = sim.stats || {};
    const rows = [
      ['DMG', `×${(s.bulletDamageMult || 1).toFixed(2)}`],
      ['SPD', (s.speed || 0).toFixed(1)],
      ['HP', String(s.maxHp || 100)],
      ['KNOCK', `×${(s.impulseMult || 1).toFixed(2)}`],
      ['SLAM', `×${(s.wallSlamMult || 1).toFixed(2)}`],
      ['BOUNCE', String(s.ricochetBounces || 0)],
      ['PIERCE', String(s.penetration || 1)],
      ['RELOAD', `×${(s.reloadSpeedMult || 1).toFixed(2)}`],
      ['MAG', `+${s.bonusAmmo || 0}`],
      ['SLIDE', `${(s.slideCooldown || 0).toFixed(2)}s`],
    ];
    const families = s.familyCounts || {};
    const setRows = Object.entries(families)
      .filter(([, n]) => n > 0)
      .map(
        ([f, n]) =>
          `<span class="build-set ${n >= 2 ? 'is-active' : ''}">${f} ${Math.min(n, 2)}/2</span>`
      )
      .join('');
    el.innerHTML =
      rows.map(([k, v]) => `<span class="build-stat"><b>${k}</b>${v}</span>`).join('') +
      (setRows ? `<div class="build-sets">${setRows}</div>` : '');
  }

  sync(sim) {
    const isEnd = sim.state === 'GAME_OVER' || sim.state === 'VICTORY';
    const isPaused = sim.state === 'PAUSED';
    const showHud =
      sim.state === 'PLAYING' || sim.state === 'LEVEL_UP' || isPaused || sim.state === 'EXTRACTION';

    this.el.hudLayer.classList.toggle('hidden', !showHud);
    this.el.titleScreen.classList.toggle('hidden', sim.state !== 'TITLE');
    this.el.pauseModal.classList.toggle('hidden', !isPaused);
    this.el.draftModal.classList.toggle('hidden', sim.state !== 'LEVEL_UP');
    this.el.endScreenModal.classList.toggle('hidden', !isEnd);
    if (this.el.extractionModal) {
      const offering = sim.state === 'EXTRACTION';
      this.el.extractionModal.classList.toggle('hidden', !offering);
      if (offering && sim.pendingExtraction) {
        this.setText('extractionScore', this.el.extractionScore, `SCORE ${sim.getRunScore()}`);
        this.setText(
          'extractionMult',
          this.el.extractionMult,
          `PUSH MULT ×${sim.pendingExtraction.pushMult}`
        );
        if (this.el.bankBtn) {
          const banked = Math.round(80 * sim.pendingExtraction.pushMult);
          this.el.bankBtn.textContent = `EXTRACT // BANK [B] +${banked} SCRAP`;
        }
      }
    }
    if (this.el.endlessBtn) {
      this.el.endlessBtn.classList.toggle('hidden', sim.state !== 'VICTORY');
    }

    if (sim.state !== this.lastState) {
      this.lastState = sim.state;
      if (isPaused) this.announce('Game paused');
      else if (sim.state === 'LEVEL_UP') this.announce('Level up: install 1 circuit node');
      else if (sim.state === 'VICTORY') this.announce('Extraction complete! Victory');
      else if (sim.state === 'GAME_OVER') this.announce('Operator down. Game over');
    }

    if (isEnd) {
      const won = sim.state === 'VICTORY';
      this.setText(
        'endTitle',
        this.el.endTitle,
        won ? 'EXTRACTION COMPLETE' : 'OVERRUN IN SECTOR'
      );
      const actLabel =
        sim.act === 1
          ? 'ACT 1 // STREET SCAVENGE'
          : sim.act === 2
            ? 'ACT 2 // CARGO LIFT'
            : 'ACT 3 // ROOFTOP EXTRACTION';
      this.setText('endActLine', this.el.endActLine, actLabel);
      if (this.el.endActLine) {
        this.el.endActLine.className = won
          ? 'modal-sub is-victory'
          : 'modal-sub is-defeat';
      }
      this.setText('statTime', this.el.statTime, this.formatTime(sim.elapsed));
      this.setText('statWave', this.el.statWave, String(sim.wave));
      this.setText('statKills', this.el.statKills, String(sim.kills));
      this.setText('statSlams', this.el.statSlams, String(sim.wallSlams));
      this.setText('statDominos', this.el.statDominos, String(sim.dominoHits));
      this.setText('statNodes', this.el.statNodes, String(sim.equippedNodes.length));

      const bd = sim.getScoreBreakdown();
      const bank = sim.extractionBonus;
      this.setText(
        'endBonus',
        this.el.endBonusLine,
        `${bank ? `BANKED +${bank.scrap} SCRAP (PUSH ×${bank.pushMult}) · ` : ''}` +
          `FINAL SCORE ${bd.total} = (STYLE ${bd.style} + WAVES ${bd.waves} + TIME ${bd.time}) × ${bd.threat}`
      );

      const hasNodes = sim.equippedNodes.length > 0;
      this.el.endCircuitSummary.classList.toggle('hidden', !hasNodes);
      const endCircuitKey = sim.equippedNodes.map((n) => n.id).join('|');
      if (hasNodes && this.cache.endNodes !== endCircuitKey) {
        this.cache.endNodes = endCircuitKey;
        this.renderCircuitStrip(this.el.endCircuitSummary, sim.equippedNodes, null);
      }

      this.el.lowHpVignette.classList.add('hidden');
      return;
    }

    if (!showHud) {
      this.el.lowHpVignette.classList.add('hidden');
      return;
    }

    if (isPaused) {
      const mods = sim
        .getMultiplierBreakdown()
        .map((m) => `${m.label} ${m.text}`)
        .join(' · ');
      this.setText('modifiers', this.el.modifierLine, mods);
    }

    const p = sim.player;
    const isLowHp = sim.state === 'PLAYING' && p.hp <= p.maxHp * 0.3;
    this.el.lowHpVignette.classList.toggle('hidden', !isLowHp);
    if (this.el.vitalsPanel) {
      this.el.vitalsPanel.classList.toggle('is-low-hp', isLowHp);
    }

    if (isPaused) {
      if (this.el.pauseCircuitHint) {
        this.el.pauseCircuitHint.classList.toggle('hidden', sim.equippedNodes.length < 2);
      }
      const pauseCircuitKey = sim.equippedNodes.map((n) => n.id).join('|');
      if (this.lastPauseCircuitLen !== pauseCircuitKey) {
        this.lastPauseCircuitLen = pauseCircuitKey;
        this.selectedCircuitIdx = null;
        this.renderCircuitStrip(
          this.el.pauseCircuitStrip,
          sim.equippedNodes,
          null,
          this.onCircuitSwap
        );
      }
      this.renderBuildSheet(sim);
      this.setText(
        'guideBtn',
        this.el.toggleGuideBtn,
        this.touchMode
          ? sim.guide.visible
            ? 'GUIDE: ON'
            : 'GUIDE: OFF'
          : sim.guide.visible
            ? 'GUIDE: ON [H]'
            : 'GUIDE: OFF [H]'
      );
    }

    if (sim.state === 'LEVEL_UP' && this.el.rerollBtn) {
      const canReroll = sim.canRerollDraft();
      this.el.rerollBtn.disabled = !canReroll;
      this.setText(
        'rerollBtn',
        this.el.rerollBtn,
        canReroll
          ? this.touchMode
            ? 'REROLL (-15 HP)'
            : 'REROLL (-15 HP) [R]'
          : 'REROLL LOCKED (NEED >20 HP)'
      );
    }

    this.setText('hp', this.el.hudHpText, `${Math.ceil(p.hp)} / ${p.maxHp}`);
    this.el.hudHpBar.style.width = `${Math.max(0, Math.min(100, (p.hp / p.maxHp) * 100))}%`;

    const wounds = [];
    if (p.bleedTimer > 0) wounds.push('BLEEDING');
    if ((p.infection || 0) >= 100) wounds.push('TURNING');
    else if ((p.infection || 0) >= 30) wounds.push(`INFECTED ${Math.round(p.infection)}%`);
    if ((p.panic || 0) >= 40) wounds.push(`PANIC ${Math.round(p.panic)}%`);
    if (p.knockdownTimer > 0) wounds.push(this.touchMode ? 'DOWNED — TAP SLIDE' : 'DOWNED [SPACE]');
    if (p.wounds) {
      const limbs = [];
      if (p.wounds.arm > 0) limbs.push(`ARM ${p.wounds.arm}`);
      if (p.wounds.leg > 0) limbs.push(`LEG ${p.wounds.leg}`);
      if (p.wounds.head > 0) limbs.push(`HEAD ${p.wounds.head}`);
      if (limbs.length) wounds.push(limbs.join(' '));
    }
    if (this.el.hudWoundText) {
      const woundText = wounds.join(' · ');
      this.el.hudWoundText.classList.toggle('hidden', woundText === '');
      this.setText('wounds', this.el.hudWoundText, woundText);
    }

    const boss = sim.getActiveBoss();
    if (this.el.bossHpBarWrap) {
      this.el.bossHpBarWrap.classList.toggle('hidden', !boss);
      if (boss) {
        this.setText('bossHp', this.el.bossHpText, `${Math.ceil(boss.hp)} / ${boss.maxHp}`);
        this.el.bossHpFill.style.width = `${Math.max(0, Math.min(100, (boss.hp / boss.maxHp) * 100))}%`;
      }
    }

    const hasShield = p.shieldEnemyId !== null;
    this.el.hudShieldRow.classList.toggle('hidden', !hasShield);
    if (hasShield) {
      this.setText('shieldHp', this.el.hudShieldText, `${Math.ceil(p.shieldHp)} HP`);
    }

    const reserve = p.reserves ? p.reserves[p.weaponId] : Infinity;
    const reserveTag = Number.isFinite(reserve) ? `[${reserve}]` : '[INF]';
    const ammoLabel =
      p.jammed
        ? this.touchMode
          ? 'JAMMED — TAP RELOAD'
          : 'JAMMED [R]'
        : p.reloadTimer > 0
          ? this.touchMode
            ? 'RELOADING'
            : 'RELOAD [R]'
          : p.overPressuredMag
            ? `${p.ammo} / ${p.maxAmmo} +FMJ`
            : `${p.ammo} / ${p.maxAmmo} ${reserveTag}`;
    const melee = p.meleeWeapon ? getMeleePropById(p.meleeWeapon.propId) : null;
    this.setText(
      'weaponName',
      this.el.hudWeaponName,
      melee ? `${melee.name} (${p.meleeWeapon.durability})` : sim.getWeapon().name
    );
    this.setText('ammo', this.el.hudAmmoText, ammoLabel);
    this.setText(
      'bottles',
      this.el.hudBottleText,
      this.touchMode ? `MOLOTOV ×${p.bottles || 0}` : `G ×${p.bottles || 0}`
    );
    this.setText(
      'barricade',
      this.el.hudBarricadeText,
      this.touchMode ? `WALL ×${p.barricades || 0}` : `C ×${p.barricades || 0}`
    );
    this.el.hudAmmoBar.style.width = `${Math.max(0, Math.min(100, (p.ammo / p.maxAmmo) * 100))}%`;

    const reloading = p.reloadTimer > 0;
    const jammed = Boolean(p.jammed);
    this.el.activeReloadTrack.classList.toggle('hidden', !reloading && !jammed);
    this.el.activeReloadHint.classList.toggle('hidden', !reloading && !jammed);
    if (jammed) {
      const prog = 1 - p.jamTimer / JAM_QTE_DURATION;
      this.el.activeReloadCursor.style.left = `${Math.max(0, Math.min(98, prog * 100)).toFixed(1)}%`;
      this.setText(
        'reloadHint',
        this.el.activeReloadHint,
        this.touchMode ? 'TAP RELOAD IN GREEN TO CLEAR JAM' : 'PRESS [R] IN GREEN TO CLEAR JAM'
      );
    } else if (reloading) {
      const prog = 1 - p.reloadTimer / Math.max(0.01, p.reloadDuration);
      this.el.activeReloadCursor.style.left = `${Math.max(0, Math.min(98, prog * 100)).toFixed(1)}%`;
      this.setText(
        'reloadHint',
        this.el.activeReloadHint,
        this.touchMode ? 'TAP RELOAD IN GREEN FOR +FMJ' : 'PRESS [R] IN GREEN FOR +FMJ'
      );
    }

    let actText = sim.altObjective
      ? `ACT 1: HOLD ZONE ${Math.min(12, Math.floor(sim.holdProgress || 0))}/12s`
      : `ACT 1: FUSES ${sim.fusesCollected}/${sim.fusesTotal}`;
    if (sim.mode === 'survival') actText = `SURVIVAL // WAVE ${sim.wave}`;
    else if (sim.act === 2)
      actText = sim.altObjective
        ? `ACT 2: HOLD LIFT ${Math.min(8, Math.floor(sim.liftHoldProgress || 0))}/8s`
        : 'ACT 2: REACH CENTER LIFT';
    else if (sim.act === 3)
      actText = sim.altObjective
        ? 'ACT 3: KILL THE APEX'
        : `ACT 3: CHOPPER ${Math.ceil(sim.rooftopTimer)}s`;
    this.setText('actGoal', this.el.hudActGoal, actText);

    if (sim.act !== this.lastAct) {
      this.lastAct = sim.act;
      this.announce(actText);
    }
    if (sim.wave !== this.lastWave) {
      this.lastWave = sim.wave;
      this.announce(`Wave ${sim.wave}`);
    }

    this.setText('lvl', this.el.hudLevel, String(p.level));
    this.setText('xp', this.el.hudXpText, `${p.xp} / ${p.xpToNext} XP`);
    this.el.hudXpBar.style.width = `${Math.max(0, Math.min(100, (p.xp / p.xpToNext) * 100))}%`;

    const flowTier = sim.getFlowTier();
    const rank = sim.getRank();
    const flowPct = Math.round(p.flow);
    this.setText('flowLabel', this.el.hudFlowLabel, rank.id);
    this.setText('flowText', this.el.hudFlowText, `${flowPct}%`);
    if (this.el.hudFlowLabel) {
      this.el.hudFlowLabel.className =
        flowTier === 'OVERDRIVE'
          ? 'label-flow is-overdrive'
          : flowTier === 'HOT'
            ? 'label-flow is-hot'
            : 'label-flow';
    }
    if (this.el.hudFlowBar) {
      this.el.hudFlowBar.style.width = `${Math.max(0, Math.min(100, flowPct))}%`;
      this.el.hudFlowBar.className =
        flowTier === 'OVERDRIVE'
          ? 'bar-fill bar-flow is-overdrive'
          : flowTier === 'HOT'
            ? 'bar-fill bar-flow is-hot'
            : 'bar-fill bar-flow';
    }
    this.renderVerbWheel(sim);
    this.renderMinimap(sim);

    this.setText('wave', this.el.hudWave, `WAVE ${sim.wave}`);
    this.setText('time', this.el.hudTime, this.formatTime(sim.elapsed));
    this.setText('kills', this.el.hudKills, `${sim.kills} KILLS`);
    this.setText('score', this.el.hudScore, `${sim.getRunScore()} PTS`);

    for (const slotBtn of this.el.hudWeaponSlots) {
      const wid = slotBtn.dataset.weapon;
      // One carried firearm: only the active slot is shown.
      slotBtn.classList.toggle('hidden', wid !== p.weaponId);
      slotBtn.classList.toggle('is-active', wid === p.weaponId);
      if (p.reserves) {
        if (wid === 'breacher_12g') {
          this.setText('slot12g', slotBtn, `[2] 12G (${p.reserves.breacher_12g})`);
        } else if (wid === 'pdw_9') {
          this.setText('slotPdw', slotBtn, `[3] PDW (${p.reserves.pdw_9})`);
        } else if (wid === 'rifle_308') {
          this.setText('slot308', slotBtn, `[4] 308 (${p.reserves.rifle_308})`);
        } else if (wid === 'revolver_357') {
          this.setText('slot357', slotBtn, `[5] .357 (${p.reserves.revolver_357})`);
        }
      }
    }

    this.el.guideCard.classList.toggle('hidden', !sim.guide.visible);
    if (sim.guide.visible) {
      const g = sim.guide.steps;
      let nextStep = this.touchMode
        ? 'ALL MOVES CLEAR'
        : 'ALL MOVES CLEAR // PRESS [H] TO HIDE';
      if (!g.moved) {
        nextStep = this.touchMode
          ? `NEXT: DRAG ${this.touchLeftHanded ? 'RIGHT' : 'LEFT'} SIDE TO MOVE`
          : 'NEXT: MOVE [WASD] (WATCH OIL SLICKS)';
      } else if (!g.shotOrThrow) {
        nextStep = this.touchMode
          ? 'NEXT: AUTO-FIRE HANDLES SHOOTING'
          : 'NEXT: SHOOT [LMB] & MAG THROW [R]';
      } else if (!g.slid) {
        nextStep = this.touchMode ? 'NEXT: TAP SLIDE' : 'NEXT: KNEE-SLIDE [SPACE]';
      } else if (!g.cqcShoved) {
        nextStep = this.touchMode
          ? 'NEXT: TAP CQC TO SHOVE INTO WALL'
          : 'NEXT: CQC SHOVE [RMB / Q] INTO WALL';
      } else if (sim.guide.tipText) {
        nextStep = sim.guide.tipText;
      }
      this.setText('guideStep', this.el.guideStepText, nextStep);
    }
  }
}
