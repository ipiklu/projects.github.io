// JavaScript Document

/**
 * S N A K E ~ R U N (Web Edition)
 * Faithful HTML5 Canvas port of the PowerShell console game.
 */
(function () {
  // --- Constants matching the PowerShell script ---
  const GRID_WIDTH = 50;
  const GRID_HEIGHT = 50;
  const INITIAL_DELAY_MS = 130;
  const MIN_DELAY_MS = 35;
  const SPEED_STEP_MS = 5;
  const FOOD_POINTS = 10;

  // Persistence Constants
  const STORAGE_KEY = 'snake_run_score_dat_v1';
  const SOUND_STORAGE_KEY = 'snake_run_sound_enabled_v1';
  const XOR_MASK = 0x5A3C9E21 >>> 0;

  // --- DOM Elements ---
  const boardStage = document.getElementById('boardStage');
  const canvasFrame = document.getElementById('canvasFrame');
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

  const hudScore = document.getElementById('hudScore');
  const hudHighScore = document.getElementById('hudHighScore');
  const hudSpeed = document.getElementById('hudSpeed');

  const startOverlay = document.getElementById('startOverlay');
  const pauseOverlay = document.getElementById('pauseOverlay');
  const gameOverOverlay = document.getElementById('gameOverOverlay');
  const newRecordBadge = document.getElementById('newRecordBadge');
  const finalScoreEl = document.getElementById('finalScore');
  const finalHighScoreEl = document.getElementById('finalHighScore');

  const btnStart = document.getElementById('btnStart');
  const btnResume = document.getElementById('btnResume');
  const btnRestart = document.getElementById('btnRestart');
  const btnPauseTop = document.getElementById('btnPauseTop');
  const btnTouchPause = document.getElementById('btnTouchPause');
  const btnTouchRestart = document.getElementById('btnTouchRestart');
  const btnToggleDpad = document.getElementById('btnToggleDpad');
  const btnSound = document.getElementById('btnSound');
  const touchControls = document.getElementById('touchControls');

  // --- Game State ---
  let snake = [];
  let dirX = 1;
  let dirY = 0;
  let inputQueue = []; // Buffered direction changes per tick to prevent 180-deg self-collision
  let food = { x: 25, y: 25 };
  let score = 0;
  let highScore = 0;
  let delayMs = INITIAL_DELAY_MS;
  let gameState = 'START'; // 'START' | 'PLAYING' | 'PAUSED' | 'GAMEOVER'
  let isNewRecord = false;
  let soundEnabled = true;

  // Timing loop state
  let lastTickTime = 0;
  let animFrameId = null;

  // Canvas sizing state
  let cellSize = 10;
  let borderPad = 14;

  // --- Retro Web Audio Synthesizer (Zero External Assets) ---
  let audioCtx = null;
  function playTone(freq, type, duration, vol = 0.08) {
    if (!soundEnabled) return;
    try {
      if (!audioCtx) {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AudioContext();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
      gain.gain.setValueAtTime(vol, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + duration);
    } catch (e) {
      // Ignore audio restrictions if not yet interacted
    }
  }

  function sfxEat() {
    playTone(520, 'square', 0.06, 0.07);
    setTimeout(() => playTone(780, 'square', 0.08, 0.07), 45);
  }

  function sfxGameOver() {
    playTone(220, 'sawtooth', 0.16, 0.09);
    setTimeout(() => playTone(165, 'sawtooth', 0.22, 0.09), 130);
    setTimeout(() => playTone(110, 'sawtooth', 0.32, 0.09), 270);
  }

  function sfxStart() {
    playTone(440, 'square', 0.06, 0.06);
    setTimeout(() => playTone(660, 'square', 0.09, 0.06), 60);
  }

  // --- Sound Preference Persistence ---
  function getSavedSoundEnabled() {
    try {
      const raw = localStorage.getItem(SOUND_STORAGE_KEY);
      if (raw === null) return true;
      return raw === '1';
    } catch (e) {
      return true;
    }
  }

  function saveSoundEnabled(enabled) {
    try {
      localStorage.setItem(SOUND_STORAGE_KEY, enabled ? '1' : '0');
    } catch (e) {
      // Ignore storage quota / private mode issues
    }
  }

  function updateSoundButton() {
    if (!btnSound) return;
    btnSound.textContent = soundEnabled ? '\u{1F50A}' : '\u{1F507}';
  }

  // --- Tamper-Checked High Score Persistence (XOR + Checksum) ---
  function getSavedHighScore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return 0;
      const parts = raw.split(':');
      if (parts.length !== 2) return 0;

      const encoded = parseInt(parts[0], 16) >>> 0;
      const storedSum = parseInt(parts[1], 16) & 0xFF;

      // Compute 4-byte checksum matching PowerShell logic
      let expectedSum = 0;
      for (let i = 0; i < 4; i++) {
        const byteVal = (encoded >>> (i * 8)) & 0xFF;
        expectedSum = (expectedSum + byteVal + (i * 17)) & 0xFF;
      }

      if (storedSum !== expectedSum) return 0;

      const decoded = (encoded ^ XOR_MASK) | 0;
      return decoded > 0 ? decoded : 0;
    } catch (e) {
      return 0;
    }
  }

  function saveHighScore(val) {
    const safeVal = Math.max(0, Math.floor(val)) >>> 0;
    try {
      const encoded = (safeVal ^ XOR_MASK) >>> 0;
      let checksum = 0;
      for (let i = 0; i < 4; i++) {
        const byteVal = (encoded >>> (i * 8)) & 0xFF;
        checksum = (checksum + byteVal + (i * 17)) & 0xFF;
      }
      const packet = encoded.toString(16).padStart(8, '0') + ':' + checksum.toString(16).padStart(2, '0');
      localStorage.setItem(STORAGE_KEY, packet);
    } catch (e) {
      // Ignore storage quota / private mode issues
    }
  }

  // --- Responsive Canvas Sizing ---
  function resizeCanvas() {
    const rect = boardStage.getBoundingClientRect();
    const availableSize = Math.floor(Math.min(rect.width, rect.height));
    // Reserve clean console border padding around the 50x50 grid
    borderPad = availableSize < 360 ? 10 : 14;
    const innerSize = Math.max(200, availableSize - borderPad * 2);

    // Calculate crisp pixel dimensions
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const totalCssSize = innerSize + borderPad * 2;

    canvas.style.width = totalCssSize + 'px';
    canvas.style.height = totalCssSize + 'px';
    canvas.width = Math.floor(totalCssSize * dpr);
    canvas.height = Math.floor(totalCssSize * dpr);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cellSize = innerSize / GRID_WIDTH;

    renderBoard();
  }

  // --- Game Initialization & Food Spawning ---
  function getNewFood() {
    let fx, fy, onSnake;
    do {
      fx = Math.floor(Math.random() * GRID_WIDTH);
      fy = Math.floor(Math.random() * GRID_HEIGHT);
      onSnake = false;
      for (let i = 0; i < snake.length; i++) {
        if (snake[i].x === fx && snake[i].y === fy) {
          onSnake = true;
          break;
        }
      }
    } while (onSnake);
    return { x: fx, y: fy };
  }

  function initGame() {
    // Exact starting coordinates and direction from PowerShell script
    snake = [
      { x: 10, y: 10 },
      { x: 9,  y: 10 },
      { x: 8,  y: 10 }
    ];
    dirX = 1;
    dirY = 0;
    inputQueue = [];
    score = 0;
    delayMs = INITIAL_DELAY_MS;
    isNewRecord = false;
    food = getNewFood();

    updateHud();
    renderBoard();
  }

  function startGame() {
    initGame();
    gameState = 'PLAYING';
    startOverlay.classList.add('hidden');
    pauseOverlay.classList.add('hidden');
    gameOverOverlay.classList.add('hidden');
    btnPauseTop.textContent = 'PAUSE';
    lastTickTime = performance.now();
    sfxStart();
  }

  function togglePause() {
    if (gameState === 'PLAYING') {
      gameState = 'PAUSED';
      pauseOverlay.classList.remove('hidden');
      btnPauseTop.textContent = 'RESUME';
    } else if (gameState === 'PAUSED') {
      gameState = 'PLAYING';
      pauseOverlay.classList.add('hidden');
      btnPauseTop.textContent = 'PAUSE';
      lastTickTime = performance.now();
    }
  }

  function triggerGameOver() {
    gameState = 'GAMEOVER';
    sfxGameOver();
    finalScoreEl.textContent = score;
    finalHighScoreEl.textContent = highScore;
    if (isNewRecord && score > 0) {
      newRecordBadge.classList.remove('hidden');
    } else {
      newRecordBadge.classList.add('hidden');
    }
    gameOverOverlay.classList.remove('hidden');
  }

  // --- HUD Update ---
  function updateHud() {
    hudScore.textContent = score;
    hudHighScore.textContent = highScore;

    if (highScore > 0 && score >= highScore) {
      hudScore.classList.add('beaten');
    } else {
      hudScore.classList.remove('beaten');
    }

    const speedMult = (INITIAL_DELAY_MS / Math.max(1, delayMs)).toFixed(2);
    hudSpeed.textContent = speedMult + 'x';
  }

  // --- Directional Input Queueing ---
  function queueDirection(newDx, newDy) {
    if (gameState !== 'PLAYING') return;
    // Compare against the last queued direction (or current direction if queue empty)
    const lastDir = inputQueue.length > 0 ? inputQueue[inputQueue.length - 1] : { dx: dirX, dy: dirY };
    // Prevent 180-degree reversal and duplicate consecutive directions
    if ((newDx !== 0 && lastDir.dx === -newDx) || (newDy !== 0 && lastDir.dy === -newDy)) {
      return;
    }
    if (lastDir.dx === newDx && lastDir.dy === newDy) {
      return;
    }
    if (inputQueue.length < 2) {
      inputQueue.push({ dx: newDx, dy: newDy });
    }
  }

  // --- Core Simulation Step ---
  function stepGame() {
    if (inputQueue.length > 0) {
      const next = inputQueue.shift();
      dirX = next.dx;
      dirY = next.dy;
    }

    // Wrap-around borders matching: ((($snake[0].X + $dirX) % $width) + $width) % $width
    const newHead = {
      x: (((snake[0].x + dirX) % GRID_WIDTH) + GRID_WIDTH) % GRID_WIDTH,
      y: (((snake[0].y + dirY) % GRID_HEIGHT) + GRID_HEIGHT) % GRID_HEIGHT
    };

    // Self-collision check (i < snake.Count - 1, allowing tail tip to vacate)
    for (let i = 0; i < snake.length - 1; i++) {
      if (snake[i].x === newHead.x && snake[i].y === newHead.y) {
        triggerGameOver();
        return;
      }
    }

    // Move snake head forward
    snake.unshift(newHead);

    // Check food collision
    if (newHead.x === food.x && newHead.y === food.y) {
      score += FOOD_POINTS;
      if (score > highScore) {
        highScore = score;
        isNewRecord = true;
        saveHighScore(highScore);
      }
      // Decrease delay by 5ms down to minimum 35ms
      if (delayMs > MIN_DELAY_MS) {
        delayMs = Math.max(MIN_DELAY_MS, delayMs - SPEED_STEP_MS);
      }
      sfxEat();
      updateHud();
      food = getNewFood();
    } else {
      // Remove tail if no food eaten
      snake.pop();
    }
  }

  // --- Rendering Engine (Retro Terminal Aesthetic) ---
  function renderBoard() {
    const totalSize = cellSize * GRID_WIDTH + borderPad * 2;
    const gridPx = cellSize * GRID_WIDTH;

    // 1. Clear background
    ctx.fillStyle = '#040608';
    ctx.fillRect(0, 0, totalSize, totalSize);

    // 2. Subtle dark grid lines inside the 50x50 arena
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.35)';
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    for (let i = 0; i <= GRID_WIDTH; i++) {
      const pos = borderPad + i * cellSize;
      ctx.moveTo(pos, borderPad);
      ctx.lineTo(pos, borderPad + gridPx);
      ctx.moveTo(borderPad, pos);
      ctx.lineTo(borderPad + gridPx, pos);
    }
    ctx.stroke();

    // 3. Retro Console Border Frame (+--+ / | aesthetic)
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(borderPad - 2, borderPad - 2, gridPx + 4, gridPx + 4);

    // Corner '+' glyphs matching PowerShell console border
    ctx.fillStyle = '#64748b';
    ctx.font = `bold ${Math.max(9, Math.floor(borderPad * 0.85))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cOffset = borderPad * 0.5;
    ctx.fillText('+', cOffset, cOffset);
    ctx.fillText('+', totalSize - cOffset, cOffset);
    ctx.fillText('+', cOffset, totalSize - cOffset);
    ctx.fillText('+', totalSize - cOffset, totalSize - cOffset);

    // 4. Draw Food: Bright Red () / glowing retro orb
    const fx = borderPad + food.x * cellSize;
    const fy = borderPad + food.y * cellSize;
    const pad = Math.max(0.8, cellSize * 0.12);

    ctx.save();
    ctx.shadowColor = '#ef4444';
    ctx.shadowBlur = Math.max(6, cellSize * 0.9);
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.roundRect(fx + pad, fy + pad, cellSize - pad * 2, cellSize - pad * 2, cellSize * 0.35);
    ctx.fill();

    // Subtle inner highlight resembling '()' console glyph
    ctx.fillStyle = '#fecaca';
    const innerR = Math.max(1, cellSize * 0.16);
    ctx.beginPath();
    ctx.arc(fx + cellSize * 0.5, fy + cellSize * 0.5, innerR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 5. Draw Snake Body (## in bright green #22c55e) & Head ([] in bright yellow #facc15)
    for (let i = snake.length - 1; i >= 0; i--) {
      const seg = snake[i];
      const sx = borderPad + seg.x * cellSize;
      const sy = borderPad + seg.y * cellSize;
      const segPad = Math.max(0.6, cellSize * 0.08);
      const w = cellSize - segPad * 2;
      const h = cellSize - segPad * 2;

      if (i === 0) {
        // Snake Head: Bright Yellow []
        ctx.save();
        ctx.shadowColor = '#facc15';
        ctx.shadowBlur = Math.max(6, cellSize * 0.7);
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.roundRect(sx + segPad, sy + segPad, w, h, Math.max(2, cellSize * 0.22));
        ctx.fill();

        // Inner bracket/eye detail resembling '[]'
        ctx.fillStyle = '#090d16';
        const eyeSize = Math.max(1.4, cellSize * 0.18);
        if (dirX !== 0) {
          const eyeX = dirX === 1 ? sx + cellSize * 0.65 : sx + cellSize * 0.2;
          ctx.fillRect(eyeX, sy + cellSize * 0.24, eyeSize, eyeSize);
          ctx.fillRect(eyeX, sy + cellSize * 0.62, eyeSize, eyeSize);
        } else {
          const eyeY = dirY === 1 ? sy + cellSize * 0.65 : sy + cellSize * 0.2;
          ctx.fillRect(sx + cellSize * 0.24, eyeY, eyeSize, eyeSize);
          ctx.fillRect(sx + cellSize * 0.62, eyeY, eyeSize, eyeSize);
        }
        ctx.restore();
      } else {
        // Snake Body: Bright Green ##
        ctx.fillStyle = '#AA205C';
        ctx.beginPath();
        ctx.roundRect(sx + segPad, sy + segPad, w, h, Math.max(1.5, cellSize * 0.18));
        ctx.fill();

        // Subtle inner hash detail if cell is large enough
        if (cellSize >= 8) {
          ctx.fillStyle = 'rgba(5, 46, 22, 0.45)';
          const hashPad = cellSize * 0.3;
          ctx.fillRect(sx + hashPad, sy + hashPad, cellSize - hashPad * 2, cellSize - hashPad * 2);
        }
      }
    }
  }

  // --- Main Animation Loop ---
  function gameLoop(timestamp) {
    if (gameState === 'PLAYING') {
      if (timestamp - lastTickTime >= delayMs) {
        // Prevent spiral of death if tab was backgrounded
        const elapsed = timestamp - lastTickTime;
        lastTickTime = elapsed > delayMs * 3 ? timestamp : lastTickTime + delayMs;
        stepGame();
        renderBoard();
      }
    }
    animFrameId = requestAnimationFrame(gameLoop);
  }

  // --- Desktop Keyboard Controls ---
  window.addEventListener('keydown', (e) => {
    const key = e.key;

    // Prevent arrow keys & space from scrolling
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(key)) {
      e.preventDefault();
    }

    if (gameState === 'START') {
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        startGame();
      }
      return;
    }

    if (gameState === 'GAMEOVER') {
      if (key === 'Enter' || key === ' ' || key === 'r' || key === 'R') {
        startGame();
      }
      return;
    }

    if (key === 'p' || key === 'P' || key === ' ') {
      togglePause();
      return;
    }

    if (key === 'r' || key === 'R') {
      startGame();
      return;
    }

    switch (key) {
      case 'ArrowUp':
      case 'w':
      case 'W':
        queueDirection(0, -1);
        break;
      case 'ArrowDown':
      case 's':
      case 'S':
        queueDirection(0, 1);
        break;
      case 'ArrowLeft':
      case 'a':
      case 'A':
        queueDirection(-1, 0);
        break;
      case 'ArrowRight':
      case 'd':
      case 'D':
        queueDirection(1, 0);
        break;
    }
  }, { passive: false });

  // --- Mobile Swipe Gesture Controls on Board ---
  let touchStartX = 0;
  let touchStartY = 0;
  let swipeHandled = false;
  const SWIPE_THRESHOLD = 18; // Responsive swipe distance in px

  canvasFrame.addEventListener('touchstart', (e) => {
    if (e.touches.length > 0) {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      swipeHandled = false;
    }
  }, { passive: true });

  canvasFrame.addEventListener('touchmove', (e) => {
    e.preventDefault(); // Prevent page scroll during swipe
    if (gameState !== 'PLAYING' || swipeHandled || e.touches.length === 0) return;

    const dx = e.touches[0].clientX - touchStartX;
    const dy = e.touches[0].clientY - touchStartY;

    if (Math.abs(dx) >= SWIPE_THRESHOLD || Math.abs(dy) >= SWIPE_THRESHOLD) {
      swipeHandled = true;
      if (Math.abs(dx) > Math.abs(dy)) {
        queueDirection(dx > 0 ? 1 : -1, 0);
      } else {
        queueDirection(0, dy > 0 ? 1 : -1);
      }
      // Reset origin so rapid continuous swipes also work smoothly
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }
  }, { passive: false });

  // --- On-Screen D-Pad Button Controls ---
  const dpadButtons = document.querySelectorAll('.dpad-btn');
  dpadButtons.forEach((btn) => {
    const handleDirInput = (e) => {
      e.preventDefault();
      const dir = btn.getAttribute('data-dir');
      btn.classList.add('active');
      setTimeout(() => btn.classList.remove('active'), 110);

      if (gameState === 'START') {
        startGame();
        return;
      }

      if (dir === 'UP') queueDirection(0, -1);
      else if (dir === 'DOWN') queueDirection(0, 1);
      else if (dir === 'LEFT') queueDirection(-1, 0);
      else if (dir === 'RIGHT') queueDirection(1, 0);
    };

    btn.addEventListener('touchstart', handleDirInput, { passive: false });
    btn.addEventListener('mousedown', handleDirInput);
  });

  // --- UI Action Buttons ---
  btnStart.addEventListener('click', startGame);
  btnResume.addEventListener('click', togglePause);
  btnRestart.addEventListener('click', startGame);
  btnPauseTop.addEventListener('click', togglePause);
  btnTouchPause.addEventListener('click', togglePause);
  btnTouchRestart.addEventListener('click', startGame);

  btnToggleDpad.addEventListener('click', () => {
    touchControls.classList.toggle('force-visible');
    touchControls.classList.toggle('hidden-dpad');
    setTimeout(resizeCanvas, 20);
  });

  btnSound.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    saveSoundEnabled(soundEnabled);
    updateSoundButton();
    if (soundEnabled) playTone(520, 'square', 0.05, 0.05);
  });

  // --- Boot Sequence ---
  window.addEventListener('resize', resizeCanvas);
  window.addEventListener('orientationchange', () => setTimeout(resizeCanvas, 100));

  highScore = getSavedHighScore();
  soundEnabled = getSavedSoundEnabled();
  updateSoundButton();
  initGame();
  resizeCanvas();
  animFrameId = requestAnimationFrame(gameLoop);
})();

// --- POPUP Customization ---
function view() {
  alertify.alert(`
    <div style="display:flex; justify-content:center; margin-bottom: 10px;">
      <a href="https://www.linkedin.com/in/sayantan-kundu-52650758" target="_blank">
        <img src="img/linkedin.png" style="max-width: 100%; max-height: 100%;" alt="LinkedIn"/>
      </a>
    </div>
    <div style="display:flex; justify-content:center; align-items:center; gap: 20px; margin-top: 10px;">
      <a href="https://twitter.com/piklu21" target="_blank">
        <img src="img/twitter.png" style="max-width: 150px; width: 100%; height: auto;" alt="Twitter"/>
      </a>
      <a href="https://www.facebook.com/kundupiklu" target="_blank">
        <img src="img/facebook.jpg" style="max-width: 150px; width: 100%; height: auto;" alt="Facebook"/>
      </a>
      <a href="https://www.instagram.com/i_piklu/" target="_blank">
        <img src="img/instagram.png" style="max-width: 150px; width: 100%; height: auto;" alt="Instagram"/>
      </a>
    </div>
    <p class="index-alert" style="font-style:italic; font-weight:bolder; font-size:25px;">STAY HOME, STAY SAFE.</p>
    <p class="index-alert" style="font-style:italic; font-weight:bolder; font-size:25px;">#Covid-19 #HomeQuarantine</p>
  `);
  return false;
}

// --- Reload Function ---
function reloadClear() {
  try {
    window.localStorage.removeItem('snake_run_score_dat_v1');
  } catch (e) {
    // Ignore storage issues
  }
  window.location.reload();
  return false;
}