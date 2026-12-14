import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function hasFfmpeg() {
  const probe = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8', timeout: 5_000, windowsHide: true });
  return probe.status === 0;
}

function runFfmpeg(args, { timeoutMs = 120_000, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('GIF conversion cancelled.')); return; }
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let stderr = '';
    let settled = false;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn(value);
    };
    const killChild = () => {
      try { child.kill('SIGTERM'); } catch { /* Already exited. */ }
      setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* Already exited. */ } }, 2_000).unref();
    };
    const onAbort = () => { killChild(); done(reject, new Error('GIF conversion cancelled.')); };
    const timer = setTimeout(() => { killChild(); done(reject, new Error('ffmpeg GIF conversion timed out.')); }, timeoutMs);
    timer.unref();
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString('utf8')).slice(-2000); });
    child.on('error', error => done(reject, error));
    child.on('exit', code => {
      if (code === 0) done(resolve);
      else done(reject, new Error(`ffmpeg GIF conversion failed: ${stderr.trim() || `exit ${code}`}`));
    });
  });
}

/**
 * Converts a post-auth Playwright WebM recording into a palette-optimized animated GIF.
 * Uses two-pass palettegen/paletteuse for clean UI text and steps down quality to stay under maxBytes.
 */
export async function convertWebmToGif(webmPath, gifPath, { fps = 8, width = 960, maxBytes = 8 * 1024 * 1024, signal } = {}) {
  if (!fs.existsSync(webmPath)) throw new Error(`Recorded video not found: ${webmPath}`);
  fs.mkdirSync(path.dirname(gifPath), { recursive: true, mode: 0o700 });

  const encode = async (targetFps, targetWidth, colors) => {
    const filter = [
      `fps=${targetFps}`,
      `scale=${targetWidth}:-1:flags=lanczos`,
      'split[s0][s1]',
    ].join(',') + `;[s0]palettegen=max_colors=${colors}:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`;
    await runFfmpeg(['-y', '-loglevel', 'error', '-i', webmPath, '-vf', filter, '-loop', '0', gifPath], { signal });
    return fs.statSync(gifPath).size;
  };

  let bytes = await encode(fps, width, 128);
  if (bytes > maxBytes) bytes = await encode(Math.max(5, fps - 2), Math.min(800, width), 96);
  if (bytes > maxBytes) bytes = await encode(4, 720, 64);
  if (bytes > maxBytes) {
    fs.rmSync(gifPath, { force: true });
    throw new Error(`Converted GIF exceeded ${maxBytes} bytes (${bytes}).`);
  }
  return { gifPath, bytes };
}

/**
 * Injects a subtle click-ripple indicator into post-auth recorded browser contexts so
 * reviewers watching animated UX-flow GIFs can follow user interactions clearly.
 */
export async function installRecordingOverlay(context) {
  await context.addInitScript(() => {
    if (globalThis.__meloQaOverlayInstalled) return;
    globalThis.__meloQaOverlayInstalled = true;
    const ensureStyle = () => {
      if (document.getElementById('melo-qa-ripple-style')) return;
      const style = document.createElement('style');
      style.id = 'melo-qa-ripple-style';
      style.textContent = `
        @keyframes meloQaPulse {
          0% { transform: translate(-50%, -50%) scale(0.35); opacity: 0.9; }
          100% { transform: translate(-50%, -50%) scale(1.65); opacity: 0; }
        }
        .melo-qa-click-ripple {
          position: fixed;
          width: 28px;
          height: 28px;
          border-radius: 9999px;
          border: 3px solid #2563eb;
          background: rgba(37, 99, 235, 0.22);
          pointer-events: none;
          z-index: 2147483647;
          animation: meloQaPulse 480ms ease-out forwards;
        }
      `;
      (document.head || document.documentElement).appendChild(style);
    };
    globalThis.addEventListener('pointerdown', event => {
      ensureStyle();
      const dot = document.createElement('div');
      dot.className = 'melo-qa-click-ripple';
      dot.style.left = `${event.clientX}px`;
      dot.style.top = `${event.clientY}px`;
      document.documentElement.appendChild(dot);
      globalThis.setTimeout(() => dot.remove(), 520);
    }, { capture: true, passive: true });
  });
}
