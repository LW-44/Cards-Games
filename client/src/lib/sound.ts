// 音效工具（使用 Web Audio API 生成，无需外部音频文件）
let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext {
  if (!audioCtx) audioCtx = new AudioContext();
  return audioCtx;
}

function playTone(freq: number, duration: number, type: OscillatorType = 'sine', volume = 0.15) {
  try {
    const ctx = getCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch {
    // 忽略音频错误
  }
}

export function playDeal() {
  playTone(440, 0.1, 'triangle', 0.08);
}

export function playWin() {
  playTone(523, 0.15, 'sine', 0.12);
  setTimeout(() => playTone(659, 0.15, 'sine', 0.12), 120);
  setTimeout(() => playTone(784, 0.25, 'sine', 0.12), 240);
}

export function playLose() {
  playTone(330, 0.2, 'sawtooth', 0.08);
  setTimeout(() => playTone(262, 0.3, 'sawtooth', 0.08), 150);
}

export function playBust() {
  playTone(200, 0.4, 'sawtooth', 0.12);
}

export function playClick() {
  playTone(600, 0.05, 'square', 0.05);
}

export function playTurn() {
  playTone(880, 0.1, 'sine', 0.1);
}

// ===== 象棋音效 =====
export function playXiangqiMove() {
  // 棋子落子：清脆的"嗒"声
  playTone(320, 0.08, 'square', 0.18);
  setTimeout(() => playTone(220, 0.06, 'square', 0.12), 40);
}

export function playXiangqiCapture() {
  // 吃子：更响亮的撞击声
  playTone(400, 0.07, 'square', 0.22);
  setTimeout(() => playTone(180, 0.1, 'square', 0.18), 50);
}

export function playXiangqiCheck() {
  // 将军：警示音
  playTone(660, 0.15, 'sawtooth', 0.14);
  setTimeout(() => playTone(880, 0.2, 'sawtooth', 0.14), 120);
}

export function playXiangqiWin() {
  playTone(523, 0.15, 'sine', 0.14);
  setTimeout(() => playTone(659, 0.15, 'sine', 0.14), 130);
  setTimeout(() => playTone(784, 0.3, 'sine', 0.14), 260);
}

// ===== 斗地主音效 =====
export function playCardPlay() {
  // 出牌：短促"啪"声
  playTone(500, 0.06, 'square', 0.14);
}

export function playBomb() {
  // 炸弹：强烈低音爆炸
  playTone(120, 0.35, 'sawtooth', 0.22);
  setTimeout(() => playTone(80, 0.3, 'square', 0.2), 60);
}

export function playDoubled() {
  // 加倍：上扬音阶
  playTone(440, 0.1, 'triangle', 0.14);
  setTimeout(() => playTone(550, 0.1, 'triangle', 0.14), 100);
  setTimeout(() => playTone(660, 0.15, 'triangle', 0.14), 200);
}

export function playDdzWin() {
  playWin();
}

export function playDdzLose() {
  playLose();
}

// ===== 德州扑克音效 =====
export function playChipBet() {
  // 下注：筹码碰撞声（短促清脆）
  playTone(800, 0.05, 'square', 0.1);
}

export function playFold() {
  // 弃牌：快速下滑
  playTone(300, 0.12, 'triangle', 0.1);
  setTimeout(() => playTone(200, 0.12, 'triangle', 0.1), 80);
}

export function playCheckTap() {
  // 过牌：轻敲桌面
  playTone(600, 0.05, 'square', 0.08);
}

export function playRaise() {
  // 加注：上扬
  playTone(500, 0.08, 'triangle', 0.12);
  setTimeout(() => playTone(700, 0.1, 'triangle', 0.12), 80);
}

export function playAllIn() {
  // 全下：重低音
  playTone(150, 0.3, 'sawtooth', 0.2);
}

export function playShowdown() {
  // 摊牌
  playTone(660, 0.15, 'sine', 0.12);
  setTimeout(() => playTone(880, 0.2, 'sine', 0.12), 120);
}

// ===== 21 点音效 =====
export function playHit() {
  // 要牌：发牌声
  playTone(440, 0.08, 'triangle', 0.09);
}

export function playStand() {
  // 停牌
  playTone(550, 0.1, 'triangle', 0.09);
}

export function playBlackjack() {
  // 黑杰克
  playWin();
}

export function playInsurance() {
  playTone(700, 0.1, 'sine', 0.1);
  setTimeout(() => playTone(900, 0.1, 'sine', 0.1), 100);
}
