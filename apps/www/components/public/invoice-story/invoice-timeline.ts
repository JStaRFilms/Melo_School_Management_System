import { sample } from "./invoice-sample";
import styles from "./invoice-story.module.css";

const handoffStart = .585;
const contact = .655;
const handoffEnd = .677;
const waveEnd = .696;
const returnStart = .892;
const returnEnd = .927;
const typing = ['—', '4', '45', '450', '4,500', sample.tuition.slice(1)];
const beats = [
  [0, 'opening', 'plan', 'Set the fees'],
  [.105, 'class', 'plan', 'Choose the class'],
  [.155, 'picked', 'plan', 'Choose the class'],
  [.192, 'typing', 'plan', 'Set the tuition'],
  [.285, 'total', 'plan', 'Read the total'],
  [.32, 'review-plan', 'plan', 'Review the fee plan'],
  [.36, 'save', 'plan', 'Create the fee plan'],
  [.385, 'issue', 'issue', 'Review the class invoices'],
  [.447, 'issuing', 'issue', 'Issue the class invoices'],
  [.475, 'issued', 'records', 'Find Naya’s invoice'],
  [.52, 'open-row', 'records', 'Select Naya’s invoice'],
  [.535, 'details', 'records', 'Open Naya’s invoice'],
  [handoffStart, 'handoff', 'records', 'Follow the same invoice'],
  [handoffEnd, 'fees', 'parent', 'Open Fees & payments'],
  [.698, 'open-invoice', 'parent', 'Open Naya’s bill'],
  [.717, 'invoice', 'parent', 'Review Naya’s invoice'],
  [.748, 'pay', 'parent', 'Choose to pay'],
  [.766, 'checkout', 'parent', 'Review the payment'],
  [.791, 'submit', 'parent', 'Confirm the amount'],
  [.809, 'verifying', 'parent', 'Verify the payment'],
  [.869, 'confirmed', 'parent', 'Payment confirmed'],
  [returnStart, 'return', 'records', 'Back at school'],
  [returnEnd, 'balance', 'records', 'Check Naya’s balance'],
  [.970, 'paid', 'records', 'Payment applied'],
] as const;
const clamp = (number: number) => Math.min(1, Math.max(0, number));
function ease(progress: number, start: number, end: number) {
  const t = clamp((progress - start) / (end - start));
  return t * t * (3 - 2 * t);
}

const reverseBeats = [...beats].reverse();

export function mountInvoiceTimeline(story: HTMLElement) {
  function get<T extends Element = HTMLElement>(selector: string) {
    const scoped = selector.replace(/\.([\w-]+)/g, (_, key: string) => `.${styles[key]}`);
    const element = story.querySelector<T>(scoped);
    if (!element) throw new Error(`Missing invoice story element: ${selector}`);
    return element;
  }

  const shot = get('.shot');
  const mast = document.querySelector<HTMLElement>(`.${styles.mast}`);
  const classValue = get<HTMLElement>('[data-field="class-value"]');
  const options = get<HTMLElement>('.options');
  const digits = get<HTMLElement>('.digits');
  const total = get<HTMLElement>('.total-value');
  const chapter = get<HTMLElement>('.chapter');
  const payment = get<HTMLElement>('[data-field="payment-status"]');
  const paymentMessage = get<HTMLElement>('[data-field="payment-message"]');
  const rowStatus = get<HTMLElement>('.row-status');
  const rowBalance = get<HTMLElement>('.row-balance');
  const gesture = get<HTMLElement>('.gesture');
  const trace = get<SVGSVGElement>('.trace');
  const tracePaths = trace.querySelectorAll<SVGPathElement>('path');
  const traceMask = get<SVGPathElement>('[data-field="trace-reveal"]');
  const rowAnchor = get<HTMLElement>('.row-chevron');
  const arrivalContact = get<HTMLElement>('.arrival-contact');
  const progressNumber = get(".progress-number");
  const motion = window.matchMedia("(prefers-reduced-motion: no-preference) and (min-height: 580px)");
  let frame = 0;
  let inset = 0;
  let previous = -1;

  // Each press lands on the actual control in the mock screen, including after a resize.
  const gestures = [
    [.065, .102, .105, '.select'],
    [.120, .149, .155, '.options strong', '.select'],
    [.165, .190, .251, '.money', '.select', .192],
    [.32, .357, .383, '.plan .action', '.money', .36],
    [.404, .446, .473, '.issue .action', null, .447],
    [.488, .519, .574, '.row-chevron', null, .52],
    [.698, .698, .717, '.app-row', null, .698, true],
    [.748, .748, .766, '.open-checkout', null, .748, true],
    [.791, .791, .809, '.confirm-checkout', null, .791, true],
  ] as const;
  const cues = gestures.map(([start, land, end, target, from, press = land, tap = false]) => ({
    start, land, end, target: get(target), from: from ? get(from) : null, press, tap,
  }));

  function center(element: Element, frame: DOMRect) {
    const r = element.getBoundingClientRect();
    return [r.left + r.width / 2 - frame.left, r.top + r.height / 2 - frame.top];
  }

  function renderGuides(p: number, beat: string) {
    const cue = cues.find(({ start, end }) => p >= start && p < end);
    const traced = beat === 'handoff';
    if (!cue) gesture.removeAttribute('data-visible');
    if (!cue && !traced) return;
    const box = shot.getBoundingClientRect();
    if (cue) {
      const [x, y] = center(cue.target, box);
      const [fromX, fromY] = cue.from ? center(cue.from, box) : [x - 35, y + 29];
      const t = cue.tap ? 1 : ease(p, cue.start, cue.land);
      const pulse = p < cue.press ? 0 : Math.max(0, 1 - (p - cue.press) / .017);
      gesture.style.setProperty('--x', `${fromX + (x - fromX) * t}px`);
      gesture.style.setProperty('--y', `${fromY + (y - fromY) * t}px`);
      gesture.style.setProperty('--pulse', String(pulse));
      gesture.toggleAttribute('data-tap', cue.tap);
      gesture.toggleAttribute('data-visible', !cue.tap || pulse > 0);
    }
    if (traced) {
      const [fromX, anchorY] = center(rowAnchor, box);
      const fromY = Math.max(-28, anchorY);
      const [toX, toY] = center(arrivalContact, box);
      const crestX = toX + (fromX - toX) * .45;
      const crestY = Math.min(box.height * .075, toY - 28);
      const edge = Math.min(box.width - 6, fromX + 46);
      const d = `M ${fromX} ${fromY} C ${edge} ${fromY}, ${edge} ${crestY}, ${crestX} ${crestY} S ${toX} ${crestY}, ${toX} ${toY}`;
      for (const path of tracePaths) path.setAttribute('d', d);

      // Climb into the upper frame before the phone comes up to meet the trail.
      const head = p < .618 ? .57 * ease(p, handoffStart, .618) : .57 + .43 * ease(p, .618, contact);
      const tail = p < contact ? Math.max(0, head - .5) : .5 + .5 * ease(p, contact, .673);
      traceMask.style.strokeDasharray = `${head - tail} 2`;
      traceMask.style.strokeDashoffset = String(-tail);
      trace.style.opacity = String(1 - ease(p, .665, handoffEnd));
    }
  }

  function render() {
    frame = 0;
    const distance = story.offsetHeight - shot.offsetHeight;
    const p = distance > 0 ? clamp((inset - story.getBoundingClientRect().top) / distance) : 0;
    if (p === previous) return;
    previous = p;
    const pan = clamp(p / .105);
    shot.style.setProperty('--move', String(2 * pan - pan * pan));

    const [, beat, view, label] = reverseBeats.find(([start]) => p >= start) ?? beats[0];
    const handingOff = beat === 'handoff';
    const returning = beat === 'return';
    shot.style.setProperty('--rise', String(handingOff ? ease(p, handoffStart, .650) : 0));
    shot.style.setProperty('--enter', String(handingOff ? ease(p, .613, .668) : 1));
    shot.style.setProperty('--incoming-alpha', String(handingOff ? ease(p, .614, .650) : 1));
    shot.style.setProperty('--returning', String(returning ? 1 - ease(p, returnStart + .003, returnEnd) : 0));
    shot.style.setProperty('--outgoing', String(returning ? ease(p, returnStart, returnEnd) : 0));
    if (mast) {
      const hideMast = ease(p, handoffStart + .027, handoffEnd - .008) * (1 - ease(p, returnStart + .012, returnEnd));
      mast.style.setProperty('--mast-exit', String(hideMast));
      mast.toggleAttribute('data-story-immersive', hideMast === 1);
    }
    const wave = clamp((p - contact) / (waveEnd - contact));
    shot.style.setProperty('--wave', String(wave));
    shot.style.setProperty('--wave-alpha', String(ease(wave, 0, .13) * (1 - ease(wave, .76, 1))));
    shot.style.setProperty('--contact-alpha', String(ease(wave, 0, .065) * (1 - ease(wave, .15, .48))));
    shot.style.setProperty('--balance-focus', String(ease(p, .927, .939)));
    shot.style.setProperty('--paid-glow', String(ease(p, .970, .979) * (1 - ease(p, .981, .995))));
    if (story.dataset.beat !== beat) {
      story.dataset.beat = beat;
      story.dataset.view = view;
      classValue.textContent = p < .155 ? 'Select a class' : sample.className;
      options.hidden = beat !== 'class';
      total.textContent = p >= .285 ? sample.total : '—';
      chapter.textContent = label;
      const verified = beat === 'confirmed' || beat === 'return';
      payment.textContent = verified ? 'Payment confirmed' : 'Confirming your payment…';
      paymentMessage.textContent = verified ? 'Your payment has been verified.' : 'Checking the payment before updating the invoice.';
      rowStatus.textContent = beat === 'paid' ? 'Paid' : 'Issued';
      rowBalance.textContent = beat === 'paid' ? `${sample.zero} due` : `${sample.total} due`;
    }
    if (beat === 'verifying') {
      const progress = Math.floor(clamp((p - .809) / (.863 - .809)) * 100);
      const percent = `${progress}%`;
      if (progressNumber.textContent !== percent) progressNumber.textContent = percent;
      shot.style.setProperty('--verification', String(progress));
    }
    const amount = typing[Math.floor(clamp((p - .195) / .062) * 5 + .00001)];
    if (digits.textContent !== amount) digits.textContent = amount;
    renderGuides(p, beat);
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(render);
  }
  function resize() {
    inset = parseFloat(getComputedStyle(shot).top) || 0;
    previous = -1;
    schedule();
  }
  function sync() {
    if (motion.matches) {
      story.setAttribute('data-scroll', '');
      window.addEventListener('scroll', schedule, { passive: true });
      window.addEventListener('resize', resize);
      inset = parseFloat(getComputedStyle(shot).top) || 0;
      previous = -1;
      render();
    } else {
      stop();
    }
  }

  function stop() {
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', resize);
    cancelAnimationFrame(frame);
    frame = 0;
    story.removeAttribute('data-scroll');
    delete story.dataset.beat;
    delete story.dataset.view;
    shot.removeAttribute('style');
    mast?.style.removeProperty('--mast-exit');
    mast?.removeAttribute('data-story-immersive');
    classValue.textContent = sample.className;
    options.hidden = true;
    digits.textContent = sample.tuition.slice(1);
    total.textContent = sample.total;
  }

  motion.addEventListener("change", sync);
  sync();
  return () => {
    stop();
    motion.removeEventListener("change", sync);
  };
}
