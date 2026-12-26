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
