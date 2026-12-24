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
    TOXIC_DAMAGE_PER_SEC: 24,
    BASE_ZONE_INTERVAL: 2.8,
    MIN_ZONE_INTERVAL: 0.9,
    COLLECTIBLE_INTERVAL: 2.2,
    STORAGE_KEY: "toxic_zone_best_score"
  };

  // ============================================================================
  // 2. INPUT HANDLER (Keyboard + Pointer/Touch)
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
      this.radius = CONFIG.PLAYER_RADIUS;
      this.health = 100;
      this.maxHealth = 100;
      this.stamina = 100;
      this.maxStamina = 100;
      this.inToxic = false;
    }

    update(dt, input) {
      const { dx, dy, sprinting } = input.getMovementVector(this.x, this.y);
      const isMoving = dx !== 0 || dy !== 0;

      let speed = CONFIG.PLAYER_SPEED;
      if (sprinting && isMoving && this.stamina > 0) {
        speed *= CONFIG.SPRINT_MULTIPLIER;
        this.stamina = Math.max(0, this.stamina - CONFIG.STAMINA_DRAIN * dt);
      } else {
        this.stamina = Math.min(this.maxStamina, this.stamina + CONFIG.STAMINA_REGEN * dt);
      }

      this.x += dx * speed * dt;
      this.y += dy * speed * dt;

      // Keep inside arena bounds
      this.x = Math.max(this.radius, Math.min(CONFIG.WIDTH - this.radius, this.x));
      this.y = Math.max(this.radius, Math.min(CONFIG.HEIGHT - this.radius, this.y));
    }

    draw(ctx) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.radius, 0, Math.PI * 2);
      ctx.fillStyle = this.inToxic ? "#ff2a54" : "#00e5ff";
      ctx.shadowColor = this.inToxic ? "#ff2a54" : "#00e5ff";
      ctx.shadowBlur = 14;
      ctx.fill();

      // Inner core
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.radius * 0.45, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.restore();
    }
  }

  class ToxicZone {
    constructor(x, y, maxRadius, duration) {
      this.x = x;
      this.y = y;
      this.radius = 12;
      this.maxRadius = maxRadius;
      this.duration = duration;
      this.age = 0;
      this.expired = false;
    }

    update(dt) {
      this.age += dt;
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
      const alpha = this.age / this.duration > 0.8
        ? Math.max(0, (1 - this.age / this.duration) / 0.2) * 0.35
        : 0.35;

      ctx.save();
      const grad = ctx.createRadialGradient(this.x, this.y, 4, this.x, this.y, Math.max(5, this.radius));
      grad.addColorStop(0, `rgba(57, 255, 20, ${alpha * 1.1})`);
      grad.addColorStop(0.7, `rgba(57, 255, 20, ${alpha * 0.6})`);
      grad.addColorStop(1, "rgba(57, 255, 20, 0)");

      ctx.beginPath();
      ctx.arc(this.x, this.y, this.radius, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.strokeStyle = `rgba(57, 255, 20, ${alpha * 1.4})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  class Collectible {
    constructor(x, y, type) {
      this.x = x;
      this.y = y;
      this.type = type; // "core" | "antidote"
      this.radius = type === "antidote" ? 10 : 8;
      this.age = 0;
      this.collected = false;
    }

    update(dt) {
      this.age += dt;
    }

    draw(ctx) {
      const pulse = 1 + Math.sin(this.age * 5) * 0.15;
      const color = this.type === "antidote" ? "#39ff14" : "#ffb703";

      ctx.save();
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.radius * pulse, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.fill();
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
      this.scoreValue = document.getElementById("scoreValue");
      this.levelValue = document.getElementById("levelValue");
      this.finalScoreEl = document.getElementById("finalScore");
      this.bestScoreEl = document.getElementById("bestScore");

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
      this.player = new Player();

      this.state = "START"; // START | PLAYING | PAUSED | GAMEOVER
      this.score = 0;
      this.bestScore = Number(localStorage.getItem(CONFIG.STORAGE_KEY)) || 0;
      this.level = 1;
      this.elapsedTime = 0;
      this.zoneTimer = 0;
      this.collectibleTimer = 0;

      this.zones = [];
      this.collectibles = [];
      this.particles = [];

      this._bindUI();
      this.lastTimestamp = 0;
      requestAnimationFrame((ts) => this._loop(ts));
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
      this.score = 0;
      this.level = 1;
      this.elapsedTime = 0;
      this.zoneTimer = 1.0;
      this.collectibleTimer = 0.5;
      this.state = "PLAYING";

      this.startOverlay.classList.add("hidden");
      this.pauseOverlay.classList.add("hidden");
      this.gameOverOverlay.classList.add("hidden");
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

    _gameOver() {
      this.state = "GAMEOVER";
      const final = Math.floor(this.score);
      if (final > this.bestScore) {
        this.bestScore = final;
        localStorage.setItem(CONFIG.STORAGE_KEY, String(this.bestScore));
      }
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
      this.zones.push(new ToxicZone(x, y, maxRadius, duration));
    }

    _spawnCollectible() {
      const margin = 40;
      const x = margin + Math.random() * (CONFIG.WIDTH - margin * 2);
      const y = margin + Math.random() * (CONFIG.HEIGHT - margin * 2);
      const type = this.player.health < 70 && Math.random() < 0.35 ? "antidote" : "core";
      this.collectibles.push(new Collectible(x, y, type));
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
      this.level = 1 + Math.floor(this.elapsedTime / 15);

      this.player.update(dt, this.input);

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

      // Spawn collectibles
      this.collectibleTimer -= dt;
      if (this.collectibleTimer <= 0) {
        if (this.collectibles.length < 6) {
          this._spawnCollectible();
        }
        this.collectibleTimer = CONFIG.COLLECTIBLE_INTERVAL;
      }

      // Update zones & check toxic damage
      let inToxic = false;
      for (const zone of this.zones) {
        zone.update(dt);
        if (zone.contains(this.player.x, this.player.y, this.player.radius)) {
          inToxic = true;
        }
      }
      this.zones = this.zones.filter((z) => !z.expired);
      this.player.inToxic = inToxic;

      if (inToxic) {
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

      // Update collectibles
      for (const item of this.collectibles) {
        item.update(dt);
        const dist = Math.hypot(this.player.x - item.x, this.player.y - item.y);
        if (dist < this.player.radius + item.radius) {
          item.collected = true;
          if (item.type === "antidote") {
            this.player.health = Math.min(this.player.maxHealth, this.player.health + 22);
            this.score += 50;
            this._emitParticles(item.x, item.y, "#39ff14", 12);
          } else {
            this.score += 100;
            this._emitParticles(item.x, item.y, "#ffb703", 12);
          }
        }
      }
      this.collectibles = this.collectibles.filter((c) => !c.collected);

      // Update particles
      for (const p of this.particles) {
        p.update(dt);
      }
      this.particles = this.particles.filter((p) => p.life > 0);

      this._updateHUD();
    }

    _updateHUD() {
      this.healthBar.style.width = `${(this.player.health / this.player.maxHealth) * 100}%`;
      this.staminaBar.style.width = `${(this.player.stamina / this.player.maxStamina) * 100}%`;
      this.scoreValue.textContent = Math.floor(this.score);
      this.levelValue.textContent = this.level;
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

      if (this.settings.grid) {
        this._drawGrid();
      }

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
