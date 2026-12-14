import { api } from 'storyboards-api';
import { compressImage } from './compress.js';

const cfg = window.StoryboardsConfig;
const t = cfg.i18n;
const root = document.getElementById('sb-root');
const canManage = !!cfg.canManage;
const readOnly = !canManage;
const isLoggedIn = !!cfg.isLoggedIn;

const SCENE_COLORS = ['red', 'pink', 'yellow', 'green', 'cyan', 'blue', 'purple', 'brown'];

const state = {
  view: 'boards', // boards | board
  boards: [],
  board: null,
  scenes: [],
  mode: 'list', // list | script | timeline
  boardUnavailable: false, // read-only visitor could not load the requested board
  scriptColorFilter: '', // '' = all, 'none' = without color, else color key
  selectMode: false,
  selectedSceneIds: [],
  selectAnchorId: null, // last plain-clicked scene for Shift+range select
  sheet: null, // null | newBoard | editBoard | editScene | editAudio | confirmDeleteBoard
  boardMenuOpen: false,
  accountMenuOpen: false,
  pendingDeleteBoard: null, // { id, title, sceneCount, code }
  editingScene: null,
  sceneBaseline: null, // JSON snapshot for dirty checks
  editingAudio: null,
  audioBaseline: null,
  boardDraft: { title: '', aspect_ratio: '16:9' },
  boardBaseline: null,
  pendingPhoto: null, // { blob, filename, previewUrl } | null
  pendingCover: null, // { blob, filename, previewUrl } | null — preview only until uploaded
  removePhoto: false,
  loading: false,
  toastTimer: null,
  sheetHistoryPushed: false,
  mediaFrame: null,
  audio: [],
  recording: false,
  mediaRecorder: null,
  recordChunks: [],
  recordStartedAt: 0,
  recordInsertSec: 0,
  recordInsertTrack: 1,
  recordRaf: null,
  recordMaxTimer: null,
  recordMime: '',
  recordAnalyser: null,
  recordAnalyserData: null,
  recordLivePeaks: [],
  playheadSec: 0,
  playing: false,
  playRaf: null,
  playAnchorPerf: 0,
  playAnchorSec: 0,
  playPreviewId: null,
  playbackAudioEls: new Map(),
  /** Timeline horizontal zoom: 1 = 24s fill the viewport width. */
  timelineZoom: 1,
  /** Sidebar with scenes that are not on the timeline yet. */
  unplacedOpen: false,
  /** Insert marker set by "+" / click in a lane: { lane: 'a_roll'|'b_roll', sec } | null. */
  laneTarget: null,
  /** "Sort by timeline" confirmation: { step, code, ids, placed, unplaced } | null. */
};

const AUDIO_MAX_SEC = 20;
const AUDIO_BITRATE = 48000; // ~120 KB for 20s Opus — well under 1 MB
const INSERT_TILE_SEC = 1;
const AUDIO_TRACKS = [1, 2];
const LANE_LABEL_PX = 52; // 3.25rem @ 16px — keep playhead aligned with tracks
const TIMELINE_BASE_SEC = 24; // seconds visible at zoom = 1
const TIMELINE_ZOOM_MIN = 0.4;
const TIMELINE_ZOOM_MAX = 4;
const TIMELINE_STEP = 0.2; // seconds — smallest step for position and length
const STEPS_PER_SEC = Math.round(1 / TIMELINE_STEP);
const MIN_CLIP_SEC = 0.2;
const MAX_CLIP_SEC = 600;
const NEW_SCENE_SEC = 3;
const TARGET_MARK_SEC = 2; // width of the dashed insert marker
const UNPLACED_OPEN_KEY = 'storyboardsUnplacedOpen';
state.unplacedOpen = readUnplacedOpen();
let timelinePinching = false;
/** Active timeline clip drag; aborted when a pinch-zoom starts mid-gesture. */
let activeTimelineDrag = null;
const waveformCache = new Map(); // clipId -> number[] peaks 0..1
let waveformAudioCtx = null;
/** Pending two-step insert on touch devices: { lane, track, sec, ghost }. */
let pendingLaneInsert = null;

function abortTimelineDrag() {
  if (!activeTimelineDrag) return;
  const session = activeTimelineDrag;
  activeTimelineDrag = null;
  session.abort?.();
}

function isCoarsePointer() {
  return window.matchMedia('(hover: none), (pointer: coarse)').matches;
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function readUnplacedOpen() {
  try {
    return window.localStorage.getItem(UNPLACED_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function persistUnplacedOpen() {
  try {
    window.localStorage.setItem(UNPLACED_OPEN_KEY, state.unplacedOpen ? '1' : '0');
  } catch {
    /* storage unavailable — keep in memory only */
  }
}

/** Snap seconds to the 0.2 s timeline grid. */
function snapSec(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * STEPS_PER_SEC) / STEPS_PER_SEC;
}

/** "3" or "3.4" (locale decimal separator). */
function fmtSec(value) {
  const n = Math.round((Number(value) || 0) * 10) / 10;
  try {
    return n.toLocaleString(document.documentElement.lang || undefined, { maximumFractionDigits: 1 });
  } catch {
    return String(n);
  }
}

/** A scene is on the timeline when it has a start (null = not placed). */
function isPlaced(scene) {
  return scene?.start_sec != null && Number.isFinite(Number(scene.start_sec));
}

function roleLabel(role) {
  if (role === 'b_roll') return t.bRoll;
  if (role === 'voiceover') return t.voiceover;
  return t.aRoll;
}

function aspectClass(aspect) {
  return aspect === '9:16' ? 'is-916' : 'is-169';
}

/** Board length: sum of all scenes except voiceover (placed on the timeline or not). */
function totalDuration() {
  return state.scenes
    .filter((s) => s.role !== 'voiceover')
    .reduce((sum, s) => sum + (Number(s.duration_sec) || 0), 0);
}

function syncHeaderTotal() {
  const el = root.querySelector('.sb-header-board .sb-dur');
  if (el) el.textContent = `${t.total}: ${formatTotal(totalDuration())}`;
}

function formatTotal(sec) {
  const total = Math.round((Number(sec) || 0) * 10) / 10;
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  if (m === 0) return `${fmtSec(s)}s`;
  return `${m}m ${String(Math.floor(s)).padStart(2, '0')}s`;
}

function showToast(message) {
  const existing = document.querySelector('.sb-toast');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.className = 'sb-toast';
  el.textContent = message;
  document.body.appendChild(el);
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.remove(), 2800);
}

function setLoading(v) {
  state.loading = v;
  render();
}

/* ---------- Routing ---------- */

function appBasePath() {
  try {
    const path = new URL(cfg.appBase || '/storyboards/', window.location.origin).pathname;
    return path.endsWith('/') ? path : `${path}/`;
  } catch {
    return '/storyboards/';
  }
}

function boardUrl(slug) {
  const clean = String(slug || '').replace(/^\/+|\/+$/g, '');
  if (!clean) return cfg.appBase || appBasePath();
  try {
    return new URL(`${clean}/`, cfg.appBase || window.location.origin + appBasePath()).href;
  } catch {
    return `${appBasePath()}${encodeURIComponent(clean)}/`;
  }
}

function parseBoardSlugFromLocation() {
  const base = appBasePath();
  let path = window.location.pathname || '/';
  if (!path.endsWith('/')) path += '/';
  if (!path.startsWith(base)) return '';
  const rest = path.slice(base.length).replace(/\/+$/, '');
  if (!rest || rest.includes('/')) return '';
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
}

function setDocumentTitle(boardTitle) {
  const app = t.appTitle || 'Storyboards';
  document.title = boardTitle ? `${boardTitle} · ${app}` : app;
}

function applyBoardData(data, { resetUi = true } = {}) {
  state.board = {
    id: data.id,
    title: data.title,
    slug: data.slug || '',
    url: data.url || boardUrl(data.slug),
    aspect_ratio: data.aspect_ratio,
    is_public: !!data.is_public,
  };
  state.boardUnavailable = false;
  state.scenes = data.scenes || [];
  state.audio = data.audio || [];
  if (resetUi) {
    stopPlayback({ keepHead: true });
    disposePlaybackAudio();
    state.view = 'board';
    state.mode = 'list';
    state.scriptColorFilter = '';
    state.sheet = null;
    state.selectMode = false;
    state.selectedSceneIds = [];
    state.selectAnchorId = null;
    state.boardMenuOpen = false;
    state.playheadSec = 0;
  } else {
    // Drop selections that no longer exist after refresh.
    const alive = new Set(state.scenes.map((s) => Number(s.id)));
    state.selectedSceneIds = state.selectedSceneIds.filter((id) => alive.has(id));
    if (state.selectAnchorId != null && !alive.has(Number(state.selectAnchorId))) {
      state.selectAnchorId = null;
    }
  }
  setDocumentTitle(data.title);
}

function navigateBoardsUrl({ replace = false } = {}) {
  const url = cfg.appBase || appBasePath();
  const hist = { storyboardsView: 'boards' };
  if (replace) {
    history.replaceState(hist, '', url);
  } else {
    history.pushState(hist, '', url);
  }
}

function navigateBoardUrl(slug, { replace = false } = {}) {
  if (!slug) return;
  const url = boardUrl(slug);
  const hist = { storyboardsView: 'board', slug };
  if (replace) {
    history.replaceState(hist, '', url);
  } else {
    history.pushState(hist, '', url);
  }
}

async function goToBoards({ fromHistory = false } = {}) {
  stopPlayback({ keepHead: true });
  disposePlaybackAudio();
  state.view = 'boards';
  state.board = null;
  state.scenes = [];
  state.audio = [];
  state.mode = 'list';
  state.selectMode = false;
  state.selectedSceneIds = [];
  state.selectAnchorId = null;
  state.boardMenuOpen = false;
  state.sheet = null;
  state.playheadSec = 0;
  setDocumentTitle('');
  if (!fromHistory) {
    navigateBoardsUrl();
  }
  await loadBoards();
}

async function syncViewFromLocation() {
  const slug = parseBoardSlugFromLocation();
  if (slug) {
    if (state.view === 'board' && state.board?.slug === slug) {
      return;
    }
    await openBoardBySlug(slug, { push: false });
    return;
  }
  if (state.view !== 'boards') {
    await goToBoards({ fromHistory: true });
  }
}

/* ---------- Render ---------- */

function getTimelineScrollLeft() {
  const wrap = document.getElementById('sb-timeline-wrap');
  return wrap ? wrap.scrollLeft : 0;
}

function restoreTimelineScrollLeft(left) {
  const wrap = document.getElementById('sb-timeline-wrap');
  if (!wrap || left == null) return;
  wrap.scrollLeft = left;
}

function render() {
  const keepTimelineScroll =
    state.view === 'board' && state.mode === 'timeline' && !state.selectMode;
  const timelineScroll = keepTimelineScroll ? getTimelineScrollLeft() : 0;

  if (state.view === 'boards') {
    root.innerHTML = renderBoardsView();
  } else {
    root.innerHTML = renderBoardView();
  }

  if (state.sheet === 'newBoard') {
    root.insertAdjacentHTML('beforeend', renderNewBoardSheet());
  } else if (state.sheet === 'editBoard') {
    root.insertAdjacentHTML('beforeend', renderEditBoardSheet());
  } else if (state.sheet === 'boardCover') {
    root.insertAdjacentHTML('beforeend', renderBoardCoverSheet());
  } else if (state.sheet === 'editScene') {
    root.insertAdjacentHTML('beforeend', renderSceneSheet());
  } else if (state.sheet === 'editAudio') {
    root.insertAdjacentHTML('beforeend', renderAudioSheet());
  } else if (state.sheet === 'confirmDeleteBoard') {
    root.insertAdjacentHTML('beforeend', renderConfirmDeleteBoard());
  }

  document.body.classList.toggle(
    'sb-timeline-mode',
    state.view === 'board' && state.mode === 'timeline' && !state.selectMode
  );

  bindEvents();
  if (canManage && state.view === 'board' && state.mode === 'list' && !state.selectMode) {
    initSortable();
  }
  if (state.view === 'board' && state.mode === 'timeline' && !state.selectMode) {
    initTimelineInteractions();
    restoreTimelineScrollLeft(timelineScroll);
    hydrateAudioWaveforms();
  }
  if (canManage && state.view === 'board' && state.mode === 'script' && !state.selectMode) {
    initScriptInlineEditors();
    initScriptSortable();
  }
  if (state.view === 'board' && state.mode === 'script') {
    initScriptPanes();
  }
  bindBoardMenuDismiss();
  bindAccountMenuDismiss();
}

function renderAccountMenu() {
  const label = t.accountMenu || 'Account';
  const icon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="3.25"/>
      <path d="M5.5 19.25c.9-3.1 3.2-4.75 6.5-4.75s5.6 1.65 6.5 4.75"/>
    </svg>`;

  if (!isLoggedIn) {
    return `<div class="sb-account">
      ${readOnly ? `<span class="sb-view-only">${esc(t.viewOnly)}</span>` : ''}
      <a
        class="sb-icon-btn sb-account-trigger"
        href="${esc(cfg.loginUrl || '')}"
        aria-label="${esc(t.logIn || 'Log in')}"
        title="${esc(t.logIn || 'Log in')}"
      >${icon}</a>
    </div>`;
  }

  return `<div class="sb-menu sb-account ${state.accountMenuOpen ? 'is-open' : ''}">
      ${readOnly ? `<span class="sb-view-only">${esc(t.viewOnly)}</span>` : ''}
      <button
        type="button"
        class="sb-icon-btn sb-account-trigger"
        data-action="toggle-account-menu"
        aria-expanded="${state.accountMenuOpen ? 'true' : 'false'}"
        aria-haspopup="true"
        aria-label="${esc(label)}"
        title="${esc(label)}"
      >${icon}</button>
      <div class="sb-menu-panel" role="menu">
        <a class="sb-menu-item" href="${esc(cfg.dashboardUrl || '')}" role="menuitem">${esc(t.dashboard || 'Dashboard')}</a>
        <a class="sb-menu-item" href="${esc(cfg.logoutUrl || '')}" role="menuitem">${esc(t.logOut || 'Log out')}</a>
      </div>
    </div>`;
}

function sceneCountLabel(count) {
  const n = Number(count) || 0;
  if (n === 1) return t.sceneOne;
  return (t.scenesCount || '%d scenes').replace('%d', String(n));
}

function renderBoardsView() {
  const boards = state.boards
    .map((b) => {
      const cover = b.cover_url
        ? `<img class="sb-board-cover" src="${esc(b.cover_url)}" alt="" loading="lazy" decoding="async">`
        : '';
      return `
        <button type="button" class="sb-board-tile" data-action="open-board" data-id="${b.id}">
          <div class="sb-board-frame ${aspectClass(b.aspect_ratio)}${b.cover_url ? ' has-cover' : ''}" aria-hidden="true">
            ${cover}
            <div class="sb-frame-badges">
              <span class="sb-frame-badge">${esc(b.aspect_ratio)}</span>
              <span class="sb-frame-badge">${esc(formatTotal(b.total_duration_sec || 0))}</span>
            </div>
          </div>
          <div class="sb-board-meta">
            <strong>${esc(b.title)}</strong>
            <p class="sb-board-stats-line">${esc(sceneCountLabel(b.scene_count))}</p>
          </div>
        </button>`;
    })
    .join('');

  const addTile = canManage
    ? `
    <button type="button" class="sb-board-tile sb-board-add" data-action="new-board">
      <div class="sb-board-frame is-169" aria-hidden="true">
        <span class="sb-frame-placeholder sb-frame-add-icon">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14"/>
          </svg>
        </span>
      </div>
      <div class="sb-board-meta">
        <strong>${esc(t.newBoard)}</strong>
      </div>
    </button>`
    : '';

  const list = `<div class="sb-board-list">${boards}${addTile}</div>`;

  return `
    <header class="sb-header">
      <h1>${esc(t.appTitle)}</h1>
      <div class="sb-header-actions">${renderAccountMenu()}</div>
    </header>
    <main class="sb-main">${state.loading ? `<p class="sb-loading">…</p>` : list}</main>
  `;
}

function renderBoardView() {
  const board = state.board;
  if (!board && state.boardUnavailable && !state.loading) {
    return `
      <header class="sb-header">
        <h1>${esc(t.appTitle)}</h1>
        <div class="sb-header-actions">${renderAccountMenu()}</div>
      </header>
      <main class="sb-main">
        <div class="sb-empty">
          <p>${esc(t.boardUnavailable || 'This storyboard does not exist or is not shared for public viewing.')}</p>
          <p><a class="sb-btn" href="${esc(cfg.appBase || '')}">${esc(t.toBoardsOverview || 'Go to the boards overview')}</a></p>
        </div>
      </main>`;
  }
  if (!board) {
    return `<main class="sb-main"><p class="sb-loading">…</p></main>`;
  }

  const total = totalDuration(state.scenes);
  // Select works in Board + Script; Timeline falls back to Board while selecting.
  const viewMode =
    state.selectMode && state.mode === 'timeline' ? 'list' : state.mode;
  const body =
    viewMode === 'timeline'
      ? renderTimeline()
      : viewMode === 'script'
        ? renderScriptView()
        : renderSceneList();

  const selectToggle = canManage && state.scenes.length
    ? `<button
        type="button"
        class="sb-select-toggle ${state.selectMode ? 'is-active' : ''}"
        data-action="toggle-select-mode"
      >${esc(state.selectMode ? t.doneSelecting : t.selectScenes)}</button>`
    : '';

  const copyAllScriptsBtn =
    !state.selectMode && state.mode === 'script' && state.scenes.length
      ? `<div class="sb-menu sb-copy-menu">
          <button
            type="button"
            class="sb-btn sb-script-copy-all"
            data-action="toggle-copy-menu"
            aria-expanded="false"
            aria-haspopup="true"
          >
            ${copyIconSvg()}
            <span>${esc(t.copyScript || 'Copy script')}</span>
            <span aria-hidden="true">▾</span>
          </button>
          <div class="sb-menu-panel" role="menu">
            <button type="button" class="sb-menu-item" data-action="copy-all-scripts" role="menuitem">
              ${esc(t.copyAsText || 'Text')}
            </button>
            <button type="button" class="sb-menu-item" data-action="copy-scripts-json" role="menuitem">
              ${esc(t.copyAsJson || 'JSON')}
            </button>
          </div>
        </div>`
      : '';

  // Desktop: inline buttons. Mobile (see CSS): a dropdown with the same options.
  const viewToggle = state.selectMode
    ? ''
    : `<div class="sb-toggle" role="group" aria-label="View mode">
        <button type="button" data-action="mode" data-mode="list" class="${state.mode === 'list' ? 'is-active' : ''}">${esc(t.list)}</button>
        <button type="button" data-action="mode" data-mode="script" class="${state.mode === 'script' ? 'is-active' : ''}">${esc(t.script)}</button>
        <button type="button" data-action="mode" data-mode="timeline" class="${state.mode === 'timeline' ? 'is-active' : ''}">${esc(t.timeline)}</button>
      </div>
      <label class="sb-view-select">
        <span class="sb-sr-only">${esc(t.viewMode || 'View mode')}</span>
        <select data-view-select aria-label="${esc(t.viewMode || 'View mode')}">
          <option value="list" ${state.mode === 'list' ? 'selected' : ''}>${esc(t.list)}</option>
          <option value="script" ${state.mode === 'script' ? 'selected' : ''}>${esc(t.script)}</option>
          <option value="timeline" ${state.mode === 'timeline' ? 'selected' : ''}>${esc(t.timeline)}</option>
        </select>
      </label>`;

  const boardMenu = canManage
    ? `<div class="sb-menu ${state.boardMenuOpen ? 'is-open' : ''}">
        <button
          type="button"
          class="sb-icon-btn sb-menu-trigger"
          data-action="toggle-board-menu"
          aria-expanded="${state.boardMenuOpen ? 'true' : 'false'}"
          aria-haspopup="true"
          aria-label="${esc(t.boardMenu || 'Board options')}"
          title="${esc(t.boardMenu || 'Board options')}"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="5" r="1.6" fill="currentColor"/>
            <circle cx="12" cy="12" r="1.6" fill="currentColor"/>
            <circle cx="12" cy="19" r="1.6" fill="currentColor"/>
          </svg>
        </button>
        <div class="sb-menu-panel" role="menu">
          <button
            type="button"
            class="sb-public-toggle ${board.is_public ? 'is-on' : ''}"
            data-action="toggle-public"
            role="switch"
            aria-checked="${board.is_public ? 'true' : 'false'}"
            title="${esc(board.is_public ? t.publicHint : t.makePublic)}"
          >
            <span class="sb-public-toggle-label">${esc(t.publicBoard)}</span>
            <span class="sb-public-toggle-track" aria-hidden="true"><span class="sb-public-toggle-thumb"></span></span>
          </button>
          <button type="button" class="sb-menu-item" data-action="rename-board" role="menuitem">
            ${esc(t.renameBoard || 'Rename')}
          </button>
          <button type="button" class="sb-menu-item" data-action="edit-board-cover" role="menuitem">
            ${esc(t.boardCover || 'Cover image')}
          </button>
          <button type="button" class="sb-menu-item" data-action="export-premiere" data-id="${board.id}" role="menuitem">
            ${esc(t.exportPremiere || 'Export Premiere')}
          </button>
          <button type="button" class="sb-menu-item" data-action="export-fcp" data-id="${board.id}" role="menuitem">
            ${esc(t.exportFcp || 'Export Final Cut')}
          </button>
          <button type="button" class="sb-menu-item" data-action="export-fcp-media" data-id="${board.id}" role="menuitem">
            ${esc(t.exportFcpMedia || 'Export Final Cut + Media')}
          </button>
          <button type="button" class="sb-menu-item is-danger" data-action="delete-board" data-id="${board.id}" role="menuitem">
            ${esc(t.delete)}
          </button>
        </div>
      </div>`
    : '';

  const backLink = canManage
    ? `<button type="button" class="sb-nav-back" data-action="back">${esc(t.back)}</button>`
    : '';

  return `
    <header class="sb-header sb-header-board">
      <div class="sb-header-main">
        ${
          canManage
            ? `<button type="button" class="sb-board-title sb-board-title-btn" data-action="rename-board" title="${esc(t.renameBoard || 'Rename')}">${esc(board.title)}</button>`
            : `<h4 class="sb-board-title">${esc(board.title)}</h4>`
        }
        <div class="sb-header-meta">
          <span class="sb-badge">${esc(board.aspect_ratio)}</span>
          <span class="sb-dur">${esc(t.total)}: ${esc(formatTotal(total))}</span>
        </div>
      </div>
      <div class="sb-header-end">${backLink}${boardMenu}${renderAccountMenu()}</div>
      <div class="sb-header-tools">
        ${viewToggle}
        ${copyAllScriptsBtn}
        ${selectToggle}
      </div>
    </header>
    <main class="sb-main ${state.selectMode || state.recording ? 'has-bulk-bar' : ''}">
      ${state.loading ? `<p class="sb-loading">…</p>` : body}
      ${state.selectMode ? renderBulkBar() : ''}
      ${state.recording ? renderRecordingBar() : ''}
    </main>
  `;
}

function isSceneSelected(id) {
  return state.selectedSceneIds.includes(Number(id));
}

function sceneColorLabel(color) {
  return color ? t[`color_${color}`] || color : t.noColor || 'No color';
}

/** Swatch dropdown; `action` receives data-color (and data-id when given). */
function colorMenuHtml({ action, id = null, current = null, triggerClass, triggerHtml, disabled = false }) {
  const idAttr = id == null ? '' : ` data-id="${id}"`;
  const label = t.sceneColor || 'Scene color';
  const swatches = ['', ...SCENE_COLORS]
    .map(
      (c) => `<button
          type="button"
          class="sb-swatch ${current === c ? 'is-active' : ''}"
          data-action="${action}"
          data-color="${c}"${idAttr}
          role="menuitem"
          aria-label="${esc(sceneColorLabel(c))}"
          title="${esc(sceneColorLabel(c))}"
        ></button>`
    )
    .join('');
  return `<div class="sb-menu sb-color-menu">
      <button
        type="button"
        class="${triggerClass}"
        data-action="toggle-color-menu"
        aria-haspopup="true"
        aria-expanded="false"
        aria-label="${esc(label)}"
        title="${esc(label)}"
        ${disabled ? 'disabled' : ''}
      >${triggerHtml}</button>
      <div class="sb-menu-panel" role="menu">${swatches}</div>
    </div>`;
}

function roleMenuHtml(scene) {
  const short = scene.role === 'b_roll' ? 'B' : scene.role === 'voiceover' ? 'VO' : 'A';
  const items = ['a_roll', 'b_roll']
    .map(
      (r) => `<button
          type="button"
          class="sb-menu-item ${scene.role === r ? 'is-active' : ''}"
          data-action="set-scene-role"
          data-id="${scene.id}"
          data-role="${r}"
          role="menuitem"
        >${esc(roleLabel(r))}</button>`
    )
    .join('');
  return `<div class="sb-menu sb-color-menu sb-role-menu">
      <button
        type="button"
        class="sb-icon-btn sb-script-role-btn role-${esc(scene.role)}"
        data-action="toggle-color-menu"
        aria-haspopup="true"
        aria-expanded="false"
        aria-label="${esc(t.role || 'Role')}: ${esc(roleLabel(scene.role))}"
        title="${esc(t.role || 'Role')}: ${esc(roleLabel(scene.role))}"
      >${short}</button>
      <div class="sb-menu-panel" role="menu">${items}</div>
    </div>`;
}

async function setSceneRole(id, role) {
  const scene = state.scenes.find((s) => Number(s.id) === id);
  if (!scene || scene.role === role) return;
  flushScriptFields();
  try {
    const plan = replanPlacedScene(scene, role, sceneDur(scene));
    const payload = { role };
    if (plan) payload.start_sec = plan.start;
    const updated = await api.updateScene(id, payload);
    state.scenes = state.scenes.map((s) =>
      Number(s.id) === id ? { ...s, role: updated.role, start_sec: updated.start_sec } : s
    );
    if (plan?.moved?.length) await saveTimelineItems(plan.moved);
    render();
  } catch (err) {
    showToast(err.message || t.errorGeneric);
    await refreshBoard();
  }
}

/** Swipe between script and description (narrow screens); tabs follow the scroll position. */
function initScriptPanes() {
  root.querySelectorAll('.sb-script-panes').forEach((panes) => {
    const tabs = panes.closest('.sb-script-panes-wrap')?.querySelectorAll('.sb-script-pane-tab');
    if (!tabs?.length) return;
    let frame = 0;
    panes.addEventListener(
      'scroll',
      () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const idx = panes.scrollLeft > panes.clientWidth / 2 ? 1 : 0;
          tabs.forEach((tab, i) => tab.classList.toggle('is-active', i === idx));
        });
      },
      { passive: true }
    );
  });
}

function setColorMenuOpen(menu) {
  root.querySelectorAll('.sb-color-menu').forEach((m) => {
    const open = m === menu;
    m.classList.toggle('is-open', open);
    m.querySelector('[data-action="toggle-color-menu"]')?.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  document.removeEventListener('pointerdown', onColorMenuOutside, true);
  document.removeEventListener('keydown', onColorMenuKey);
  if (menu) {
    document.addEventListener('pointerdown', onColorMenuOutside, true);
    document.addEventListener('keydown', onColorMenuKey);
  }
}

function onColorMenuOutside(e) {
  if (root.querySelector('.sb-color-menu.is-open')?.contains(e.target)) return;
  setColorMenuOpen(null);
}

function onColorMenuKey(e) {
  if (e.key === 'Escape') setColorMenuOpen(null);
}

/** The filter only applies outside select mode and while it still matches a scene. */
function activeColorFilter() {
  const filter = state.scriptColorFilter;
  if (!filter || (state.selectMode && canManage)) return '';
  const match = filter === 'none' ? '' : filter;
  return state.scenes.some((s) => (s.color || '') === match) ? filter : '';
}

function renderColorFilter(filter) {
  const used = SCENE_COLORS.filter((c) => state.scenes.some((s) => s.color === c));
  if (!used.length || (state.selectMode && canManage)) return '';
  const chip = (value, label, dot) => `<button
      type="button"
      class="sb-color-chip ${filter === value ? 'is-active' : ''}"
      data-action="script-color-filter"
      data-color="${value}"
      aria-pressed="${filter === value ? 'true' : 'false'}"
      title="${esc(label)}"
    >${dot ? `<span class="sb-swatch" data-color="${value}" aria-hidden="true"></span><span class="sb-sr-only">${esc(label)}</span>` : esc(label)}</button>`;
  const hasUncolored = state.scenes.some((s) => !s.color);
  return `<div class="sb-color-filter" role="group" aria-label="${esc(t.sceneColor || 'Scene color')}">
      ${chip('', t.allColors || 'All', false)}
      ${used.map((c) => chip(c, sceneColorLabel(c), true)).join('')}
      ${hasUncolored ? chip('none', t.noColor || 'No color', false) : ''}
    </div>`;
}

/** Keep typed but not yet saved text across a re-render (blur starts the save). */
function flushScriptFields() {
  const active = document.activeElement;
  if (active?.matches?.('.sb-script-input, .sb-script-notes-input')) active.blur();
  root.querySelectorAll('.sb-script-input, .sb-script-notes-input').forEach((ta) => {
    const isScript = ta.classList.contains('sb-script-input');
    const id = Number(isScript ? ta.dataset.scriptId : ta.dataset.notesId);
    const scene = state.scenes.find((s) => Number(s.id) === id);
    if (scene) scene[isScript ? 'script' : 'description'] = ta.value;
  });
}

function setLocalSceneColor(ids, color) {
  state.scenes = state.scenes.map((s) => (ids.includes(Number(s.id)) ? { ...s, color } : s));
}

async function setSceneColor(id, color) {
  const previous = state.scenes.find((s) => Number(s.id) === id)?.color || '';
  if (previous === color) return;
  flushScriptFields();
  setLocalSceneColor([id], color);
  render();
  try {
    await api.updateScene(id, { color });
  } catch (err) {
    setLocalSceneColor([id], previous);
    flushScriptFields();
    render();
    showToast(err.message || t.errorGeneric);
  }
}

async function bulkSetSceneColor(color) {
  const ids = state.selectedSceneIds.map(Number);
  if (!state.board?.id || !ids.length) return;
  try {
    setLoading(true);
    await api.updateTimeline(state.board.id, ids.map((id) => ({ id, color })));
    setLocalSceneColor(ids, color);
    render();
  } catch (err) {
    showToast(err.message || t.errorGeneric);
  } finally {
    setLoading(false);
  }
}

function renderBulkBar() {
  const count = state.selectedSceneIds.length;
  const allSelected = state.scenes.length > 0 && count === state.scenes.length;
  const label = (t.selectedCount || '%d selected').replace('%d', String(count));

  return `
    <div class="sb-bulk-bar" role="toolbar" aria-label="${esc(t.selectScenes)}">
      <span class="sb-bulk-count">${esc(label)}</span>
      <div class="sb-bulk-actions">
        <button type="button" class="sb-btn" data-action="${allSelected ? 'deselect-all-scenes' : 'select-all-scenes'}">
          ${esc(allSelected ? t.deselectAll : t.selectAll)}
        </button>
        ${colorMenuHtml({
          action: 'bulk-set-color',
          triggerClass: 'sb-btn',
          triggerHtml: `${esc(t.sceneColor || 'Scene color')} ▴`,
          disabled: !count,
        })}
        <button
          type="button"
          class="sb-btn sb-btn-danger"
          data-action="bulk-delete-scenes"
          ${count ? '' : 'disabled'}
        >${esc(t.deleteSelected)}</button>
      </div>
    </div>
  `;
}

function renderRecordingBar() {
  return `
    <div class="sb-bulk-bar is-recording" role="status" aria-live="polite" aria-label="${esc(t.recording)}">
      <div class="sb-rec-bulk-info">
        <span class="sb-recording-dot" aria-hidden="true"></span>
        <span class="sb-recording-label">
          <span class="sb-rec-elapsed">0.0</span>/${AUDIO_MAX_SEC} sec
        </span>
      </div>
      <div class="sb-recording-meter" aria-hidden="true">
        <div class="sb-recording-meter-fill"></div>
      </div>
      <button
        type="button"
        class="sb-btn sb-rec-stop"
        data-action="stop-record"
        aria-label="${esc(t.stopRecording)}"
        title="${esc(t.stopRecording)}"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" />
        </svg>
      </button>
    </div>
  `;
}

function renderSceneList() {
  const aspect = state.board.aspect_ratio;
  const selecting = state.selectMode && canManage;
  const cards = state.scenes
    .map((s) => {
      const selected = isSceneSelected(s.id);
      const showInsert = canManage && !selecting;
      return `
      <li class="sb-scene-card role-${esc(s.role)}${selected ? ' is-selected' : ''}${showInsert ? ' has-insert' : ''}" data-id="${s.id}">
        ${
          selecting
            ? `<label class="sb-scene-check">
                <input type="checkbox" data-action="toggle-scene-select" data-id="${s.id}" ${selected ? 'checked' : ''} />
                <span class="sb-sr-only">${esc(t.selectScenes)}</span>
              </label>`
            : canManage
              ? `<div class="sb-scene-handle" aria-label="Reorder">⠿</div>`
              : ''
        }
        <button type="button" class="sb-scene-tile" data-action="${
          selecting ? 'toggle-scene-select' : canManage ? 'edit-scene' : 'view-scene'
        }" data-id="${s.id}">
          <div class="sb-frame ${aspectClass(aspect)}">
            ${
              s.image_url
                ? `<img src="${esc(s.image_url)}" alt="">`
                : `<span class="sb-frame-placeholder">${esc(t.photo)}</span>`
            }
            <div class="sb-frame-badges">
              <span class="sb-frame-badge role-${esc(s.role)}">${esc(roleLabel(s.role))}</span>
              <span class="sb-frame-badge">${esc(fmtSec(s.duration_sec))}s</span>
              ${isPlaced(s) ? '' : `<span class="sb-frame-badge is-unplaced">${esc(t.notPlaced || 'Not placed')}</span>`}
            </div>
          </div>
          <div class="sb-scene-info">
            <p class="sb-scene-title">${esc(s.title)}</p>
          </div>
        </button>
        ${showInsert ? insertBetweenButton(s.id, { className: 'sb-insert-after sb-insert-after-card' }) : ''}
      </li>`;
    })
    .join('');

  const addTile =
    canManage && !selecting
      ? `
    <li class="sb-scene-card sb-scene-add">
      <button type="button" class="sb-scene-tile" data-action="add-scene">
        <div class="sb-frame ${aspectClass(aspect)}">
          <span class="sb-frame-placeholder sb-frame-add-icon" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14"/>
            </svg>
          </span>
        </div>
        <div class="sb-scene-info">
          <p class="sb-scene-title">${esc(t.addScene)}</p>
        </div>
      </button>
    </li>`
      : '';

  const sortableAttr = canManage && !selecting ? 'id="sb-sortable"' : '';
  return `<ul class="sb-scene-list ${aspectClass(aspect)} ${selecting ? 'is-selecting' : ''}" ${sortableAttr}>${cards}${addTile}</ul>`;
}

/** Calibrated speaking pace (~190 wpm): prior 2.5 wps overestimated 14s as real 11s. */
const SPEAK_WORDS_PER_SEC = 3.2;

function estimateSpeakSec(text) {
  const words = String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  if (!words) return 0;
  return Math.max(MIN_CLIP_SEC, snapSec(words / SPEAK_WORDS_PER_SEC));
}

function formatSpeakEstimate(sec) {
  if (!sec) return '';
  const label = (t.speakEstimate || 'ca. %ds').replace('%d', fmtSec(sec));
  return label;
}

/** Clip length that follows the script; null when there is no script. */
function autoDurationFor(script) {
  const sec = estimateSpeakSec(script);
  if (!sec) return null;
  return Math.min(MAX_CLIP_SEC, sec);
}

function scriptDurLabel(script, scene) {
  const text = String(script || '').trim();
  if (!text || scene?.duration_auto === false) return `${fmtSec(scene?.duration_sec || 3)}s`;
  return formatSpeakEstimate(estimateSpeakSec(text));
}

function scriptDurHint(script, scene) {
  if (!String(script || '').trim()) return '';
  return scene?.duration_auto === false
    ? t.durationManualHint || 'Duration set manually'
    : t.speakEstimateHint || '';
}

function copyIconSvg() {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="9" y="9" width="11" height="11" rx="2"/>
    <path d="M5 15V5a2 2 0 0 1 2-2h10"/>
  </svg>`;
}

function liveScriptText(sceneId) {
  const ta = root.querySelector(`.sb-script-input[data-script-id="${sceneId}"]`);
  if (ta) return ta.value;
  const scene = state.scenes.find((s) => Number(s.id) === Number(sceneId));
  return scene?.script || '';
}

function collectAllScriptsText() {
  return state.scenes
    .map((s) => liveScriptText(s.id).trim())
    .filter(Boolean)
    .join('\n\n');
}

function liveNotesText(sceneId) {
  const ta = root.querySelector(`.sb-script-notes-input[data-notes-id="${sceneId}"]`);
  if (ta) return ta.value;
  const scene = state.scenes.find((s) => Number(s.id) === Number(sceneId));
  return scene?.description || '';
}

/** All scenes as JSON, so an AI can be asked about a single scene by its id. */
function collectScriptsJson() {
  const scenes = state.scenes.map((s, index) => {
    const script = liveScriptText(s.id).trim();
    const auto = s.duration_auto !== false ? autoDurationFor(script) : null;
    const placed = isPlaced(s);
    return {
      id: Number(s.id),
      position: index + 1,
      title: s.title || '',
      role: s.role,
      ...(s.color ? { color: s.color } : {}),
      duration_sec: auto ?? Number(s.duration_sec),
      duration_source: auto != null ? 'script' : 'manual',
      on_timeline: placed,
      ...(placed ? { start_sec: Number(s.start_sec) } : {}),
      description: liveNotesText(s.id).trim(),
      script,
      ...(s.image_url ? { image_url: s.image_url } : {}),
    };
  });
  const board = {
    id: Number(state.board?.id),
    title: state.board?.title || '',
    aspect_ratio: state.board?.aspect_ratio || '16:9',
  };
  return JSON.stringify({ board, scenes }, null, 2);
}

async function copyTextToClipboard(text) {
  const value = String(text || '');
  if (!value.trim()) {
    showToast(t.noScriptToCopy || 'No script text to copy');
    return false;
  }
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    showToast(t.errorGeneric);
    return false;
  }
}

function renderScriptView() {
  const aspect = state.board?.aspect_ratio || '16:9';
  const selecting = state.selectMode && canManage;

  if (!state.scenes.length && !canManage) {
    return `<p class="sb-empty">${esc(t.noScenes)}</p>`;
  }

  const filter = activeColorFilter();
  const visible = filter
    ? state.scenes.filter((s) => (s.color || '') === (filter === 'none' ? '' : filter))
    : state.scenes;

  const rows = visible
    .map((s) => {
      const script = String(s.script || '');
      const trimmed = script.trim();
      const durLabel = scriptDurLabel(script, s);
      const durHint = scriptDurHint(script, s);
      const selected = isSceneSelected(s.id);
      const action = selecting
        ? 'toggle-scene-select'
        : canManage
          ? 'edit-scene'
          : 'view-scene';
      const notes = String(s.description || '');
      const notesTrimmed = notes.trim();
      // Inserting or reordering within a filtered list would misplace scenes.
      const showInsert = canManage && !selecting && !filter;
      const textCell =
        canManage && !selecting
          ? `<textarea
            class="sb-script-input"
            data-script-id="${s.id}"
            rows="2"
            placeholder="${esc(t.scriptPlaceholder || 'Write script…')}"
            aria-label="${esc(t.script)}"
          ></textarea>`
          : trimmed
            ? `<p>${esc(script)}</p>`
            : `<p class="sb-script-empty">${esc(t.scriptEmpty || 'No script')}</p>`;
      const notesCell =
        canManage && !selecting
          ? `<textarea
            class="sb-script-notes-input"
            data-notes-id="${s.id}"
            rows="2"
            placeholder="${esc(t.notesPlaceholder || 'Notes…')}"
            aria-label="${esc(t.description || 'Description')}"
          ></textarea>`
          : notesTrimmed
            ? `<p>${esc(notes)}</p>`
            : `<p class="sb-script-empty">${esc(t.notesEmpty || 'No notes')}</p>`;
      return `
        <article class="sb-script-row role-${esc(s.role)}${selected ? ' is-selected' : ''}" data-script-row="${s.id}" data-id="${s.id}" data-color="${esc(s.color || '')}">
          ${
            selecting
              ? `<label class="sb-scene-check sb-script-check">
                  <input type="checkbox" data-action="toggle-scene-select" data-id="${s.id}" ${selected ? 'checked' : ''} />
                  <span class="sb-sr-only">${esc(t.selectScenes)}</span>
                </label>`
              : canManage && !filter
                ? `<div class="sb-script-handle" aria-label="Reorder">⠿</div>`
                : ''
          }
          <button type="button" class="sb-script-shot" data-action="${action}" data-id="${s.id}">
            <div class="sb-script-thumb ${aspectClass(aspect)}">
              ${
                s.image_url
                  ? `<img src="${esc(s.image_url)}" alt="" loading="lazy" decoding="async">`
                  : `<span class="sb-frame-placeholder" aria-hidden="true"></span>`
              }
            </div>
            <div class="sb-script-shot-meta">
              <span class="sb-script-role role-${esc(s.role)}">${esc(roleLabel(s.role))}</span>
              <strong class="sb-script-title">${esc(s.title || t.title)}</strong>
              <span class="sb-script-dur"${durHint ? ` title="${esc(durHint)}"` : ''}>${esc(durLabel)}</span>
            </div>
          </button>
          <div class="sb-script-main">
          <div class="sb-script-panes-wrap">
          <div class="sb-script-panes">
          <div class="sb-script-pane sb-script-text-wrap">
            <div class="sb-script-text">${textCell}</div>
          </div>
          <div class="sb-script-pane sb-script-notes" aria-label="${esc(t.description || 'Description')}">
            ${notesCell}
          </div>
          </div>
          <div class="sb-script-pane-tabs" role="group">
            <button type="button" class="sb-script-pane-tab is-active" data-action="script-pane" data-pane="0">${esc(t.script)}</button>
            <button type="button" class="sb-script-pane-tab" data-action="script-pane" data-pane="1">${esc(t.description || 'Description')}</button>
          </div>
          </div>
            ${
              selecting
                ? ''
                : `<div class="sb-script-tools"><button
              type="button"
              class="sb-icon-btn sb-script-copy"
              data-action="copy-scene-script"
              data-id="${s.id}"
              aria-label="${esc(t.copyScript || 'Copy script')}"
              title="${esc(t.copyScript || 'Copy script')}"
            >${copyIconSvg()}</button>${
              canManage
                ? colorMenuHtml({
                    action: 'set-scene-color',
                    id: s.id,
                    current: s.color || '',
                    triggerClass: 'sb-icon-btn sb-script-color',
                    triggerHtml: `<span class="sb-swatch" data-color="${esc(s.color || '')}" aria-hidden="true"></span>`,
                  })
                : ''
            }${canManage ? roleMenuHtml(s) : ''}</div>`
            }
          </div>
          ${showInsert ? insertBetweenButton(s.id, { className: 'sb-insert-after sb-insert-after-script' }) : ''}
        </article>`;
    })
    .join('');

  const addRow =
    canManage && !selecting && !filter
      ? `<article class="sb-script-row sb-script-add">
          <button type="button" class="sb-script-shot sb-script-add-btn" data-action="add-scene">
            <div class="sb-script-thumb ${aspectClass(aspect)}">
              <span class="sb-frame-placeholder sb-frame-add-icon" aria-hidden="true">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14"/>
                </svg>
              </span>
            </div>
            <div class="sb-script-shot-meta">
              <strong class="sb-script-title">${esc(t.addScene)}</strong>
            </div>
          </button>
          <div class="sb-script-main">
            <div class="sb-script-text-wrap">
              <div class="sb-script-text">
                <p class="sb-script-empty">${esc(t.scriptPlaceholder || 'Write script…')}</p>
              </div>
            </div>
            <div class="sb-script-notes">
              <p class="sb-script-empty">${esc(t.notesPlaceholder || 'Notes…')}</p>
            </div>
          </div>
        </article>`
      : '';

  if (!state.scenes.length && !addRow) {
    return `<p class="sb-empty">${esc(t.noScenes)}</p>`;
  }

  const sortableAttr = canManage && !selecting && !filter ? 'id="sb-script-sortable"' : '';
  return `${renderColorFilter(filter)}<div class="sb-script-view ${selecting ? 'is-selecting' : ''}" ${sortableAttr} role="list">${rows}${addRow}</div>`;
}

function autosizeScriptField(ta) {
  if (!ta) return;
  const host = ta.parentElement;
  const minH = Math.max(host?.clientHeight || 0, 48);
  ta.style.height = '0px';
  ta.style.height = `${Math.max(ta.scrollHeight, minH)}px`;
}

function syncScriptRowDuration(ta) {
  const row = ta.closest('[data-script-row]');
  const durEl = row?.querySelector('.sb-script-dur');
  if (!durEl) return;
  const id = Number(ta.dataset.scriptId);
  const scene = state.scenes.find((s) => Number(s.id) === id);
  const text = ta.value;
  durEl.textContent = scriptDurLabel(text, scene);
  const hint = scriptDurHint(text, scene);
  if (hint) {
    durEl.title = hint;
  } else {
    durEl.removeAttribute('title');
  }
}

function bindScriptField(ta, { idKey, field, onInput }) {
  const id = Number(ta.dataset[idKey]);
  const scene = state.scenes.find((s) => Number(s.id) === id);
  const initial = scene?.[field] ?? '';
  ta.value = initial;
  ta.dataset.savedValue = initial;
  autosizeScriptField(ta);

  ta.addEventListener('input', () => {
    autosizeScriptField(ta);
    onInput?.(ta);
  });

  ta.addEventListener('blur', async () => {
    const next = ta.value;
    const prev = ta.dataset.savedValue ?? '';
    if (next === prev) return;
    try {
      const payload = { [field]: next };
      let moved = [];
      const current = state.scenes.find((s) => Number(s.id) === id);
      if (field === 'script' && current) {
        if (!next.trim()) {
          payload.duration_auto = true;
        } else if (current.duration_auto !== false) {
          const duration = autoDurationFor(next);
          payload.duration_sec = duration;
          const plan = replanPlacedScene(current, current.role, duration);
          if (plan) {
            payload.start_sec = plan.start;
            moved = plan.moved;
          }
        }
      }
      const updated = await api.updateScene(id, payload);
      ta.dataset.savedValue = updated[field] ?? next;
      state.scenes = state.scenes.map((s) =>
        Number(s.id) === id ? { ...s, ...updated, color: s.color, [field]: updated[field] ?? next } : s
      );
      if (moved.length) await saveTimelineItems(moved);
      syncHeaderTotal();
      onInput?.(ta);
    } catch (err) {
      const failed = state.scenes.find((s) => Number(s.id) === id);
      if (failed) failed[field] = prev;
      ta.value = prev;
      autosizeScriptField(ta);
      onInput?.(ta);
      showToast(err.message || t.errorGeneric);
    }
  });
}

function initScriptInlineEditors() {
  root.querySelectorAll('.sb-script-input').forEach((ta) => {
    bindScriptField(ta, {
      idKey: 'scriptId',
      field: 'script',
      onInput: syncScriptRowDuration,
    });
  });

  root.querySelectorAll('.sb-script-notes-input').forEach((ta) => {
    bindScriptField(ta, {
      idKey: 'notesId',
      field: 'description',
    });
  });

  // After layout, remeasure so fields fill their stretched wrappers.
  requestAnimationFrame(() => {
    root.querySelectorAll('.sb-script-input, .sb-script-notes-input').forEach((ta) => {
      autosizeScriptField(ta);
    });
  });
}

function clampTimelineZoom(z) {
  const n = Number(z);
  if (!Number.isFinite(n)) return 1;
  return Math.min(TIMELINE_ZOOM_MAX, Math.max(TIMELINE_ZOOM_MIN, n));
}

function timelinePxPerSec() {
  const w = Math.max(window.innerWidth || 360, 320);
  return (w / TIMELINE_BASE_SEC) * clampTimelineZoom(state.timelineZoom);
}

/** Placed scenes of one lane (a_roll | b_roll), sorted by start. */
function layoutLane(role) {
  return state.scenes
    .filter((s) => s.role === role && isPlaced(s))
    .map((s) => ({
      ...s,
      start: Math.max(0, snapSec(s.start_sec)),
      dur: Math.max(MIN_CLIP_SEC, snapSec(Number(s.duration_sec) || NEW_SCENE_SEC)),
    }))
    .sort((a, b) => a.start - b.start || Number(a.id) - Number(b.id));
}

function layoutARoll() {
  return layoutLane('a_roll');
}

function sceneDur(scene) {
  return Math.max(MIN_CLIP_SEC, snapSec(Number(scene?.duration_sec) || NEW_SCENE_SEC));
}

/**
 * Where a clip of `dur` lands in a lane when dropped at `desiredStart`, and which
 * clips to the right have to move out of its way (insert-with-shift).
 * - Dropped inside a clip: snaps to the nearer edge of that clip.
 * - Clips that would overlap are pushed right; a gap absorbs the shift.
 * @returns {{ start: number, moved: { id: number, start_sec: number }[] }}
 */
function planLaneInsert(lane, desiredStart, dur, movingId = null) {
  const length = Math.max(MIN_CLIP_SEC, snapSec(dur));
  const others = layoutLane(lane)
    .filter((c) => Number(c.id) !== Number(movingId))
    .sort((a, b) => a.start - b.start);

  let start = Math.max(0, snapSec(desiredStart));
  const inside = others.find((c) => start > c.start + 1e-6 && start < c.start + c.dur - 1e-6);
  if (inside) {
    start = start - inside.start <= inside.dur / 2 ? inside.start : inside.start + inside.dur;
  }

  let cursor = start + length;
  const moved = [];
  for (const c of others) {
    if (c.start < start - 1e-6) continue;
    if (c.start >= cursor - 1e-6) break;
    const next = snapSec(cursor);
    moved.push({ id: Number(c.id), start_sec: next });
    cursor = next + c.dur;
  }
  return { start: snapSec(start), moved };
}

/**
 * Placed A/B scenes keep their position; a new role or length must not overlap neighbours.
 * Returns the new start and the clips to push back, or null when nothing needs replanning.
 */
function replanPlacedScene(original, role, duration) {
  if (!original || !isPlaced(original) || (role !== 'a_roll' && role !== 'b_roll')) return null;
  if (role === original.role && Math.abs(duration - sceneDur(original)) <= 1e-6) return null;
  return planLaneInsert(role, Number(original.start_sec) || 0, duration, original.id);
}

/** Save several scene placements in one request; replaces state.scenes. */
async function saveTimelineItems(items) {
  if (!items.length || !state.board?.id) return;
  state.scenes = await api.updateTimeline(state.board.id, items);
}

function insertBetweenButton(afterId, { className = 'sb-insert-after' } = {}) {
  const label = t.insertSceneBetween || t.insertSceneAfter || 'Insert scene here';
  const afterAttr = afterId == null || afterId === '' ? '' : ` data-id="${esc(String(afterId))}"`;
  return `<button type="button" class="${esc(className)}" data-action="insert-scene-after"${afterAttr} aria-label="${esc(label)}" title="${esc(label)}">
    <span class="sb-insert-line" aria-hidden="true"></span>
    <span class="sb-insert-plus" aria-hidden="true">+</span>
  </button>`;
}

function layoutBRoll() {
  return layoutLane('b_roll');
}

function layoutAudio(track = null) {
  return (state.audio || [])
    .filter((a) => (track == null ? true : Number(a.track || 1) === Number(track)))
    .map((a) => {
      const dur = Math.max(MIN_CLIP_SEC, snapSec(Number(a.duration_sec) || 1));
      const trim = Math.max(0, snapSec(Number(a.trim_start_sec) || 0));
      const source = Math.max(MIN_CLIP_SEC, snapSec(Number(a.source_duration_sec) || dur));
      return {
        ...a,
        track: Number(a.track) === 2 ? 2 : 1,
        start: Math.max(0, snapSec(a.start_sec)),
        dur,
        trim,
        source,
      };
    });
}

/** End of the last clip on any lane (0 when the timeline is empty). */
function programEndSec() {
  const ends = [...layoutARoll(), ...layoutBRoll(), ...layoutAudio()].map((c) => c.start + c.dur);
  return ends.length ? Math.max(...ends) : 0;
}

function timelineEndSec() {
  const ends = [programEndSec()];
  if (state.recording) {
    ends.push(Number(state.recordInsertSec || 0) + AUDIO_MAX_SEC);
  }
  return Math.max(24, ...ends);
}

function clampPlayhead(sec) {
  const end = Math.max(0, timelineEndSec());
  const n = Number(sec) || 0;
  if (n < 0) return 0;
  if (n > end) return end;
  return n;
}

/** Visible composition at time T: B-roll wins when present, else A-roll. */
function clipAtTime(sec) {
  const t = Number(sec) || 0;
  const b = layoutBRoll().find((c) => t >= c.start && t < c.start + c.dur);
  if (b) return b;
  return layoutARoll().find((c) => t >= c.start && t < c.start + c.dur) || null;
}

function formatPlayheadTime(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function laneLabelPx() {
  const timeline = document.querySelector('.sb-timeline');
  if (timeline) {
    const raw = getComputedStyle(timeline).getPropertyValue('--sb-lane-label').trim();
    if (raw.endsWith('rem')) {
      const rem = parseFloat(raw) || 3.25;
      const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      return rem * root;
    }
    const px = parseFloat(raw);
    if (!Number.isNaN(px) && px > 0) return px;
  }
  return LANE_LABEL_PX;
}

function playheadLeftPx(sec = state.playheadSec) {
  return laneLabelPx() + clampPlayhead(sec) * timelinePxPerSec();
}

function filmstripFrames(clip, pxPerSec) {
  const frames = [];
  for (let i = 0; i < Math.ceil(clip.dur - 1e-6); i += 1) {
    frames.push(`
      <span class="sb-frame-cell" style="width:${pxPerSec}px">
        ${
          clip.image_url
            ? `<img src="${esc(clip.image_url)}" alt="" draggable="false">`
            : `<span class="sb-frame-empty"></span>`
        }
      </span>`);
  }
  return frames.join('');
}

function hashSeed(value) {
  const str = String(value ?? '');
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededPeaks(seed, count) {
  let x = hashSeed(seed) || 1;
  const peaks = [];
  for (let i = 0; i < count; i += 1) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    const n = (x % 1000) / 1000;
    // Soft speech-like envelope: quieter edges, varied mid section.
    const env = 0.35 + 0.65 * Math.sin((Math.PI * (i + 0.5)) / count);
    peaks.push(Math.max(0.08, Math.min(1, (0.25 + n * 0.75) * env)));
  }
  return peaks;
}

function peaksToWavePath(peaks, width, height) {
  if (!peaks.length || width < 2) return '';
  const mid = height / 2;
  const maxAmp = mid * 0.92;
  let d = `M 0 ${mid}`;
  for (let i = 0; i < peaks.length; i += 1) {
    const x = (i / Math.max(1, peaks.length - 1)) * width;
    const y = mid - peaks[i] * maxAmp;
    d += ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  for (let i = peaks.length - 1; i >= 0; i -= 1) {
    const x = (i / Math.max(1, peaks.length - 1)) * width;
    const y = mid + peaks[i] * maxAmp;
    d += ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return `${d} Z`;
}

function renderWaveformSvg(peaks, width, height = 28, { live = false } = {}) {
  const w = Math.max(8, Math.round(width));
  const h = Math.max(16, height);
  const path = peaksToWavePath(peaks, w, h);
  return `
    <svg class="sb-audio-wave${live ? ' is-live' : ''}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="none" aria-hidden="true">
      <path d="${path}" fill="currentColor"></path>
    </svg>`;
}

function barCountForWidth(widthPx) {
  return Math.max(16, Math.min(160, Math.round(widthPx / 3)));
}

async function decodeAudioPeaks(url, bars) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('waveform fetch failed');
  const raw = await res.arrayBuffer();
  if (!waveformAudioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('no audio context');
    waveformAudioCtx = new AC();
  }
  if (waveformAudioCtx.state === 'suspended') {
    try {
      await waveformAudioCtx.resume();
    } catch {
      /* ignore */
    }
  }
  const audioBuf = await waveformAudioCtx.decodeAudioData(raw.slice(0));
  const channel = audioBuf.getChannelData(0);
  const block = Math.max(1, Math.floor(channel.length / bars));
  const peaks = [];
  for (let i = 0; i < bars; i += 1) {
    let max = 0;
    const start = i * block;
    const end = Math.min(channel.length, start + block);
    for (let j = start; j < end; j += 1) {
      const v = Math.abs(channel[j]);
      if (v > max) max = v;
    }
    peaks.push(max);
  }
  const peak = Math.max(...peaks, 0.0001);
  return peaks.map((p) => Math.max(0.05, p / peak));
}

function hydrateAudioWaveforms() {
  root.querySelectorAll('[data-wave-id]').forEach(async (host) => {
    const id = host.dataset.waveId;
    const url = host.dataset.waveUrl || '';
    const width = parseFloat(host.dataset.waveWidth) || 80;
    const bars = barCountForWidth(width);
    if (!id || !url) return;

    const cacheKey = `${id}:${bars}`;
    if (waveformCache.has(cacheKey)) {
      host.innerHTML = renderWaveformSvg(waveformCache.get(cacheKey), width);
      return;
    }
    try {
      const peaks = await decodeAudioPeaks(url, bars);
      waveformCache.set(cacheKey, peaks);
      if (host.isConnected) {
        host.innerHTML = renderWaveformSvg(peaks, width);
      }
    } catch {
      /* keep seeded placeholder */
    }
  });
}

function renderFilmstripClip(clip, { draggable = false, kind = 'scene' } = {}) {
  const px = timelinePxPerSec();
  const action = kind === 'audio'
    ? (canManage ? 'edit-audio' : 'view-audio')
    : canManage
      ? 'edit-scene'
      : 'view-scene';
  const dragAttr = draggable && canManage
    ? `data-drag="${kind}" data-id="${clip.id}"`
    : '';
  const title = clip.title;
  const widthPx = clip.dur * px;
  let body = filmstripFrames(clip, px);
  let audioAttrs = '';
  if (kind === 'audio') {
    // The wave covers the whole recording; the clip crops it (trim) and leaves the rest empty (silence).
    const sourceW = Math.max(4, clip.source * px);
    const bars = barCountForWidth(sourceW);
    const cacheKey = `${clip.id}:${bars}`;
    const peaks = waveformCache.get(cacheKey) || seededPeaks(clip.id, bars);
    body = `<span class="sb-audio-wave-host" data-wave-id="${esc(String(clip.id))}" data-wave-url="${esc(clip.url || '')}" data-wave-width="${sourceW}" style="width:${sourceW}px;margin-left:${-clip.trim * px}px">${renderWaveformSvg(peaks, sourceW)}</span>`;
    audioAttrs = `data-trim-start="${clip.trim}" data-source="${clip.source}"`;
  }
  const handles = canManage && (kind === 'audio' || kind === 'scene')
    ? `<span class="sb-clip-handle is-left" data-trim="start" aria-hidden="true"></span><span class="sb-clip-handle is-right" data-trim="end" aria-hidden="true"></span>`
    : '';
  // 1px gutter so abutting clips stay visually separated.
  const boxWidth = Math.max(4, widthPx - 1);
  return `
    <div class="sb-film-clip ${kind === 'audio' ? 'is-audio' : `role-${esc(clip.role || '')}`}${draggable ? ' is-draggable' : ''}"
         style="left:${clip.start * px}px;width:${boxWidth}px"
         title="${esc(title)} (${esc(fmtSec(clip.dur))}s)"
         data-action="${action}"
         data-id="${clip.id}"
         data-start="${clip.start}"
         data-dur="${clip.dur}"
         ${audioAttrs}
         ${dragAttr}>
      <div class="sb-film-strip">${body}</div>
      <span class="sb-film-label">${esc(title)}</span>
      ${handles}
    </div>`;
}

function laneInsertTile(kind, label) {
  if (!canManage || state.recording) return '';
  return `<div class="sb-lane-insert sb-lane-insert-${esc(kind)}" aria-hidden="true" title="${esc(label)}" data-insert-label="${esc(label)}">
      <span class="sb-lane-insert-plus" aria-hidden="true">+</span>
      <span class="sb-lane-insert-label">${esc(label)}</span>
    </div>`;
}

function laneAddButton(lane, track = 1) {
  if (!canManage || state.recording) return '';
  const label =
    lane === 'audio'
      ? t.recordAudio || 'Record'
      : t.addAtPlayhead || 'Add at playhead';
  return `<button type="button"
      class="sb-lane-add"
      data-action="lane-add"
      data-insert-lane="${esc(lane)}"
      data-audio-track="${track}"
      aria-label="${esc(label)}"
      title="${esc(label)}">+</button>`;
}

function renderUnplacedSidebar() {
  if (!canManage || !state.unplacedOpen) return '';
  const unplaced = state.scenes.filter((s) => !isPlaced(s));
  const target = state.laneTarget;
  const newLabel = target ? (t.newSceneHere || 'New scene here') : (t.newSceneUnplaced || 'New scene');
  const hint = target
    ? (t.placeAtTarget || 'Click a scene to place it at the marker.')
    : (t.placeAtPlayhead || 'Click a scene to place it at the playhead, or drag it onto the timeline.');

  const cards = unplaced
    .map((s) => {
      const thumb = s.image_url
        ? `<img src="${esc(s.image_url)}" alt="" draggable="false">`
        : `<span class="sb-frame-empty"></span>`;
      return `
        <li class="sb-unplaced-card role-${esc(s.role)}" data-unplaced-id="${s.id}" tabindex="0" role="button" aria-label="${esc(s.title)}">
          <div class="sb-unplaced-thumb">${thumb}</div>
          <div class="sb-unplaced-meta">
            <strong>${esc(s.title)}</strong>
            <span>${esc(roleLabel(s.role))} · ${esc(fmtSec(sceneDur(s)))}s</span>
          </div>
        </li>`;
    })
    .join('');

  return `
    <aside class="sb-unplaced" id="sb-unplaced" aria-label="${esc(t.unplacedScenes || 'Not placed')}">
      <div class="sb-unplaced-head">
        <strong>${esc(t.unplacedScenes || 'Not placed')}</strong>
        <button type="button" class="sb-icon-btn" data-action="toggle-unplaced" aria-label="${esc(t.close)}">✕</button>
      </div>
      <button type="button" class="sb-btn sb-btn-primary sb-unplaced-new" data-action="new-unplaced-scene">${esc(newLabel)}</button>
      ${
        unplaced.length
          ? `<p class="sb-unplaced-hint">${esc(hint)}</p><ul class="sb-unplaced-list">${cards}</ul>`
          : `<p class="sb-unplaced-empty">${esc(t.noUnplaced || 'Every scene is on the timeline.')}</p>`
      }
    </aside>`;
}

function renderTimeline() {
  const px = timelinePxPerSec();
  const end = Math.max(timelineEndSec(), 24);
  const width = Math.ceil(end * px);
  const aLayout = layoutARoll();
  const aClips = aLayout.map((c) => renderFilmstripClip(c, { draggable: true, kind: 'scene' })).join('');
  const aJunctions = canManage && !state.recording
    ? aLayout
        .slice(0, -1)
        .filter((c, i) => Math.abs(aLayout[i + 1].start - (c.start + c.dur)) < 1e-6)
        .map((c) => {
          const at = c.start + c.dur;
          const label = t.insertSceneBetween || 'Insert scene here';
          return `<button type="button"
            class="sb-clip-insert"
            style="left:${at * px}px"
            data-action="timeline-junction"
            data-sec="${at}"
            aria-label="${esc(label)}"
            title="${esc(label)}">+</button>`;
        })
        .join('')
    : '';
  const bClips = layoutBRoll().map((c) => renderFilmstripClip(c, { draggable: true, kind: 'scene' })).join('');
  const canInsert = canManage && !state.recording;
  const targetMark = (lane) =>
    state.laneTarget && state.laneTarget.lane === lane
      ? `<div class="sb-lane-target is-${esc(lane)}" style="left:${state.laneTarget.sec * px}px;width:${TARGET_MARK_SEC * px}px" aria-hidden="true"></div>`
      : '';

  const ticks = [];
  for (let s = 0; s <= end; s += 6) {
    ticks.push(`<span class="sb-tick is-major" style="left:${s * px}px" data-sec="${s}"><em>${s}s</em></span>`);
  }

  const liveRecSec = state.recording
    ? Math.min(
        AUDIO_MAX_SEC,
        Math.max(0.15, (Date.now() - state.recordStartedAt) / 1000)
      )
    : 0;

  const audioLanes = AUDIO_TRACKS.map((track) => {
    const clips = layoutAudio(track)
      .map((c) => renderFilmstripClip(c, { draggable: true, kind: 'audio' }))
      .join('');
    const livePeaks = state.recordLivePeaks?.length
      ? state.recordLivePeaks
      : seededPeaks('live', barCountForWidth(Math.max(px, liveRecSec * px)));
    const liveClip =
      state.recording && Number(state.recordInsertTrack) === Number(track)
        ? `<div class="sb-film-clip is-audio is-recording" id="sb-recording-clip"
             style="left:${state.recordInsertSec * px}px;width:${liveRecSec * px}px"
             data-start="${state.recordInsertSec}" data-dur="${liveRecSec}"
             title="${esc(t.voiceOver || 'Voice over')}">
            <div class="sb-film-strip"><span class="sb-audio-wave-host" id="sb-recording-wave">${renderWaveformSvg(livePeaks, Math.max(px, liveRecSec * px), 28, { live: true })}</span></div>
            <span class="sb-film-label">${esc(t.voiceOver || 'Voice over')} <em class="sb-rec-clip-time">0.0/${AUDIO_MAX_SEC}</em></span>
          </div>`
        : '';
    const label = track === 2 ? (t.laneAudio2 || '2') : (t.laneAudio || '1');
    return `
      <div class="sb-lane sb-lane-audio">
        <div class="sb-lane-label">
          <span>${esc(label)}</span>
          ${laneAddButton('audio', track)}
        </div>
        <div class="sb-lane-track is-audio${canInsert ? ' is-insertable' : ''}" style="width:${width}px" data-insert-lane="audio" data-audio-track="${track}">
          ${clips}
          ${liveClip}
          ${laneInsertTile('audio', t.voiceOver || 'Voice over')}
        </div>
      </div>`;
  }).join('');

  const headSec = clampPlayhead(state.playheadSec);
  const headLeft = playheadLeftPx(headSec);
  const playLabel = state.playing ? (t.pausePreview || 'Pause') : (t.playPreview || 'Play');
  const playhead = `
    <div class="sb-playhead" id="sb-playhead" style="left:${headLeft}px">
      <button type="button" class="sb-playhead-btn${state.playing ? ' is-playing' : ''}" data-action="toggle-playback" aria-label="${esc(playLabel)}" title="${esc(playLabel)}">
        ${playbackIconSvg(state.playing)}
      </button>
      <span class="sb-playhead-line" aria-hidden="true"></span>
    </div>`;

  const unplacedCount = state.scenes.filter((s) => !isPlaced(s)).length;
  const sidebarOpen = canManage && state.unplacedOpen;
  const toolbar = canManage
    ? `<div class="sb-timeline-toolbar">
        <button type="button" class="sb-btn sb-unplaced-toggle${sidebarOpen ? ' is-active' : ''}" data-action="toggle-unplaced" aria-expanded="${sidebarOpen ? 'true' : 'false'}">
          ${esc(t.unplacedScenes || 'Not placed')}${unplacedCount ? ` <span class="sb-count">${unplacedCount}</span>` : ''}
        </button>
      </div>`
    : '';

  return `
    <div class="sb-timeline-block${sidebarOpen ? ' has-sidebar' : ''}">
      <div class="sb-timeline-main">
      ${toolbar}
      <div class="sb-timeline-wrap" id="sb-timeline-wrap">
        <div class="sb-timeline" style="--sb-sec:${px}px;--sb-lane-label:${LANE_LABEL_PX}px;width:${width + LANE_LABEL_PX}px">
          <div class="sb-ruler-row">
            <button type="button" class="sb-ruler-start" data-scrub-start="1" title="${esc(t.playFromStart || 'Play from start')}" aria-label="${esc(t.playFromStart || 'Play from start')}"></button>
            <div class="sb-ruler is-scrub" style="width:${width}px" data-scrub="1" title="${esc(t.setPlayhead || 'Set playhead')}">${ticks.join('')}</div>
          </div>
          <div class="sb-lane sb-lane-broll">
            <div class="sb-lane-label">
              <span>${esc(t.laneB)}</span>
              ${laneAddButton('b_roll')}
            </div>
            <div class="sb-lane-track is-broll${canInsert ? ' is-insertable' : ''}" style="width:${width}px" data-insert-lane="b_roll">
              ${bClips || ''}
              ${targetMark('b_roll')}
              ${laneInsertTile('b_roll', t.bRoll || 'B-Roll')}
            </div>
          </div>
          <div class="sb-lane sb-lane-aroll">
            <div class="sb-lane-label">
              <span>${esc(t.laneA)}</span>
              ${laneAddButton('a_roll')}
            </div>
            <div class="sb-lane-track is-aroll${canInsert ? ' is-insertable' : ''}" style="width:${width}px" data-insert-lane="a_roll">
              ${aClips}
              ${aJunctions}
              ${targetMark('a_roll')}
              ${laneInsertTile('a_roll', t.aRoll || 'A-Roll')}
            </div>
          </div>
          ${audioLanes}
          ${playhead}
        </div>
      </div>
      ${renderPreviewStage(headSec)}
      </div>
      ${renderUnplacedSidebar()}
    </div>
  `;
}

function playbackIconSvg(playing) {
  if (playing) {
    return `<svg class="sb-playhead-icon" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="3.5" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="3.5" height="14" rx="1" fill="currentColor"/></svg>`;
  }
  return `<svg class="sb-playhead-icon is-play" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6.8v10.4c0 .7.8 1.1 1.4.7l7.2-5.2c.5-.4.5-1.1 0-1.5L10.4 6.1C9.8 5.7 9 6.1 9 6.8z" fill="currentColor"/></svg>`;
}

function playerEndSec() {
  const end = programEndSec();
  return end > 0 ? end : timelineEndSec();
}

function renderPreviewStage(sec = state.playheadSec) {
  const aspect = state.board?.aspect_ratio || '16:9';
  const clip = clipAtTime(sec);
  const title = clip?.title || (t.previewEmpty || 'No scene at playhead');
  const end = playerEndSec();
  const progress = Math.min(100, (clampPlayhead(sec) / end) * 100);
  const playLabel = state.playing ? (t.pausePreview || 'Pause') : (t.playPreview || 'Play');
  const img = clip?.image_url
    ? `<img src="${esc(clip.image_url)}" alt="" draggable="false">`
    : `<span class="sb-preview-empty">${esc(clip ? t.photo : (t.previewEmpty || '—'))}</span>`;

  return `
    <section class="sb-player" aria-label="${esc(t.preview || 'Preview')}">
      <div class="sb-player-stage ${aspectClass(aspect)}" id="sb-preview-stage" data-clip-id="${clip ? esc(String(clip.id)) : ''}">
        ${img}
        <button
          type="button"
          class="sb-player-overlay-play${state.playing ? ' is-playing' : ''}"
          data-action="toggle-playback"
          aria-label="${esc(playLabel)}"
          title="${esc(playLabel)}"
        >${playbackIconSvg(state.playing)}</button>
      </div>
      <div class="sb-player-chrome">
        <button
          type="button"
          class="sb-player-btn${state.playing ? ' is-playing' : ''}"
          data-action="toggle-playback"
          aria-label="${esc(playLabel)}"
          title="${esc(playLabel)}"
        >${playbackIconSvg(state.playing)}</button>
        <div
          class="sb-player-scrub"
          id="sb-player-scrub"
          data-player-scrub="1"
          role="slider"
          aria-valuemin="0"
          aria-valuemax="${end}"
          aria-valuenow="${Math.round(sec)}"
          aria-label="${esc(t.setPlayhead || 'Set playhead')}"
        >
          <div class="sb-player-scrub-track">
            <div class="sb-player-scrub-fill" id="sb-player-scrub-fill" style="width:${progress}%"></div>
          </div>
        </div>
        <span class="sb-player-time" id="sb-preview-time">${esc(formatPlayheadTime(sec))} / ${esc(formatPlayheadTime(end))}</span>
      </div>
      <div class="sb-player-caption">
        <span class="sb-player-title" id="sb-preview-title">${esc(title)}</span>
      </div>
    </section>
  `;
}

function makeDeleteCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function renderConfirmDeleteBoard() {
  const pending = state.pendingDeleteBoard;
  if (!pending) return '';

  const count = Number(pending.sceneCount) || 0;
  let scenesLine = '';
  if (count === 1) {
    scenesLine = t.confirmDeleteBoardOneScene;
  } else if (count > 1) {
    scenesLine = (t.confirmDeleteBoardScenes || '%d scenes will be removed.').replace('%d', String(count));
  }

  return `
    <div class="sb-overlay" role="dialog" aria-modal="true" aria-labelledby="sb-delete-board-title">
      <div class="sb-sheet sb-sheet-confirm" data-stop>
        <div class="sb-sheet-top">
          <button type="button" class="sb-sheet-close sb-icon-btn" data-action="cancel-delete-board" aria-label="${esc(t.close)}">✕</button>
        </div>
        <h2 id="sb-delete-board-title">${esc(t.confirmDeleteBoardTitle)}</h2>
        <div class="sb-sheet-confirm-body">
          <p class="sb-confirm-lead"><strong>${esc(pending.title)}</strong></p>
          <p class="sb-confirm-body">${esc(t.confirmDeleteBoardBody)}</p>
          ${scenesLine ? `<p class="sb-confirm-warn">${esc(scenesLine)}</p>` : ''}
          <div class="sb-field">
            <label for="sb-delete-code-input">${esc(t.confirmDeleteCodeLabel)}</label>
            <div class="sb-delete-code-row">
              <span class="sb-delete-code" aria-hidden="true">${esc(pending.code)}</span>
              <input
                id="sb-delete-code-input"
                name="delete_code"
                type="text"
                inputmode="numeric"
                pattern="[0-9]*"
                maxlength="4"
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                placeholder="••••"
              >
            </div>
            <p class="sb-confirm-error" id="sb-delete-code-error" hidden>${esc(t.confirmDeleteCodeMismatch)}</p>
          </div>
          <div class="sb-sheet-actions">
            <button type="button" class="sb-btn" data-action="cancel-delete-board">${esc(t.cancel)}</button>
            <button type="button" class="sb-btn sb-btn-danger" id="sb-confirm-delete-board" data-action="confirm-delete-board" disabled>${esc(t.deleteForever)}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderNewBoardSheet() {
  const draft = state.boardDraft;
  const aspect = draft.aspect_ratio || '16:9';
  return `
    <div class="sb-overlay" role="dialog" aria-modal="true">
      <div class="sb-sheet" data-stop>
        <div class="sb-sheet-top">
          <button type="button" class="sb-sheet-close sb-icon-btn" data-action="close-sheet" aria-label="${esc(t.close)}">✕</button>
        </div>
        <h2>${esc(t.newBoard)}</h2>
        <form id="sb-new-board-form">
          <div class="sb-field sb-field-text">
            <label for="sb-board-title">${esc(t.boardTitle)}</label>
            <input id="sb-board-title" name="title" required maxlength="200" autocomplete="off" placeholder="My video" value="${esc(draft.title || '')}">
          </div>
          <div class="sb-field">
            <label>${esc(t.aspectRatio)}</label>
            <div class="sb-segment sb-segment-2" id="sb-aspect-seg">
              <button type="button" data-aspect="16:9" class="${aspect === '16:9' ? 'is-active' : ''}">16:9</button>
              <button type="button" data-aspect="9:16" class="${aspect === '9:16' ? 'is-active' : ''}">9:16</button>
            </div>
            <input type="hidden" name="aspect_ratio" id="sb-aspect-input" value="${esc(aspect)}">
          </div>
          <div class="sb-sheet-actions">
            <button type="submit" class="sb-btn sb-btn-primary">${esc(t.create)}</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderEditBoardSheet() {
  const draft = state.boardDraft;
  return `
    <div class="sb-overlay" role="dialog" aria-modal="true">
      <div class="sb-sheet" data-stop>
        <div class="sb-sheet-top">
          <button type="button" class="sb-sheet-close sb-icon-btn" data-action="close-sheet" aria-label="${esc(t.close)}">✕</button>
        </div>
        <h2>${esc(t.renameBoard || 'Rename')}</h2>
        <form id="sb-edit-board-form">
          <div class="sb-field sb-field-text">
            <label for="sb-edit-board-title">${esc(t.boardTitle)}</label>
            <input id="sb-edit-board-title" name="title" required maxlength="200" autocomplete="off" value="${esc(draft.title || '')}">
          </div>
          <div class="sb-sheet-actions">
            <button type="submit" class="sb-btn sb-btn-primary">${esc(t.save)}</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderBoardCoverSheet() {
  const board = state.board || {};
  const previewUrl = state.pendingCover?.previewUrl || board.cover_url || null;
  const aspect = board.aspect_ratio || '16:9';
  return `
    <div class="sb-overlay" role="dialog" aria-modal="true">
      <div class="sb-sheet" data-stop>
        <div class="sb-sheet-top">
          <button type="button" class="sb-sheet-close sb-icon-btn" data-action="close-sheet" aria-label="${esc(t.close)}">✕</button>
        </div>
        <div class="sb-sheet-confirm-body sb-sheet-cover">
        <h2>${esc(t.boardCover || 'Cover image')}</h2>
        <p class="sb-muted">${esc(t.boardCoverHint || '')}</p>
        <div class="sb-field sb-field-photo">
          <div class="sb-photo-area">
            <div class="sb-photo-preview ${aspectClass(aspect)}${previewUrl ? ' has-image' : ''}">
              ${previewUrl ? `<img src="${esc(previewUrl)}" alt="">` : '<span class="sb-photo-empty" aria-hidden="true"></span>'}
              <div class="sb-photo-actions">
                <label class="sb-icon-btn sb-photo-action" aria-label="${esc(previewUrl ? t.changePhoto : t.addPhoto)}" title="${esc(previewUrl ? t.changePhoto : t.addPhoto)}">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <rect x="3" y="5" width="18" height="14" rx="2"/>
                    <circle cx="8.5" cy="10" r="1.5"/>
                    <path d="M21 16l-5.5-5.5L7 19"/>
                  </svg>
                  <input type="file" id="sb-cover-input" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" hidden>
                </label>
                <label class="sb-icon-btn sb-photo-action sb-photo-action-camera" aria-label="${esc(t.takePhoto)}" title="${esc(t.takePhoto)}">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/>
                    <circle cx="12" cy="13.5" r="3.25"/>
                  </svg>
                  <input type="file" id="sb-cover-camera" accept="image/*" capture="environment" hidden>
                </label>
                <button type="button" class="sb-icon-btn sb-photo-action" data-action="pick-cover-media" aria-label="${esc(t.chooseFromLibrary)}" title="${esc(t.chooseFromLibrary)}">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M4 20h16V8H4z"/>
                    <path d="M8 8V5h8v3"/>
                  </svg>
                </button>
                ${
                  previewUrl
                    ? `<button type="button" class="sb-icon-btn sb-photo-action" data-action="remove-board-cover" aria-label="${esc(t.removeCover)}" title="${esc(t.removeCover)}">✕</button>`
                    : ''
                }
              </div>
            </div>
          </div>
        </div>
        </div>
      </div>
    </div>
  `;
}

function applyBoardCoverToState(board) {
  if (!board) return;
  state.board = {
    ...state.board,
    ...board,
    cover_image_id: board.cover_image_id ?? null,
    cover_url: board.cover_url || null,
  };
  state.boards = state.boards.map((b) =>
    b.id === state.board.id
      ? { ...b, cover_image_id: state.board.cover_image_id, cover_url: state.board.cover_url }
      : b
  );
}

function cleanupPendingCover() {
  if (state.pendingCover?.previewUrl) {
    URL.revokeObjectURL(state.pendingCover.previewUrl);
  }
  state.pendingCover = null;
}

async function persistBoardCoverFile(file) {
  if (!state.board?.id || !file) return;
  if (!isAllowedImageFile(file)) {
    showToast(t.imagesOnly || t.errorGeneric);
    return;
  }
  try {
    showToast(t.compressing);
    const result = await compressImage(file);
    cleanupPendingCover();
    state.pendingCover = {
      blob: result.blob,
      filename: result.filename,
      previewUrl: URL.createObjectURL(result.blob),
    };
    render();
    showToast(t.uploading);
    const updated = await api.uploadBoardCover(
      state.board.id,
      state.pendingCover.blob,
      state.pendingCover.filename
    );
    cleanupPendingCover();
    applyBoardCoverToState(updated);
    render();
    showToast(t.coverSaved || 'Cover updated');
  } catch (err) {
    cleanupPendingCover();
    showToast(err.message || t.errorGeneric);
    render();
  }
}

async function persistBoardCoverAttachment(attachmentId, previewUrl) {
  if (!state.board?.id || !attachmentId) return;
  try {
    showToast(t.saving || '…');
    const updated = await api.updateBoard(state.board.id, { cover_image_id: attachmentId });
    applyBoardCoverToState({
      ...updated,
      cover_url: updated.cover_url || previewUrl || null,
    });
    render();
    showToast(t.coverSaved || 'Cover updated');
  } catch (err) {
    showToast(err.message || t.errorGeneric);
  }
}

function openBoardCoverLibrary() {
  if (!window.wp?.media) {
    showToast(t.mediaLibraryUnavailable || t.errorGeneric);
    return;
  }

  if (!state.coverMediaFrame) {
    state.coverMediaFrame = window.wp.media({
      title: t.boardCover || t.chooseFromLibrary,
      button: { text: t.useSelectedPhoto || t.save },
      library: { type: 'image' },
      multiple: false,
    });

    state.coverMediaFrame.on('uploader:ready', () => {
      const uploader = state.coverMediaFrame?.uploader?.uploader;
      if (!uploader?.setOption) return;
      uploader.setOption('filters', {
        mime_types: [{ title: 'Images', extensions: 'jpg,jpeg,png,webp' }],
      });
      uploader.setOption('multi_selection', false);
    });

    state.coverMediaFrame.on('select', async () => {
      const attachment = state.coverMediaFrame.state().get('selection').first()?.toJSON();
      if (!attachment?.id) return;
      const mime = String(attachment.mime || attachment.type || '').toLowerCase();
      if (mime.startsWith('video/') || (mime && !mime.startsWith('image/'))) {
        showToast(t.imagesOnly || t.errorGeneric);
        return;
      }
      const url =
        attachment.sizes?.medium?.url ||
        attachment.sizes?.large?.url ||
        attachment.sizes?.full?.url ||
        attachment.url ||
        null;
      await persistBoardCoverAttachment(Number(attachment.id), url);
    });
  }

  state.coverMediaFrame.open();
}

function currentSceneIndex() {
  if (!state.editingScene?.id) return -1;
  return state.scenes.findIndex((s) => s.id === state.editingScene.id);
}

function renderSceneSheet() {
  const scene = state.editingScene || {
    id: null,
    title_raw: '',
    description: '',
    script: '',
    role: 'a_roll',
    duration_sec: 3,
    image_url: null,
  };
  const aspect = state.board?.aspect_ratio || '16:9';
  const previewUrl = state.pendingPhoto?.previewUrl || (!state.removePhoto && scene.image_url) || null;
  const isNew = !scene.id;
  const index = currentSceneIndex();
  const total = state.scenes.length;
  const hasNav = !isNew && total > 1 && index >= 0;
  const posLabel = (t.scenePosition || '%1$d / %2$d')
    .replace('%1$d', String(index + 1))
    .replace('%2$d', String(total));
  const navHtml = hasNav
    ? `<div class="sb-scene-nav" aria-label="${esc(t.swipeScenes)}">
        <button type="button" class="sb-icon-btn" data-action="prev-scene" aria-label="${esc(t.previousScene)}" ${index <= 0 ? 'disabled' : ''}>‹</button>
        <span class="sb-scene-pos">${esc(posLabel)}</span>
        <button type="button" class="sb-icon-btn" data-action="next-scene" aria-label="${esc(t.nextScene)}" ${index >= total - 1 ? 'disabled' : ''}>›</button>
      </div>`
    : '<span></span>';

  if (readOnly) {
    return `
      <div class="sb-overlay" role="dialog" aria-modal="true">
        <div class="sb-sheet sb-sheet-scene" data-stop>
          <div class="sb-sheet-top">
            ${navHtml}
            <button type="button" class="sb-sheet-close sb-icon-btn" data-action="close-sheet" aria-label="${esc(t.close)}">✕</button>
          </div>
          <div class="sb-sheet-confirm-body">
            <div class="sb-sheet-heading">
              <h2 class="sb-scene-title-input" style="font-size:var(--wp--preset--font-size--x-large,1.75rem);font-weight:600;margin:0;">${esc(scene.title || scene.title_raw || '')}</h2>
            </div>
            <div class="sb-field sb-field-photo">
              <div class="sb-photo-area">
                <div class="sb-photo-preview ${aspectClass(aspect)}${previewUrl ? ' has-image' : ''}">
                  ${previewUrl ? `<img src="${esc(previewUrl)}" alt="">` : '<span class="sb-photo-empty" aria-hidden="true"></span>'}
                </div>
              </div>
            </div>
            <p class="sb-view-meta">${esc(roleLabel(scene.role))} · ${esc(fmtSec(scene.duration_sec || 3))}s</p>
            ${
              scene.script
                ? `<div class="sb-field"><label>${esc(t.script)}</label><p class="sb-view-text">${esc(scene.script)}</p></div>`
                : ''
            }
            ${
              scene.description
                ? `<div class="sb-field"><label>${esc(t.description)}</label><p class="sb-view-text">${esc(scene.description)}</p></div>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="sb-overlay" role="dialog" aria-modal="true">
      <div class="sb-sheet sb-sheet-scene" data-stop>
        <div class="sb-sheet-top">
          ${navHtml}
          <button type="button" class="sb-sheet-close sb-icon-btn" data-action="close-sheet" aria-label="${esc(t.close)}">✕</button>
        </div>
        <form id="sb-scene-form">
          <div class="sb-sheet-heading">
            <label class="sb-sr-only" for="sb-scene-title">${esc(t.title)}</label>
            <input
              id="sb-scene-title"
              class="sb-scene-title-input"
              name="title"
              maxlength="200"
              value="${esc(scene.title_raw || '')}"
              placeholder="${esc(isNew ? t.addScene : scene.title)}"
              autocomplete="off"
            >
          </div>

          <div class="sb-field sb-field-photo">
            <span class="sb-sr-only">${esc(t.photo)}</span>
            <div class="sb-photo-area">
              <div class="sb-photo-preview ${aspectClass(aspect)}${previewUrl ? ' has-image' : ''}">
                ${previewUrl ? `<img src="${esc(previewUrl)}" alt="">` : '<span class="sb-photo-empty" aria-hidden="true"></span>'}
                <div class="sb-photo-actions">
                  <label class="sb-icon-btn sb-photo-action" aria-label="${esc(previewUrl ? t.changePhoto : t.addPhoto)}" title="${esc(previewUrl ? t.changePhoto : t.addPhoto)}">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <rect x="3" y="5" width="18" height="14" rx="2"/>
                      <circle cx="8.5" cy="10" r="1.5"/>
                      <path d="M21 16l-5.5-5.5L7 19"/>
                    </svg>
                    <input type="file" id="sb-photo-input" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" hidden>
                  </label>
                  <label class="sb-icon-btn sb-photo-action sb-photo-action-camera" aria-label="${esc(t.takePhoto)}" title="${esc(t.takePhoto)}">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/>
                      <circle cx="12" cy="13.5" r="3.25"/>
                    </svg>
                    <input type="file" id="sb-photo-camera" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" capture="environment" hidden>
                  </label>
                  <button type="button" class="sb-icon-btn sb-photo-action" data-action="pick-media" aria-label="${esc(t.chooseFromLibrary)}" title="${esc(t.chooseFromLibrary)}">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <rect x="3" y="4" width="7" height="7" rx="1"/>
                      <rect x="14" y="4" width="7" height="7" rx="1"/>
                      <rect x="3" y="13" width="7" height="7" rx="1"/>
                      <rect x="14" y="13" width="7" height="7" rx="1"/>
                    </svg>
                  </button>
                  ${
                    previewUrl
                      ? `<button type="button" class="sb-icon-btn sb-photo-action" data-action="remove-photo" aria-label="${esc(t.removePhoto)}" title="${esc(t.removePhoto)}">
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <path d="M4 7h16"/>
                            <path d="M9 7V5h6v2"/>
                            <path d="M7 7l1 12h8l1-12"/>
                          </svg>
                        </button>`
                      : ''
                  }
                </div>
              </div>
            </div>
          </div>

          <div class="sb-field-row">
            <div class="sb-field">
              <label>${esc(t.role)}</label>
              <div class="sb-segment" id="sb-role-seg">
                <button type="button" data-role="a_roll" class="${scene.role === 'a_roll' ? 'is-active' : ''}">${esc(t.aRoll)}</button>
                <button type="button" data-role="b_roll" class="${scene.role === 'b_roll' ? 'is-active' : ''}">${esc(t.bRoll)}</button>
                <button type="button" data-role="voiceover" class="${scene.role === 'voiceover' ? 'is-active' : ''}">${esc(t.voiceover)}</button>
              </div>
              <input type="hidden" name="role" id="sb-role-input" value="${esc(scene.role)}">
            </div>
            <div class="sb-field sb-field-duration sb-field-text">
              <label for="sb-scene-duration">${esc(t.duration)}</label>
              <input id="sb-scene-duration" name="duration_sec" type="number" min="${MIN_CLIP_SEC}" max="${MAX_CLIP_SEC}" step="${TIMELINE_STEP}" value="${esc(scene.duration_sec || 3)}">
              <input type="hidden" name="duration_auto" id="sb-duration-auto" value="${scene.duration_auto === false ? '0' : '1'}">
              <button type="button" class="sb-duration-reset" id="sb-duration-reset" hidden></button>
            </div>
          </div>

          <div class="sb-field sb-field-text">
            <label for="sb-scene-script">${esc(t.script)}</label>
            <textarea id="sb-scene-script" name="script" rows="3">${esc(scene.script || '')}</textarea>
          </div>

          <div class="sb-field sb-field-text">
            <label for="sb-scene-desc">${esc(t.description)}</label>
            <textarea id="sb-scene-desc" name="description" rows="3">${esc(scene.description || '')}</textarea>
          </div>

          <div class="sb-sheet-actions">
            ${
              !isNew
                ? `<button type="button" class="sb-btn sb-btn-danger" data-action="delete-scene" data-id="${scene.id}">${esc(t.delete)}</button>`
                : ''
            }
            ${
              !isNew && isPlaced(scene)
                ? `<button type="button" class="sb-btn" data-action="unplace-scene" data-id="${scene.id}">${esc(t.removeFromTimeline || 'Remove from timeline')}</button>`
                : ''
            }
            <button type="submit" class="sb-btn sb-btn-primary">${esc(t.save)}</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderAudioSheet() {
  const clip = state.editingAudio;
  if (!clip) return '';

  const trackLabel =
    Number(clip.track) === 2 ? (t.laneAudio2 || '2') : (t.laneAudio || '1');
  const meta = `${t.voiceOver || 'Voice over'} · ${trackLabel} · ${fmtSec(clip.duration_sec || 1)}s`;

  if (readOnly) {
    return `
      <div class="sb-overlay" role="dialog" aria-modal="true">
        <div class="sb-sheet sb-sheet-scene sb-sheet-audio" data-stop>
          <div class="sb-sheet-top">
            <span></span>
            <button type="button" class="sb-sheet-close sb-icon-btn" data-action="close-sheet" aria-label="${esc(t.close)}">✕</button>
          </div>
          <div class="sb-sheet-confirm-body">
            <div class="sb-sheet-heading">
              <h2 class="sb-scene-title-input" style="font-size:var(--wp--preset--font-size--x-large,1.75rem);font-weight:600;margin:0;">${esc(clip.title || '')}</h2>
            </div>
            <p class="sb-view-meta">${esc(meta)}</p>
            ${
              clip.url
                ? `<div class="sb-field"><audio class="sb-audio-player" controls src="${esc(clip.url)}" preload="metadata"></audio></div>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="sb-overlay" role="dialog" aria-modal="true">
      <div class="sb-sheet sb-sheet-scene sb-sheet-audio" data-stop>
        <div class="sb-sheet-top">
          <span></span>
          <button type="button" class="sb-sheet-close sb-icon-btn" data-action="close-sheet" aria-label="${esc(t.close)}">✕</button>
        </div>
        <form id="sb-audio-form">
          <div class="sb-sheet-heading">
            <label class="sb-sr-only" for="sb-audio-title">${esc(t.title)}</label>
            <input
              id="sb-audio-title"
              class="sb-scene-title-input"
              name="title"
              maxlength="200"
              value="${esc(clip.title || '')}"
              placeholder="${esc(t.voiceOver || 'Voice over')}"
              autocomplete="off"
            >
          </div>
          <p class="sb-view-meta">${esc(meta)}</p>
          ${
            clip.url
              ? `<div class="sb-field"><audio class="sb-audio-player" controls src="${esc(clip.url)}" preload="metadata"></audio></div>`
              : ''
          }
          <div class="sb-field">
            <label>${esc(t.laneAudio || 'Track')}</label>
            <div class="sb-segment" id="sb-audio-track-seg">
              <button type="button" data-audio-track-opt="1" class="${Number(clip.track) !== 2 ? 'is-active' : ''}">${esc(t.laneAudio || '1')}</button>
              <button type="button" data-audio-track-opt="2" class="${Number(clip.track) === 2 ? 'is-active' : ''}">${esc(t.laneAudio2 || '2')}</button>
            </div>
            <input type="hidden" name="track" id="sb-audio-track-input" value="${Number(clip.track) === 2 ? 2 : 1}">
          </div>
          <div class="sb-sheet-actions">
            <button type="button" class="sb-btn sb-btn-danger" data-action="delete-audio" data-id="${clip.id}">${esc(t.delete)}</button>
            <button type="submit" class="sb-btn sb-btn-primary">${esc(t.save)}</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

/* ---------- Draft / dirty / history ---------- */

function emptySceneDraft() {
  return {
    id: null,
    title: 'New scene',
    title_raw: '',
    description: '',
    script: '',
    role: 'a_roll',
    duration_sec: 3,
    duration_auto: true,
    image_url: null,
    image_id: null,
  };
}

function sceneSnapshot(scene) {
  return JSON.stringify({
    title_raw: scene?.title_raw || '',
    description: scene?.description || '',
    script: scene?.script || '',
    role: scene?.role || 'a_roll',
    duration_sec: Number(scene?.duration_sec) || 3,
    duration_auto: scene?.duration_auto !== false,
    removePhoto: !!state.removePhoto,
    hasPendingPhoto: !!state.pendingPhoto,
  });
}

function audioSnapshot(clip) {
  return JSON.stringify({
    title: (clip?.title || '').trim(),
    track: Number(clip?.track) === 2 ? 2 : 1,
  });
}

function boardSnapshot(draft) {
  return JSON.stringify({
    title: (draft?.title || '').trim(),
    aspect_ratio: draft?.aspect_ratio || '16:9',
  });
}

function syncFormsIntoState() {
  const boardForm = root.querySelector('#sb-new-board-form');
  if (boardForm) {
    state.boardDraft = {
      title: boardForm.title.value,
      aspect_ratio: boardForm.aspect_ratio.value || '16:9',
    };
  }

  const editBoardForm = root.querySelector('#sb-edit-board-form');
  if (editBoardForm) {
    state.boardDraft = {
      ...state.boardDraft,
      title: editBoardForm.title.value,
      aspect_ratio: state.board?.aspect_ratio || state.boardDraft.aspect_ratio || '16:9',
    };
  }

  const sceneForm = root.querySelector('#sb-scene-form');
  if (sceneForm && state.editingScene) {
    state.editingScene = {
      ...state.editingScene,
      title_raw: sceneForm.title.value,
      description: sceneForm.description.value,
      script: sceneForm.script.value,
      role: sceneForm.role.value,
      duration_sec: Number(sceneForm.duration_sec.value) || 3,
      duration_auto: sceneForm.duration_auto.value === '1',
    };
  }

  const audioForm = root.querySelector('#sb-audio-form');
  if (audioForm && state.editingAudio) {
    state.editingAudio = {
      ...state.editingAudio,
      title: audioForm.title.value,
      track: Number(audioForm.track?.value) === 2 ? 2 : 1,
    };
  }
}

function isSheetDirty() {
  if (readOnly) return false;
  syncFormsIntoState();
  if (state.sheet === 'newBoard' || state.sheet === 'editBoard') {
    return boardSnapshot(state.boardDraft) !== state.boardBaseline;
  }
  if (state.sheet === 'editScene') {
    return sceneSnapshot(state.editingScene) !== state.sceneBaseline;
  }
  if (state.sheet === 'editAudio') {
    return audioSnapshot(state.editingAudio) !== state.audioBaseline;
  }
  return false;
}

function pushSheetHistory() {
  if (state.sheetHistoryPushed) return;
  history.pushState({ storyboardsSheet: true }, '');
  state.sheetHistoryPushed = true;
}

function clearSheetHistoryFlag() {
  state.sheetHistoryPushed = false;
}

function openSheet(type) {
  state.sheet = type;
  pushSheetHistory();
  render();
}

async function askDeleteBoard(id) {
  let title = '';
  let sceneCount = 0;

  if (state.board?.id === id) {
    title = state.board.title;
    sceneCount = state.scenes.length;
  } else {
    const listed = state.boards.find((b) => b.id === id);
    title = listed?.title || '';
    try {
      const data = await api.getBoard(id);
      title = data.title || title;
      sceneCount = Array.isArray(data.scenes) ? data.scenes.length : 0;
    } catch {
      // Keep listed title; count may stay 0.
    }
  }

  state.pendingDeleteBoard = {
    id,
    title,
    sceneCount,
    code: makeDeleteCode(),
  };
  // Confirm dialog is not a draft sheet — no history push / discard flow.
  state.sheet = 'confirmDeleteBoard';
  render();

  // Avoid the opening tap from landing on the newly rendered confirm control.
  window.setTimeout(() => {
    const input = document.getElementById('sb-delete-code-input');
    if (input) input.focus();
  }, 50);
}

function syncDeleteConfirmButton() {
  const pending = state.pendingDeleteBoard;
  const input = document.getElementById('sb-delete-code-input');
  const btn = document.getElementById('sb-confirm-delete-board');
  const err = document.getElementById('sb-delete-code-error');
  if (!pending || !input || !btn) return;

  const typed = (input.value || '').replace(/\D/g, '').slice(0, 4);
  if (input.value !== typed) {
    input.value = typed;
  }

  const matches = typed.length === 4 && typed === pending.code;
  btn.disabled = !matches;
  if (err) {
    err.hidden = typed.length < 4 || matches;
  }
}

function discardSheetState() {
  cleanupPendingPhoto();
  cleanupPendingCover();
  state.sheet = null;
  state.pendingDeleteBoard = null;
  state.editingScene = null;
  state.sceneBaseline = null;
  state.editingAudio = null;
  state.audioBaseline = null;
  state.boardDraft = { title: '', aspect_ratio: '16:9' };
  state.boardBaseline = null;
  state.removePhoto = false;
}

function closeSheet({ force = false, fromPopstate = false } = {}) {
  if (!force && isSheetDirty()) {
    if (!confirm(t.confirmDiscard)) {
      if (fromPopstate) {
        pushSheetHistory();
      }
      return false;
    }
  }

  discardSheetState();
  clearSheetHistoryFlag();
  if (!fromPopstate && history.state?.storyboardsSheet) {
    history.back();
  }
  render();
  return true;
}

function onPopState() {
  if (state.sheet) {
    // Android/iOS back while editing — confirm instead of silently losing data.
    closeSheet({ fromPopstate: true });
    return;
  }
  clearSheetHistoryFlag();
  syncViewFromLocation();
}

/* ---------- Events ---------- */

function isDesktopViewport() {
  return window.matchMedia('(min-width: 641px)').matches;
}

function bindOverlayDismiss() {
  const overlay = root.querySelector('.sb-overlay');
  if (!overlay) return;

  overlay.addEventListener('click', (e) => {
    if (e.target !== overlay) return;
    if (!isDesktopViewport()) return;

    if (state.pendingDeleteBoard) {
      state.pendingDeleteBoard = null;
      state.sheet = null;
      render();
      return;
    }

    closeSheet();
  });
}

function bindBoardMenuDismiss() {
  if (!state.boardMenuOpen) return;
  const menu = root.querySelector('.sb-menu:not(.sb-account):not(.sb-copy-menu)');
  if (!menu) return;

  const onPointerDown = (e) => {
    if (menu.contains(e.target)) return;
    document.removeEventListener('pointerdown', onPointerDown, true);
    if (!state.boardMenuOpen) return;
    state.boardMenuOpen = false;
    render();
  };

  // Defer so the opening click does not immediately close the menu.
  setTimeout(() => {
    document.addEventListener('pointerdown', onPointerDown, true);
  }, 0);
}

function bindAccountMenuDismiss() {
  if (!state.accountMenuOpen) return;
  const menu = root.querySelector('.sb-account.sb-menu');
  if (!menu) return;

  const onPointerDown = (e) => {
    if (menu.contains(e.target)) return;
    document.removeEventListener('pointerdown', onPointerDown, true);
    if (!state.accountMenuOpen) return;
    state.accountMenuOpen = false;
    render();
  };

  setTimeout(() => {
    document.addEventListener('pointerdown', onPointerDown, true);
  }, 0);
}

/** Duration field follows the script until it is edited by hand. */
function bindSceneDuration(form) {
  const scriptField = form.querySelector('#sb-scene-script');
  const durationField = form.querySelector('#sb-scene-duration');
  const autoField = form.querySelector('#sb-duration-auto');
  const reset = form.querySelector('#sb-duration-reset');
  if (!scriptField || !durationField || !autoField || !reset) return;

  const refresh = () => {
    const auto = autoDurationFor(scriptField.value);
    reset.hidden = auto == null || autoField.value === '1';
    if (auto != null) {
      reset.textContent = (t.durationAutoReset || 'Auto (ca. %ds)').replace('%d', fmtSec(auto));
    }
  };

  scriptField.addEventListener('input', () => {
    const auto = autoDurationFor(scriptField.value);
    if (auto != null && autoField.value === '1') durationField.value = String(auto);
    refresh();
  });
  durationField.addEventListener('input', () => {
    if (scriptField.value.trim()) autoField.value = '0';
    refresh();
  });
  reset.addEventListener('click', () => {
    autoField.value = '1';
    durationField.value = String(autoDurationFor(scriptField.value));
    refresh();
    syncFormsIntoState();
  });
  refresh();
}

function setCopyMenuOpen(open) {
  const menu = root.querySelector('.sb-copy-menu');
  if (!menu) return;
  menu.classList.toggle('is-open', open);
  menu.querySelector('.sb-script-copy-all')?.setAttribute('aria-expanded', open ? 'true' : 'false');
  document.removeEventListener('pointerdown', onCopyMenuOutside, true);
  if (open) document.addEventListener('pointerdown', onCopyMenuOutside, true);
}

function onCopyMenuOutside(e) {
  if (root.querySelector('.sb-copy-menu')?.contains(e.target)) return;
  document.removeEventListener('pointerdown', onCopyMenuOutside, true);
  setCopyMenuOpen(false);
}

function bindEvents() {
  root.querySelectorAll('[data-action]').forEach((el) => {
    el.addEventListener('click', onActionClick);
  });

  root.querySelectorAll('[data-view-select]').forEach((sel) => {
    sel.addEventListener('change', () => {
      stopPlayback({ keepHead: true });
      state.mode = sel.value;
      render();
    });
  });

  bindOverlayDismiss();

  const newBoardForm = root.querySelector('#sb-new-board-form');
  if (newBoardForm) {
    newBoardForm.addEventListener('submit', onCreateBoard);
    newBoardForm.addEventListener('input', syncFormsIntoState);
    root.querySelectorAll('#sb-aspect-seg [data-aspect]').forEach((btn) => {
      btn.addEventListener('click', () => {
        root.querySelectorAll('#sb-aspect-seg [data-aspect]').forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        root.querySelector('#sb-aspect-input').value = btn.dataset.aspect;
        syncFormsIntoState();
      });
    });
  }

  const coverInputs = root.querySelectorAll('#sb-cover-input, #sb-cover-camera');
  coverInputs.forEach((input) => {
    input.addEventListener('change', async (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = '';
      if (!file) return;
      await persistBoardCoverFile(file);
    });
  });

  const editBoardForm = root.querySelector('#sb-edit-board-form');
  if (editBoardForm) {
    editBoardForm.addEventListener('submit', onRenameBoard);
    editBoardForm.addEventListener('input', syncFormsIntoState);
    const titleInput = editBoardForm.querySelector('[name="title"]');
    titleInput?.focus();
    titleInput?.select();
  }

  const sceneForm = root.querySelector('#sb-scene-form');
  if (sceneForm) {
    sceneForm.addEventListener('submit', onSaveScene);
    bindSceneDuration(sceneForm);
    sceneForm.addEventListener('input', syncFormsIntoState);
    root.querySelectorAll('#sb-role-seg [data-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        root.querySelectorAll('#sb-role-seg [data-role]').forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        root.querySelector('#sb-role-input').value = btn.dataset.role;
        syncFormsIntoState();
      });
    });
    const photoInput = root.querySelector('#sb-photo-input');
    if (photoInput) {
      photoInput.addEventListener('change', onPhotoSelected);
    }
    const cameraInput = root.querySelector('#sb-photo-camera');
    if (cameraInput) {
      cameraInput.addEventListener('change', onPhotoSelected);
    }
  }

  const audioForm = root.querySelector('#sb-audio-form');
  if (audioForm) {
    audioForm.addEventListener('submit', onSaveAudio);
    audioForm.addEventListener('input', syncFormsIntoState);
    root.querySelectorAll('#sb-audio-track-seg [data-audio-track-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        root.querySelectorAll('#sb-audio-track-seg [data-audio-track-opt]').forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        root.querySelector('#sb-audio-track-input').value = btn.dataset.audioTrackOpt;
        syncFormsIntoState();
      });
    });
  }

  const deleteCodeInput = root.querySelector('#sb-delete-code-input');
  if (deleteCodeInput) {
    deleteCodeInput.addEventListener('input', syncDeleteConfirmButton);
    deleteCodeInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        const btn = document.getElementById('sb-confirm-delete-board');
        if (btn && !btn.disabled) {
          btn.click();
        }
      }
    });
  }

  bindSceneSwipe();
}

function bindSceneSwipe() {
  const sheet = root.querySelector('.sb-sheet-scene');
  if (!sheet || state.sheet !== 'editScene' || !state.editingScene?.id) return;
  if (state.scenes.length < 2) return;

  let startX = 0;
  let startY = 0;
  let tracking = false;

  sheet.addEventListener(
    'touchstart',
    (e) => {
      if (e.target.closest('input, textarea, select, button, label.sb-btn, a')) return;
      const touch = e.changedTouches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      tracking = true;
    },
    { passive: true }
  );

  sheet.addEventListener(
    'touchend',
    (e) => {
      if (!tracking) return;
      tracking = false;
      const touch = e.changedTouches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (Math.abs(dx) < 64) return;
      if (Math.abs(dx) < Math.abs(dy) * 1.15) return;
      // Swipe left → next, swipe right → previous.
      goAdjacentScene(dx < 0 ? 1 : -1);
    },
    { passive: true }
  );
}

async function onActionClick(e) {
  const el = e.currentTarget;
  const action = el.dataset.action;

  const manageOnly = new Set([
    'new-board',
    'delete-board',
    'add-scene',
    'insert-scene-after',
    'edit-scene',
    'delete-scene',
    'remove-photo',
    'pick-media',
    'toggle-public',
    'rename-board',
    'edit-board-cover',
    'pick-cover-media',
    'remove-board-cover',
    'toggle-board-menu',
    'toggle-select-mode',
    'toggle-scene-select',
    'select-all-scenes',
    'deselect-all-scenes',
    'bulk-delete-scenes',
    'toggle-color-menu',
    'set-scene-color',
    'set-scene-role',
    'bulk-set-color',
    'stop-record',
    'edit-audio',
    'delete-audio',
    'lane-add',
    'toggle-unplaced',
    'new-unplaced-scene',
    'timeline-junction',
    'unplace-scene',
    'export-premiere',
    'export-fcp',
    'export-fcp-media',
  ]);
  if (readOnly && manageOnly.has(action)) {
    return;
  }

  if (action === 'lane-add') {
    e.stopPropagation();
    if (state.recording) return;
    const lane = el.dataset.insertLane || 'a_roll';
    const trackIndex = Number(el.dataset.audioTrack) === 2 ? 2 : 1;
    const sec = snapSec(clampPlayhead(state.playheadSec));
    // + on A/B: open the sidebar with an insert marker at the playhead.
    if (lane !== 'audio') {
      commitLaneInsert(lane, sec, trackIndex);
      return;
    }
    // Audio: place a confirm marker first so recording never starts by surprise.
    const wrap = document.getElementById('sb-timeline-wrap');
    const trackEl = wrap?.querySelector(
      `.sb-lane-track[data-insert-lane="audio"][data-audio-track="${trackIndex}"]`
    );
    const ghost = trackEl?.querySelector('.sb-lane-insert');
    if (!ghost || !trackEl) {
      commitLaneInsert(lane, sec, trackIndex);
      return;
    }
    const px = timelinePxPerSec();
    const tileW = Math.max(1, px * INSERT_TILE_SEC);
    wrap.querySelectorAll('.sb-lane-insert').forEach((g) => {
      if (g === ghost) return;
      g.classList.remove('is-visible', 'is-pending');
      g.setAttribute('aria-hidden', 'true');
    });
    ghost.style.width = `${tileW}px`;
    ghost.style.left = `${sec * px}px`;
    ghost.dataset.startSec = String(sec);
    ghost.classList.add('is-visible', 'is-pending');
    ghost.setAttribute('aria-hidden', 'false');
    const label = ghost.querySelector('.sb-lane-insert-label');
    if (label) {
      label.textContent = t.tapToConfirmRecord || 'Tap again to record';
    }
    pendingLaneInsert = { lane, track: trackIndex, sec, ghost };
    return;
  }

  if (action === 'toggle-unplaced') {
    e.stopPropagation();
    state.unplacedOpen = !state.unplacedOpen;
    if (!state.unplacedOpen) state.laneTarget = null;
    persistUnplacedOpen();
    render();
    return;
  }

  if (action === 'timeline-junction') {
    e.stopPropagation();
    e.preventDefault();
    openLaneTarget('a_roll', Number(el.dataset.sec) || 0);
    return;
  }

  if (action === 'new-unplaced-scene') {
    e.stopPropagation();
    await createSceneAtTarget();
    return;
  }

  if (action === 'unplace-scene') {
    e.preventDefault();
    const id = Number(el.dataset.id || state.editingScene?.id);
    if (!id) return;
    try {
      syncFormsIntoState();
      await persistEditingScene();
      await api.updateScene(id, { start_sec: null });
      discardSheetState();
      clearSheetHistoryFlag();
      if (history.state?.storyboardsSheet) {
        history.back();
      }
      await refreshBoard();
    } catch (err) {
      showToast(err.message || t.errorGeneric);
    }
    return;
  }

  if (action === 'stop-record') {
    stopAudioRecording();
    return;
  }

  if (action === 'toggle-board-menu') {
    state.boardMenuOpen = !state.boardMenuOpen;
    if (state.boardMenuOpen) state.accountMenuOpen = false;
    render();
    return;
  }

  if (action === 'toggle-account-menu') {
    state.accountMenuOpen = !state.accountMenuOpen;
    if (state.accountMenuOpen) state.boardMenuOpen = false;
    render();
    return;
  }

  if (action === 'toggle-playback') {
    e.stopPropagation();
    togglePlayback();
    return;
  }

  if (action === 'edit-audio' || action === 'view-audio') {
    if (el.dataset.didDrag === '1') {
      el.dataset.didDrag = '0';
      return;
    }
    const id = Number(el.dataset.id);
    const clip = (state.audio || []).find((a) => Number(a.id) === id);
    if (!clip) return;
    state.editingAudio = { ...clip, track: Number(clip.track) === 2 ? 2 : 1 };
    state.audioBaseline = audioSnapshot(state.editingAudio);
    openSheet('editAudio');
    return;
  }

  if (action === 'delete-audio') {
    const id = Number(el.dataset.id || state.editingAudio?.id);
    if (!id) return;
    if (!confirm(t.deleteAudio || 'Delete recording?')) return;
    try {
      await api.deleteAudio(id);
      state.audio = (state.audio || []).filter((a) => Number(a.id) !== id);
      closeSheet({ force: true });
      showToast(t.deleted || 'Deleted');
    } catch (err) {
      showToast(err.message || t.errorGeneric);
    }
    return;
  }

  if (action === 'toggle-select-mode') {
    state.selectMode = !state.selectMode;
    state.selectedSceneIds = [];
    state.selectAnchorId = null;
    // Select is for Board + Script; leave Timeline for the list.
    if (state.selectMode && state.mode === 'timeline') {
      state.mode = 'list';
    }
    render();
    return;
  }

  if (action === 'toggle-scene-select') {
    e.preventDefault();
    e.stopPropagation();
    const id = Number(el.dataset.id);
    if (!id) return;

    const ids = state.scenes.map((s) => Number(s.id));
    const clickIndex = ids.indexOf(id);
    if (clickIndex < 0) return;

    if (e.shiftKey && state.selectAnchorId != null) {
      const anchorIndex = ids.indexOf(Number(state.selectAnchorId));
      if (anchorIndex >= 0) {
        const from = Math.min(anchorIndex, clickIndex);
        const to = Math.max(anchorIndex, clickIndex);
        const range = ids.slice(from, to + 1);
        const selected = new Set(state.selectedSceneIds);
        range.forEach((rangeId) => selected.add(rangeId));
        state.selectedSceneIds = [...selected];
        render();
        return;
      }
    }

    if (isSceneSelected(id)) {
      state.selectedSceneIds = state.selectedSceneIds.filter((x) => x !== id);
    } else {
      state.selectedSceneIds = [...state.selectedSceneIds, id];
    }
    state.selectAnchorId = id;
    render();
    return;
  }

  if (action === 'select-all-scenes') {
    state.selectedSceneIds = state.scenes.map((s) => Number(s.id));
    state.selectAnchorId = state.selectedSceneIds[0] ?? null;
    render();
    return;
  }

  if (action === 'deselect-all-scenes') {
    state.selectedSceneIds = [];
    state.selectAnchorId = null;
    render();
    return;
  }

  if (action === 'bulk-delete-scenes') {
    await bulkDeleteSelectedScenes();
    return;
  }

  if (action === 'mode' && state.selectMode) {
    // View mode is locked while selecting.
    return;
  }

  if (action === 'new-board') {
    state.boardDraft = { title: '', aspect_ratio: '16:9' };
    state.boardBaseline = boardSnapshot(state.boardDraft);
    openSheet('newBoard');
    return;
  }

  if (action === 'toggle-public') {
    if (!state.board?.id) return;
    try {
      const next = !state.board.is_public;
      const updated = await api.updateBoard(state.board.id, { is_public: next });
      state.board = {
        ...state.board,
        is_public: !!updated.is_public,
        slug: updated.slug || state.board.slug,
        url: updated.url || state.board.url,
      };
      render();
      if (next) {
        const url = state.board.url || boardUrl(state.board.slug);
        try {
          if (url) await navigator.clipboard.writeText(url);
          showToast(t.linkCopied);
        } catch {
          showToast(t.publicHint);
        }
      }
    } catch (err) {
      showToast(err.message || t.errorGeneric);
    }
    return;
  }

  if (action === 'rename-board') {
    e.stopPropagation();
    e.preventDefault();
    if (!state.board?.id) return;
    state.boardMenuOpen = false;
    state.boardDraft = {
      title: state.board.title || '',
      aspect_ratio: state.board.aspect_ratio || '16:9',
    };
    state.boardBaseline = boardSnapshot(state.boardDraft);
    openSheet('editBoard');
    return;
  }

  if (action === 'edit-board-cover') {
    e.stopPropagation();
    e.preventDefault();
    if (!state.board?.id) return;
    state.boardMenuOpen = false;
    cleanupPendingCover();
    openSheet('boardCover');
    return;
  }

  if (action === 'pick-cover-media') {
    e.preventDefault();
    openBoardCoverLibrary();
    return;
  }

  if (action === 'remove-board-cover') {
    e.preventDefault();
    if (!state.board?.id) return;
    try {
      cleanupPendingCover();
      showToast(t.saving || '…');
      const updated = await api.updateBoard(state.board.id, { cover_image_id: null });
      applyBoardCoverToState(updated);
      render();
      showToast(t.coverSaved || 'Cover updated');
    } catch (err) {
      showToast(err.message || t.errorGeneric);
    }
    return;
  }

  if (action === 'copy-board-link') {
    const url = state.board?.url || boardUrl(state.board?.slug);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      showToast(t.linkCopied);
    } catch {
      showToast(url);
    }
    return;
  }

  if (action === 'close-sheet') {
    closeSheet();
    return;
  }

  if (action === 'open-board') {
    e.stopPropagation();
    await openBoard(Number(el.dataset.id));
    return;
  }

  if (action === 'export-premiere' || action === 'export-fcp' || action === 'export-fcp-media') {
    e.stopPropagation();
    e.preventDefault();
    state.boardMenuOpen = false;
    render();
    const id = Number(el.dataset.id || state.board?.id);
    const format =
      action === 'export-fcp-media' ? 'fcp-media' : action === 'export-fcp' ? 'fcp' : 'premiere';
    try {
      showToast(t.saving || '…');
      await api.exportBoard(id, format);
      showToast(t.exportDone || 'Export downloaded');
    } catch (err) {
      showToast(err.message || t.errorGeneric);
    }
    return;
  }

  if (action === 'delete-board') {
    e.stopPropagation();
    e.preventDefault();
    state.boardMenuOpen = false;
    const id = Number(el.dataset.id);
    await askDeleteBoard(id);
    return;
  }

  if (action === 'cancel-delete-board') {
    state.pendingDeleteBoard = null;
    state.sheet = null;
    render();
    return;
  }

  if (action === 'confirm-delete-board') {
    e.preventDefault();
    const pending = state.pendingDeleteBoard;
    if (!pending) return;

    const input = document.getElementById('sb-delete-code-input');
    const typed = (input?.value || '').replace(/\D/g, '');
    if (typed !== pending.code) {
      syncDeleteConfirmButton();
      const err = document.getElementById('sb-delete-code-error');
      if (err) err.hidden = false;
      return;
    }

    const id = pending.id;
    const btn = document.getElementById('sb-confirm-delete-board');
    if (btn) btn.disabled = true;

    try {
      await api.deleteBoard(id);
      state.pendingDeleteBoard = null;
      state.sheet = null;
      if (state.view === 'board' && state.board?.id === id) {
        await goToBoards({ fromHistory: false });
        showToast('Deleted');
        return;
      }
      await loadBoards();
      showToast('Deleted');
    } catch (err) {
      showToast(err.message || t.errorGeneric);
      syncDeleteConfirmButton();
    }
    return;
  }

  if (action === 'back') {
    if (state.sheet) {
      closeSheet();
      return;
    }
    // In-app back always returns to the boards overview (not browser history),
    // so deep-linked board URLs don't leave the Storyboards app.
    await goToBoards();
    return;
  }

  if (action === 'mode') {
    stopPlayback({ keepHead: true });
    state.mode = el.dataset.mode;
    render();
    return;
  }

  if (action === 'toggle-color-menu') {
    e.preventDefault();
    e.stopPropagation();
    const menu = el.closest('.sb-color-menu');
    setColorMenuOpen(menu?.classList.contains('is-open') ? null : menu);
    return;
  }

  if (action === 'set-scene-color') {
    e.stopPropagation();
    setColorMenuOpen(null);
    await setSceneColor(Number(el.dataset.id), el.dataset.color || '');
    return;
  }

  if (action === 'set-scene-role') {
    e.stopPropagation();
    setColorMenuOpen(null);
    await setSceneRole(Number(el.dataset.id), el.dataset.role);
    return;
  }

  if (action === 'script-pane') {
    const panes = el.closest('.sb-script-panes-wrap')?.querySelector('.sb-script-panes');
    if (panes) {
      panes.scrollTo({ left: Number(el.dataset.pane) * panes.clientWidth, behavior: 'smooth' });
    }
    return;
  }

  if (action === 'bulk-set-color') {
    e.stopPropagation();
    setColorMenuOpen(null);
    await bulkSetSceneColor(el.dataset.color || '');
    return;
  }

  if (action === 'script-color-filter') {
    flushScriptFields();
    state.scriptColorFilter = el.dataset.color || '';
    render();
    return;
  }

  if (action === 'toggle-copy-menu') {
    e.preventDefault();
    e.stopPropagation();
    setCopyMenuOpen(!el.closest('.sb-copy-menu')?.classList.contains('is-open'));
    return;
  }

  if (action === 'copy-scripts-json') {
    e.preventDefault();
    e.stopPropagation();
    setCopyMenuOpen(false);
    if (await copyTextToClipboard(collectScriptsJson())) {
      showToast(t.jsonCopied || 'JSON copied');
    }
    return;
  }

  if (action === 'copy-all-scripts') {
    e.preventDefault();
    e.stopPropagation();
    setCopyMenuOpen(false);
    if (await copyTextToClipboard(collectAllScriptsText())) {
      showToast(t.scriptsCopied || t.scriptCopied || 'Scripts copied');
    }
    return;
  }

  if (action === 'copy-scene-script') {
    e.preventDefault();
    e.stopPropagation();
    const id = Number(el.dataset.id);
    if (await copyTextToClipboard(liveScriptText(id))) {
      showToast(t.scriptCopied || 'Script copied');
    }
    return;
  }

  if (action === 'add-scene') {
    cleanupPendingPhoto();
    state.removePhoto = false;
    state.pendingPhoto = null;
    state.editingScene = emptySceneDraft();
    state.sceneBaseline = sceneSnapshot(state.editingScene);
    openSheet('editScene');
    return;
  }

  if (action === 'insert-scene-after') {
    e.stopPropagation();
    e.preventDefault();
    const afterId = el.dataset.id ? Number(el.dataset.id) : null;
    await insertSceneAfter(afterId);
    return;
  }

  if (action === 'edit-scene' || action === 'view-scene') {
    if (el.dataset.didDrag === '1') {
      el.dataset.didDrag = '0';
      return;
    }
    const id = Number(el.dataset.id);
    const scene = state.scenes.find((s) => s.id === id);
    if (!scene) return;
    cleanupPendingPhoto();
    state.removePhoto = false;
    state.pendingPhoto = null;
    state.editingScene = { ...scene };
    state.sceneBaseline = sceneSnapshot(state.editingScene);
    openSheet('editScene');
    return;
  }

  if (action === 'prev-scene') {
    e.preventDefault();
    await goAdjacentScene(-1);
    return;
  }

  if (action === 'next-scene') {
    e.preventDefault();
    await goAdjacentScene(1);
    return;
  }

  if (action === 'delete-scene') {
    const id = Number(el.dataset.id);
    if (!confirm(t.confirmDeleteScene)) return;
    try {
      await api.deleteScene(id);
      discardSheetState();
      clearSheetHistoryFlag();
      if (history.state?.storyboardsSheet) {
        history.back();
      }
      await refreshBoard();
      showToast('Deleted');
    } catch (err) {
      showToast(err.message || t.errorGeneric);
    }
    return;
  }

  if (action === 'remove-photo') {
    syncFormsIntoState();
    cleanupPendingPhoto();
    state.pendingPhoto = null;
    state.removePhoto = true;
    render();
    return;
  }

  if (action === 'pick-media') {
    e.preventDefault();
    openWpMediaLibrary();
    return;
  }

}

async function bulkDeleteSelectedScenes() {
  if (!state.board?.id || !state.selectedSceneIds.length) return;
  const count = state.selectedSceneIds.length;
  const message = (t.confirmDeleteSelected || 'Delete %d selected scenes? This cannot be undone.').replace(
    '%d',
    String(count)
  );
  if (!confirm(message)) return;

  try {
    setLoading(true);
    const result = await api.bulkDeleteScenes(state.board.id, state.selectedSceneIds);
    state.scenes = result.scenes || [];
    state.selectedSceneIds = [];
    state.selectAnchorId = null;
    if (!state.scenes.length) {
      state.selectMode = false;
    }
    showToast(t.scenesDeleted || 'Scenes deleted');
    render();
  } catch (err) {
    showToast(err.message || t.errorGeneric);
    await refreshBoard();
  } finally {
    setLoading(false);
  }
}

async function onCreateBoard(e) {
  e.preventDefault();
  syncFormsIntoState();
  const title = state.boardDraft.title.trim();
  const aspect_ratio = state.boardDraft.aspect_ratio;
  if (!title) return;

  try {
    const board = await api.createBoard({ title, aspect_ratio });
    discardSheetState();
    clearSheetHistoryFlag();
    if (history.state?.storyboardsSheet) {
      history.back();
    }
    await openBoard(board.id);
  } catch (err) {
    showToast(err.message || t.errorGeneric);
  }
}

async function onRenameBoard(e) {
  e.preventDefault();
  if (!state.board?.id) return;
  syncFormsIntoState();
  const title = (state.boardDraft.title || '').trim();
  if (!title) return;

  const prevSlug = state.board.slug;
  try {
    const updated = await api.updateBoard(state.board.id, { title });
    state.board = {
      ...state.board,
      title: updated.title || title,
      slug: updated.slug || state.board.slug,
      url: updated.url || state.board.url,
    };
    state.boards = state.boards.map((b) =>
      b.id === state.board.id
        ? { ...b, title: state.board.title, slug: state.board.slug, url: state.board.url }
        : b
    );
    setDocumentTitle(state.board.title);
    discardSheetState();
    clearSheetHistoryFlag();
    if (history.state?.storyboardsSheet) {
      history.back();
    }
    if (state.board.slug && state.board.slug !== prevSlug) {
      navigateBoardUrl(state.board.slug, { replace: true });
    }
    render();
    showToast(t.boardRenamed || t.saved || 'Saved');
  } catch (err) {
    showToast(err.message || t.errorGeneric);
  }
}

function isAllowedImageFile(file) {
  if (!file) return false;
  const type = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();

  if (type.startsWith('video/') || /\.(mp4|mov|m4v|webm|avi|mkv|mpeg|mpg|3gp)$/i.test(name)) {
    return false;
  }

  if (type && ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(type)) {
    return true;
  }

  // Some devices omit MIME — allow by extension only for still photos.
  if (!type && /\.(jpe?g|png|webp)$/i.test(name)) {
    return true;
  }

  return ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(type);
}

async function applyPhotoFile(file) {
  if (!file) return;

  if (!isAllowedImageFile(file)) {
    showToast(t.imagesOnly || t.errorGeneric);
    return;
  }

  syncFormsIntoState();

  try {
    showToast(t.compressing);
    const result = await compressImage(file);
    cleanupPendingPhoto();
    state.pendingPhoto = {
      blob: result.blob,
      filename: result.filename,
      previewUrl: URL.createObjectURL(result.blob),
    };
    state.removePhoto = false;
    render();
  } catch (err) {
    showToast(err.message || t.errorGeneric);
  }
}

async function onPhotoSelected(e) {
  const input = e.target;
  const file = input.files?.[0];
  if (!file) return;
  await applyPhotoFile(file);
  input.value = '';
}

function openWpMediaLibrary() {
  if (!window.wp?.media) {
    showToast(t.mediaLibraryUnavailable || t.errorGeneric);
    return;
  }

  syncFormsIntoState();

  if (!state.mediaFrame) {
    state.mediaFrame = window.wp.media({
      title: t.mediaLibraryTitle || t.chooseFromLibrary,
      button: { text: t.useSelectedPhoto || t.save },
      library: { type: 'image' },
      multiple: false,
    });

    state.mediaFrame.on('uploader:ready', () => {
      const uploader = state.mediaFrame?.uploader?.uploader;
      if (!uploader?.setOption) return;
      uploader.setOption('filters', {
        mime_types: [{ title: 'Images', extensions: 'jpg,jpeg,png,webp' }],
      });
      uploader.setOption('multi_selection', false);
    });

    state.mediaFrame.on('select', async () => {
      const attachment = state.mediaFrame.state().get('selection').first()?.toJSON();
      if (!attachment) return;

      const mime = String(attachment.mime || attachment.type || '').toLowerCase();
      if (mime.startsWith('video/') || (mime && !mime.startsWith('image/'))) {
        showToast(t.imagesOnly || t.errorGeneric);
        return;
      }

      const url =
        attachment.sizes?.large?.url ||
        attachment.sizes?.full?.url ||
        attachment.url;
      if (!url) {
        showToast(t.errorGeneric);
        return;
      }

      try {
        showToast(t.compressing);
        const res = await fetch(url, { credentials: 'same-origin' });
        if (!res.ok) throw new Error(t.errorGeneric);
        const blob = await res.blob();
        if (String(blob.type || '').toLowerCase().startsWith('video/')) {
          showToast(t.imagesOnly || t.errorGeneric);
          return;
        }
        const name = attachment.filename || attachment.name || 'library.jpg';
        const file = new File([blob], name, { type: blob.type || 'image/jpeg' });
        await applyPhotoFile(file);
      } catch (err) {
        showToast(err.message || t.errorGeneric);
      }
    });
  }

  state.mediaFrame.open();
}

async function persistEditingScene() {
  syncFormsIntoState();
  const scene = state.editingScene;
  if (!scene) return null;

  // Without a script the duration is free and starts following as soon as one is written.
  const auto = !String(scene.script || '').trim() || scene.duration_auto !== false;
  const scriptDuration = auto ? autoDurationFor(scene.script) : null;

  const payload = {
    title: (scene.title_raw || '').trim(),
    description: scene.description || '',
    script: scene.script || '',
    role: scene.role || 'a_roll',
    duration_sec: scriptDuration
      ?? Math.max(MIN_CLIP_SEC, Math.min(MAX_CLIP_SEC, snapSec(Number(scene.duration_sec) || NEW_SCENE_SEC))),
    duration_auto: auto,
  };

  let saved;
  let moved = [];
  if (scene.id) {
    if (state.removePhoto && !state.pendingPhoto) {
      payload.image_id = null;
    }
    const original = state.scenes.find((s) => s.id === scene.id);
    const plan = replanPlacedScene(original, payload.role, payload.duration_sec);
    if (plan) {
      payload.start_sec = plan.start;
      moved = plan.moved;
    }
    saved = await api.updateScene(scene.id, payload);
    if (moved.length) {
      await saveTimelineItems(moved);
    }
  } else {
    // New scenes from the editor start unplaced (they show up in the timeline sidebar).
    saved = await api.createScene(state.board.id, payload);
  }

  if (state.pendingPhoto) {
    showToast(t.uploading);
    saved = await api.uploadSceneImage(
      saved.id,
      state.pendingPhoto.blob,
      state.pendingPhoto.filename
    );
  }

  return saved;
}

async function onSaveScene(e) {
  e.preventDefault();
  try {
    await persistEditingScene();
    discardSheetState();
    clearSheetHistoryFlag();
    if (history.state?.storyboardsSheet) {
      history.back();
    }
    await refreshBoard();
  } catch (err) {
    showToast(err.message || t.errorGeneric);
  }
}

async function onSaveAudio(e) {
  e.preventDefault();
  if (!state.editingAudio?.id) return;
  syncFormsIntoState();
  const title = (state.editingAudio.title || '').trim() || (t.voiceOver || 'Voice over');
  const track = Number(state.editingAudio.track) === 2 ? 2 : 1;
  try {
    showToast(t.saving);
    const updated = await api.updateAudio(state.editingAudio.id, { title, track });
    state.audio = (state.audio || []).map((a) =>
      Number(a.id) === Number(updated.id) ? { ...a, ...updated } : a
    );
    discardSheetState();
    clearSheetHistoryFlag();
    if (history.state?.storyboardsSheet) {
      history.back();
    }
    render();
  } catch (err) {
    showToast(err.message || t.errorGeneric);
  }
}

async function goAdjacentScene(delta) {
  const index = currentSceneIndex();
  if (index < 0) return;

  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= state.scenes.length) return;

  const dirty = isSheetDirty();
  if (dirty || state.pendingPhoto || state.removePhoto) {
    try {
      showToast(t.saving || 'Saving…');
      await persistEditingScene();
      cleanupPendingPhoto();
      state.removePhoto = false;
      await refreshBoard({ renderUi: false });
    } catch (err) {
      showToast(err.message || t.errorGeneric);
      return;
    }
  }

  const currentId = state.editingScene?.id;
  let freshIndex = state.scenes.findIndex((s) => s.id === currentId);
  if (freshIndex < 0) freshIndex = index;
  const target = state.scenes[freshIndex + delta];
  if (!target) return;

  cleanupPendingPhoto();
  state.removePhoto = false;
  state.pendingPhoto = null;
  state.editingScene = { ...target };
  state.sceneBaseline = sceneSnapshot(state.editingScene);
  state.sheet = 'editScene';
  render();
}

function cleanupPendingPhoto() {
  if (state.pendingPhoto?.previewUrl) {
    URL.revokeObjectURL(state.pendingPhoto.previewUrl);
  }
  state.pendingPhoto = null;
}

async function persistSceneOrder(ids) {
  try {
    state.scenes = await api.reorderScenes(state.board.id, ids);
  } catch (err) {
    showToast(err.message || t.errorGeneric);
    await refreshBoard();
  }
}

function initSortable() {
  const el = document.getElementById('sb-sortable');
  if (!el || typeof Sortable === 'undefined') return;

  Sortable.create(el, {
    handle: '.sb-scene-handle',
    draggable: '.sb-scene-card:not(.sb-scene-add)',
    animation: 150,
    ghostClass: 'sb-sortable-ghost',
    delay: 120,
    delayOnTouchOnly: true,
    filter: '.sb-insert-after',
    preventOnFilter: false,
    onEnd: async () => {
      const ids = [...el.querySelectorAll('.sb-scene-card[data-id]')].map((n) => Number(n.dataset.id));
      await persistSceneOrder(ids);
    },
  });
}

function initScriptSortable() {
  const el = document.getElementById('sb-script-sortable');
  if (!el || typeof Sortable === 'undefined') return;

  Sortable.create(el, {
    handle: '.sb-script-handle',
    draggable: '.sb-script-row:not(.sb-script-add)',
    animation: 150,
    ghostClass: 'sb-sortable-ghost',
    delay: 120,
    delayOnTouchOnly: true,
    filter: '.sb-script-input, .sb-script-notes-input, .sb-script-copy, .sb-color-menu, .sb-script-pane-tabs, .sb-insert-after',
    preventOnFilter: false,
    onEnd: async () => {
      const ids = [...el.querySelectorAll('.sb-script-row[data-id]')].map((n) => Number(n.dataset.id));
      await persistSceneOrder(ids);
    },
  });
}

function initTimelineInteractions() {
  const wrap = document.getElementById('sb-timeline-wrap');
  if (!wrap) return;

  if (canManage) {
    wrap.querySelectorAll('[data-drag]').forEach((clip) => {
      clip.addEventListener('pointerdown', onTimelineDragStart);
    });
    wrap.querySelectorAll('[data-trim]').forEach((handle) => {
      handle.addEventListener('pointerdown', onTimelineTrimStart);
      // A click on a handle must not open the clip editor.
      handle.addEventListener('click', (ev) => ev.stopPropagation());
    });
    initLaneInsert(wrap);
    initUnplacedSidebar();
  }
  initPlayheadScrub(wrap);
  initTimelinePinchZoom(wrap);
  initPlayerControls();
}

/**
 * Pinch (mobile) / ctrl+wheel (desktop) to change seconds width.
 * Keeps the pinch midpoint (or cursor) anchored while zooming.
 */
function initTimelinePinchZoom(wrap) {
  let pinch = null; // { dist0, zoom0, anchorSec, anchorX }

  const touchDist = (a, b) => Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
  const touchMidX = (a, b) => (a.clientX + b.clientX) / 2;

  const zoomAnchorAt = (clientX) => {
    const rect = wrap.getBoundingClientRect();
    const anchorX = clientX - rect.left;
    const px = timelinePxPerSec();
    const label = laneLabelPx();
    const contentX = wrap.scrollLeft + anchorX;
    const anchorSec = Math.max(0, (contentX - label) / Math.max(1e-6, px));
    return { anchorSec, anchorX };
  };

  const applyPinchZoom = (nextZoom, anchor) => {
    const z = clampTimelineZoom(nextZoom);
    if (Math.abs(z - state.timelineZoom) < 0.0005) return;
    state.timelineZoom = z;
    applyTimelineZoomLive(wrap, anchor);
  };

  wrap.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 2) return;
      // First finger may already be dragging a clip (esp. audio track-hop).
      abortTimelineDrag();
      const d0 = Math.max(1, touchDist(e.touches[0], e.touches[1]));
      const mid = touchMidX(e.touches[0], e.touches[1]);
      timelinePinching = true;
      wrap.classList.add('is-pinching');
      pinch = {
        dist0: d0,
        zoom0: clampTimelineZoom(state.timelineZoom),
        ...zoomAnchorAt(mid),
      };
    },
    { passive: true }
  );

  wrap.addEventListener(
    'touchmove',
    (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const d = Math.max(1, touchDist(e.touches[0], e.touches[1]));
      // Keep the midpoint under the fingers while zooming.
      const rect = wrap.getBoundingClientRect();
      pinch.anchorX = touchMidX(e.touches[0], e.touches[1]) - rect.left;
      applyPinchZoom(pinch.zoom0 * (d / pinch.dist0), pinch);
    },
    { passive: false }
  );

  const endPinch = () => {
    if (!pinch && !timelinePinching) return;
    pinch = null;
    timelinePinching = false;
    wrap.classList.remove('is-pinching');
    // Full re-render settles waveforms / insert tiles at the new scale.
    render();
  };

  wrap.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) endPinch();
  });
  wrap.addEventListener('touchcancel', endPinch);

  wrap.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.01);
      applyPinchZoom(state.timelineZoom * factor, zoomAnchorAt(e.clientX));
      clearTimeout(wrap._zoomWheelTimer);
      wrap._zoomWheelTimer = setTimeout(() => render(), 140);
    },
    { passive: false }
  );

  // iOS Safari page-zoom gestures on the timeline.
  wrap.addEventListener('gesturestart', (e) => e.preventDefault());
  wrap.addEventListener('gesturechange', (e) => e.preventDefault());
}

/** Live-update clip geometry after zoom without destroying the timeline DOM. */
function applyTimelineZoomLive(wrap, anchor) {
  const timeline = wrap.querySelector('.sb-timeline');
  if (!timeline) return;

  const px = timelinePxPerSec();
  const end = Math.max(timelineEndSec(), TIMELINE_BASE_SEC);
  const width = Math.ceil(end * px);
  const label = laneLabelPx();

  timeline.style.setProperty('--sb-sec', `${px}px`);
  timeline.style.width = `${width + label}px`;

  timeline.querySelectorAll('.sb-lane-track, .sb-ruler').forEach((el) => {
    el.style.width = `${width}px`;
  });

  timeline.querySelectorAll('.sb-film-clip[data-start]').forEach((clip) => {
    const start = Number(clip.dataset.start) || 0;
    const dur = Math.max(0.15, Number(clip.dataset.dur) || 1);
    const widthPx = dur * px;
    clip.style.left = `${start * px}px`;
    clip.style.width = `${Math.max(4, widthPx - (clip.id === 'sb-recording-clip' ? 0 : 1))}px`;
    clip.querySelectorAll('.sb-frame-cell').forEach((cell) => {
      cell.style.width = `${px}px`;
    });
    const waveHost = clip.dataset.source ? clip.querySelector('.sb-audio-wave-host') : null;
    if (waveHost) {
      waveHost.style.width = `${Math.max(4, Number(clip.dataset.source) * px)}px`;
      waveHost.style.marginLeft = `${-(Number(clip.dataset.trimStart) || 0) * px}px`;
    }
  });

  timeline.querySelectorAll('.sb-lane-target').forEach((mark) => {
    mark.style.width = `${TARGET_MARK_SEC * px}px`;
    if (state.laneTarget) mark.style.left = `${state.laneTarget.sec * px}px`;
  });

  timeline.querySelectorAll('.sb-tick[data-sec]').forEach((tick) => {
    tick.style.left = `${Number(tick.dataset.sec) * px}px`;
  });

  const head = document.getElementById('sb-playhead');
  if (head) head.style.left = `${playheadLeftPx()}px`;

  const tileW = Math.max(1, px * INSERT_TILE_SEC);
  timeline.querySelectorAll('.sb-lane-insert').forEach((ghost) => {
    if (ghost.classList.contains('is-visible') || ghost.style.width) {
      ghost.style.width = `${tileW}px`;
    }
  });

  if (anchor) {
    wrap.scrollLeft = Math.max(0, anchor.anchorSec * px + label - anchor.anchorX);
  }
}

function initPlayheadScrub(wrap) {
  const timeline = wrap.querySelector('.sb-timeline');
  if (!timeline) return;

  const scrubFromEvent = (e) => {
    if (e.target.closest('.sb-playhead-btn')) return;
    if (e.target.closest('.sb-film-clip')) return;
    if (e.target.closest('[data-insert-lane]')) return;
    if (e.target.closest('[data-scrub-start]')) return;
    const scrub = e.target.closest('[data-scrub]');
    if (!scrub) return;
    e.preventDefault();
    const rect = scrub.getBoundingClientRect();
    const x = Math.min(Math.max(0, e.clientX - rect.left), Math.max(0, rect.width));
    const sec = clampPlayhead(x / timelinePxPerSec());
    setPlayhead(sec, { stop: true });
  };

  wrap.querySelectorAll('[data-scrub]').forEach((el) => {
    el.addEventListener('pointerdown', scrubFromEvent);
  });

  wrap.querySelectorAll('[data-scrub-start]').forEach((el) => {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setPlayhead(0, { stop: true });
      startPlayback();
    });
  });
}

function initPlayerControls() {
  const scrub = document.getElementById('sb-player-scrub');
  if (!scrub) return;

  const seekFromEvent = (e) => {
    const rect = scrub.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
    setPlayhead(ratio * playerEndSec(), { stop: true });
  };

  scrub.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    scrub.setPointerCapture?.(e.pointerId);
    seekFromEvent(e);
    const onMove = (ev) => seekFromEvent(ev);
    const onUp = (ev) => {
      scrub.releasePointerCapture?.(ev.pointerId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

function setPlayhead(sec, { stop = false, renderPreview = true } = {}) {
  if (stop && state.playing) stopPlayback({ keepHead: true });
  state.playheadSec = clampPlayhead(sec);
  const head = document.getElementById('sb-playhead');
  if (head) head.style.left = `${playheadLeftPx(state.playheadSec)}px`;
  if (renderPreview) updatePreviewFrame(state.playheadSec);
  syncPlaybackAudio(state.playheadSec, state.playing);
}

function updatePreviewFrame(sec) {
  const clip = clipAtTime(sec);
  const stage = document.getElementById('sb-preview-stage');
  const timeEl = document.getElementById('sb-preview-time');
  const titleEl = document.getElementById('sb-preview-title');
  const fill = document.getElementById('sb-player-scrub-fill');
  const scrub = document.getElementById('sb-player-scrub');
  const end = playerEndSec();
  const clipId = clip ? String(clip.id) : '';
  const progress = Math.min(100, (clampPlayhead(sec) / end) * 100);

  if (timeEl) timeEl.textContent = `${formatPlayheadTime(sec)} / ${formatPlayheadTime(end)}`;
  if (titleEl) titleEl.textContent = clip?.title || (t.previewEmpty || 'No scene at playhead');
  if (fill) fill.style.width = `${progress}%`;
  if (scrub) scrub.setAttribute('aria-valuenow', String(Math.round(sec)));

  if (!stage) return;
  if (stage.dataset.clipId === clipId) return;
  stage.dataset.clipId = clipId;
  state.playPreviewId = clip ? clip.id : null;

  const media = clip?.image_url
    ? `<img src="${esc(clip.image_url)}" alt="" draggable="false">`
    : `<span class="sb-preview-empty">${esc(clip ? t.photo : (t.previewEmpty || '—'))}</span>`;
  const playLabel = state.playing ? (t.pausePreview || 'Pause') : (t.playPreview || 'Play');
  stage.innerHTML = `${media}
    <button
      type="button"
      class="sb-player-overlay-play${state.playing ? ' is-playing' : ''}"
      data-action="toggle-playback"
      aria-label="${esc(playLabel)}"
      title="${esc(playLabel)}"
    >${playbackIconSvg(state.playing)}</button>`;
  const overlayBtn = stage.querySelector('.sb-player-overlay-play');
  if (overlayBtn) overlayBtn.addEventListener('click', onActionClick);
}

function ensurePlaybackAudio(clip) {
  if (!clip?.url) return null;
  const id = String(clip.id);
  let el = state.playbackAudioEls.get(id);
  if (!el) {
    el = new Audio(clip.url);
    el.preload = 'auto';
    state.playbackAudioEls.set(id, el);
  }
  return el;
}

function syncPlaybackAudio(sec, playing) {
  const tNow = Number(sec) || 0;
  const active = new Set();
  for (const clip of layoutAudio()) {
    const id = String(clip.id);
    const el = ensurePlaybackAudio(clip);
    if (!el) continue;
    const inRange = tNow >= clip.start && tNow < clip.start + clip.dur;
    // Offset inside the recording (after the front trim); past its end the clip is silent.
    const offset = clip.trim + Math.max(0, tNow - clip.start);
    const inSource = offset < clip.source - 0.02;
    if (playing && inRange && inSource) {
      active.add(id);
      if (el.paused) {
        try {
          el.currentTime = offset;
          void el.play();
        } catch {
          /* autoplay / seek can fail — ignore */
        }
      } else if (Math.abs(el.currentTime - offset) > 0.35) {
        try {
          el.currentTime = offset;
        } catch {
          /* ignore */
        }
      }
    } else if (!el.paused) {
      el.pause();
    }
  }
  if (!playing) {
    state.playbackAudioEls.forEach((el) => {
      if (!el.paused) el.pause();
    });
  }
}

function tickPlayback(now) {
  if (!state.playing) {
    state.playRaf = null;
    return;
  }
  const elapsed = (now - state.playAnchorPerf) / 1000;
  const next = clampPlayhead(state.playAnchorSec + elapsed);
  state.playheadSec = next;
  const head = document.getElementById('sb-playhead');
  if (head) head.style.left = `${playheadLeftPx(next)}px`;
  updatePreviewFrame(next);
  syncPlaybackAudio(next, true);

  if (next >= playerEndSec() - 0.001) {
    stopPlayback({ keepHead: true });
    return;
  }
  state.playRaf = requestAnimationFrame(tickPlayback);
}

function startPlayback() {
  if (state.recording) return;
  if (!state.scenes.length && !(state.audio || []).length) return;
  if (state.playheadSec >= playerEndSec() - 0.05) {
    state.playheadSec = 0;
  }
  state.playing = true;
  state.playAnchorPerf = performance.now();
  state.playAnchorSec = state.playheadSec;
  syncPlaybackAudio(state.playheadSec, true);
  refreshPlayheadButtons();
  state.playRaf = requestAnimationFrame(tickPlayback);
}

function stopPlayback({ keepHead = false } = {}) {
  state.playing = false;
  if (state.playRaf) {
    cancelAnimationFrame(state.playRaf);
    state.playRaf = null;
  }
  syncPlaybackAudio(state.playheadSec, false);
  if (!keepHead) {
    /* playhead stays where it is */
  }
  refreshPlayheadButtons();
}

function refreshPlayheadButtons() {
  const playLabel = state.playing ? (t.pausePreview || 'Pause') : (t.playPreview || 'Play');
  document
    .querySelectorAll('.sb-playhead-btn, .sb-player-btn, .sb-player-overlay-play')
    .forEach((btn) => {
      btn.innerHTML = playbackIconSvg(state.playing);
      btn.setAttribute('aria-label', playLabel);
      btn.setAttribute('title', playLabel);
      btn.classList.toggle('is-playing', !!state.playing);
    });
}

function togglePlayback() {
  if (state.playing) stopPlayback({ keepHead: true });
  else startPlayback();
}

function disposePlaybackAudio() {
  state.playbackAudioEls.forEach((el) => {
    try {
      el.pause();
      el.removeAttribute('src');
      el.load();
    } catch {
      /* ignore */
    }
  });
  state.playbackAudioEls.clear();
}

function clearPendingLaneInsert() {
  pendingLaneInsert = null;
}

function commitLaneInsert(lane, sec, trackIndex = 1) {
  clearPendingLaneInsert();
  if (lane === 'audio') {
    startAudioRecording(sec, trackIndex);
    return;
  }
  if (lane === 'b_roll' || lane === 'a_roll') {
    openLaneTarget(lane, sec);
  }
}

function initLaneInsert(wrap) {
  if (state.recording) return;
  const px = timelinePxPerSec();
  const tileW = Math.max(1, px * INSERT_TILE_SEC);
  const coarse = isCoarsePointer();
  const ghosts = [...wrap.querySelectorAll('.sb-lane-insert')];

  const restoreGhostLabel = (ghost) => {
    const label = ghost.querySelector('.sb-lane-insert-label');
    if (label && ghost.dataset.insertLabel) {
      label.textContent = ghost.dataset.insertLabel;
    }
    ghost.classList.remove('is-pending');
  };

  const hideAllGhosts = (except = null) => {
    ghosts.forEach((g) => {
      if (g === except) return;
      g.classList.remove('is-visible', 'is-pending');
      g.setAttribute('aria-hidden', 'true');
      restoreGhostLabel(g);
    });
    if (!except) clearPendingLaneInsert();
  };

  const showGhost = (ghost, sec, { pending = false, lane = 'audio' } = {}) => {
    hideAllGhosts(ghost);
    ghost.style.width = `${tileW}px`;
    ghost.style.left = `${Math.max(0, sec) * px}px`;
    ghost.dataset.startSec = String(Math.max(0, sec));
    ghost.classList.add('is-visible');
    ghost.setAttribute('aria-hidden', 'false');
    const label = ghost.querySelector('.sb-lane-insert-label');
    if (pending && label) {
      ghost.classList.add('is-pending');
      label.textContent =
        lane === 'audio'
          ? t.tapToConfirmRecord || 'Tap again to record'
          : t.tapToConfirmInsert || 'Tap again to add';
    } else {
      restoreGhostLabel(ghost);
    }
  };

  const secFromClientX = (trackEl, clientX) => {
    const rect = trackEl.getBoundingClientRect();
    const x = Math.min(Math.max(0, clientX - rect.left), Math.max(0, rect.width - 1));
    return Math.max(0, snapSec(x / px));
  };

  hideAllGhosts();

  wrap.querySelectorAll('[data-insert-lane]').forEach((trackEl) => {
    const ghost = trackEl.querySelector('.sb-lane-insert');
    if (!ghost) return;
    ghost.style.width = `${tileW}px`;
    const lane = trackEl.dataset.insertLane || 'audio';
    const trackIndex = Number(trackEl.dataset.audioTrack) === 2 ? 2 : 1;

    if (!coarse) {
      trackEl.addEventListener('pointerenter', (e) => {
        if (e.target.closest('.sb-film-clip, .sb-clip-insert')) {
          hideAllGhosts();
          return;
        }
        showGhost(ghost, secFromClientX(trackEl, e.clientX), { lane });
      });
      trackEl.addEventListener('pointerleave', (e) => {
        const next = e.relatedTarget;
        if (next && trackEl.contains(next)) return;
        if (pendingLaneInsert?.ghost === ghost) return;
        ghost.classList.remove('is-visible', 'is-pending');
        ghost.setAttribute('aria-hidden', 'true');
        restoreGhostLabel(ghost);
      });
      trackEl.addEventListener('pointermove', (e) => {
        if (e.target.closest('.sb-film-clip, .sb-clip-insert')) {
          hideAllGhosts();
          return;
        }
        showGhost(ghost, secFromClientX(trackEl, e.clientX), { lane });
      });
    }

    trackEl.addEventListener('click', (e) => {
      if (state.recording) return;
      if (e.target.closest('.sb-film-clip, .sb-clip-insert')) return;
      e.preventDefault();

      // Second tap on the pending ghost confirms insert/record.
      if (
        coarse &&
        pendingLaneInsert &&
        pendingLaneInsert.ghost === ghost &&
        (e.target === ghost || ghost.contains(e.target))
      ) {
        commitLaneInsert(
          pendingLaneInsert.lane,
          pendingLaneInsert.sec,
          pendingLaneInsert.track
        );
        hideAllGhosts();
        return;
      }

      const sec = secFromClientX(trackEl, e.clientX);

      // Touch devices: first tap only reveals the + marker (audio recording only).
      if (coarse && lane === 'audio') {
        pendingLaneInsert = { lane, track: trackIndex, sec, ghost };
        showGhost(ghost, sec, { pending: true, lane });
        return;
      }

      hideAllGhosts();
      commitLaneInsert(lane, sec, trackIndex);
    });
  });
}

/**
 * Create a new scene after another one in board order (not placed on the timeline).
 * @param {number|null} afterId
 * @param {{ durationSec?: number }} [opts]
 */
async function insertSceneAfter(afterId, { durationSec = NEW_SCENE_SEC } = {}) {
  if (!state.board?.id) return;
  const duration = Math.max(MIN_CLIP_SEC, snapSec(durationSec));
  const scenes = state.scenes || [];
  let insertAt = 0;
  if (afterId != null && afterId !== '') {
    const idx = scenes.findIndex((s) => Number(s.id) === Number(afterId));
    insertAt = idx >= 0 ? idx + 1 : scenes.length;
  }

  try {
    showToast(t.saving || '…');
    const created = await api.createScene(state.board.id, {
      title: '',
      role: 'a_roll',
      duration_sec: duration,
      description: '',
      script: '',
    });

    const ids = scenes.map((s) => Number(s.id)).filter((id) => id !== Number(created.id));
    ids.splice(insertAt, 0, Number(created.id));
    state.scenes = await api.reorderScenes(state.board.id, ids);

    const scene = state.scenes.find((s) => Number(s.id) === Number(created.id)) || created;
    openSceneEditor(scene);
  } catch (err) {
    showToast(err.message || t.errorGeneric);
    await refreshBoard();
  }
}

function openSceneEditor(scene) {
  cleanupPendingPhoto();
  state.editingScene = { ...scene };
  state.sceneBaseline = sceneSnapshot(state.editingScene);
  state.pendingPhoto = null;
  state.removePhoto = false;
  openSheet('editScene');
}

/** Set the insert marker in an A/B lane and open the sidebar to pick a scene. */
function openLaneTarget(lane, sec) {
  state.laneTarget = { lane: lane === 'b_roll' ? 'b_roll' : 'a_roll', sec: Math.max(0, snapSec(sec)) };
  state.unplacedOpen = true;
  persistUnplacedOpen();
  render();
}

/** "New scene here": create at the insert marker (placed) or unplaced without a marker. */
async function createSceneAtTarget() {
  if (!state.board?.id) return;
  const target = state.laneTarget;
  try {
    showToast(t.saving || '…');
    const payload = {
      title: '',
      role: target ? target.lane : 'a_roll',
      duration_sec: NEW_SCENE_SEC,
      description: '',
      script: '',
    };
    let moved = [];
    if (target) {
      const plan = planLaneInsert(target.lane, target.sec, NEW_SCENE_SEC, null);
      payload.start_sec = plan.start;
      moved = plan.moved;
    }
    const created = await api.createScene(state.board.id, payload);
    if (moved.length) {
      await saveTimelineItems(moved);
    } else {
      state.scenes = [...(state.scenes || []), created];
    }
    state.laneTarget = null;
    const scene = state.scenes.find((s) => Number(s.id) === Number(created.id)) || created;
    openSceneEditor(scene);
  } catch (err) {
    showToast(err.message || t.errorGeneric);
    await refreshBoard();
  }
}

/** Put an unplaced scene on a lane at `sec`, pushing clips to the right out of the way. */
async function placeSceneOnLane(id, lane, sec) {
  const scene = state.scenes.find((s) => Number(s.id) === Number(id));
  if (!scene || !state.board?.id) return;
  const role = lane === 'b_roll' ? 'b_roll' : 'a_roll';
  const plan = planLaneInsert(role, sec, sceneDur(scene), id);
  try {
    showToast(t.saving || '…');
    await saveTimelineItems([{ id: Number(id), start_sec: plan.start, role }, ...plan.moved]);
    state.laneTarget = null;
    render();
  } catch (err) {
    showToast(err.message || t.errorGeneric);
    await refreshBoard();
  }
}

/** Click on a sidebar card: use the insert marker, else the playhead in the scene's own lane. */
async function placeUnplacedScene(id) {
  const scene = state.scenes.find((s) => Number(s.id) === Number(id));
  if (!scene) return;
  const target = state.laneTarget;
  const lane = target ? target.lane : scene.role === 'b_roll' ? 'b_roll' : 'a_roll';
  const sec = target ? target.sec : snapSec(clampPlayhead(state.playheadSec));
  await placeSceneOnLane(id, lane, sec);
}

async function unplaceScene(id) {
  try {
    const updated = await api.updateScene(id, { start_sec: null });
    state.scenes = state.scenes.map((s) => (Number(s.id) === Number(id) ? { ...s, ...updated } : s));
    render();
  } catch (err) {
    showToast(err.message || t.errorGeneric);
    await refreshBoard();
  }
}

/** Sidebar cards: tap = place, drag (long-press on touch) = drop on a lane. */
function initUnplacedSidebar() {
  const side = document.getElementById('sb-unplaced');
  if (!side) return;
  side.querySelectorAll('[data-unplaced-id]').forEach((card) => {
    card.addEventListener('pointerdown', onUnplacedPointerDown);
    card.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        placeUnplacedScene(Number(card.dataset.unplacedId));
      }
    });
  });
}

function onUnplacedPointerDown(e) {
  if (!canManage || timelinePinching || (e.button != null && e.button !== 0)) return;
  const card = e.currentTarget;
  const id = Number(card.dataset.unplacedId);
  const scene = state.scenes.find((s) => Number(s.id) === id);
  if (!scene) return;

  abortTimelineDrag();

  const touch = e.pointerType === 'touch';
  const startX = e.clientX;
  const startY = e.clientY;
  const dur = sceneDur(scene);
  const ghostRole = scene.role === 'b_roll' ? 'b_roll' : 'a_roll';
  let lastX = startX;
  let lastY = startY;
  let dragging = false;
  let ended = false;
  let ghost = null;
  let holdTimer = null;

  const wrapEl = () => document.getElementById('sb-timeline-wrap');

  const laneAt = (x, y) => {
    const w = wrapEl();
    if (!w) return null;
    const wr = w.getBoundingClientRect();
    if (x < wr.left || x > wr.right) return null;
    for (const lane of ['b_roll', 'a_roll']) {
      const trackEl = w.querySelector(`.sb-lane-track[data-insert-lane="${lane}"]`);
      if (!trackEl) continue;
      const r = trackEl.getBoundingClientRect();
      if (y >= r.top && y <= r.bottom) return { lane, trackEl, rect: r };
    }
    return null;
  };

  const highlight = (lane) => {
    document.querySelectorAll('.sb-lane-track.is-drop-target').forEach((el) => {
      if (el.dataset.insertLane !== lane) el.classList.remove('is-drop-target');
    });
    if (lane) {
      document
        .querySelector(`.sb-lane-track[data-insert-lane="${lane}"]`)
        ?.classList.add('is-drop-target');
    }
  };

  const moveGhost = () => {
    if (!ghost) return;
    const w = parseFloat(ghost.style.width) || 0;
    ghost.style.left = `${lastX - w / 2}px`;
    ghost.style.top = `${lastY - 24}px`;
  };

  const beginDrag = () => {
    if (dragging || ended) return;
    dragging = true;
    card.classList.add('is-dragging');
    ghost = document.createElement('div');
    ghost.className = `sb-drag-ghost role-${ghostRole}`;
    ghost.style.width = `${Math.max(12, dur * timelinePxPerSec())}px`;
    ghost.textContent = scene.title || '';
    document.body.appendChild(ghost);
    moveGhost();
  };

  const blockScroll = (ev) => {
    if (dragging && ev.cancelable) ev.preventDefault();
  };

  const cleanup = () => {
    ended = true;
    clearTimeout(holdTimer);
    ghost?.remove();
    card.classList.remove('is-dragging');
    highlight(null);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    window.removeEventListener('touchmove', blockScroll);
    if (activeTimelineDrag?.id === id) activeTimelineDrag = null;
  };

  const onMove = (ev) => {
    if (ended) return;
    lastX = ev.clientX;
    lastY = ev.clientY;
    const dist = Math.hypot(lastX - startX, lastY - startY);
    if (!dragging) {
      if (touch) {
        // Moving before the long-press fires means the user is scrolling the list.
        if (dist > 10) cleanup();
      } else if (dist > 5) {
        beginDrag();
      }
      return;
    }
    moveGhost();
    const hit = laneAt(lastX, lastY);
    highlight(hit ? hit.lane : null);

    // Nudge the timeline while dragging near its edges.
    const w = wrapEl();
    if (w) {
      const wr = w.getBoundingClientRect();
      if (lastX > wr.right - 40) w.scrollLeft += 14;
      else if (lastX < wr.left + 40 + laneLabelPx()) w.scrollLeft -= 14;
    }
  };

  const onUp = async (ev) => {
    if (ended) return;
    const wasDragging = dragging;
    cleanup();
    if (ev.type !== 'pointerup') return;
    if (!wasDragging) {
      await placeUnplacedScene(id);
      return;
    }
    const hit = laneAt(ev.clientX, ev.clientY);
    if (!hit) return;
    const px = timelinePxPerSec();
    const left = ev.clientX - (dur * px) / 2 - hit.rect.left;
    await placeSceneOnLane(id, hit.lane, snapSec(left / px));
  };

  activeTimelineDrag = { id, abort: cleanup };
  if (touch) {
    holdTimer = setTimeout(() => {
      beginDrag();
    }, 260);
  }
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  window.addEventListener('touchmove', blockScroll, { passive: false });
}

/** Neighbour limits and recording limits for a clip handle drag. */
function trimOrigin(kind, id) {
  let clip;
  let neighbours;
  if (kind === 'audio') {
    clip = layoutAudio().find((c) => Number(c.id) === Number(id));
    if (!clip) return null;
    neighbours = layoutAudio(clip.track).filter((c) => Number(c.id) !== Number(id));
  } else {
    const scene = state.scenes.find((s) => Number(s.id) === Number(id));
    if (!scene || !isPlaced(scene)) return null;
    const lane = scene.role === 'b_roll' ? 'b_roll' : 'a_roll';
    clip = layoutLane(lane).find((c) => Number(c.id) === Number(id));
    if (!clip) return null;
    neighbours = layoutLane(lane).filter((c) => Number(c.id) !== Number(id));
  }

  const end = clip.start + clip.dur;
  let prevEnd = 0;
  let nextStart = Infinity;
  for (const n of neighbours) {
    const nEnd = n.start + n.dur;
    if (nEnd <= clip.start + 1e-6) prevEnd = Math.max(prevEnd, nEnd);
    else if (n.start >= end - 1e-6) nextStart = Math.min(nextStart, n.start);
  }

  const trim = kind === 'audio' ? clip.trim : 0;
  let minStart = Math.max(prevEnd, end - MAX_CLIP_SEC);
  // Audio cannot be pulled out further to the left than the start of the recording.
  if (kind === 'audio') minStart = Math.max(minStart, clip.start - trim);
  const maxEnd = Math.min(nextStart, clip.start + MAX_CLIP_SEC);
  return { kind, id: Number(id), start: clip.start, dur: clip.dur, end, trim, minStart, maxEnd };
}

/**
 * Drag the left/right edge of a clip to change its length in 0.2 s steps.
 * Handles stop at the neighbouring clip and never push anything.
 */
function onTimelineTrimStart(e) {
  if (!canManage || timelinePinching || (e.button != null && e.button !== 0)) return;
  e.stopPropagation();
  e.preventDefault();

  const handle = e.currentTarget;
  const side = handle.dataset.trim === 'end' ? 'end' : 'start';
  const clipEl = handle.closest('.sb-film-clip');
  if (!clipEl) return;
  const kind = clipEl.dataset.drag;
  const id = Number(clipEl.dataset.id);
  if (!kind || !id) return;

  const origin = trimOrigin(kind, id);
  if (!origin) return;

  abortTimelineDrag();

  const px = timelinePxPerSec();
  const startX = e.clientX;
  const waveHost = kind === 'audio' ? clipEl.querySelector('.sb-audio-wave-host') : null;
  let current = { start: origin.start, dur: origin.dur, trim: origin.trim };
  let aborted = false;
  handle.setPointerCapture?.(e.pointerId);
  clipEl.classList.add('is-trimming');

  const tip = document.createElement('div');
  tip.className = 'sb-trim-tip';
  document.body.appendChild(tip);

  const compute = (dx) => {
    const delta = snapSec(dx / px);
    if (side === 'start') {
      const start = snapSec(
        Math.min(Math.max(origin.start + delta, origin.minStart), origin.end - MIN_CLIP_SEC)
      );
      return { start, dur: snapSec(origin.end - start), trim: snapSec(origin.trim + (start - origin.start)) };
    }
    const endSec = snapSec(
      Math.max(Math.min(origin.end + delta, origin.maxEnd), origin.start + MIN_CLIP_SEC)
    );
    return { start: origin.start, dur: snapSec(endSec - origin.start), trim: origin.trim };
  };

  const apply = (v) => {
    current = v;
    clipEl.style.left = `${v.start * px}px`;
    clipEl.style.width = `${Math.max(4, v.dur * px - 1)}px`;
    clipEl.dataset.start = String(v.start);
    clipEl.dataset.dur = String(v.dur);
    if (waveHost) {
      clipEl.dataset.trimStart = String(v.trim);
      waveHost.style.marginLeft = `${-v.trim * px}px`;
    }
    tip.textContent = `${fmtSec(v.dur)}s`;
  };

  const placeTip = (x, y) => {
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  };

  const cleanup = () => {
    handle.releasePointerCapture?.(e.pointerId);
    clipEl.classList.remove('is-trimming');
    tip.remove();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (activeTimelineDrag?.id === id) activeTimelineDrag = null;
  };

  const abort = () => {
    if (aborted) return;
    aborted = true;
    apply({ start: origin.start, dur: origin.dur, trim: origin.trim });
    cleanup();
  };

  activeTimelineDrag = { id, abort };
  apply(current);
  placeTip(e.clientX, e.clientY);

  const onMove = (ev) => {
    if (aborted || timelinePinching) {
      abort();
      return;
    }
    apply(compute(ev.clientX - startX));
    placeTip(ev.clientX, ev.clientY);
  };

  const onUp = async (ev) => {
    if (aborted || timelinePinching) {
      abort();
      return;
    }
    cleanup();
    const next = ev.type === 'pointercancel' ? { start: origin.start, dur: origin.dur, trim: origin.trim } : current;
    const unchanged =
      Math.abs(next.start - origin.start) < 1e-6 &&
      Math.abs(next.dur - origin.dur) < 1e-6 &&
      Math.abs(next.trim - origin.trim) < 1e-6;
    if (unchanged) {
      apply({ start: origin.start, dur: origin.dur, trim: origin.trim });
      return;
    }

    try {
      if (kind === 'audio') {
        const updated = await api.updateAudio(id, {
          start_sec: next.start,
          duration_sec: next.dur,
          trim_start_sec: next.trim,
        });
        state.audio = state.audio.map((a) => (Number(a.id) === id ? { ...a, ...updated } : a));
      } else {
        const payload = { start_sec: next.start, duration_sec: next.dur };
        const scene = state.scenes.find((sc) => Number(sc.id) === id);
        if (Math.abs(next.dur - origin.dur) > 1e-6 && String(scene?.script || '').trim()) {
          payload.duration_auto = false;
        }
        const updated = await api.updateScene(id, payload);
        state.scenes = state.scenes.map((sc) => (Number(sc.id) === id ? { ...sc, ...updated } : sc));
      }
      render();
    } catch (err) {
      showToast(err.message || t.errorGeneric);
      await refreshBoard();
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function audioTrackAtPoint(clientY) {
  const tracks = [...document.querySelectorAll('[data-audio-track]')];
  for (const trackEl of tracks) {
    const rect = trackEl.getBoundingClientRect();
    if (clientY >= rect.top && clientY <= rect.bottom) {
      return Number(trackEl.dataset.audioTrack) === 2 ? 2 : 1;
    }
  }
  // Snap to nearest audio track when dragging between/near lanes.
  let best = null;
  let bestDist = Infinity;
  for (const trackEl of tracks) {
    const rect = trackEl.getBoundingClientRect();
    const mid = (rect.top + rect.bottom) / 2;
    const dist = Math.abs(clientY - mid);
    if (dist < bestDist) {
      bestDist = dist;
      best = Number(trackEl.dataset.audioTrack) === 2 ? 2 : 1;
    }
  }
  return best;
}

/** True when the pointer is over the open "not placed" sidebar. */
function overSidebar(ev) {
  const side = document.getElementById('sb-unplaced');
  if (!side) return false;
  const r = side.getBoundingClientRect();
  return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
}

function onTimelineDragStart(e) {
  if (!canManage || timelinePinching || (e.button != null && e.button !== 0)) return;
  const clip = e.currentTarget;
  const kind = clip.dataset.drag;
  const id = Number(clip.dataset.id);
  if (!kind || !id) return;

  abortTimelineDrag();

  const px = timelinePxPerSec();
  const startX = e.clientX;
  const startY = e.clientY;
  const originLeft = parseFloat(clip.style.left) || Number(clip.dataset.start) * px || 0;
  const originParent = clip.parentElement;
  const originTrack =
    kind === 'audio'
      ? Number(clip.closest('[data-audio-track]')?.dataset.audioTrack) === 2
        ? 2
        : 1
      : null;
  let moved = false;
  let hoverTrack = originTrack;
  let aborted = false;
  clip.setPointerCapture?.(e.pointerId);
  clip.classList.add('is-dragging');

  const cleanup = () => {
    clip.releasePointerCapture?.(e.pointerId);
    clip.classList.remove('is-dragging');
    document.querySelectorAll('[data-audio-track].is-drop-target').forEach((el) => {
      el.classList.remove('is-drop-target');
    });
    document.getElementById('sb-unplaced')?.classList.remove('is-drop-target');
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (activeTimelineDrag?.id === id) activeTimelineDrag = null;
  };

  const restoreOrigin = () => {
    if (originParent && clip.parentElement !== originParent) {
      originParent.appendChild(clip);
    }
    const start = Number(clip.dataset.start) || 0;
    clip.style.left = `${start * timelinePxPerSec()}px`;
  };

  const abort = () => {
    if (aborted) return;
    aborted = true;
    restoreOrigin();
    cleanup();
  };

  activeTimelineDrag = { id, abort };

  const onMove = (ev) => {
    if (aborted || timelinePinching) {
      abort();
      return;
    }
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
    const nextLeft = Math.max(0, originLeft + dx);
    const snapped = snapSec(nextLeft / px) * px;
    clip.style.left = `${snapped}px`;

    if (kind === 'scene') {
      // Dropping on the open sidebar takes the scene off the timeline.
      document.getElementById('sb-unplaced')?.classList.toggle('is-drop-target', overSidebar(ev));
    }

    if (kind === 'audio') {
      const nextTrack = audioTrackAtPoint(ev.clientY) || originTrack;
      hoverTrack = nextTrack;
      const home = originParent?.matches?.('[data-audio-track]')
        ? originParent
        : clip.closest('[data-audio-track]');
      const homeTrack = Number(home?.dataset.audioTrack) === 2 ? 2 : 1;
      if (nextTrack && nextTrack !== homeTrack) {
        const target = document.querySelector(`[data-audio-track="${nextTrack}"]`);
        if (target && clip.parentElement !== target) {
          target.appendChild(clip);
        }
      } else if (home && clip.parentElement !== home && nextTrack === homeTrack) {
        home.appendChild(clip);
      }
      document.querySelectorAll('[data-audio-track]').forEach((el) => {
        el.classList.toggle('is-drop-target', Number(el.dataset.audioTrack) === Number(nextTrack));
      });
    }
  };

  const onUp = async (ev) => {
    if (aborted || timelinePinching) {
      abort();
      return;
    }
    cleanup();

    if (!moved) return;
    clip.dataset.didDrag = '1';
    const startSec = Math.max(0, snapSec((parseFloat(clip.style.left) || 0) / px));
    const dropTrack =
      kind === 'audio'
        ? audioTrackAtPoint(ev.clientY) || hoverTrack || originTrack
        : null;

    try {
      if (kind === 'scene') {
        const scene = state.scenes.find((s) => Number(s.id) === id);
        if (scene && overSidebar(ev)) {
          await unplaceScene(id);
          return;
        }
        if (scene) {
          const lane = scene.role === 'b_roll' ? 'b_roll' : 'a_roll';
          const plan = planLaneInsert(lane, startSec, sceneDur(scene), id);
          const unchanged =
            Math.abs(plan.start - snapSec(scene.start_sec)) < 1e-6 && !plan.moved.length;
          if (!unchanged) {
            await saveTimelineItems([{ id, start_sec: plan.start }, ...plan.moved]);
          }
        }
      } else if (kind === 'audio') {
        const payload = { start_sec: startSec };
        if (dropTrack && dropTrack !== originTrack) {
          payload.track = dropTrack;
        }
        const updated = await api.updateAudio(id, payload);
        state.audio = state.audio.map((a) => (a.id === id ? { ...a, ...updated } : a));
      }
      render();
    } catch (err) {
      showToast(err.message || t.errorGeneric);
      await refreshBoard();
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function pickAudioRecorderMime() {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/aac',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function extForAudioMime(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('mp4') || m.includes('aac') || m.includes('m4a')) return 'm4a';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  return 'webm';
}

function clearRecordingTimers() {
  if (state.recordRaf) {
    cancelAnimationFrame(state.recordRaf);
    state.recordRaf = null;
  }
  if (state.recordMaxTimer) {
    clearTimeout(state.recordMaxTimer);
    state.recordMaxTimer = null;
  }
}

function sampleLiveRecordingPeak() {
  if (!state.recordAnalyser || !state.recordAnalyserData) return 0.12;
  state.recordAnalyser.getByteTimeDomainData(state.recordAnalyserData);
  let max = 0;
  for (let i = 0; i < state.recordAnalyserData.length; i += 1) {
    const v = Math.abs(state.recordAnalyserData[i] - 128) / 128;
    if (v > max) max = v;
  }
  return Math.max(0.08, Math.min(1, max * 1.35));
}

function tickRecordingMeter() {
  if (!state.recording) {
    state.recordRaf = null;
    return;
  }
  const elapsedMs = Math.min(AUDIO_MAX_SEC * 1000, Date.now() - state.recordStartedAt);
  const sec = elapsedMs / 1000;
  const progress = elapsedMs / (AUDIO_MAX_SEC * 1000);
  const bar = document.querySelector('.sb-bulk-bar.is-recording');
  if (bar) {
    const elapsedEl = bar.querySelector('.sb-rec-elapsed');
    const fill = bar.querySelector('.sb-recording-meter-fill');
    if (elapsedEl) elapsedEl.textContent = sec.toFixed(1);
    if (fill) fill.style.transform = `scaleX(${progress})`;
  }

  const live = document.getElementById('sb-recording-clip');
  if (live) {
    const px = timelinePxPerSec();
    const widthSec = Math.max(0.15, sec);
    const widthPx = widthSec * px;
    live.dataset.dur = String(widthSec);
    live.style.width = `${widthPx}px`;
    const timeEl = live.querySelector('.sb-rec-clip-time');
    if (timeEl) timeEl.textContent = `${sec.toFixed(1)}/${AUDIO_MAX_SEC}`;

    const bars = barCountForWidth(widthPx);
    const peak = sampleLiveRecordingPeak();
    let peaks = state.recordLivePeaks || [];
    if (peaks.length < bars) {
      peaks = [...peaks, ...Array(bars - peaks.length).fill(0.1)];
    }
    // Map elapsed progress into peak slots so the waveform grows with the clip.
    const idx = Math.min(bars - 1, Math.floor(progress * (bars - 1)));
    peaks[idx] = Math.max(peaks[idx] || 0.1, peak);
    // Soft decay for neighboring slots keeps the shape readable.
    if (idx > 0) peaks[idx - 1] = Math.max(peaks[idx - 1] * 0.92, peak * 0.55);
    state.recordLivePeaks = peaks.slice(0, bars);
    const host = document.getElementById('sb-recording-wave');
    if (host) {
      host.innerHTML = renderWaveformSvg(state.recordLivePeaks, widthPx, 28, { live: true });
    }
  }

  state.recordRaf = requestAnimationFrame(tickRecordingMeter);
}

async function startAudioRecording(insertSec = 0, track = 1) {
  if (state.recording) return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    showToast(t.micUnsupported || t.errorGeneric);
    return;
  }

  stopPlayback({ keepHead: true });

  const startSec = Math.max(0, Math.round(Number(insertSec) || 0));
  const trackIndex = Number(track) === 2 ? 2 : 1;

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });
    const mime = pickAudioRecorderMime();
    const options = mime
      ? { mimeType: mime, audioBitsPerSecond: AUDIO_BITRATE }
      : { audioBitsPerSecond: AUDIO_BITRATE };
    let recorder;
    try {
      recorder = new MediaRecorder(stream, options);
    } catch {
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    }

    state.recordChunks = [];
    state.recordStartedAt = Date.now();
    state.recordInsertSec = startSec;
    state.recordInsertTrack = trackIndex;
    state.recordMime = recorder.mimeType || mime || 'audio/webm';
    state.mediaRecorder = recorder;
    state.recording = true;
    state.recordLivePeaks = [];
    clearRecordingTimers();

    try {
      if (!waveformAudioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) waveformAudioCtx = new AC();
      }
      if (waveformAudioCtx) {
        if (waveformAudioCtx.state === 'suspended') {
          await waveformAudioCtx.resume();
        }
        const source = waveformAudioCtx.createMediaStreamSource(stream);
        const analyser = waveformAudioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        state.recordAnalyser = analyser;
        state.recordAnalyserData = new Uint8Array(analyser.fftSize);
      }
    } catch {
      state.recordAnalyser = null;
      state.recordAnalyserData = null;
    }

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) state.recordChunks.push(ev.data);
    };
    recorder.onstop = async () => {
      clearRecordingTimers();
      state.recordAnalyser = null;
      state.recordAnalyserData = null;
      state.recordLivePeaks = [];
      stream.getTracks().forEach((tr) => tr.stop());
      const elapsedMs = Math.max(500, Date.now() - state.recordStartedAt);
      const durationSec = Math.min(
        AUDIO_MAX_SEC,
        Math.max(MIN_CLIP_SEC, snapSec(elapsedMs / 1000))
      );
      const insertAt = state.recordInsertSec;
      const insertTrack = state.recordInsertTrack === 2 ? 2 : 1;
      const blobType = recorder.mimeType || state.recordMime || 'audio/webm';
      const blob = new Blob(state.recordChunks, { type: blobType });
      state.recordChunks = [];
      state.mediaRecorder = null;
      state.recording = false;
      state.recordInsertSec = 0;
      state.recordInsertTrack = 1;
      state.recordMime = '';
      render();

      if (!state.board?.id || blob.size < 1) return;
      if (blob.size > 1048576) {
        showToast(t.audioTooLarge || t.errorGeneric);
        return;
      }
      try {
        if (typeof api.createAudio !== 'function') {
          showToast(t.errorGeneric);
          return;
        }
        showToast(t.uploading);
        const ext = extForAudioMime(blobType);
        const clip = await api.createAudio(state.board.id, {
          blob,
          filename: `voiceover-${Date.now()}.${ext}`,
          title: t.voiceOver || 'Voice over',
          start_sec: insertAt,
          duration_sec: durationSec,
          track: insertTrack,
        });
        state.audio = [...(state.audio || []), clip];
        showToast(t.audioSaved || 'Recording saved');
        render();
      } catch (err) {
        showToast(err.message || t.errorGeneric);
      }
    };

    recorder.start(250);
    render();
    state.recordRaf = requestAnimationFrame(tickRecordingMeter);
    state.recordMaxTimer = setTimeout(() => {
      stopAudioRecording();
    }, AUDIO_MAX_SEC * 1000);
  } catch {
    clearRecordingTimers();
    state.recording = false;
    state.recordInsertSec = 0;
    state.recordInsertTrack = 1;
    state.recordAnalyser = null;
    state.recordAnalyserData = null;
    state.recordLivePeaks = [];
    showToast(t.micDenied || t.errorGeneric);
    render();
  }
}

function stopAudioRecording() {
  clearRecordingTimers();
  const rec = state.mediaRecorder;
  if (!rec || rec.state === 'inactive') {
    state.recording = false;
    state.recordInsertSec = 0;
    state.recordInsertTrack = 1;
    state.recordAnalyser = null;
    state.recordAnalyserData = null;
    state.recordLivePeaks = [];
    render();
    return;
  }
  if (rec.state === 'recording' || rec.state === 'paused') {
    rec.stop();
  }
}

/* ---------- Data ---------- */

async function loadBoards() {
  setLoading(true);
  try {
    state.boards = await api.listBoards();
  } catch (err) {
    showToast(err.message || t.errorGeneric);
    state.boards = [];
  } finally {
    state.loading = false;
    render();
  }
}

async function openBoard(id, { push = true } = {}) {
  setLoading(true);
  try {
    const data = await api.getBoard(id);
    applyBoardData(data);
    if (data.slug) {
      navigateBoardUrl(data.slug, { replace: !push });
    }
  } catch (err) {
    showToast(err.message || t.errorGeneric);
  } finally {
    state.loading = false;
    render();
  }
}

async function openBoardBySlug(slug, { push = false } = {}) {
  setLoading(true);
  try {
    const data = await api.getBoardBySlug(slug);
    applyBoardData(data);
    if (data.slug) {
      navigateBoardUrl(data.slug, { replace: !push });
    }
  } catch (err) {
    showToast(err.message || t.errorGeneric);
    if (readOnly) {
      state.view = 'board';
      state.board = null;
      state.scenes = [];
      state.boardUnavailable = true;
      setDocumentTitle('');
    } else {
      state.view = 'boards';
      state.board = null;
      state.scenes = [];
      state.mode = 'list';
      setDocumentTitle('');
      navigateBoardsUrl({ replace: true });
      try {
        state.boards = await api.listBoards();
      } catch {
        state.boards = [];
      }
    }
  } finally {
    state.loading = false;
    render();
  }
}

async function refreshBoard({ renderUi = true } = {}) {
  if (!state.board) return;
  try {
    const data = await api.getBoard(state.board.id);
    const prevSlug = state.board.slug;
    applyBoardData(data, { resetUi: false });
    if (data.slug && data.slug !== prevSlug) {
      navigateBoardUrl(data.slug, { replace: true });
    }
  } catch (err) {
    showToast(err.message || t.errorGeneric);
  }
  if (renderUi) {
    render();
  }
}

/* ---------- Boot ---------- */

window.addEventListener('popstate', onPopState);
window.addEventListener('beforeunload', (e) => {
  if (state.sheet && isSheetDirty()) {
    e.preventDefault();
    e.returnValue = '';
  }
});
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || state.sheet || !state.laneTarget) return;
  state.laneTarget = null;
  render();
});

/** Space = play/pause in the timeline view, regardless of focus (except text fields). */
function isSpacePlaybackKey(e) {
  if (e.code !== 'Space' && e.key !== ' ') return false;
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (state.view !== 'board' || state.mode !== 'timeline' || state.selectMode) return false;
  if (state.sheet) return false;
  const target = e.target;
  if (target instanceof Element) {
    if (target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return false;
    if (target.closest('[data-unplaced-id]')) return false;
  }
  return true;
}
window.addEventListener(
  'keydown',
  (e) => {
    if (!isSpacePlaybackKey(e)) return;
    // Stop the focused button from also firing a click (and the page from scrolling).
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    togglePlayback();
  },
  true
);
window.addEventListener(
  'keyup',
  (e) => {
    if (!isSpacePlaybackKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
  },
  true
);
let timelineResizeTimer = null;
window.addEventListener('resize', () => {
  if (state.view !== 'board' || state.mode !== 'timeline') return;
  clearTimeout(timelineResizeTimer);
  timelineResizeTimer = setTimeout(() => render(), 120);
});

/** Block iOS Safari page pinch-zoom (viewport user-scalable is ignored there). */
function lockMobilePageZoom() {
  const block = (e) => e.preventDefault();
  document.addEventListener('gesturestart', block, { passive: false });
  document.addEventListener('gesturechange', block, { passive: false });
  document.addEventListener('gestureend', block, { passive: false });
}

async function boot() {
  lockMobilePageZoom();
  const slug = cfg.initialBoardSlug || parseBoardSlugFromLocation();
  if (slug) {
    await openBoardBySlug(slug, { push: false });
    return;
  }
  await loadBoards();
}

boot();
