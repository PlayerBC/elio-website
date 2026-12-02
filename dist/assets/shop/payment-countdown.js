// Use the server's remaining time when available, including any maintenance extension.
// Advancing from a monotonic clock also works when the customer's phone clock is wrong.
export function orderClock(order) {
  const deadline = Date.parse(order.payment_deadline);
  const remaining = order.payment_seconds_remaining;
  if (!Number.isFinite(deadline) || !Number.isFinite(remaining)) return Date.now;
  const sampledAt = performance.now();
  const serverNow = deadline - Math.max(0, remaining) * 1000;
  return () => serverNow + (performance.now() - sampledAt);
}

function displayTime(seconds) {
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}

export function paymentCountdownMarkup(deadline, formattedDeadline, now) {
  const seconds = Math.max(0, Math.ceil((deadline - now()) / 1000));
  return `<div class="payment-deadline" data-payment-countdown>
    <div class="payment-deadline-heading"><strong data-clock-label>Time left to pay</strong><span role="timer" aria-label="Time remaining in minutes and seconds" aria-live="off">${displayTime(seconds)}</span></div>
    <p data-clock-detail>Pay in full and upload your receipt by <strong><time datetime="${new Date(deadline).toISOString()}">${formattedDeadline}</time></strong> to keep your reservation.</p>
    <span class="payment-clock-announcement" role="status"></span>
  </div>`;
}

export function mountPaymentCountdown(root, {deadline, now, onElapsed, onReturn}) {
  const timer = root.querySelector('[role=timer]');
  const announcement = root.querySelector('[role=status]');
  let timeout, warned = false, elapsed = false;
  function tick() {
    clearTimeout(timeout);
    if (!root.isConnected) return;
    const left = Math.max(0, deadline - now());
    const seconds = Math.ceil(left / 1000);
    timer.textContent = displayTime(seconds);
    root.classList.toggle('is-soon', seconds <= 300);
    if (!seconds) {
      if (!elapsed) {
        elapsed = true;
        root.querySelector('[data-clock-label]').textContent = 'Payment window ended';
        root.querySelector('[data-clock-detail]').textContent = onElapsed();
        announcement.textContent = 'The payment window has ended.';
      }
      return;
    }
    if (!warned && seconds <= 300) {
      warned = true;
      announcement.textContent = 'Five minutes or less remain to submit your payment receipt.';
    }
    if (!document.hidden) timeout = setTimeout(tick, left - (seconds - 1) * 1000 + 1);
  }
  function resume() {
    tick();
    if (root.isConnected) onReturn();
  }
  function visibilityChanged() {
    if (document.hidden) clearTimeout(timeout);
    else resume();
  }
  function restored(event) {
    if (event.persisted) resume();
  }
  document.addEventListener('visibilitychange', visibilityChanged);
  window.addEventListener('pageshow', restored);
  tick();
  return () => {
    clearTimeout(timeout);
    document.removeEventListener('visibilitychange', visibilityChanged);
    window.removeEventListener('pageshow', restored);
  };
}
