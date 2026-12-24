(() => {
  "use strict";

  // ============================================================================
  // 1. CONFIGURATION
  // ============================================================================
  const CONFIG = {
    WIDTH: 960,
    HEIGHT: 540,
    PLAYER_RADIUS: 14,
    PLAYER_SPEED: 230,
    SPRINT_MULTIPLIER: 1.6,
    STAMINA_DRAIN: 38,
    STAMINA_REGEN: 22,
    FILTER_DRAIN_PER_SEC: 18,
    TOXIC_DAMAGE_PER_SEC: 24,
    BASE_ZONE_INTERVAL: 2.8,
    MIN_ZONE_INTERVAL: 0.9,
    COLLECTIBLE_INTERVAL: 2.2,
    STORAGE_KEY: "toxic_zone_best_score",
    PROGRESS_KEY: "toxic_zone_progress",
    MAX_LEVEL: 5
  };

  // ============================================================================
  // 2. SOUND MANAGER (Web Audio API — zero external assets)
  // ============================================================================
  class SoundManager {
    constructor() {
      this.ctx = null;
      this.lastStep = 0;
      this.lastToxic = 0;
      this.lastWarn = 0;
      this.lastRecover = 0;
    }

    _ensureCtx() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume();
      }
      return this.ctx;
    }

    _tone(freq, duration, type = "sine", gainVal = 0.08, endFreq = null) {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }
      gain.gain.setValueAtTime(gainVal, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration);
    }

    playStep() {
      const now = performance.now();
      if (now - this.lastStep < 260) return;
      this.lastStep = now;
      this._tone(110, 0.06, "triangle", 0.04, 65);
    }

    playToxicTick() {
      const now = performance.now();
      if (now - this.lastToxic < 220) return;
      this.lastToxic = now;
      this._tone(900 + Math.random() * 500, 0.035, "sawtooth", 0.03);
    }

    playCollect(type) {
      if (type === "cartridge") {
        this._tone(520, 0.12, "sine", 0.08, 780);
      } else if (type === "medkit") {
        this._tone(440, 0.14, "triangle", 0.09, 660);
      } else {
        this._tone(600, 0.12, "sine", 0.08, 920);
      }
    }

    playFilterWarning() {
      const now = performance.now();
      if (now - this.lastWarn < 1800) return;
      this.lastWarn = now;
      this._tone(740, 0.09, "square", 0.05);
      setTimeout(() => this._tone(580, 0.11, "square", 0.05), 110);
    }

    playRecovery() {
      const now = performance.now();
      if (now - this.lastRecover < 380) return;
      this.lastRecover = now;
      this._tone(360, 0.14, "sine", 0.05, 520);
    }

    playExtraction() {
      this._tone(440, 0.16, "triangle", 0.09);
      setTimeout(() => this._tone(554, 0.16, "triangle", 0.09), 100);
      setTimeout(() => this._tone(659, 0.28, "triangle", 0.1), 200);
    }
  }

  // ============================================================================
  // 3. INPUT HANDLER (Keyboard + Pointer/Touch)
  // ============================================================================
  class InputHandler {
    constructor(canvas, onPauseToggle) {
      this.keys = new Set();
      this.pointerActive = false;
      this.pointerTarget = { x: CONFIG.WIDTH / 2, y: CONFIG.HEIGHT / 2 };
      this.canvas = canvas;
      this.onPauseToggle = onPauseToggle;

      this._bindEvents();
    }

    _bindEvents() {
      window.addEventListener("keydown", (e) => {
        const key = e.key.toLowerCase();
        if (key === "p" || key === "escape") {
          this.onPauseToggle();
          return;
        }
        this.keys.add(key);
      });

      window.addEventListener("keyup", (e) => {
        this.keys.delete(e.key.toLowerCase());
      });

      const updatePointer = (clientX, clientY) => {
        const rect = this.canvas.getBoundingClientRect();
        this.pointerTarget.x = ((clientX - rect.left) / rect.width) * CONFIG.WIDTH;
        this.pointerTarget.y = ((clientY - rect.top) / rect.height) * CONFIG.HEIGHT;
      };

      this.canvas.addEventListener("pointerdown", (e) => {
        this.pointerActive = true;
        updatePointer(e.clientX, e.clientY);
      });

      window.addEventListener("pointermove", (e) => {
        if (!this.pointerActive) return;
        updatePointer(e.clientX, e.clientY);
      });

      window.addEventListener("pointerup", () => {
        this.pointerActive = false;
      });
    }

    getMovementVector(playerX, playerY) {
      let dx = 0;
      let dy = 0;

      if (this.keys.has("w") || this.keys.has("arrowup")) dy -= 1;
      if (this.keys.has("s") || this.keys.has("arrowdown")) dy += 1;
      if (this.keys.has("a") || this.keys.has("arrowleft")) dx -= 1;
      if (this.keys.has("d") || this.keys.has("arrowright")) dx += 1;

      if (dx === 0 && dy === 0 && this.pointerActive) {
        const tx = this.pointerTarget.x - playerX;
        const ty = this.pointerTarget.y - playerY;
        const dist = Math.hypot(tx, ty);
        if (dist > 8) {
          dx = tx / dist;
          dy = ty / dist;
        }
      } else if (dx !== 0 || dy !== 0) {
        const len = Math.hypot(dx, dy);
        dx /= len;
        dy /= len;
      }

      const sprinting = this.keys.has("shift");
      return { dx, dy, sprinting };
    }
  }

  // ============================================================================
  // 3. ENTITIES
  // ============================================================================
  class Player {
    constructor() {
      this.reset();
    }

    reset() {
      this.x = CONFIG.WIDTH / 2;
      this.y = CONFIG.HEIGHT / 2;
      this.vx = 0;
      this.vy = 0;
      this.angle = -Math.PI / 2;
      this.walkCycle = 0;
      this.radius = CONFIG.PLAYER_RADIUS;
      this.health = 100;
      this.maxHealth = 100;
      this.stamina = 100;
      this.maxStamina = 100;
      this.filter = 100;
      this.maxFilter = 100;
      this.inToxic = false;
    }

    update(dt, input, obstacles = []) {
      const { dx, dy, sprinting } = input.getMovementVector(this.x, this.y);
      const isMoving = dx !== 0 || dy !== 0;

      let targetSpeed = CONFIG.PLAYER_SPEED;
      if (sprinting && isMoving && this.stamina > 0) {
        targetSpeed *= CONFIG.SPRINT_MULTIPLIER;
        this.stamina = Math.max(0, this.stamina - CONFIG.STAMINA_DRAIN * dt);
      } else {
        this.stamina = Math.min(this.maxStamina, this.stamina + CONFIG.STAMINA_REGEN * dt);
      }

      // Smooth acceleration & deceleration
      const accel = 14;
      const targetVx = dx * targetSpeed;
      const targetVy = dy * targetSpeed;
      this.vx += (targetVx - this.vx) * Math.min(1, accel * dt);
      this.vy += (targetVy - this.vy) * Math.min(1, accel * dt);

      this.x += this.vx * dt;
      this.y += this.vy * dt;

      // Resolve collisions with solid environment obstacles
      for (const obs of obstacles) {
        if (obs.solid) {
          this._resolveRectCollision(obs);
        }
      }

      // Prevent movement outside the playable arena
      if (this.x < this.radius) {
        this.x = this.radius;
        if (this.vx < 0) this.vx = 0;
      } else if (this.x > CONFIG.WIDTH - this.radius) {
        this.x = CONFIG.WIDTH - this.radius;
        if (this.vx > 0) this.vx = 0;
      }

      if (this.y < this.radius) {
        this.y = this.radius;
        if (this.vy < 0) this.vy = 0;
      } else if (this.y > CONFIG.HEIGHT - this.radius) {
        this.y = CONFIG.HEIGHT - this.radius;
        if (this.vy > 0) this.vy = 0;
      }

      // Smoothly rotate toward movement direction & advance walk cycle
      const speed = Math.hypot(this.vx, this.vy);
      if (speed > 12) {
        const targetAngle = Math.atan2(this.vy, this.vx);
        let diff = targetAngle - this.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.angle += diff * Math.min(1, 16 * dt);
        this.walkCycle += (speed / CONFIG.PLAYER_SPEED) * dt * 12;
      }
    }

    _resolveRectCollision(rect) {
      const angle = rect.angle || 0;
      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2;

      // Transform player position into obstacle's local space
      const cos = Math.cos(-angle);
      const sin = Math.sin(-angle);
      const dx = this.x - cx;
      const dy = this.y - cy;
      const localX = dx * cos - dy * sin;
      const localY = dx * sin + dy * cos;

      const halfW = rect.w / 2;
      const halfH = rect.h / 2;
      const closestX = Math.max(-halfW, Math.min(halfW, localX));
      const closestY = Math.max(-halfH, Math.min(halfH, localY));

      const distX = localX - closestX;
      const distY = localY - closestY;
      const distSq = distX * distX + distY * distY;

      if (distSq < this.radius * this.radius) {
        const dist = Math.sqrt(distSq) || 0.001;
        const overlap = this.radius - dist;
        const nxLocal = distX / dist;
        const nyLocal = distY / dist;

        // Rotate normal back to world space
        const wCos = Math.cos(angle);
        const wSin = Math.sin(angle);
        const nx = nxLocal * wCos - nyLocal * wSin;
        const ny = nxLocal * wSin + nyLocal * wCos;

        this.x += nx * overlap;
        this.y += ny * overlap;

        // Slide smoothly along the obstacle surface
        const dot = this.vx * nx + this.vy * ny;
        if (dot < 0) {
          this.vx -= dot * nx;
          this.vy -= dot * ny;
        }
      }
    }

    draw(ctx) {
      const speed = Math.hypot(this.vx, this.vy);
      const stride = speed > 12 ? Math.sin(this.walkCycle) * 3.5 : 0;
      const breath = 1 + Math.sin(performance.now() * 0.005) * 0.03;
      const accent = this.inToxic ? "#ff2a54" : "#39ff14";

      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.scale(breath, breath);
      ctx.rotate(this.angle);

      // Toxic/status aura
      ctx.beginPath();
      ctx.arc(0, 0, this.radius + 5, 0, Math.PI * 2);
      ctx.fillStyle = this.inToxic ? "rgba(255, 42, 84, 0.18)" : "rgba(57, 255, 20, 0.1)";
      ctx.fill();

      // Animated feet/stride
      ctx.fillStyle = "#1b262c";
      ctx.beginPath();
      ctx.arc(stride, -7, 4, 0, Math.PI * 2);
      ctx.arc(-stride, 7, 4, 0, Math.PI * 2);
      ctx.fill();

      // Oxygen/hazmat backpack
      ctx.fillStyle = "#26343d";
      ctx.fillRect(-13, -7, 6, 14);

      // Hazmat suit shoulders/torso
      ctx.beginPath();
      ctx.ellipse(0, 0, 10, 12, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#2e404a";
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();

      // Helmet & glowing visor
      ctx.beginPath();
      ctx.arc(2, 0, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = "#151f24";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(5, 0, 4.5, -Math.PI * 0.45, Math.PI * 0.45);
      ctx.fillStyle = this.inToxic ? "#ff2a54" : "#00e5ff";
      ctx.shadowColor = this.inToxic ? "#ff2a54" : "#00e5ff";
      ctx.shadowBlur = 10;
      ctx.fill();

      ctx.restore();
    }
  }

  class ToxicZone {
    constructor(x, y, maxRadius, duration, vx = 0, vy = 0) {
      this.x = x;
      this.y = y;
      this.vx = vx;
      this.vy = vy;
      this.radius = 12;
      this.maxRadius = maxRadius;
      this.duration = duration;
      this.age = 0;
      this.expired = false;
    }

    update(dt) {
      this.age += dt;
      this.x += this.vx * dt;
      this.y += this.vy * dt;

      // Bounce moving hazards off arena edges
      const pad = 40;
      if (this.x < pad || this.x > CONFIG.WIDTH - pad) this.vx *= -1;
      if (this.y < pad || this.y > CONFIG.HEIGHT - pad) this.vy *= -1;

      const progress = this.age / this.duration;

      if (progress < 0.25) {
        // Expand
        this.radius = 12 + (this.maxRadius - 12) * (progress / 0.25);
      } else if (progress > 0.8) {
        // Shrink before disappearing
        const fade = 1 - (progress - 0.8) / 0.2;
        this.radius = Math.max(0, this.maxRadius * fade);
      } else {
        this.radius = this.maxRadius;
      }

      if (this.age >= this.duration) {
        this.expired = true;
      }
    }

    contains(px, py, pRadius) {
      return Math.hypot(px - this.x, py - this.y) < this.radius + pRadius * 0.5;
    }

    draw(ctx) {
      const fade = this.age / this.duration > 0.8
        ? Math.max(0, (1 - this.age / this.duration) / 0.2)
        : 1;
      const alpha = 0.38 * fade;
      const pulse = 1 + Math.sin(this.age * 4) * 0.05;
      const r = Math.max(5, this.radius * pulse);

      ctx.save();
      const grad = ctx.createRadialGradient(this.x, this.y, 4, this.x, this.y, r);
      grad.addColorStop(0, `rgba(57, 255, 20, ${alpha * 1.25})`);
      grad.addColorStop(0.65, `rgba(57, 255, 20, ${alpha * 0.55})`);
      grad.addColorStop(1, "rgba(57, 255, 20, 0)");

      ctx.beginPath();
      ctx.arc(this.x, this.y, r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      // Rotating dashed hazard perimeter
      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.rotate(this.age * 0.4);
      ctx.strokeStyle = `rgba(57, 255, 20, ${alpha * 1.5})`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.92, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }
  }

  class Collectible {
    constructor(x, y, type) {
      this.x = x;
      this.y = y;
      this.type = type; // "core" | "medkit" | "cartridge"
      this.radius = type === "core" ? 8 : 10;
      this.age = 0;
      this.collected = false;
    }

    update(dt) {
      this.age += dt;
    }

    draw(ctx) {
      const pulse = 1 + Math.sin(this.age * 5) * 0.15;
      let color = "#ffb703";
      if (this.type === "medkit") color = "#39ff14";
      else if (this.type === "cartridge") color = "#00e5ff";

      ctx.save();
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.radius * pulse, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.fill();

      // Subtle inner symbol for medkit & cartridge
      if (this.type === "medkit") {
        ctx.fillStyle = "#070b0e";
        ctx.fillRect(this.x - 4, this.y - 1.5, 8, 3);
        ctx.fillRect(this.x - 1.5, this.y - 4, 3, 8);
      } else if (this.type === "cartridge") {
        ctx.fillStyle = "#070b0e";
        ctx.fillRect(this.x - 3, this.y - 3, 6, 6);
      }
      ctx.restore();
    }
  }

  class Particle {
    constructor(x, y, color) {
      this.x = x;
      this.y = y;
      const angle = Math.random() * Math.PI * 2;
      const speed = 40 + Math.random() * 110;
      this.vx = Math.cos(angle) * speed;
      this.vy = Math.sin(angle) * speed;
      this.life = 0.45 + Math.random() * 0.25;
      this.maxLife = this.life;
      this.color = color;
      this.size = 2 + Math.random() * 3;
    }

    update(dt) {
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.life -= dt;
    }

    draw(ctx) {
      const alpha = Math.max(0, this.life / this.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = this.color;
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // ============================================================================
  // 4. GAME CONTROLLER
  // ============================================================================
  class Game {
    constructor() {
      this.canvas = document.getElementById("gameCanvas");
      this.ctx = this.canvas.getContext("2d");

      // HUD & Overlay elements
      this.healthBar = document.getElementById("healthBar");
      this.staminaBar = document.getElementById("staminaBar");
      this.filterBar = document.getElementById("filterBar");
      this.filterValue = document.getElementById("filterValue");
      this.scoreValue = document.getElementById("scoreValue");
      this.timerValue = document.getElementById("timerValue");
      this.levelValue = document.getElementById("levelValue");
      this.invCartridges = document.getElementById("invCartridges");
      this.invMedkits = document.getElementById("invMedkits");
      this.invCores = document.getElementById("invCores");
      this.toastContainer = document.getElementById("toastContainer");
      this.objectiveBox = document.getElementById("objectiveBox");
      this.objectiveText = document.getElementById("objectiveText");
      this.levelSelectGrid = document.getElementById("levelSelectGrid");
      this.finalScoreEl = document.getElementById("finalScore");
      this.bestScoreEl = document.getElementById("bestScore");
      this.resTimeEl = document.getElementById("resTime");
      this.resSuppliesEl = document.getElementById("resSupplies");
      this.resFilterEl = document.getElementById("resFilter");
      this.resMissionEl = document.getElementById("resMission");

      this.startOverlay = document.getElementById("startOverlay");
      this.pauseOverlay = document.getElementById("pauseOverlay");
      this.gameOverOverlay = document.getElementById("gameOverOverlay");

      // Menu sub-panels & settings
      this.mainMenuPanel = document.getElementById("mainMenuPanel");
      this.instructionsPanel = document.getElementById("instructionsPanel");
      this.settingsPanel = document.getElementById("settingsPanel");
      this.creditsPanel = document.getElementById("creditsPanel");

      this.settings = {
        difficulty: 1,
        particles: true,
        grid: true
      };

      this.input = new InputHandler(this.canvas, () => this.togglePause());
      this.sound = new SoundManager();
      this.player = new Player();

      this.state = "START"; // START | PLAYING | PAUSED | GAMEOVER
      this.score = 0;
      this.bestScore = Number(localStorage.getItem(CONFIG.STORAGE_KEY)) || 0;
      this.progress = this._loadProgress();
      this.selectedLevel = this.progress.unlockedLevel;
      this.level = 1;
      this.elapsedTime = 0;
      this.zoneTimer = 0;
      this.collectibleTimer = 0;

      this.zones = [];
      this.collectibles = [];
      this.particles = [];
      this.ruins = this._createIndustrialRuins();
      this.ambientMotes = this._createAmbientMotes(36);
      this.ruins = this._createIndustrialRuins();
      this.recoveryStations = this._createRecoveryStations();

      this._bindUI();
      this._renderLevelSelect();
      this.lastTimestamp = 0;
      requestAnimationFrame((ts) => this._loop(ts));
    }

    _loadProgress() {
      try {
        const saved = JSON.parse(localStorage.getItem(CONFIG.PROGRESS_KEY));
        if (saved && typeof saved.unlockedLevel === "number") {
          return {
            unlockedLevel: Math.min(CONFIG.MAX_LEVEL, Math.max(1, saved.unlockedLevel)),
            completed: Array.isArray(saved.completed) ? saved.completed : []
          };
        }
      } catch (_) {}
      return { unlockedLevel: 1, completed: [] };
    }

    _saveProgress() {
      localStorage.setItem(CONFIG.PROGRESS_KEY, JSON.stringify(this.progress));
    }

    _markLevelCompleted(lvl) {
      if (!this.progress.completed.includes(lvl)) {
        this.progress.completed.push(lvl);
      }
      if (lvl >= this.progress.unlockedLevel && lvl < CONFIG.MAX_LEVEL) {
        this.progress.unlockedLevel = lvl + 1;
      }
      this._saveProgress();
      this._renderLevelSelect();
    }

    _renderLevelSelect() {
      this.levelSelectGrid.innerHTML = "";
      for (let i = 1; i <= CONFIG.MAX_LEVEL; i++) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "lvl-btn";
        const unlocked = i <= this.progress.unlockedLevel;
        const completed = this.progress.completed.includes(i);
        if (completed) btn.classList.add("completed");
        if (i === this.selectedLevel) btn.classList.add("selected");
        btn.disabled = !unlocked;
        btn.textContent = completed ? `✓${i}` : String(i);
        btn.title = unlocked ? `Level ${i}${completed ? " (Completed)" : ""}` : `Level ${i} (Locked)`;
        btn.addEventListener("click", () => {
          this.selectedLevel = i;
          this._renderLevelSelect();
        });
        this.levelSelectGrid.appendChild(btn);
      }
    }

    _showMenuPanel(panel) {
      [
        this.mainMenuPanel,
        this.instructionsPanel,
        this.settingsPanel,
        this.creditsPanel
      ].forEach((p) => p.classList.add("hidden"));
      panel.classList.remove("hidden");
    }

    _bindUI() {
      document.getElementById("startBtn").addEventListener("click", () => this.start());
      document.getElementById("resumeBtn").addEventListener("click", () => this.togglePause());
      document.getElementById("pauseRestartBtn").addEventListener("click", () => this.start(this.level));
      document.getElementById("restartBtn").addEventListener("click", () => this.start());

      document.getElementById("instructionsBtn").addEventListener("click", () => {
        this._showMenuPanel(this.instructionsPanel);
      });
      document.getElementById("settingsBtn").addEventListener("click", () => {
        this._showMenuPanel(this.settingsPanel);
      });
      document.getElementById("creditsBtn").addEventListener("click", () => {
        this._showMenuPanel(this.creditsPanel);
      });

      document.querySelectorAll("[data-back]").forEach((btn) => {
        btn.addEventListener("click", () => this._showMenuPanel(this.mainMenuPanel));
      });

      document.getElementById("difficultySelect").addEventListener("change", (e) => {
        this.settings.difficulty = Number(e.target.value);
      });
      document.getElementById("particlesToggle").addEventListener("change", (e) => {
        this.settings.particles = e.target.checked;
      });
      document.getElementById("gridToggle").addEventListener("change", (e) => {
        this.settings.grid = e.target.checked;
      });
    }

    start() {
      this.player.reset();
      this.zones = [];
      this.collectibles = [];
      this.particles = [];
      this.ruins = this._createIndustrialRuins();
      this.ambientMotes = this._createAmbientMotes(36);
      this.ruins = this._createIndustrialRuins();
      this.recoveryStations = this._createRecoveryStations();
      this.score = 0;
      this.missionBonus = 0;
      this.level = 1;
      this.tutorialStep = 0; // 0: move, 1: toxic/filter, 2: recovery, 3: supplies/extract
      this.inventory = { cartridges: 0, medkits: 0, cores: 0 };
      this.collectedSupplies = 0;
      this.requiredSupplies = 3;
      this.extractionPoint = { x: 895, y: 270, radius: 30, unlocked: false, pulse: 0 };
      this.toastContainer.innerHTML = "";
      this.elapsedTime = 0;
      this.zoneTimer = 1.0;
      this.collectibleTimer = 0.5;
      this.waveTimer = 9.0;
      this.state = "PLAYING";

      this.startOverlay.classList.add("hidden");
      this.pauseOverlay.classList.add("hidden");
      this.gameOverOverlay.classList.add("hidden");
      this._updateTutorial();
      this._updateExtraction(dt);
      this._updateRecoveryStations(dt);
      this._updateAmbientMotes(dt);
      this._updateHUD();
    }

    togglePause() {
      if (this.state === "PLAYING") {
        this.state = "PAUSED";
        this.pauseOverlay.classList.remove("hidden");
      } else if (this.state === "PAUSED") {
        this.state = "PLAYING";
        this.pauseOverlay.classList.add("hidden");
      }
    }

    _gameOver(victory = false) {
      this.state = "GAMEOVER";
      const timePts = Math.floor(this.elapsedTime * 10);
      const supplyPts =
        this.inventory.cartridges * 50 +
        this.inventory.medkits * 50 +
        this.inventory.cores * 100;
      const filterPts = Math.floor(this.player.filter * 5);
      const missionPts = this.missionBonus;
      const final = timePts + supplyPts + filterPts + missionPts;

      if (final > this.bestScore) {
        this.bestScore = final;
        localStorage.setItem(CONFIG.STORAGE_KEY, String(this.bestScore));
      }
      const badge = this.gameOverOverlay.querySelector(".badge");
      const title = this.gameOverOverlay.querySelector("h2");
      if (victory) {
        badge.textContent = "MISSION ACCOMPLISHED";
        badge.classList.remove("danger");
        title.textContent = "YOU SURVIVED!";
      } else {
        badge.textContent = "CONTAMINATED";
        badge.classList.add("danger");
        title.textContent = "GAME OVER";
      }
      this.resTimeEl.textContent = `+${timePts}`;
      this.resSuppliesEl.textContent = `+${supplyPts}`;
      this.resFilterEl.textContent = `+${filterPts}`;
      this.resMissionEl.textContent = `+${missionPts}`;
      this.finalScoreEl.textContent = final;
      this.bestScoreEl.textContent = this.bestScore;
      this.gameOverOverlay.classList.remove("hidden");
    }

    _spawnZone() {
      const margin = 60;
      const x = margin + Math.random() * (CONFIG.WIDTH - margin * 2);
      const y = margin + Math.random() * (CONFIG.HEIGHT - margin * 2);
      const maxRadius = 65 + Math.random() * 55 + this.level * 5;
      const duration = 5.5 + Math.random() * 2.5;

      // Level 3+: multiple contaminated routes (sweeping 3-cloud corridors)
      if (this.level >= 3) {
        const speed = 45 + this.level * 10;
        const horizontal = Math.random() < 0.5;
        const vx = horizontal ? (Math.random() < 0.5 ? speed : -speed) : 0;
        const vy = horizontal ? 0 : (Math.random() < 0.5 ? speed : -speed);
        const spacing = 115;

        for (let i = -1; i <= 1; i++) {
          const zx = Math.max(margin, Math.min(CONFIG.WIDTH - margin, x + (horizontal ? 0 : i * spacing)));
          const zy = Math.max(margin, Math.min(CONFIG.HEIGHT - margin, y + (horizontal ? i * spacing : 0)));
          this.zones.push(new ToxicZone(zx, zy, maxRadius * 0.85, duration, vx, vy));
        }
        return;
      }

      // Level 2+: moving toxic hazards & multi-cloud contamination patterns
      if (this.level >= 2) {
        const speed = 35 + this.level * 12;
        const angle = Math.random() * Math.PI * 2;
        const vx = Math.cos(angle) * speed;
        const vy = Math.sin(angle) * speed;
        this.zones.push(new ToxicZone(x, y, maxRadius, duration, vx, vy));

        // 35% chance to spawn a paired sweeping hazard cloud
        if (Math.random() < 0.35) {
          const offsetX = Math.max(margin, Math.min(CONFIG.WIDTH - margin, x + (Math.random() - 0.5) * 140));
          const offsetY = Math.max(margin, Math.min(CONFIG.HEIGHT - margin, y + (Math.random() - 0.5) * 140));
          this.zones.push(new ToxicZone(offsetX, offsetY, maxRadius * 0.85, duration, -vx * 0.8, -vy * 0.8));
        }
      } else {
        this.zones.push(new ToxicZone(x, y, maxRadius, duration));
      }
    }

    _spawnToxicWave() {
      const fromLeft = Math.random() < 0.5;
      const startX = fromLeft ? 50 : CONFIG.WIDTH - 50;
      const vx = fromLeft ? 110 : -110;
      const rows = 4;
      for (let i = 0; i < rows; i++) {
        const y = 90 + i * 120;
        this.zones.push(new ToxicZone(startX, y, 68, 7.5, vx, 0));
      }
      this._showNotification("WARNING: TOXIC WAVE INCOMING!", "core");
    }

    _updateMovingObstacles(dt) {
      for (const obs of this.ruins) {
        if (obs.type === "machinery") {
          if (obs.vx === undefined) {
            obs.vx = 0;
            obs.vy = obs.y < CONFIG.HEIGHT / 2 ? 65 : -65;
          }
          obs.y += obs.vy * dt;
          if (obs.y < 70 || obs.y + obs.h > CONFIG.HEIGHT - 70) {
            obs.vy *= -1;
          }
        }
      }
    }

    _spawnCollectible() {
      const margin = 40;
      const x = margin + Math.random() * (CONFIG.WIDTH - margin * 2);
      const y = margin + Math.random() * (CONFIG.HEIGHT - margin * 2);
      const roll = Math.random();
      let type = "core";
      if (roll < 0.28) type = "cartridge";
      else if (roll < 0.52) type = "medkit";
      this.collectibles.push(new Collectible(x, y, type));
    }

    _showNotification(text, variant = "") {
      const toast = document.createElement("div");
      toast.className = `toast ${variant}`.trim();
      toast.textContent = text;
      this.toastContainer.appendChild(toast);
      setTimeout(() => {
        toast.remove();
      }, 2200);
    }

    _emitParticles(x, y, color, count = 10) {
      if (!this.settings.particles) return;
      for (let i = 0; i < count; i++) {
        this.particles.push(new Particle(x, y, color));
      }
    }

    _update(dt) {
      if (this.state !== "PLAYING") return;

      this.elapsedTime += dt;
      this.score += dt * 10;

      // Level 4+: timed toxic waves
      if (this.level >= 4) {
        this.waveTimer -= dt;
        if (this.waveTimer <= 0) {
          this.waveTimer = Math.max(5.5, 9.5 - (this.level - 4) * 0.6);
          this._spawnToxicWave();
        }
      }

      // Level 4+: moving obstacles
      if (this.level >= 4) {
        this._updateMovingObstacles(dt);
      }

      this.player.update(dt, this.input, this.ruins);
      if (Math.hypot(this.player.vx, this.player.vy) > 45) {
        this.sound.playStep();
      }

      // Spawn toxic zones
      this.zoneTimer -= dt;
      if (this.zoneTimer <= 0) {
        this._spawnZone();
        const interval = Math.max(
          CONFIG.MIN_ZONE_INTERVAL,
          CONFIG.BASE_ZONE_INTERVAL - this.level * 0.18
        );
        this.zoneTimer = interval;
      }

      // Spawn collectibles (scarcer in Level 3+, critically limited in Level 5)
      this.collectibleTimer -= dt;
      if (this.collectibleTimer <= 0) {
        const maxItems = this.level >= 5 ? 2 : this.level >= 3 ? 3 : 6;
        if (this.collectibles.length < maxItems) {
          this._spawnCollectible();
        }
        this.collectibleTimer = this.level >= 5
          ? CONFIG.COLLECTIBLE_INTERVAL * 1.75
          : this.level >= 3
            ? CONFIG.COLLECTIBLE_INTERVAL * 1.45
            : CONFIG.COLLECTIBLE_INTERVAL;
      }

      // Update zones & detect entering/leaving contaminated zones
      const wasInToxic = this.player.inToxic;
      let inToxic = false;
      for (const zone of this.zones) {
        zone.update(dt);
        if (zone.contains(this.player.x, this.player.y, this.player.radius)) {
          inToxic = true;
        }
      }
      this.zones = this.zones.filter((z) => !z.expired);
      this.player.inToxic = inToxic;

      if (!wasInToxic && inToxic) {
        // Player just entered a contaminated zone
        this._emitParticles(this.player.x, this.player.y, "#39ff14", 10);
        if (this.level === 1 && this.tutorialStep === 1) {
          this.tutorialStep = 2;
          this._showNotification("TUTORIAL: Filter absorbs toxins! Visit a cyan Recovery Station.");
        }
      } else if (wasInToxic && !inToxic) {
        // Player just left a contaminated zone
        this._emitParticles(this.player.x, this.player.y, "#00e5ff", 8);
      }

      if (inToxic) {
        this.sound.playToxicTick();
        if (this.player.filter > 0) {
          const filterDrain = CONFIG.FILTER_DRAIN_PER_SEC * this.settings.difficulty;
          this.player.filter = Math.max(0, this.player.filter - filterDrain * dt);
          if (this.player.filter < 25) {
            this.sound.playFilterWarning();
          }
        } else {
          this.sound.playFilterWarning();
          const damageRate = (CONFIG.TOXIC_DAMAGE_PER_SEC + this.level * 2) * this.settings.difficulty;
          this.player.health -= damageRate * dt;
          if (Math.random() < 0.25) {
            this._emitParticles(this.player.x, this.player.y, "#ff2a54", 2);
          }
          if (this.player.health <= 0) {
            this.player.health = 0;
            this._updateHUD();
            this._gameOver();
            return;
          }
        }
      }

      // Update collectibles
      for (const item of this.collectibles) {
        item.update(dt);
        const dist = Math.hypot(this.player.x - item.x, this.player.y - item.y);
        if (dist < this.player.radius + item.radius) {
          item.collected = true;
          if (item.type === "medkit") {
            this.player.health = Math.min(this.player.maxHealth, this.player.health + 30);
            this.score += 50;
            this.inventory.medkits += 1;
            this._emitParticles(item.x, item.y, "#39ff14", 12);
            this._showNotification("+MEDICAL SUPPLY (+30 HP)");
            this.sound.playCollect("medkit");
          } else if (item.type === "cartridge") {
            this.player.filter = Math.min(this.player.maxFilter, this.player.filter + 35);
            this.score += 50;
            this.inventory.cartridges += 1;
            this._emitParticles(item.x, item.y, "#00e5ff", 12);
            this._showNotification("+FILTER CARTRIDGE (+35% Filter)", "cartridge");
            this.sound.playCollect("cartridge");
          } else {
            this.score += 100;
            this.inventory.cores += 1;
            this._emitParticles(item.x, item.y, "#ffb703", 12);
            this._showNotification("+BIO-CORE (+100 Score)", "core");
            this.sound.playCollect("core");
          }

          this.collectedSupplies += 1;
          if (!this.extractionPoint.unlocked && this.collectedSupplies >= this.requiredSupplies) {
            this.extractionPoint.unlocked = true;
            this._showNotification("EXTRACTION POINT UNLOCKED!", "core");
          }
        }
      }
      this.collectibles = this.collectibles.filter((c) => !c.collected);

      // Update particles
      for (const p of this.particles) {
        p.update(dt);
      }
      this.particles = this.particles.filter((p) => p.life > 0);

      this._updateTutorial();
      this._updateExtraction(dt);
      this._updateRecoveryStations(dt);
      this._updateAmbientMotes(dt);
      this._updateHUD();
    }

    _updateHUD() {
      this.healthBar.style.width = `${(this.player.health / this.player.maxHealth) * 100}%`;
      this.staminaBar.style.width = `${(this.player.stamina / this.player.maxStamina) * 100}%`;
      const filterPct = (this.player.filter / this.player.maxFilter) * 100;
      this.filterBar.style.width = `${filterPct}%`;
      this.filterValue.textContent = `${Math.ceil(this.player.filter)}%`;
      this.scoreValue.textContent = Math.floor(this.score);
      const mins = String(Math.floor(this.elapsedTime / 60)).padStart(2, "0");
      const secs = String(Math.floor(this.elapsedTime % 60)).padStart(2, "0");
      this.timerValue.textContent = `${mins}:${secs}`;
      this.levelValue.textContent = this.level;
      this.invCartridges.textContent = this.inventory.cartridges;
      this.invMedkits.textContent = this.inventory.medkits;
      this.invCores.textContent = this.inventory.cores;

      if (this.extractionPoint.unlocked) {
        this.objectiveBox.classList.add("extract-ready");
        this.objectiveText.textContent = "Reach Extraction Point!";
      } else if (this.level === 1 && this.tutorialStep < 3) {
        this.objectiveBox.classList.remove("extract-ready");
        const hints = [
          "Tutorial: Move with WASD or Arrows",
          "Tutorial: Enter a Green Toxic Zone",
          "Tutorial: Restore Filter at Cyan Station"
        ];
        this.objectiveText.textContent = hints[this.tutorialStep];
      } else {
        this.objectiveBox.classList.remove("extract-ready");
        this.objectiveText.textContent = `Collect Supplies: ${this.collectedSupplies} / ${this.requiredSupplies}`;
      }
    }

    _createAmbientMotes(count) {
      const motes = [];
      for (let i = 0; i < count; i++) {
        motes.push({
          x: Math.random() * CONFIG.WIDTH,
          y: Math.random() * CONFIG.HEIGHT,
          vx: (Math.random() - 0.5) * 14,
          vy: -6 - Math.random() * 14,
          size: 1 + Math.random() * 2.2,
          alpha: 0.15 + Math.random() * 0.35
        });
      }
      return motes;
    }

    _createIndustrialRuins() {
      return [
        // Concrete cover walls (solid)
        { type: "wall", solid: true, x: 90, y: 85, w: 120, h: 18, angle: -0.04 },
        { type: "wall", solid: true, x: 740, y: 100, w: 130, h: 20, angle: 0.05 },
        { type: "wall", solid: true, x: 110, y: 410, w: 140, h: 20, angle: 0.03 },
        { type: "wall", solid: true, x: 710, y: 420, w: 125, h: 18, angle: -0.05 },

        // Hazmat shipping containers (solid)
        { type: "container", solid: true, x: 265, y: 115, w: 72, h: 32, angle: 0.02, tint: "#1c2b27" },
        { type: "container", solid: true, x: 615, y: 375, w: 76, h: 32, angle: -0.03, tint: "#2a221e" },

        // Abandoned machinery / generators (solid)
        { type: "machinery", solid: true, x: 220, y: 310, w: 46, h: 46, angle: 0 },
        { type: "machinery", solid: true, x: 695, y: 190, w: 48, h: 44, angle: 0 },

        // Rusted pipes (solid)
        { type: "pipe", solid: true, x: 0, y: 185, w: 150, h: 12 },
        { type: "pipe", solid: true, x: 810, y: 315, w: 150, h: 12 },

        // Non-blocking floor decorations & warning signs
        { type: "pad", solid: false, x: 480, y: 270, r: 58 },
        { type: "pad", solid: false, x: 240, y: 240, r: 32 },
        { type: "pad", solid: false, x: 720, y: 295, r: 32 },
        { type: "sign", solid: false, x: 480, y: 270 },
        { type: "sign", solid: false, x: 165, y: 190 },
        { type: "sign", solid: false, x: 790, y: 320 }
      ];
    }

    _createRecoveryStations() {
      return [
        { x: 145, y: 270, radius: 28, active: false, pulse: 0 },
        { x: 815, y: 250, radius: 28, active: false, pulse: 0 }
      ];
    }

    _updateRecoveryStations(dt) {
      for (const st of this.recoveryStations) {
        const dist = Math.hypot(this.player.x - st.x, this.player.y - st.y);
        const inside = dist < st.radius + this.player.radius * 0.4;
        st.active = inside && this.player.filter < this.player.maxFilter;
        st.pulse += dt * (st.active ? 5 : 2);

        if (inside && this.player.filter < this.player.maxFilter) {
          const restoreRate = this.level >= 5 ? 22 : 32;
          this.player.filter = Math.min(this.player.maxFilter, this.player.filter + restoreRate * dt);
          this.sound.playRecovery();
          if (this.level === 1 && this.tutorialStep === 2) {
            this.tutorialStep = 3;
            this._showNotification("TUTORIAL: Great! Collect supplies & reach EXTRACT.", "core");
          }
          if (Math.random() < 0.3) {
            this._emitParticles(this.player.x, this.player.y, "#00e5ff", 1);
          }
        }
      }
    }

    _drawRecoveryStations() {
      const ctx = this.ctx;
      for (const st of this.recoveryStations) {
        const ringPulse = 1 + Math.sin(st.pulse) * (st.active ? 0.12 : 0.05);
        const color = st.active ? "#00e5ff" : "#22b8cf";

        ctx.save();
        // Base pad
        ctx.beginPath();
        ctx.arc(st.x, st.y, st.radius, 0, Math.PI * 2);
        ctx.fillStyle = st.active ? "rgba(0, 229, 255, 0.18)" : "rgba(0, 229, 255, 0.07)";
        ctx.fill();

        // Pulsing outer ring
        ctx.beginPath();
        ctx.arc(st.x, st.y, st.radius * ringPulse, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = st.active ? 2.5 : 1.5;
        ctx.stroke();

        // Cross / filter-restore icon
        ctx.fillStyle = color;
        ctx.fillRect(st.x - 7, st.y - 2, 14, 4);
        ctx.fillRect(st.x - 2, st.y - 7, 4, 14);
        ctx.restore();
      }
    }

    _updateTutorial() {
      if (this.level !== 1) return;
      if (this.tutorialStep === 0 && Math.hypot(this.player.vx, this.player.vy) > 40) {
        this.tutorialStep = 1;
        this._showNotification("TUTORIAL: Green clouds drain your Filter Capacity.");
      }
    }

    _updateExtraction(dt) {
      const ep = this.extractionPoint;
      ep.pulse += dt * (ep.unlocked ? 5 : 1.5);
      if (!ep.unlocked) return;

      const dist = Math.hypot(this.player.x - ep.x, this.player.y - ep.y);
      if (dist < ep.radius + this.player.radius * 0.4) {
        this.sound.playExtraction();
        this._markLevelCompleted(this.level);

        if (this.level >= CONFIG.MAX_LEVEL) {
          this.missionBonus += 1000;
          this.score += 1000;
          this._emitParticles(this.player.x, this.player.y, "#39ff14", 24);
          this._showNotification("FINAL EXTRACTION COMPLETE! +1000 Score", "core");
          this._gameOver(true);
          return;
        }

        const bonus = 250 * this.level;
        this.missionBonus += bonus;
        this.score += bonus;
        this.level += 1;
        this.collectedSupplies = 0;
        this.requiredSupplies = this.level >= 5 ? 10 : this.level >= 4 ? 4 + this.level : 3 + this.level;
        ep.unlocked = false;
        ep.x = ep.x > CONFIG.WIDTH / 2 ? 65 : CONFIG.WIDTH - 65;

        // Level 3+: reposition recovery stations to strategic chokepoints
        if (this.level >= 3) {
          this.recoveryStations = [
            { x: 480, y: 115, radius: 26, active: false, pulse: 0 },
            { x: 480, y: 425, radius: 26, active: false, pulse: 0 }
          ];
        }

        this._emitParticles(this.player.x, this.player.y, "#ffb703", 18);
        const msg = this.level === 5
          ? "FINAL CHALLENGE: Hazard Lvl 5 — Limited Resources!"
          : `EXTRACTED! +${bonus} Score — Hazard Lvl ${this.level}`;
        this._showNotification(msg, "core");
      }
    }

    _drawExtractionPoint() {
      const ep = this.extractionPoint;
      const ctx = this.ctx;
      const color = ep.unlocked ? "#ffb703" : "rgba(255, 255, 255, 0.22)";
      const ringScale = 1 + Math.sin(ep.pulse) * (ep.unlocked ? 0.12 : 0.03);

      ctx.save();
      ctx.beginPath();
      ctx.arc(ep.x, ep.y, ep.radius, 0, Math.PI * 2);
      ctx.fillStyle = ep.unlocked ? "rgba(255, 183, 3, 0.16)" : "rgba(255, 255, 255, 0.04)";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(ep.x, ep.y, ep.radius * ringScale, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = ep.unlocked ? 2.5 : 1.5;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = color;
      ctx.font = "bold 9px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(ep.unlocked ? "EXTRACT" : "LOCKED", ep.x, ep.y);
      ctx.restore();
    }

    _drawEnvironment() {
      const ctx = this.ctx;

      // Dark contaminated radial backdrop
      const bg = ctx.createRadialGradient(
        CONFIG.WIDTH / 2,
        CONFIG.HEIGHT / 2,
        60,
        CONFIG.WIDTH / 2,
        CONFIG.HEIGHT / 2,
        CONFIG.WIDTH * 0.65
      );
      bg.addColorStop(0, "#0e1714");
      bg.addColorStop(0.6, "#080e0d");
      bg.addColorStop(1, "#040708");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, CONFIG.WIDTH, CONFIG.HEIGHT);

      // Industrial ruins & decorations (low-contrast to keep gameplay readable)
      ctx.save();
      for (const r of this.ruins) {
        if (r.type === "pad") {
          ctx.beginPath();
          ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(255, 183, 3, 0.13)";
          ctx.lineWidth = 3;
          ctx.setLineDash([10, 8]);
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (r.type === "sign") {
          // Faded radiation warning triangle on floor
          ctx.save();
          ctx.translate(r.x, r.y);
          ctx.beginPath();
          ctx.moveTo(0, -10);
          ctx.lineTo(9, 7);
          ctx.lineTo(-9, 7);
          ctx.closePath();
          ctx.strokeStyle = "rgba(255, 183, 3, 0.22)";
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.fillStyle = "rgba(255, 183, 3, 0.22)";
          ctx.fillRect(-1, -3, 2, 5);
          ctx.fillRect(-1, 4, 2, 1.5);
          ctx.restore();
        } else if (r.type === "pipe") {
          ctx.fillStyle = "#182024";
          ctx.fillRect(r.x, r.y, r.w, r.h);
          ctx.fillStyle = "rgba(57, 255, 20, 0.1)";
          ctx.fillRect(r.x, r.y + 2, r.w, 2);
        } else if (r.type === "wall") {
          ctx.save();
          ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
          ctx.rotate(r.angle);
          ctx.fillStyle = "#141c20";
          ctx.fillRect(-r.w / 2, -r.h / 2, r.w, r.h);
          ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
          ctx.lineWidth = 1;
          ctx.strokeRect(-r.w / 2, -r.h / 2, r.w, r.h);
          ctx.restore();
        } else if (r.type === "container") {
          ctx.save();
          ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
          ctx.rotate(r.angle);
          ctx.fillStyle = r.tint;
          ctx.fillRect(-r.w / 2, -r.h / 2, r.w, r.h);
          // Corrugated ribs
          ctx.strokeStyle = "rgba(0, 0, 0, 0.35)";
          ctx.lineWidth = 2;
          for (let rx = -r.w / 2 + 8; rx < r.w / 2 - 4; rx += 10) {
            ctx.beginPath();
            ctx.moveTo(rx, -r.h / 2 + 2);
            ctx.lineTo(rx, r.h / 2 - 2);
            ctx.stroke();
          }
          ctx.strokeStyle = "rgba(255, 183, 3, 0.18)";
          ctx.lineWidth = 1;
          ctx.strokeRect(-r.w / 2, -r.h / 2, r.w, r.h);
          ctx.restore();
        } else if (r.type === "machinery") {
          ctx.fillStyle = "#161d21";
          ctx.fillRect(r.x, r.y, r.w, r.h);
          ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
          ctx.lineWidth = 1.5;
          ctx.strokeRect(r.x, r.y, r.w, r.h);
          // Turbine / vent circle
          ctx.beginPath();
          ctx.arc(r.x + r.w / 2, r.y + r.h / 2, 11, 0, Math.PI * 2);
          ctx.fillStyle = "#0d1215";
          ctx.fill();
          ctx.strokeStyle = "rgba(57, 255, 20, 0.14)";
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    _drawAmbientMotes() {
      const ctx = this.ctx;
      ctx.save();
      for (const m of this.ambientMotes) {
        ctx.globalAlpha = m.alpha;
        ctx.fillStyle = "#39ff14";
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    _updateAmbientMotes(dt) {
      for (const m of this.ambientMotes) {
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        if (m.y < -5) m.y = CONFIG.HEIGHT + 5;
        if (m.x < -5) m.x = CONFIG.WIDTH + 5;
        if (m.x > CONFIG.WIDTH + 5) m.x = -5;
      }
    }

    _drawGrid() {
      const ctx = this.ctx;
      ctx.save();
      ctx.strokeStyle = "rgba(57, 255, 20, 0.05)";
      ctx.lineWidth = 1;
      const step = 48;

      for (let x = 0; x <= CONFIG.WIDTH; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, CONFIG.HEIGHT);
        ctx.stroke();
      }
      for (let y = 0; y <= CONFIG.HEIGHT; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(CONFIG.WIDTH, y);
        ctx.stroke();
      }
      ctx.restore();
    }

    _render() {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, CONFIG.WIDTH, CONFIG.HEIGHT);

      this._drawEnvironment();

      if (this.settings.grid) {
        this._drawGrid();
      }

      this._drawRecoveryStations();
      this._drawExtractionPoint();
      this._drawAmbientMotes();

      for (const zone of this.zones) {
        zone.draw(ctx);
      }
      for (const item of this.collectibles) {
        item.draw(ctx);
      }
      for (const p of this.particles) {
        p.draw(ctx);
      }

      this.player.draw(ctx);
      this._drawWarningVignette();
    }

    _drawWarningVignette() {
      if (!this.player.inToxic && this.player.filter >= 25) return;
      const ctx = this.ctx;
      const pulse = 0.14 + Math.sin(performance.now() * 0.008) * 0.06;
      const color = this.player.filter <= 0 || this.player.inToxic
        ? `rgba(255, 42, 84, ${pulse})`
        : `rgba(255, 183, 3, ${pulse * 0.8})`;

      ctx.save();
      const grad = ctx.createRadialGradient(
        CONFIG.WIDTH / 2,
        CONFIG.HEIGHT / 2,
        CONFIG.WIDTH * 0.3,
        CONFIG.WIDTH / 2,
        CONFIG.HEIGHT / 2,
        CONFIG.WIDTH * 0.62
      );
      grad.addColorStop(0, "rgba(0, 0, 0, 0)");
      grad.addColorStop(1, color);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, CONFIG.WIDTH, CONFIG.HEIGHT);
      ctx.restore();
    }

    _loop(timestamp) {
      const dt = Math.min(0.05, (timestamp - this.lastTimestamp) / 1000 || 0);
      this.lastTimestamp = timestamp;

      this._update(dt);
      this._render();

      requestAnimationFrame((ts) => this._loop(ts));
    }
  }

  // Initialize game once DOM is ready
  window.addEventListener("DOMContentLoaded", () => {
    new Game();
  });
})();
