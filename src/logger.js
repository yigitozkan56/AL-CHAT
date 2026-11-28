const MAX_ENTRIES = 500;
const logBuffer = [];

let listElement = null;
let autoScroll = true;

const CATEGORY_COLORS = {
  AUTH: '#58a6ff',
  CRYPTO: '#d2a8ff',
  FIRESTORE: '#ffa657',
  IDB: '#3fb950',
  DRIVE: '#79c0ff',
  WEBRTC: '#56d364',
  APP: '#8b949e',
  ERROR: '#f85149',
};

function formatTime(date) {
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return (
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.` +
    pad(date.getMilliseconds(), 3)
  );
}

function truncateValue(value) {
  if (typeof value === 'string' && value.length > 120) {
    return `${value.slice(0, 120)}... (${value.length} chars)`;
  }
  return value;
}

function formatDataPreview(data) {
  if (data === undefined) return '';
  if (data instanceof Error) {
    return `${data.name}: ${data.message}`;
  }
  if (typeof data !== 'object' || data === null) {
    return String(truncateValue(data));
  }
  try {
    return JSON.stringify(data, (_key, val) => truncateValue(val));
  } catch {
    return String(data);
  }
}

function renderEntry(entry) {
  if (!listElement) return;

  const row = document.createElement('div');
  row.className = 'log-row';

  const timeSpan = document.createElement('span');
  timeSpan.className = 'log-time';
  timeSpan.textContent = entry.time;

  const catSpan = document.createElement('span');
  catSpan.className = 'log-cat';
  catSpan.textContent = entry.category;
  catSpan.style.color = CATEGORY_COLORS[entry.category] || '#c9d1d9';

  const msgSpan = document.createElement('span');
  msgSpan.className = 'log-msg';
  msgSpan.textContent = entry.message;

  row.append(timeSpan, catSpan, msgSpan);

  if (entry.preview) {
    const dataSpan = document.createElement('span');
    dataSpan.className = 'log-data';
    dataSpan.textContent = entry.preview;
    row.appendChild(dataSpan);
  }

  listElement.appendChild(row);

  while (listElement.childElementCount > MAX_ENTRIES) {
    listElement.removeChild(listElement.firstElementChild);
  }

  if (autoScroll) {
    listElement.scrollTop = listElement.scrollHeight;
  }
}

/**
 * Bind the debug logger to a DOM container element.
 * @param {HTMLElement} el
 * @param {{ autoScroll?: boolean }} [options]
 */
export function initLogger(el, options = {}) {
  listElement = el;
  if (typeof options.autoScroll === 'boolean') {
    autoScroll = options.autoScroll;
  }
  listElement.innerHTML = '';
  for (const entry of logBuffer) {
    renderEntry(entry);
  }
}

export function setAutoScroll(enabled) {
  autoScroll = Boolean(enabled);
}

/**
 * Record a structured debug log line in the live panel and browser console.
 * @param {'AUTH'|'CRYPTO'|'FIRESTORE'|'IDB'|'DRIVE'|'WEBRTC'|'APP'|'ERROR'} category
 * @param {string} message
 * @param {unknown} [data]
 */
export function log(category, message, data) {
  const time = formatTime(new Date());
  const preview = formatDataPreview(data);
  const entry = { time, category, message, preview };

  logBuffer.push(entry);
  if (logBuffer.length > MAX_ENTRIES) {
    logBuffer.shift();
  }

  if (category === 'ERROR') {
    console.error(`[${time}] [${category}] ${message}`, data ?? '');
  } else {
    console.log(`[${time}] [${category}] ${message}`, data ?? '');
  }

  renderEntry(entry);
}

export function clearLogs() {
  logBuffer.length = 0;
  if (listElement) {
    listElement.innerHTML = '';
  }
}

export function getLogsText() {
  return logBuffer
    .map((e) => `${e.time} [${e.category}] ${e.message}${e.preview ? ' ' + e.preview : ''}`)
    .join('\n');
}
