// ==UserScript==
// @name         Bilibili & YouTube 逐帧播放、AI字幕下载与长图拼合
// @namespace    https://github.com/xuiux/Bilibili-YouTube-FrameSub
// @version      1.7.0
// @description  适配 Bilibili 与 YouTube：右下角悬浮球独立入口，分开提供「长图截图」「字幕快截」「字幕下载」三大面板；支持 Shift/Ctrl/Shift+Ctrl 多倍率逐帧播放、Shift+S 快捷截图、720p 字幕批量截图、SRT/ASS/MD/TXT 导出、原图缩略图分离防卡顿、正序长图拼合及双节点滑块字幕折叠
// @author       xuiux
// @license      MIT
// @homepageURL  https://github.com/xuiux/Bilibili-YouTube-FrameSub
// @supportURL   https://github.com/xuiux/Bilibili-YouTube-FrameSub/issues
// @match        https://www.bilibili.com/video/*
// @match        https://www.bilibili.com/list/*
// @match        https://www.bilibili.com/bangumi/play/*
// @match        https://www.bilibili.com/festival/*
// @match        https://www.youtube.com/*
// @icon         data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><text y=%22.9em%22 font-size=%2290%22>🎬</text></svg>
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      api.bilibili.com
// @connect      aisubtitle.hdslb.com
// @connect      *.hdslb.com
// @connect      www.youtube.com
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const IS_YOUTUBE = location.hostname.includes('youtube.com');

  // =========================================================================
  // 1. 配置与状态管理
  // =========================================================================
  const STORAGE_KEY_FPS = 'bili_ext_fps';
  const STORAGE_KEY_AUTOPAUSE = 'bili_ext_autopause';
  const STORAGE_KEY_TOP_CROP = 'bili_ext_top_crop';
  const STORAGE_KEY_BOTTOM_CROP = 'bili_ext_bottom_crop';
  const STORAGE_KEY_BURN_SUB = 'bili_ext_burn_sub';
  const STORAGE_KEY_SUB_FMT = 'bili_ext_sub_fmt';
  const STORAGE_KEY_FAB_SIDE = 'bili_ext_fab_side';
  const STORAGE_KEY_FAB_BOTTOM = 'bili_ext_fab_bottom';
  const LS_KEY_DOCK_MODE = 'bili_ext_fab_dock_mode';
  const LS_KEY_COUNTDOWN_STYLE = 'bili_ext_countdown_style';
  const LS_KEY_DORMANCY_MINS = 'bili_ext_dormancy_mins';

  function readLocalPref(key, fallback) {
    try {
      const val = localStorage.getItem(key);
      return val !== null ? val : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeLocalPref(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch (_) {}
  }

  function parseDormancyMins(raw) {
    const n = Number(raw);
    return n === 1 || n === 3 || n === 5 || n === 10 ? n : 5;
  }

  const state = {
    fps: Number(GM_getValue(STORAGE_KEY_FPS, 30)) || 30,
    autoPause: GM_getValue(STORAGE_KEY_AUTOPAUSE, true),
    burnSubtitle: GM_getValue(STORAGE_KEY_BURN_SUB, false),
    subExportFmt: GM_getValue(STORAGE_KEY_SUB_FMT, 'srt'),
    fabSide: GM_getValue(STORAGE_KEY_FAB_SIDE, 'right') === 'left' ? 'left' : 'right',
    fabBottom: Number(GM_getValue(STORAGE_KEY_FAB_BOTTOM, 120)),
    fabDockMode: readLocalPref(LS_KEY_DOCK_MODE, 'half') === 'full' ? 'full' : 'half',
    countdownStyle: readLocalPref(LS_KEY_COUNTDOWN_STYLE, 'ring') === 'text' ? 'text' : 'ring',
    dormancyMins: parseDormancyMins(readLocalPref(LS_KEY_DORMANCY_MINS, '5')),
    // 懒加载与休眠状态机
    isAwake: false,
    sleepWaitTimer: null,
    countdownInterval: null,
    countdownSec: -1,
    settingsOpen: false,
    lastBadgeCount: 0,
    // screenshots: { id, blob, thumbUrl, width, height, timestamp, timeText }
    screenshots: [],
    panelVisible: false,
    activeTab: 'screenshots', // 'screenshots' | 'subCapture' | 'subDownload'
    subtitleFold: false,
    previewZoom: 100, // 50 ~ 300, step 25
    topCropPct: Number(GM_getValue(STORAGE_KEY_TOP_CROP, 78)),
    bottomCropPct: Number(GM_getValue(STORAGE_KEY_BOTTOM_CROP, 96)),
    toastTimer: null,
    fpsPopoverOpen: false,
    lastSeekAt: 0,

    // 字幕状态
    subTracks: [],
    subTrackIdx: 0,
    subItems: [],
    subFilteredItems: [],
    subRenderedCount: 0,
    subFilter: '',
    subSearchTimer: null,
    subLoading: false,
    subBatchRunning: false,
    subVideoKey: '',
    lastCheckedSubIdx: -1,
  };

  if (isNaN(state.topCropPct) || state.topCropPct < 0 || state.topCropPct > 95) {
    state.topCropPct = 78;
  }
  if (isNaN(state.bottomCropPct) || state.bottomCropPct <= state.topCropPct || state.bottomCropPct > 100) {
    state.bottomCropPct = 96;
  }
  if (isNaN(state.fabBottom) || state.fabBottom < 12) {
    state.fabBottom = 120;
  }

  let mountedSsBtn = null;
  let mountedFrameBtn = null;
  let cachedPanel = null;
  let cachedFab = null;
  let cachedToast = null;

  let captureCanvas = null;
  let thumbCanvas = null;

  function getCaptureCanvas() {
    if (!captureCanvas) captureCanvas = document.createElement('canvas');
    return captureCanvas;
  }

  function getThumbCanvas() {
    if (!thumbCanvas) thumbCanvas = document.createElement('canvas');
    return thumbCanvas;
  }

  function releaseCanvases() {
    if (captureCanvas) {
      captureCanvas.width = 0;
      captureCanvas.height = 0;
      captureCanvas = null;
    }
    if (thumbCanvas) {
      thumbCanvas.width = 0;
      thumbCanvas.height = 0;
      thumbCanvas = null;
    }
  }

  // =========================================================================
  // 2. 样式注入
  // =========================================================================
  GM_addStyle(`
    /* 播放器控制栏按钮 */
    .bili-ext-ctrl-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 22px;
      padding: 0 7px;
      margin: 0 4px;
      border-radius: 4px;
      color: hsla(0, 0%, 100%, 0.92);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      user-select: none;
      transition: background-color 0.15s, color 0.15s;
      position: relative;
      line-height: 22px;
      vertical-align: middle;
    }
    .bili-ext-ctrl-btn.yt-mode {
      height: 100%;
      padding: 0 8px;
      margin: 0 2px;
      vertical-align: top;
      border-radius: 0;
    }
    .bili-ext-ctrl-btn:hover {
      background-color: rgba(255, 255, 255, 0.16);
      color: #00aeec;
    }
    .bili-ext-ctrl-btn svg {
      width: 15px;
      height: 15px;
      margin-right: 3px;
      fill: currentColor;
      flex-shrink: 0;
    }

    /* 逐帧设置气泡 */
    .bili-ext-fps-popover {
      position: absolute;
      bottom: 36px;
      right: 0;
      width: 240px;
      background: rgba(24, 25, 28, 0.96);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 8px;
      padding: 10px 12px;
      color: #e7e7e7;
      font-size: 12px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
      z-index: 100001;
      display: none;
      text-align: left;
      line-height: 1.5;
    }
    .bili-ext-ctrl-btn.yt-mode .bili-ext-fps-popover {
      bottom: 54px;
    }
    .bili-ext-fps-popover.open {
      display: block;
    }
    .bili-ext-fps-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 8px;
    }
    .bili-ext-fps-pills {
      display: flex;
      gap: 4px;
    }
    .bili-ext-fps-pill {
      padding: 2px 6px;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.1);
      color: #ccc;
      cursor: pointer;
      font-size: 11px;
    }
    .bili-ext-fps-pill.active {
      background: #00aeec;
      color: #fff;
      font-weight: 600;
    }
    .bili-ext-shortcut-tips {
      border-top: 1px solid rgba(255, 255, 255, 0.1);
      padding-top: 6px;
      font-size: 11px;
      color: #aaa;
    }
    .bili-ext-shortcut-tips div {
      display: flex;
      justify-content: space-between;
      margin: 2px 0;
    }
    .bili-ext-kbd {
      background: rgba(255, 255, 255, 0.12);
      padding: 0 4px;
      border-radius: 3px;
      color: #fff;
      font-family: monospace;
    }

    /* 播放器内提示 Toast */
    #bili-ext-player-toast {
      position: absolute;
      left: 50%;
      bottom: 68px;
      transform: translateX(-50%);
      background: rgba(0, 0, 0, 0.84);
      color: #fff;
      padding: 6px 14px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 500;
      pointer-events: none;
      z-index: 99998;
      opacity: 0;
      transition: opacity 0.12s ease;
      white-space: nowrap;
      border: 1px solid rgba(255, 255, 255, 0.12);
    }
    #bili-ext-player-toast.show {
      opacity: 1;
    }

    /* 贴边自动半隐藏 / 全图标悬浮球入口 */
    #bili-ext-fab {
      position: fixed;
      right: 0;
      bottom: 120px;
      box-sizing: border-box;
      padding: 3px 8px 3px 3px;
      border-radius: 999px 0 0 999px;
      background: rgba(24, 25, 28, 0.78);
      backdrop-filter: blur(6px);
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.32);
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-right: none;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      z-index: 100000;
      user-select: none;
      touch-action: none;
      opacity: 0.76;
      transform: translateX(50%);
      transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease, box-shadow 0.2s ease;
    }
    #bili-ext-fab.dock-left {
      left: 0;
      right: auto;
      padding: 3px 3px 3px 8px;
      border-radius: 0 999px 999px 0;
      border-right: 1px solid rgba(255, 255, 255, 0.1);
      border-left: none;
      transform: translateX(-50%);
    }
    #bili-ext-fab.dock-full {
      right: 14px;
      left: auto;
      padding: 3px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      transform: translateX(0);
      opacity: 0.88;
    }
    #bili-ext-fab.dock-full.dock-left {
      left: 14px;
      right: auto;
      transform: translateX(0);
    }
    #bili-ext-fab:hover,
    #bili-ext-fab.active {
      opacity: 1;
      transform: translateX(0);
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.42);
    }
    #bili-ext-fab.dragging {
      transition: none;
      opacity: 1;
      transform: none;
      padding: 3px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      cursor: grabbing;
    }
    .bili-ext-fab-icon {
      position: relative;
      width: 30px;
      height: 30px;
      border-radius: 50%;
      background: linear-gradient(135deg, #00aeec, #008ac5);
      color: #fff;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 1px 4px rgba(0, 174, 236, 0.35);
      transition: background 0.25s ease, transform 0.15s ease, box-shadow 0.25s ease;
      pointer-events: none;
    }
    #bili-ext-fab.dormant .bili-ext-fab-icon {
      background: linear-gradient(135deg, #6b7078, #4d5159);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
    }
    #bili-ext-fab:hover .bili-ext-fab-icon {
      transform: scale(1.04);
    }
    #bili-ext-fab .bili-ext-fab-svg {
      width: 16px;
      height: 16px;
      fill: currentColor;
      pointer-events: none;
      transition: opacity 0.18s ease, transform 0.18s ease;
    }
    #bili-ext-fab.counting .bili-ext-fab-svg {
      opacity: 0;
      transform: scale(0.7);
    }
    .bili-ext-fab-countdown {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 13px;
      font-weight: 700;
      line-height: 1;
      color: #fff;
      pointer-events: none;
      opacity: 0;
      transform: scale(0.75);
      transition: opacity 0.15s ease, transform 0.18s ease;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
    }
    #bili-ext-fab.counting .bili-ext-fab-countdown {
      opacity: 1;
      transform: scale(1);
    }
    #bili-ext-fab.counting:not(.dock-full):not(:hover):not(.active) .bili-ext-fab-countdown {
      transform: translateX(-5px) scale(1);
    }
    #bili-ext-fab.counting.dock-left:not(.dock-full):not(:hover):not(.active) .bili-ext-fab-countdown {
      transform: translateX(5px) scale(1);
    }
    .bili-ext-fab-ring {
      position: absolute;
      inset: -1px;
      width: 32px;
      height: 32px;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.15s ease;
    }
    #bili-ext-fab.counting.ring-mode.dock-full .bili-ext-fab-ring.full-ring,
    #bili-ext-fab.counting.ring-mode:not(.dock-full) .bili-ext-fab-ring.half-ring {
      opacity: 1;
    }
    #bili-ext-fab.dock-left .bili-ext-fab-ring.half-ring {
      transform: scaleX(-1);
    }
    .bili-ext-fab-ring-path {
      fill: none;
      stroke: rgba(255, 255, 255, 0.94);
      stroke-width: 2.5;
      stroke-linecap: round;
      transition: stroke-dashoffset 0.92s linear;
    }
    @keyframes bili-ext-badge-jelly {
      0% { transform: scale(1); }
      45% { transform: scale(1.22); }
      100% { transform: scale(1); }
    }
    #bili-ext-fab-badge {
      position: absolute;
      top: -4px;
      left: -4px;
      min-width: 16px;
      height: 16px;
      padding: 0 4px;
      border-radius: 8px;
      background: #fb7299;
      color: #fff;
      font-size: 10px;
      font-weight: 700;
      line-height: 16px;
      text-align: center;
      border: 1.5px solid #18191c;
      pointer-events: none;
      opacity: 0;
      transform: scale(0);
      transition: transform 200ms cubic-bezier(0.4, 0.0, 0.2, 1), opacity 200ms cubic-bezier(0.4, 0.0, 0.2, 1);
    }
    #bili-ext-fab.dock-left #bili-ext-fab-badge {
      left: auto;
      right: -4px;
    }
    #bili-ext-fab-badge.show {
      opacity: 1;
      transform: scale(1);
    }
    #bili-ext-fab-badge.show.bump {
      animation: bili-ext-badge-jelly 150ms cubic-bezier(0.4, 0.0, 0.2, 1);
    }

    /* 主面板（1:1.618 黄金分割比 380x615 + 200ms 微幅缩放淡入） */
    #bili-ext-ss-panel {
      position: fixed;
      bottom: 68px;
      right: 16px;
      width: 380px;
      height: min(615px, calc(100vh - 90px));
      background: rgba(24, 25, 28, 0.96);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 12px;
      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
      color: #f1f2f3;
      z-index: 99999;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      opacity: 0;
      transform: scale(0.96);
      pointer-events: none;
      visibility: hidden;
      transition: opacity 200ms cubic-bezier(0.4, 0.0, 0.2, 1), transform 200ms cubic-bezier(0.4, 0.0, 0.2, 1), visibility 200ms;
    }
    #bili-ext-ss-panel.dock-left {
      left: 16px;
      right: auto;
    }
    #bili-ext-ss-panel.visible {
      opacity: 1;
      transform: scale(1);
      pointer-events: auto;
      visibility: visible;
    }

    .bili-ext-ss-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 12px;
      background: rgba(255, 255, 255, 0.04);
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 13px;
      font-weight: 600;
    }
    .bili-ext-ss-header-actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .bili-ext-btn-sm {
      padding: 4px 8px;
      border-radius: 5px;
      border: none;
      background: rgba(255, 255, 255, 0.1);
      color: #e5e5e5;
      font-size: 12px;
      cursor: pointer;
    }
    .bili-ext-btn-sm:hover {
      background: rgba(255, 255, 255, 0.2);
    }
    .bili-ext-btn-sm.primary {
      background: #00aeec;
      color: #fff;
    }
    .bili-ext-btn-sm.primary:hover {
      background: #009cd6;
    }
    .bili-ext-btn-sm.danger:hover {
      background: #f56c6c;
      color: #fff;
    }

    .bili-ext-gear-btn {
      padding: 4px 6px;
      font-size: 13px;
      line-height: 1;
    }
    /* 顶部设置浮层 */
    .bili-ext-settings-popover {
      position: absolute;
      top: 44px;
      right: 10px;
      width: 262px;
      background: rgba(28, 30, 35, 0.96);
      backdrop-filter: blur(10px);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 10px;
      padding: 10px 12px;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.52);
      z-index: 20;
      opacity: 0;
      transform: translateY(-4px) scale(0.97);
      pointer-events: none;
      visibility: hidden;
      transition: opacity 160ms ease, transform 160ms ease, visibility 160ms;
    }
    .bili-ext-settings-popover.open {
      opacity: 1;
      transform: translateY(0) scale(1);
      pointer-events: auto;
      visibility: visible;
    }
    .bili-ext-setting-group + .bili-ext-setting-group {
      margin-top: 10px;
      padding-top: 9px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
    }
    .bili-ext-setting-title {
      font-size: 11px;
      font-weight: 600;
      color: #9ea3ab;
      margin-bottom: 6px;
    }
    .bili-ext-setting-opts {
      display: flex;
      gap: 6px;
    }
    .bili-ext-setting-opt {
      flex: 1;
      padding: 5px 6px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(255, 255, 255, 0.05);
      color: #d7d9dd;
      font-size: 11px;
      text-align: center;
      cursor: pointer;
      transition: background 0.15s, border-color 0.15s, color 0.15s;
    }
    .bili-ext-setting-opt:hover {
      background: rgba(255, 255, 255, 0.12);
    }
    .bili-ext-setting-opt.active {
      background: rgba(0, 174, 236, 0.22);
      border-color: #00aeec;
      color: #fff;
      font-weight: 600;
    }

    /* 顶部三大独立入口 Tab + 滑动指示条 */
    .bili-ext-tabs {
      position: relative;
      display: flex;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(255, 255, 255, 0.02);
    }
    .bili-ext-tab {
      flex: 1;
      text-align: center;
      padding: 9px 0;
      font-size: 12px;
      font-weight: 600;
      color: #9ea3ab;
      cursor: pointer;
      transition: color 0.15s;
      user-select: none;
    }
    .bili-ext-tab:hover {
      color: #e5e5e5;
    }
    .bili-ext-tab.active {
      color: #00aeec;
    }
    .bili-ext-tab-indicator {
      position: absolute;
      left: 0;
      bottom: 0;
      width: 33.3333%;
      height: 2px;
      background: #00aeec;
      transition: transform 250ms cubic-bezier(0.25, 1, 0.5, 1);
      pointer-events: none;
    }

    /* 统一高度容器 + iOS 横向滑动切换 */
    .bili-ext-tabs-viewport {
      position: relative;
      width: 100%;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }
    .bili-ext-tabs-track {
      display: flex;
      width: 300%;
      height: 100%;
      transition: transform 250ms cubic-bezier(0.25, 1, 0.5, 1);
      will-change: transform;
    }
    .bili-ext-tab-body {
      display: flex;
      flex-direction: column;
      flex: 0 0 33.3333%;
      width: 33.3333%;
      height: 100%;
      min-height: 0;
      overflow: hidden;
    }

    /* 字幕折叠与双节点滑块控制区（位于预览区下方） */
    .bili-ext-ss-controls {
      padding: 8px 12px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(255, 255, 255, 0.02);
    }
    /* 图片预览缩放控制栏 */
    .bili-ext-zoom-bar {
      padding: 7px 12px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(255, 255, 255, 0.025);
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      color: #c9ccd1;
    }
    .bili-ext-zoom-actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .bili-ext-zoom-btn {
      min-width: 28px;
      height: 24px;
      padding: 0 7px;
      border-radius: 5px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.08);
      color: #f1f2f3;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      transition: background 0.15s, border-color 0.15s;
    }
    .bili-ext-zoom-btn svg {
      width: 13px;
      height: 13px;
      flex-shrink: 0;
    }
    .bili-ext-zoom-btn:hover:not(:disabled) {
      background: rgba(0, 174, 236, 0.28);
      border-color: rgba(0, 174, 236, 0.65);
    }
    .bili-ext-zoom-btn:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }
    .bili-ext-zoom-val {
      min-width: 40px;
      text-align: center;
      font-family: monospace;
      font-size: 12px;
      color: #fff;
      font-weight: 600;
    }
    .bili-ext-switch-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
    }
    .bili-ext-switch {
      position: relative;
      display: inline-block;
      width: 34px;
      height: 18px;
      cursor: pointer;
    }
    .bili-ext-switch input {
      opacity: 0;
      width: 0;
      height: 0;
    }
    .bili-ext-switch-slider {
      position: absolute;
      inset: 0;
      background-color: rgba(255, 255, 255, 0.22);
      border-radius: 18px;
      transition: 0.2s;
    }
    .bili-ext-switch-slider::before {
      content: "";
      position: absolute;
      height: 14px;
      width: 14px;
      left: 2px;
      bottom: 2px;
      background-color: #fff;
      border-radius: 50%;
      transition: 0.2s;
    }
    .bili-ext-switch input:checked + .bili-ext-switch-slider {
      background-color: #00aeec;
    }
    .bili-ext-switch input:checked + .bili-ext-switch-slider::before {
      transform: translateX(16px);
    }

    /* 双节点范围滑块 */
    .bili-ext-range-wrap {
      margin-top: 10px;
      display: none;
    }
    .bili-ext-range-wrap.active {
      display: block;
    }
    .bili-ext-range-labels {
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: #b5b8bd;
      margin-bottom: 8px;
    }
    .bili-ext-range-labels span b {
      color: #fff;
      font-weight: 600;
    }
    .bili-ext-range-track {
      position: relative;
      height: 6px;
      background: rgba(255, 255, 255, 0.16);
      border-radius: 3px;
      margin: 10px 6px 6px;
      cursor: pointer;
      touch-action: none;
    }
    .bili-ext-range-fill {
      position: absolute;
      top: 0;
      bottom: 0;
      background: linear-gradient(90deg, #00aeec, #fb7299);
      border-radius: 3px;
      pointer-events: none;
    }
    .bili-ext-range-thumb {
      position: absolute;
      top: 50%;
      width: 14px;
      height: 14px;
      border-radius: 50%;
      transform: translate(-50%, -50%);
      cursor: grab;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.6);
      border: 2px solid #fff;
      touch-action: none;
    }
    .bili-ext-range-thumb:active {
      cursor: grabbing;
      transform: translate(-50%, -50%) scale(1.15);
    }
    .bili-ext-range-thumb.left {
      background: #00aeec;
      z-index: 2;
    }
    .bili-ext-range-thumb.right {
      background: #fb7299;
      z-index: 3;
    }
    .bili-ext-range-hint {
      font-size: 11px;
      color: #8c9096;
      margin-top: 4px;
      line-height: 1.35;
    }

    /* 截图列表容器（正序：早在上，晚在下） */
    .bili-ext-ss-list {
      flex: 1;
      overflow-y: auto;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-height: 0;
      contain: layout style;
    }
    .bili-ext-ss-list.folded {
      gap: 0;
    }
    .bili-ext-ss-list::-webkit-scrollbar,
    .bili-ext-sub-list::-webkit-scrollbar,
    .bili-ext-dl-preview::-webkit-scrollbar {
      width: 6px;
    }
    .bili-ext-ss-list::-webkit-scrollbar-thumb,
    .bili-ext-sub-list::-webkit-scrollbar-thumb,
    .bili-ext-dl-preview::-webkit-scrollbar-thumb {
      background: rgba(255, 255, 255, 0.2);
      border-radius: 3px;
    }

    .bili-ext-ss-empty {
      text-align: center;
      color: #8c9096;
      font-size: 12px;
      padding: 28px 10px;
      line-height: 1.6;
    }

    .bili-ext-ss-item {
      position: relative;
      border-radius: 6px;
      overflow: hidden;
      background: #000;
      flex-shrink: 0;
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .bili-ext-ss-list.folded .bili-ext-ss-item {
      border-radius: 0;
      border-left: none;
      border-right: none;
      border-top: none;
      border-bottom: 1px dashed rgba(255, 255, 255, 0.14);
    }
    .bili-ext-ss-list.folded .bili-ext-ss-item:first-child {
      border-top-left-radius: 6px;
      border-top-right-radius: 6px;
    }
    .bili-ext-ss-list.folded .bili-ext-ss-item:last-child {
      border-bottom-left-radius: 6px;
      border-bottom-right-radius: 6px;
      border-bottom: none;
    }

    .bili-ext-ss-zoom-viewport {
      position: relative;
      width: 100%;
      overflow: hidden;
      display: flex;
      align-items: flex-end;
      justify-content: center;
    }
    .bili-ext-ss-crop-box {
      position: relative;
      width: 100%;
      overflow: hidden;
      transform-origin: center bottom;
      will-change: transform;
      flex-shrink: 0;
    }
    .bili-ext-ss-crop-box img {
      display: block;
      width: 100%;
      height: auto;
      user-select: none;
      pointer-events: none;
    }

    .bili-ext-ss-badge {
      position: absolute;
      left: 6px;
      top: 6px;
      background: rgba(0, 0, 0, 0.65);
      color: #fff;
      font-size: 10px;
      padding: 1px 5px;
      border-radius: 3px;
      pointer-events: none;
    }
    .bili-ext-ss-item-actions {
      position: absolute;
      right: 6px;
      top: 6px;
      display: flex;
      gap: 4px;
      opacity: 0;
      transition: opacity 0.15s;
    }
    .bili-ext-ss-item:hover .bili-ext-ss-item-actions {
      opacity: 1;
    }
    .bili-ext-ss-mini-btn {
      background: rgba(0, 0, 0, 0.72);
      color: #fff;
      border: 1px solid rgba(255, 255, 255, 0.18);
      border-radius: 4px;
      padding: 2px 6px;
      font-size: 11px;
      cursor: pointer;
    }
    .bili-ext-ss-mini-btn:hover {
      background: #00aeec;
      border-color: #00aeec;
    }
    .bili-ext-ss-mini-btn.del:hover {
      background: #f56c6c;
      border-color: #f56c6c;
    }

    /* 字幕快截 & 字幕下载 Tab 样式 */
    .bili-ext-sub-toolbar {
      padding: 10px 12px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      display: flex;
      flex-direction: column;
      gap: 8px;
      background: rgba(255, 255, 255, 0.02);
    }
    .bili-ext-sub-row {
      display: flex;
      gap: 6px;
      align-items: center;
    }
    .bili-ext-select,
    .bili-ext-input {
      flex: 1;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 5px;
      color: #f1f2f3;
      font-size: 12px;
      padding: 5px 8px;
      outline: none;
    }
    .bili-ext-select option {
      background: #1f2024;
      color: #f1f2f3;
    }
    .bili-ext-input:focus,
    .bili-ext-select:focus {
      border-color: #00aeec;
    }
    .bili-ext-sub-list {
      flex: 1;
      overflow-y: auto;
      padding: 6px 8px;
      min-height: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
      contain: layout style;
    }
    .bili-ext-sub-item {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      padding: 6px 8px;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid transparent;
      font-size: 12px;
      line-height: 1.45;
      cursor: pointer;
      content-visibility: auto;
      contain-intrinsic-size: 0 34px;
    }
    .bili-ext-sub-item:hover {
      background: rgba(255, 255, 255, 0.07);
    }
    .bili-ext-sub-item.selected {
      background: rgba(0, 174, 236, 0.14);
      border-color: rgba(0, 174, 236, 0.45);
    }
    .bili-ext-sub-item input[type="checkbox"] {
      margin-top: 3px;
      accent-color: #00aeec;
      cursor: pointer;
    }
    .bili-ext-sub-time {
      color: #00aeec;
      font-family: monospace;
      font-size: 11px;
      flex-shrink: 0;
      margin-top: 1px;
    }
    .bili-ext-sub-time:hover {
      text-decoration: underline;
    }
    .bili-ext-sub-text {
      color: #e7e7e7;
      word-break: break-word;
      flex: 1;
    }

    /* 独立字幕下载 Tab */
    .bili-ext-dl-panel {
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      flex: 1;
      min-height: 0;
    }
    .bili-ext-dl-meta {
      font-size: 12px;
      color: #b5b8bd;
      display: flex;
      justify-content: space-between;
    }
    .bili-ext-dl-preview {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      background: rgba(0, 0, 0, 0.35);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 6px;
      padding: 8px 10px;
      font-size: 12px;
      line-height: 1.55;
      color: #d7d9dd;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .bili-ext-dl-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 6px;
    }
    .bili-ext-dl-fmt-btn {
      padding: 8px 4px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.06);
      color: #f1f2f3;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      text-align: center;
      transition: background 0.15s, border-color 0.15s;
    }
    .bili-ext-dl-fmt-btn:hover:not(:disabled) {
      background: #00aeec;
      border-color: #00aeec;
      color: #fff;
    }
    .bili-ext-dl-fmt-btn:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }
    .bili-ext-dl-fmt-sub {
      display: block;
      font-size: 10px;
      font-weight: 400;
      color: #9ea3ab;
      margin-top: 2px;
    }
    .bili-ext-dl-fmt-btn:hover:not(:disabled) .bili-ext-dl-fmt-sub {
      color: rgba(255, 255, 255, 0.85);
    }

    /* 底部操作栏 */
    .bili-ext-ss-footer {
      padding: 10px 12px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      display: flex;
      gap: 8px;
      background: rgba(255, 255, 255, 0.03);
      align-items: center;
    }
    .bili-ext-ss-footer button {
      flex: 1;
      padding: 7px 6px;
      border-radius: 6px;
      border: none;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    .bili-ext-ss-footer button:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .bili-ext-btn-stitch {
      background: linear-gradient(135deg, #00aeec, #008ac5);
      color: #fff;
    }
    .bili-ext-btn-zip {
      background: linear-gradient(135deg, #2fb886, #229a6f);
      color: #fff;
    }
    .bili-ext-btn-zip:hover:not(:disabled) {
      filter: brightness(1.08);
    }
    .bili-ext-btn-copy {
      background: rgba(255, 255, 255, 0.12);
      color: #f1f2f3;
    }
    .bili-ext-btn-copy:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.2);
    }
  `);

  // =========================================================================
  // 3. 平台适配与通用工具函数
  // =========================================================================
  function gmFetchJson(url) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'json',
        onload: (res) => {
          if (res.status >= 200 && res.status < 300) {
            try {
              const data = res.response || JSON.parse(res.responseText);
              resolve(data);
            } catch (e) {
              reject(e);
            }
          } else {
            reject(new Error(`HTTP ${res.status}`));
          }
        },
        onerror: reject,
      });
    });
  }

  function getVideoElement() {
    if (IS_YOUTUBE) {
      return (
        document.querySelector('#movie_player video.html5-main-video') ||
        document.querySelector('video.html5-main-video') ||
        document.querySelector('#shorts-player video')
      );
    }
    return (
      document.querySelector('.bpx-player-video-wrap video') ||
      document.querySelector('.bilibili-player-video video') ||
      document.querySelector('video')
    );
  }

  function getPlayerContainer() {
    if (IS_YOUTUBE) {
      return (
        document.querySelector('#movie_player') ||
        document.querySelector('#shorts-player') ||
        document.body
      );
    }
    return (
      document.querySelector('.bpx-player-container') ||
      document.querySelector('.bilibili-player-area') ||
      document.body
    );
  }

  function getControlRightBar() {
    if (IS_YOUTUBE) {
      return document.querySelector('#movie_player .ytp-right-controls');
    }
    return (
      document.querySelector('.bpx-player-control-bottom-right') ||
      document.querySelector('.bilibili-player-video-control-bottom-right')
    );
  }

  function formatTime(seconds, withMs = true) {
    if (!isFinite(seconds) || seconds < 0) return withMs ? '00:00.000' : '00:00';
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 1000);
    const pad2 = (n) => String(n).padStart(2, '0');
    const pad3 = (n) => String(n).padStart(3, '0');
    const base = hrs > 0 ? `${hrs}:${pad2(mins)}:${pad2(secs)}` : `${pad2(mins)}:${pad2(secs)}`;
    return withMs ? `${base}.${pad3(ms)}` : base;
  }

  function showToast(text) {
    const container = getPlayerContainer();
    if (!cachedToast) {
      cachedToast = document.createElement('div');
      cachedToast.id = 'bili-ext-player-toast';
    }
    if (cachedToast.parentElement !== container) {
      container.appendChild(cachedToast);
    }
    cachedToast.textContent = text;
    cachedToast.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      cachedToast.classList.remove('show');
    }, 1200);
  }

  function isEditableTarget(target) {
    if (!target) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  function getVideoTitleRaw() {
    if (IS_YOUTUBE) {
      return (
        document.querySelector('h1.ytd-watch-metadata yt-formatted-string')?.textContent?.trim() ||
        document.title.replace(/\s*-\s*YouTube$/, '').trim() ||
        'youtube_video'
      );
    }
    return (
      document.querySelector('.video-title')?.textContent?.trim() ||
      document.title.replace(/_哔哩哔哩.*$/, '').trim() ||
      'bilibili_video'
    );
  }

  function getVideoTitleSafe() {
    return getVideoTitleRaw().replace(/[\\/:*?"<>|]/g, '_').slice(0, 48);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  let crc32TableCache = null;
  function getCrc32Table() {
    if (crc32TableCache) return crc32TableCache;
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    crc32TableCache = table;
    return table;
  }

  function computeCrc32(bytes) {
    const table = getCrc32Table();
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  // 零依赖纯 JS 无压缩 (STORE) ZIP 打包：PNG 本身已压缩，无压缩打包速度极快且零内存拷贝峰值
  async function buildZipBlob(entries) {
    const encoder = new TextEncoder();
    const now = new Date();
    const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
    const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = encoder.encode(entry.name);
      const buf = await entry.blob.arrayBuffer();
      const crc = computeCrc32(new Uint8Array(buf));
      const size = buf.byteLength;

      const lh = new ArrayBuffer(30 + nameBytes.length);
      const lhv = new DataView(lh);
      lhv.setUint32(0, 0x04034b50, true);
      lhv.setUint16(4, 20, true);
      lhv.setUint16(6, 0x0800, true); // UTF-8 文件名
      lhv.setUint16(8, 0, true);      // STORE
      lhv.setUint16(10, dosTime, true);
      lhv.setUint16(12, dosDate, true);
      lhv.setUint32(14, crc, true);
      lhv.setUint32(18, size, true);
      lhv.setUint32(22, size, true);
      lhv.setUint16(26, nameBytes.length, true);
      lhv.setUint16(28, 0, true);
      new Uint8Array(lh, 30).set(nameBytes);

      localParts.push(new Uint8Array(lh), entry.blob);

      const ch = new ArrayBuffer(46 + nameBytes.length);
      const chv = new DataView(ch);
      chv.setUint32(0, 0x02014b50, true);
      chv.setUint16(4, 20, true);
      chv.setUint16(6, 20, true);
      chv.setUint16(8, 0x0800, true);
      chv.setUint16(10, 0, true);
      chv.setUint16(12, dosTime, true);
      chv.setUint16(14, dosDate, true);
      chv.setUint32(16, crc, true);
      chv.setUint32(20, size, true);
      chv.setUint32(24, size, true);
      chv.setUint16(28, nameBytes.length, true);
      chv.setUint16(30, 0, true);
      chv.setUint16(32, 0, true);
      chv.setUint16(34, 0, true);
      chv.setUint16(36, 0, true);
      chv.setUint32(38, 0, true);
      chv.setUint32(42, offset, true);
      new Uint8Array(ch, 46).set(nameBytes);

      centralParts.push(new Uint8Array(ch));
      offset += 30 + nameBytes.length + size;
    }

    const centralSize = centralParts.reduce((sum, part) => sum + part.byteLength, 0);
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return new Blob([...localParts, ...centralParts, new Uint8Array(eocd)], { type: 'application/zip' });
  }

  async function exportScreenshotsAsZip(items, zipTag = '截图') {
    if (!items || items.length === 0) {
      showToast('暂无可打包下载的截图');
      return;
    }
    try {
      showToast(`正在打包 ${items.length} 张图片为 ZIP...`);
      const padLen = Math.max(3, String(items.length).length);
      const entries = items.map((ss, idx) => {
        const num = String(idx + 1).padStart(padLen, '0');
        const safeTime = (ss.timeText || '00-00').replace(/[:]/g, '-');
        const subHint = ss.subtitleText
          ? '_' + ss.subtitleText.replace(/[\\/:*?"<>|\r\n]+/g, '').trim().slice(0, 18)
          : '';
        return {
          name: `${num}_${safeTime}${subHint}.png`,
          blob: ss.blob,
        };
      });
      const zipBlob = await buildZipBlob(entries);
      const filename = `${getVideoTitleSafe()}_${zipTag}_${items.length}张.zip`;
      downloadBlob(zipBlob, filename);
      showToast(`已打包下载 ${items.length} 张图片 (ZIP)`);
    } catch (err) {
      console.error('[BiliExt] ZIP 打包失败:', err);
      showToast('ZIP 打包失败：' + (err.message || '未知错误'));
    }
  }

  // =========================================================================
  // 4. 功能一：逐帧播放 & 快捷键（含 Shift+S 快捷截图）
  // =========================================================================
  function seekByDelta(deltaSeconds, label) {
    const now = performance.now();
    if (now - state.lastSeekAt < 45) return;
    state.lastSeekAt = now;

    const video = getVideoElement();
    if (!video || !isFinite(video.duration)) return;

    if (state.autoPause && !video.paused) {
      video.pause();
    }

    const nextTime = Math.max(0, Math.min(video.duration, video.currentTime + deltaSeconds));
    video.currentTime = nextTime;
    showToast(`${label}  (${formatTime(nextTime)})`);
  }

  function stepFrames(frameCount) {
    const delta = frameCount / state.fps;
    const sign = frameCount > 0 ? '+' : '';
    const arrow = frameCount > 0 ? '▶' : '◀';
    seekByDelta(delta, `${arrow} ${sign}${frameCount} 帧`);
  }

  function stepSeconds(seconds) {
    const sign = seconds > 0 ? '+' : '';
    const arrow = seconds > 0 ? '▶' : '◀';
    seekByDelta(seconds, `${arrow} ${sign}${seconds} 秒`);
  }

  window.addEventListener(
    'keydown',
    (e) => {
      if (isEditableTarget(e.target) || e.altKey) return;

      const hasShift = e.shiftKey;
      const hasCtrl = e.ctrlKey || e.metaKey;

      if (hasShift && !hasCtrl && (e.code === 'KeyS' || e.key === 's' || e.key === 'S')) {
        if (e.repeat) return;
        const video = getVideoElement();
        if (video && video.videoWidth > 0) {
          e.preventDefault();
          e.stopPropagation();
          captureVideoFrame();
        }
        return;
      }

      const isLeft = e.key === 'ArrowLeft';
      const isRight = e.key === 'ArrowRight';
      if (!isLeft && !isRight) return;

      const dir = isRight ? 1 : -1;

      if (hasShift && hasCtrl) {
        e.preventDefault();
        e.stopPropagation();
        stepSeconds(dir * 1);
      } else if (hasCtrl && !hasShift) {
        e.preventDefault();
        e.stopPropagation();
        stepFrames(dir * 5);
      } else if (hasShift && !hasCtrl) {
        e.preventDefault();
        e.stopPropagation();
        stepFrames(dir * 1);
      }
    },
    true
  );

  // =========================================================================
  // 5. AI/CC 字幕拉取与多格式导出（SRT / ASS / MD / TXT）
  // =========================================================================
  async function fetchBilibiliSubTracks() {
    const u = new URL(location.href);
    const bvMatch = u.pathname.match(/\/video\/(BV[\w]+)/i);
    let bvid = bvMatch ? bvMatch[1] : unsafeWindow.__INITIAL_STATE__?.bvid || '';
    let cid = unsafeWindow.__INITIAL_STATE__?.cid || 0;

    if (!bvid && unsafeWindow.__INITIAL_STATE__?.epInfo?.bvid) {
      bvid = unsafeWindow.__INITIAL_STATE__.epInfo.bvid;
      cid = unsafeWindow.__INITIAL_STATE__.epInfo.cid;
    }

    if (!bvid) throw new Error('未识别到当前 B 站视频 BVID');

    if (!cid) {
      const viewRes = await fetch(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, {
        credentials: 'include',
      }).then((r) => r.json());
      const p = Math.max(1, Number(u.searchParams.get('p') || 1));
      const pages = viewRes?.data?.pages || [];
      cid = pages[p - 1]?.cid || viewRes?.data?.cid || 0;
    }

    if (!cid) throw new Error('未获取到视频 CID');

    const playerRes = await fetch(
      `https://api.bilibili.com/x/player/wbi/v2?bvid=${bvid}&cid=${cid}`,
      { credentials: 'include' }
    ).then((r) => r.json());

    const rawSubs = playerRes?.data?.subtitle?.subtitles || [];
    if (rawSubs.length === 0) {
      throw new Error('当前视频无可用 AI/CC 字幕（请确认已登录 B 站账号）');
    }

    return rawSubs.map((s) => {
      let subUrl = s.subtitle_url || '';
      if (subUrl.startsWith('//')) subUrl = 'https:' + subUrl;
      return {
        label: s.lan_doc || s.lan || '字幕',
        lang: s.lan || '',
        url: subUrl,
        isAuto: s.type === 1 || (s.lan_doc || '').includes('自动'),
      };
    });
  }

  async function fetchBilibiliSubItems(track) {
    const json = await gmFetchJson(track.url);
    const body = json?.body || [];
    return body
      .filter((item) => item && typeof item.content === 'string' && item.content.trim() !== '')
      .map((item, idx) => {
        const from = Number(item.from) || 0;
        const to = Number(item.to) || from + 1;
        const text = item.content.trim();
        return {
          idx,
          from,
          to,
          text,
          textLower: text.toLowerCase(),
          timeLabel: formatTime(from, false),
          selected: false,
        };
      });
  }

  async function fetchYouTubeSubTracks() {
    const videoId = new URL(location.href).searchParams.get('v') || '';
    let playerResp = null;

    try {
      const mp = unsafeWindow.document.querySelector('#movie_player');
      if (mp && typeof mp.getPlayerResponse === 'function') {
        const resp = mp.getPlayerResponse();
        if (!videoId || resp?.videoDetails?.videoId === videoId) {
          playerResp = resp;
        }
      }
    } catch (_) {}

    if (!playerResp) {
      const html = await fetch(location.href, { credentials: 'include' }).then((r) => r.text());
      const marker = 'ytInitialPlayerResponse = ';
      const start = html.indexOf(marker);
      if (start !== -1) {
        const sub = html.slice(start + marker.length);
        const end = sub.indexOf(';</script>');
        const jsonStr = end !== -1 ? sub.slice(0, end) : sub.split(';var ')[0];
        playerResp = JSON.parse(jsonStr);
      }
    }

    const tracks = playerResp?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    if (tracks.length === 0) {
      throw new Error('当前 YouTube 视频没有可用字幕');
    }

    return tracks.map((t) => ({
      label: `${t.name?.simpleText || t.languageCode}${t.kind === 'asr' ? ' (自动生成)' : ''}`,
      lang: t.languageCode || '',
      url: t.baseUrl + (t.baseUrl.includes('?') ? '&' : '?') + 'fmt=json3',
      isAuto: t.kind === 'asr',
    }));
  }

  async function fetchYouTubeSubItems(track) {
    const json = await fetch(track.url, { credentials: 'include' }).then((r) => r.json());
    const events = json?.events || [];
    const items = [];
    let idx = 0;

    for (const ev of events) {
      if (!ev.segs || ev.tStartMs == null) continue;
      const text = ev.segs
        .map((s) => s.utf8 || '')
        .join('')
        .replace(/\n+/g, ' ')
        .trim();
      if (!text) continue;
      const from = ev.tStartMs / 1000;
      const to = (ev.tStartMs + (ev.dDurationMs || 2000)) / 1000;
      items.push({
        idx: idx++,
        from,
        to,
        text,
        textLower: text.toLowerCase(),
        timeLabel: formatTime(from, false),
        selected: false,
      });
    }
    return items;
  }

  async function loadCurrentVideoSubtitles(forceReload = false) {
    const key = location.href;
    if (!forceReload && state.subVideoKey === key && state.subItems.length > 0) {
      renderSubtitlesTab();
      renderSubDownloadTab();
      return;
    }

    state.subLoading = true;
    state.subItems = [];
    state.subTracks = [];
    state.lastCheckedSubIdx = -1;
    renderSubtitlesTab();
    renderSubDownloadTab();

    try {
      const tracks = IS_YOUTUBE ? await fetchYouTubeSubTracks() : await fetchBilibiliSubTracks();
      state.subTracks = tracks;
      state.subTrackIdx = 0;
      state.subVideoKey = key;

      const items = IS_YOUTUBE
        ? await fetchYouTubeSubItems(tracks[0])
        : await fetchBilibiliSubItems(tracks[0]);

      state.subItems = items;
      showToast(`已加载 ${items.length} 条字幕`);
    } catch (err) {
      console.error('[BiliExt] 加载字幕失败:', err);
      showToast(err.message || '加载字幕失败');
    } finally {
      state.subLoading = false;
      renderSubtitlesTab();
      renderSubDownloadTab();
    }
  }

  async function switchSubtitleTrack(trackIdx) {
    const track = state.subTracks[trackIdx];
    if (!track) return;
    state.subTrackIdx = trackIdx;
    state.subLoading = true;
    state.subItems = [];
    state.lastCheckedSubIdx = -1;
    renderSubtitlesTab();
    renderSubDownloadTab();

    try {
      state.subItems = IS_YOUTUBE
        ? await fetchYouTubeSubItems(track)
        : await fetchBilibiliSubItems(track);
    } catch (err) {
      showToast('切换字幕轨道失败');
    } finally {
      state.subLoading = false;
      renderSubtitlesTab();
      renderSubDownloadTab();
    }
  }

  function formatSrtTime(sec) {
    const s = Math.max(0, sec);
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = Math.floor(s % 60);
    const ms = Math.floor((s % 1) * 1000);
    const p2 = (n) => String(n).padStart(2, '0');
    const p3 = (n) => String(n).padStart(3, '0');
    return `${p2(hrs)}:${p2(mins)}:${p2(secs)},${p3(ms)}`;
  }

  function formatAssTime(sec) {
    const s = Math.max(0, sec);
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = Math.floor(s % 60);
    const cs = Math.floor((s % 1) * 100);
    const p2 = (n) => String(n).padStart(2, '0');
    return `${hrs}:${p2(mins)}:${p2(secs)}.${p2(cs)}`;
  }

  function exportSubtitlesFile(fmtOverride = null) {
    if (state.subItems.length === 0) {
      showToast('请先拉取字幕');
      return;
    }
    const fmt = fmtOverride || state.subExportFmt;
    const items = state.subItems;
    const trackLabel = state.subTracks[state.subTrackIdx]?.label || 'sub';
    const titleRaw = getVideoTitleRaw();
    let content = '';
    let mime = 'text/plain;charset=utf-8';

    if (fmt === 'srt') {
      content = items
        .map((it, i) => `${i + 1}\n${formatSrtTime(it.from)} --> ${formatSrtTime(it.to)}\n${it.text}\n`)
        .join('\n');
    } else if (fmt === 'ass') {
      const header = [
        '[Script Info]',
        `Title: ${titleRaw}`,
        'ScriptType: v4.00+',
        'WrapStyle: 0',
        'ScaledBorderAndShadow: yes',
        'PlayResX: 1920',
        'PlayResY: 1080',
        '',
        '[V4+ Styles]',
        'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
        'Style: Default,Microsoft YaHei,54,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,2.5,1,2,20,20,36,1',
        '',
        '[Events]',
        'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      ].join('\n');
      const dialogues = items
        .map((it) => `Dialogue: 0,${formatAssTime(it.from)},${formatAssTime(it.to)},Default,,0,0,0,,${it.text.replace(/\r?\n/g, '\\N')}`)
        .join('\n');
      content = `${header}\n${dialogues}\n`;
    } else if (fmt === 'md') {
      mime = 'text/markdown;charset=utf-8';
      const lines = items.map((it) => `- **[${formatTime(it.from, false)}]** ${it.text}`).join('\n');
      content = `# ${titleRaw}\n\n- 视频链接：${location.href}\n- 字幕轨道：${trackLabel}\n- 条数：${items.length}\n\n---\n\n${lines}\n`;
    } else {
      content = items.map((it) => it.text).join('\n') + '\n';
    }

    const blob = new Blob([content], { type: mime });
    const filename = `${getVideoTitleSafe()}_${trackLabel.replace(/[\\/:*?"<>|]/g, '_')}.${fmt}`;
    downloadBlob(blob, filename);
    showToast(`已下载 ${items.length} 条字幕 (${fmt.toUpperCase()})`);
  }

  // =========================================================================
  // 6. 功能二：视频截取（720p 批量截图 + 原图/缩略图分离 + 内存彻底释放）
  // =========================================================================
  function drawSubtitleOnCanvas(ctx, width, height, text) {
    if (!text) return;
    const fontSize = Math.max(18, Math.round(height * 0.042));
    ctx.save();
    ctx.font = `600 ${fontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';

    const maxWidth = width * 0.88;
    const chars = text.split('');
    const lines = [];
    let currentLine = '';
    for (const ch of chars) {
      const testLine = currentLine + ch;
      if (ctx.measureText(testLine).width > maxWidth && currentLine) {
        lines.push(currentLine);
        currentLine = ch;
      } else {
        currentLine = testLine;
      }
    }
    if (currentLine) lines.push(currentLine);

    const lineHeight = fontSize * 1.28;
    const bottomPadding = Math.round(height * 0.045);

    lines.reverse().forEach((line, idx) => {
      const y = height - bottomPadding - idx * lineHeight;
      ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.16));
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.88)';
      ctx.strokeText(line, width / 2, y);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(line, width / 2, y);
    });
    ctx.restore();
  }

  function canvasToBlobAsync(canvas, type, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('画布编码失败'))),
        type,
        quality
      );
    });
  }

  async function grabVideoFrameToBlob(overlaySubtitleText = '', maxShortSide = 0) {
    const video = getVideoElement();
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      throw new Error('未检测到有效视频画面');
    }

    let width = video.videoWidth;
    let height = video.videoHeight;
    if (maxShortSide > 0) {
      const shortSide = Math.min(width, height);
      if (shortSide > maxShortSide) {
        const scale = maxShortSide / shortSide;
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
    }
    const currentTime = video.currentTime;

    const canvas = getCaptureCanvas();
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, width, height);
    if (overlaySubtitleText) {
      drawSubtitleOnCanvas(ctx, width, height, overlaySubtitleText);
    }

    const thumbW = Math.min(360, width);
    const thumbH = Math.max(1, Math.round((thumbW * height) / width));
    const tCanvas = getThumbCanvas();
    if (tCanvas.width !== thumbW || tCanvas.height !== thumbH) {
      tCanvas.width = thumbW;
      tCanvas.height = thumbH;
    }
    const tCtx = tCanvas.getContext('2d');
    tCtx.drawImage(canvas, 0, 0, thumbW, thumbH);

    const [fullBlob, thumbBlob] = await Promise.all([
      canvasToBlobAsync(canvas, 'image/png'),
      canvasToBlobAsync(tCanvas, 'image/webp', 0.85).catch(() =>
        canvasToBlobAsync(tCanvas, 'image/jpeg', 0.85)
      ),
    ]);

    return {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      blob: fullBlob,
      thumbUrl: URL.createObjectURL(thumbBlob),
      width,
      height,
      timestamp: currentTime,
      timeText: formatTime(currentTime),
    };
  }

  async function captureVideoFrame() {
    try {
      wakeUpPlugin();
      const item = await grabVideoFrameToBlob('', 0);
      state.screenshots.push(item);
      state.panelVisible = true;
      state.activeTab = 'screenshots';
      appendScreenshotItem(item);

      requestAnimationFrame(() => {
        const panel = ensureScreenshotPanel();
        const listEl = panel.querySelector('#bili-ext-ss-list');
        if (listEl) listEl.scrollTop = listEl.scrollHeight;
      });

      showToast(`已截图 #${state.screenshots.length} (${item.timeText})`);
    } catch (err) {
      console.error('[BiliExt] 截图失败:', err);
      showToast(err.message || '无法截取当前画面');
    }
  }

  function seekAndWaitFrame(video, targetTime) {
    return new Promise((resolve) => {
      const clamped = Math.max(0, Math.min(video.duration || targetTime, targetTime));
      if (Math.abs(video.currentTime - clamped) < 0.02) {
        requestAnimationFrame(() => setTimeout(resolve, 60));
        return;
      }

      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        video.removeEventListener('seeked', onSeeked);
        clearTimeout(timer);
        requestAnimationFrame(() => setTimeout(resolve, 70));
      };
      const onSeeked = () => finish();
      const timer = setTimeout(finish, 1800);

      video.addEventListener('seeked', onSeeked, { once: true });
      video.currentTime = clamped;
    });
  }

  async function batchCaptureSelectedSubtitles(downloadZipAfter = false) {
    const selected = state.subItems.filter((s) => s.selected).sort((a, b) => a.from - b.from);
    if (selected.length === 0 || state.subBatchRunning) return;

    const video = getVideoElement();
    if (!video || !isFinite(video.duration)) {
      showToast('未检测到有效视频');
      return;
    }

    // 使用「字幕快截」时自动清理此前已截取的图片，避免混入旧画面并释放内存
    if (state.screenshots.length > 0) {
      clearAllScreenshots(true);
    }

    state.subBatchRunning = true;
    updateSubCaptureFooter(`截取中 (0/${selected.length})...`);
    if (!video.paused) video.pause();

    let count = 0;
    const panel = ensureScreenshotPanel();
    const listEl = panel.querySelector('#bili-ext-ss-list');
    const emptyEl = listEl.querySelector('.bili-ext-ss-empty');
    if (emptyEl) emptyEl.remove();

    try {
      for (const sub of selected) {
        if (!state.subBatchRunning) break;
        const midTime = (sub.from + sub.to) / 2;
        const progressText = `截取中 (${count + 1}/${selected.length})...`;
        showToast(`正在截取字幕 (${count + 1}/${selected.length})...`);
        updateSubCaptureFooter(progressText);
        await seekAndWaitFrame(video, midTime);
        const item = await grabVideoFrameToBlob(state.burnSubtitle ? sub.text : '', 720);
        item.subtitleText = sub.text;
        state.screenshots.push(item);
        listEl.appendChild(createScreenshotItemElement(item, state.screenshots.length - 1));
        count++;
        updateFabStatus();
        await new Promise((r) => setTimeout(r, 15));
      }

      if (downloadZipAfter && state.screenshots.length > 0) {
        syncPanelState(false);
        await exportScreenshotsAsZip(state.screenshots, '字幕截图');
      } else {
        state.activeTab = 'screenshots';
        syncPanelState();
        showToast(`已完成 ${count} 张字幕截图（720p），可直接拼合长图`);
      }
    } catch (err) {
      console.error('[BiliExt] 批量字幕截图出错:', err);
      showToast('批量截图中断：' + (err.message || '未知错误'));
    } finally {
      state.subBatchRunning = false;
      releaseCanvases();
      updateSubCaptureFooter();
    }
  }

  function loadImageFromBlob(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => resolve({ img, url });
      img.onerror = (e) => {
        URL.revokeObjectURL(url);
        reject(e);
      };
      img.src = url;
    });
  }

  async function buildStitchedCanvas() {
    if (state.screenshots.length === 0) return null;

    const first = state.screenshots[0];
    const targetWidth = first.width;
    const topRatio = state.topCropPct / 100;
    const bottomRatio = state.bottomCropPct / 100;

    const sliceSpecs = state.screenshots.map((ss, index) => {
      const scale = targetWidth / ss.width;
      const scaledH = ss.height * scale;
      const syRatio = state.subtitleFold ? (index === 0 ? 0 : topRatio) : 0;
      const eyRatio = state.subtitleFold ? bottomRatio : 1;

      const sy = Math.round(ss.height * syRatio);
      const sh = Math.max(1, Math.round(ss.height * (eyRatio - syRatio)));
      const destH = Math.max(1, Math.round(scaledH * (eyRatio - syRatio)));
      return { ss, sy, sh, destH };
    });

    const totalHeight = sliceSpecs.reduce((sum, s) => sum + s.destH, 0);
    const outCanvas = document.createElement('canvas');
    outCanvas.width = targetWidth;
    outCanvas.height = totalHeight;
    const ctx = outCanvas.getContext('2d');

    let currentY = 0;
    for (const spec of sliceSpecs) {
      const { img, url } = await loadImageFromBlob(spec.ss.blob);
      ctx.drawImage(img, 0, spec.sy, img.naturalWidth, spec.sh, 0, currentY, targetWidth, spec.destH);
      currentY += spec.destH;
      img.removeAttribute('src');
      img.src = '';
      URL.revokeObjectURL(url);
    }

    return outCanvas;
  }

  async function exportStitchedImage(mode = 'download') {
    if (state.screenshots.length === 0) return;
    let canvas = null;
    try {
      showToast('正在拼合长图...');
      canvas = await buildStitchedCanvas();
      if (!canvas) return;

      const blob = await canvasToBlobAsync(canvas, 'image/png');
      if (mode === 'copy') {
        if (navigator.clipboard && window.ClipboardItem) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          showToast('拼合长图已复制到剪贴板');
        } else {
          showToast('当前环境不支持直接复制图片，请使用下载');
        }
      } else {
        const suffix = state.subtitleFold ? '_字幕拼合' : '_长图拼合';
        const filename = `${getVideoTitleSafe()}${suffix}_${Date.now()}.png`;
        downloadBlob(blob, filename);
        showToast('长图已开始下载');
      }
    } catch (err) {
      console.error('[BiliExt] 拼合长图失败:', err);
      showToast('拼合长图失败，请查看控制台');
    } finally {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  }

  function releaseScreenshotMemory(ss, itemEl = null) {
    if (itemEl) {
      const img = itemEl.querySelector('img');
      if (img) {
        img.removeAttribute('src');
        img.src = '';
      }
      itemEl.remove();
    }
    if (ss) {
      if (ss.thumbUrl) {
        URL.revokeObjectURL(ss.thumbUrl);
        ss.thumbUrl = '';
      }
      ss.blob = null;
    }
  }

  function clearAllScreenshots(silent = false) {
    const panel = cachedPanel;
    if (panel) {
      panel.querySelectorAll('.bili-ext-ss-item img').forEach((img) => {
        img.removeAttribute('src');
        img.src = '';
      });
    }
    for (const ss of state.screenshots) {
      releaseScreenshotMemory(ss, null);
    }
    state.screenshots = [];
    syncPanelState();
    if (!silent) showToast('已清空截图并释放内存');
  }

  // =========================================================================
  // 7. 右下角悬浮球 & 独立三大功能面板 UI
  // =========================================================================
  const FULL_RING_LEN = 2 * Math.PI * 14;
  const HALF_RING_LEN = Math.PI * 13.5;

  function clearDormancyTimers() {
    if (state.sleepWaitTimer) {
      clearTimeout(state.sleepWaitTimer);
      state.sleepWaitTimer = null;
    }
    if (state.countdownInterval) {
      clearInterval(state.countdownInterval);
      state.countdownInterval = null;
    }
    state.countdownSec = -1;
    updateFabCountdownVisuals();
  }

  function wakeUpPlugin() {
    clearDormancyTimers();
    if (!state.isAwake) {
      state.isAwake = true;
    }
    updateFabStatus();
  }

  function startDormancyCountdown() {
    clearDormancyTimers();
    if (!state.isAwake) return;
    // 第一阶段：按设置等待 1/3/5/10 分钟潜伏等待期
    state.sleepWaitTimer = setTimeout(() => {
      state.sleepWaitTimer = null;
      beginFinalCountdown();
    }, state.dormancyMins * 60 * 1000);
  }

  function beginFinalCountdown() {
    if (state.panelVisible || !state.isAwake) return;
    state.countdownSec = 9;
    updateFabCountdownVisuals();

    state.countdownInterval = setInterval(() => {
      if (state.panelVisible || !state.isAwake) {
        clearDormancyTimers();
        return;
      }
      state.countdownSec -= 1;
      if (state.countdownSec < 0) {
        performDeepGarbageCollection();
        return;
      }
      updateFabCountdownVisuals();
    }, 1000);
  }

  function performDeepGarbageCollection() {
    clearDormancyTimers();
    state.isAwake = false;
    state.panelVisible = false;
    state.settingsOpen = false;
    state.subBatchRunning = false;
    state.subLoading = false;

    for (const ss of state.screenshots) {
      releaseScreenshotMemory(ss, null);
    }
    state.screenshots = [];
    state.lastBadgeCount = 0;

    state.subTracks = [];
    state.subTrackIdx = 0;
    state.subItems = [];
    state.subFilteredItems = [];
    state.subRenderedCount = 0;
    state.subFilter = '';
    state.subVideoKey = '';
    state.lastCheckedSubIdx = -1;
    clearTimeout(state.subSearchTimer);
    state.subSearchTimer = null;

    releaseCanvases();

    if (cachedPanel) {
      cachedPanel.querySelectorAll('.bili-ext-ss-item img').forEach((img) => {
        img.removeAttribute('src');
        img.src = '';
      });
      cachedPanel.remove();
      cachedPanel = null;
    }

    updateFabStatus();
  }

  function openPanel() {
    wakeUpPlugin();
    state.panelVisible = true;
    if (
      (state.activeTab === 'subCapture' || state.activeTab === 'subDownload') &&
      state.subVideoKey !== location.href
    ) {
      loadCurrentVideoSubtitles(false);
    }
    syncPanelState();
  }

  function closePanel() {
    state.panelVisible = false;
    state.settingsOpen = false;
    if (cachedPanel && cachedPanel.isConnected) {
      cachedPanel.querySelector('#bili-ext-settings-popover')?.classList.remove('open');
    }
    syncPanelState();
    startDormancyCountdown();
  }

  function updateFabCountdownVisuals() {
    if (!cachedFab || !cachedFab.isConnected) return;
    const counting = state.countdownSec >= 0;
    cachedFab.classList.toggle('counting', counting);
    cachedFab.classList.toggle('ring-mode', state.countdownStyle === 'ring');

    const numEl = cachedFab.querySelector('.bili-ext-fab-countdown');
    if (numEl) {
      numEl.textContent = counting ? String(state.countdownSec) : '';
    }

    const fullPath = cachedFab.querySelector('.bili-ext-fab-ring.full-ring .bili-ext-fab-ring-path');
    const halfPath = cachedFab.querySelector('.bili-ext-fab-ring.half-ring .bili-ext-fab-ring-path');
    const progress = counting ? Math.max(0, Math.min(1, state.countdownSec / 9)) : 1;

    if (fullPath) {
      fullPath.style.strokeDasharray = `${FULL_RING_LEN}`;
      fullPath.style.strokeDashoffset = `${-FULL_RING_LEN * (1 - progress)}`;
    }
    if (halfPath) {
      halfPath.style.strokeDasharray = `${HALF_RING_LEN}`;
      halfPath.style.strokeDashoffset = `${-HALF_RING_LEN * (1 - progress)}`;
    }
  }

  function clampFabBottom(bottom) {
    const maxBottom = Math.max(16, window.innerHeight - 52);
    return Math.max(16, Math.min(maxBottom, Math.round(bottom)));
  }

  function applyFabDockPosition(fab) {
    state.fabBottom = clampFabBottom(state.fabBottom);
    const isFull = state.fabDockMode === 'full';
    fab.classList.toggle('dock-full', isFull);
    fab.classList.toggle('dock-left', state.fabSide === 'left');
    if (isFull) {
      fab.style.left = state.fabSide === 'left' ? '14px' : 'auto';
      fab.style.right = state.fabSide === 'right' ? '14px' : 'auto';
    } else {
      fab.style.left = state.fabSide === 'left' ? '0px' : 'auto';
      fab.style.right = state.fabSide === 'right' ? '0px' : 'auto';
    }
    fab.style.bottom = `${state.fabBottom}px`;
    if (cachedPanel && cachedPanel.isConnected) {
      cachedPanel.classList.toggle('dock-left', state.fabSide === 'left');
    }
  }

  function ensureFloatingButton() {
    if (cachedFab && cachedFab.isConnected) return cachedFab;

    const fab = document.createElement('div');
    fab.id = 'bili-ext-fab';
    fab.className = 'dormant';
    fab.title = '点击打开/收起截图与字幕工具（可拖动至左右边缘停靠）';
    fab.innerHTML = `
      <div class="bili-ext-fab-icon">
        <svg class="bili-ext-fab-svg" viewBox="0 0 24 24">
          <path d="M4 5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2H4zm0 2h16v10H4V7zm3 2.5A1.5 1.5 0 1 0 7 12.5a1.5 1.5 0 0 0 0-3zm11 5.5-3.5-4.5-2.8 3.5-1.7-2.2L6 15h12z"/>
        </svg>
        <span class="bili-ext-fab-countdown"></span>
        <svg class="bili-ext-fab-ring full-ring" viewBox="0 0 32 32">
          <circle class="bili-ext-fab-ring-path" cx="16" cy="16" r="14" transform="rotate(180 16 16)" />
        </svg>
        <svg class="bili-ext-fab-ring half-ring" viewBox="0 0 32 32">
          <path class="bili-ext-fab-ring-path" d="M 14.5 2.5 A 13.5 13.5 0 0 0 14.5 29.5" />
        </svg>
      </div>
      <span id="bili-ext-fab-badge">0</span>
    `;
    document.body.appendChild(fab);
    cachedFab = fab;
    applyFabDockPosition(fab);
    updateFabCountdownVisuals();

    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origBottom = state.fabBottom;

    fab.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = fab.getBoundingClientRect();
      origLeft = rect.left;
      origBottom = window.innerHeight - rect.bottom;
      fab.setPointerCapture(e.pointerId);
    });

    fab.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
        moved = true;
        fab.classList.add('dragging');
      }
      if (!moved) return;

      const nextLeft = Math.max(4, Math.min(window.innerWidth - 42, origLeft + dx));
      const nextBottom = clampFabBottom(origBottom - dy);
      fab.style.left = `${nextLeft}px`;
      fab.style.right = 'auto';
      fab.style.bottom = `${nextBottom}px`;
    });

    const finishDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      if (moved) {
        fab.classList.remove('dragging');
        const rect = fab.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        state.fabSide = centerX < window.innerWidth / 2 ? 'left' : 'right';
        state.fabBottom = clampFabBottom(window.innerHeight - rect.bottom);
        GM_setValue(STORAGE_KEY_FAB_SIDE, state.fabSide);
        GM_setValue(STORAGE_KEY_FAB_BOTTOM, state.fabBottom);
        applyFabDockPosition(fab);
      } else if (e.type === 'pointerup') {
        if (state.panelVisible) {
          closePanel();
        } else {
          openPanel();
        }
      }
    };

    fab.addEventListener('pointerup', finishDrag);
    fab.addEventListener('pointercancel', finishDrag);

    if (!window.__biliExtFabResizeBound) {
      window.__biliExtFabResizeBound = true;
      window.addEventListener('resize', () => {
        if (cachedFab && cachedFab.isConnected) {
          applyFabDockPosition(cachedFab);
        }
      });
    }

    return fab;
  }

  function updateFabStatus() {
    const fab = ensureFloatingButton();
    fab.classList.toggle('dormant', !state.isAwake);
    fab.classList.toggle('active', state.panelVisible);
    const badge = fab.querySelector('#bili-ext-fab-badge');
    const count = state.screenshots.length;
    badge.textContent = count > 99 ? '99+' : String(count);
    const shouldShow = state.isAwake && count > 0;
    badge.classList.toggle('show', shouldShow);
    if (shouldShow && count > state.lastBadgeCount) {
      badge.classList.remove('bump');
      void badge.offsetWidth;
      badge.classList.add('bump');
    } else if (!shouldShow) {
      badge.classList.remove('bump');
    }
    state.lastBadgeCount = count;
  }

  function ensureScreenshotPanel() {
    if (cachedPanel && cachedPanel.isConnected) return cachedPanel;

    const panel = document.createElement('div');
    panel.id = 'bili-ext-ss-panel';
    panel.innerHTML = `
      <div class="bili-ext-ss-header">
        <span class="bili-ext-ss-title">视频截图与字幕工具</span>
        <div class="bili-ext-ss-header-actions">
          <button class="bili-ext-btn-sm bili-ext-gear-btn" data-action="settings" title="悬浮球与倒计时设置">⚙️</button>
          <button class="bili-ext-btn-sm primary" data-action="capture" title="快捷键 Shift+S">+ 截一帧</button>
          <button class="bili-ext-btn-sm" data-action="close">收起</button>
        </div>
      </div>

      <div class="bili-ext-settings-popover" id="bili-ext-settings-popover">
        <div class="bili-ext-setting-group">
          <div class="bili-ext-setting-title">悬浮球停靠模式</div>
          <div class="bili-ext-setting-opts">
            <button type="button" class="bili-ext-setting-opt ${state.fabDockMode === 'half' ? 'active' : ''}" data-dock-mode="half">半隐藏模式</button>
            <button type="button" class="bili-ext-setting-opt ${state.fabDockMode === 'full' ? 'active' : ''}" data-dock-mode="full">全图标模式</button>
          </div>
        </div>
        <div class="bili-ext-setting-group">
          <div class="bili-ext-setting-title">10 秒预警倒计时样式</div>
          <div class="bili-ext-setting-opts">
            <button type="button" class="bili-ext-setting-opt ${state.countdownStyle === 'ring' ? 'active' : ''}" data-cd-style="ring">外圈进度环+数字</button>
            <button type="button" class="bili-ext-setting-opt ${state.countdownStyle === 'text' ? 'active' : ''}" data-cd-style="text">仅数字倒计时</button>
          </div>
        </div>
        <div class="bili-ext-setting-group">
          <div class="bili-ext-setting-title">收起后休眠等待期</div>
          <div class="bili-ext-setting-opts">
            <button type="button" class="bili-ext-setting-opt ${state.dormancyMins === 1 ? 'active' : ''}" data-dormancy-mins="1">1min</button>
            <button type="button" class="bili-ext-setting-opt ${state.dormancyMins === 3 ? 'active' : ''}" data-dormancy-mins="3">3min</button>
            <button type="button" class="bili-ext-setting-opt ${state.dormancyMins === 5 ? 'active' : ''}" data-dormancy-mins="5">5min</button>
            <button type="button" class="bili-ext-setting-opt ${state.dormancyMins === 10 ? 'active' : ''}" data-dormancy-mins="10">10min</button>
          </div>
        </div>
      </div>

      <div class="bili-ext-tabs">
        <div class="bili-ext-tab active" data-tab="screenshots">🖼️ 长图截图 (0)</div>
        <div class="bili-ext-tab" data-tab="subCapture">💬 字幕快截</div>
        <div class="bili-ext-tab" data-tab="subDownload">📄 字幕下载</div>
        <div class="bili-ext-tab-indicator" id="bili-ext-tab-indicator"></div>
      </div>

      <div class="bili-ext-tabs-viewport">
        <div class="bili-ext-tabs-track" id="bili-ext-tabs-track">
      <!-- Tab 1: 长图截图 -->
      <div class="bili-ext-tab-body active" data-tab-body="screenshots">
        <div class="bili-ext-ss-list" id="bili-ext-ss-list">
          <div class="bili-ext-ss-empty">
            暂无截图。<br/>
            按 <kbd style="background:rgba(255,255,255,.15);padding:1px 5px;border-radius:3px;">Shift + S</kbd> 或点击「+ 截一帧」，<br/>
            最早截取的画面将排在最上方，方便拼合长图。
          </div>
        </div>

        <div class="bili-ext-ss-controls">
          <div class="bili-ext-switch-row">
            <span>保留字幕（折叠其余图片）</span>
            <div style="display:flex;align-items:center;gap:8px;">
              <button class="bili-ext-btn-sm danger" data-action="clear" style="padding:2px 7px;font-size:11px;">清空截图</button>
              <label class="bili-ext-switch">
                <input type="checkbox" id="bili-ext-fold-toggle" />
                <span class="bili-ext-switch-slider"></span>
              </label>
            </div>
          </div>

          <div class="bili-ext-range-wrap" id="bili-ext-range-wrap">
            <div class="bili-ext-range-labels">
              <span>除首图顶裁: <b id="bili-ext-top-val">${state.topCropPct}%</b></span>
              <span>底部保留至: <b id="bili-ext-bottom-val">${state.bottomCropPct}%</b></span>
            </div>
            <div class="bili-ext-range-track" id="bili-ext-range-track">
              <div class="bili-ext-range-fill" id="bili-ext-range-fill"></div>
              <div class="bili-ext-range-thumb left" id="bili-ext-thumb-left" title="左节点：控制除首图外其他图片顶部裁剪高度"></div>
              <div class="bili-ext-range-thumb right" id="bili-ext-thumb-right" title="右节点：控制所有图片底部裁剪高度"></div>
            </div>
            <div class="bili-ext-range-hint">
              左节点控制除首图外顶部裁剪；右节点控制底部裁剪（首图仅裁底）。
            </div>
          </div>
        </div>

        <div class="bili-ext-zoom-bar">
          <span>预览缩放（底部居中）</span>
          <div class="bili-ext-zoom-actions">
            <button class="bili-ext-zoom-btn" id="bili-ext-zoom-out" title="缩小 25%">➖</button>
            <span class="bili-ext-zoom-val" id="bili-ext-zoom-val">${state.previewZoom}%</span>
            <button class="bili-ext-zoom-btn" id="bili-ext-zoom-in" title="放大 25%">➕</button>
            <button class="bili-ext-zoom-btn" id="bili-ext-zoom-reset" title="还原为 100%"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg><span>还原</span></button>
          </div>
        </div>

        <div class="bili-ext-ss-footer">
          <button class="bili-ext-btn-stitch" id="bili-ext-btn-stitch" disabled>🧩 拼合长图</button>
          <button class="bili-ext-btn-copy" id="bili-ext-btn-copy" disabled>📋 复制长图</button>
          <button class="bili-ext-btn-zip" id="bili-ext-btn-zip" disabled title="将当前所有截图原图打包为 ZIP 下载（适合导入 PS 拼接）">📦 一键下载</button>
        </div>
      </div>

      <!-- Tab 2: 字幕快截 (720p) -->
      <div class="bili-ext-tab-body" data-tab-body="subCapture">
        <div class="bili-ext-sub-toolbar">
          <div class="bili-ext-sub-row">
            <select class="bili-ext-select" id="bili-ext-sub-track">
              <option value="">尚未加载字幕</option>
            </select>
            <button class="bili-ext-btn-sm primary" id="bili-ext-sub-load">拉取字幕</button>
          </div>
          <div class="bili-ext-sub-row">
            <input type="text" class="bili-ext-input" id="bili-ext-sub-search" placeholder="搜索台词（支持 Shift 连选）..." />
            <button class="bili-ext-btn-sm" id="bili-ext-sub-select-all">全选</button>
            <button class="bili-ext-btn-sm" id="bili-ext-sub-clear-sel">清空</button>
          </div>
          <div class="bili-ext-switch-row">
            <span title="若原视频没有硬字幕，开启后会将选中的 AI 字幕直接绘制到截图底部">无硬字幕时绘制 AI 字幕到画面</span>
            <label class="bili-ext-switch">
              <input type="checkbox" id="bili-ext-burn-sub-chk" ${state.burnSubtitle ? 'checked' : ''} />
              <span class="bili-ext-switch-slider"></span>
            </label>
          </div>
        </div>

        <div class="bili-ext-sub-list" id="bili-ext-sub-list">
          <div class="bili-ext-ss-empty">
            点击上方「拉取字幕」获取 AI / CC 字幕，<br/>
            勾选想要的台词即可按时间戳批量截取 720p 画面。
          </div>
        </div>

        <div class="bili-ext-ss-footer">
          <button class="bili-ext-btn-stitch" id="bili-ext-btn-sub-capture" disabled>📸 批量截取选中字幕 (0)</button>
          <button class="bili-ext-btn-zip" id="bili-ext-btn-sub-zip" disabled title="截取选中字幕画面并直接打包为 ZIP 下载">📦 一键下载</button>
        </div>
      </div>

      <!-- Tab 3: 独立字幕下载 -->
      <div class="bili-ext-tab-body" data-tab-body="subDownload">
        <div class="bili-ext-dl-panel">
          <div class="bili-ext-sub-row">
            <select class="bili-ext-select" id="bili-ext-dl-track">
              <option value="">尚未加载字幕</option>
            </select>
            <button class="bili-ext-btn-sm primary" id="bili-ext-dl-load">拉取字幕</button>
          </div>

          <div class="bili-ext-dl-meta">
            <span id="bili-ext-dl-status">未加载</span>
            <span>点击下方格式直接下载完整字幕</span>
          </div>

          <div class="bili-ext-dl-preview" id="bili-ext-dl-preview">点击「拉取字幕」后可在此预览文本内容，并一键导出为 SRT / ASS / MD / TXT。</div>

          <div class="bili-ext-dl-grid">
            <button class="bili-ext-dl-fmt-btn" data-dl-fmt="txt" disabled>
              TXT
              <span class="bili-ext-dl-fmt-sub">纯文本分析</span>
            </button>
            <button class="bili-ext-dl-fmt-btn" data-dl-fmt="md" disabled>
              MD
              <span class="bili-ext-dl-fmt-sub">笔记整理</span>
            </button>
            <button class="bili-ext-dl-fmt-btn" data-dl-fmt="srt" disabled>
              SRT
              <span class="bili-ext-dl-fmt-sub">通用字幕</span>
            </button>
            <button class="bili-ext-dl-fmt-btn" data-dl-fmt="ass" disabled>
              ASS
              <span class="bili-ext-dl-fmt-sub">离线特效</span>
            </button>
          </div>
        </div>
      </div>
        </div>
      </div>
    `;

    document.body.appendChild(panel);
    cachedPanel = panel;

    const settingsPopover = panel.querySelector('#bili-ext-settings-popover');
    const gearBtn = panel.querySelector('[data-action="settings"]');
    gearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.settingsOpen = !state.settingsOpen;
      settingsPopover.classList.toggle('open', state.settingsOpen);
    });
    settingsPopover.addEventListener('click', (e) => e.stopPropagation());

    settingsPopover.querySelectorAll('[data-dock-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.fabDockMode = btn.dataset.dockMode === 'full' ? 'full' : 'half';
        writeLocalPref(LS_KEY_DOCK_MODE, state.fabDockMode);
        settingsPopover.querySelectorAll('[data-dock-mode]').forEach((b) => {
          b.classList.toggle('active', b.dataset.dockMode === state.fabDockMode);
        });
        if (cachedFab && cachedFab.isConnected) {
          applyFabDockPosition(cachedFab);
          updateFabCountdownVisuals();
        }
      });
    });

    settingsPopover.querySelectorAll('[data-cd-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.countdownStyle = btn.dataset.cdStyle === 'text' ? 'text' : 'ring';
        writeLocalPref(LS_KEY_COUNTDOWN_STYLE, state.countdownStyle);
        settingsPopover.querySelectorAll('[data-cd-style]').forEach((b) => {
          b.classList.toggle('active', b.dataset.cdStyle === state.countdownStyle);
        });
        updateFabCountdownVisuals();
      });
    });

    settingsPopover.querySelectorAll('[data-dormancy-mins]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.dormancyMins = parseDormancyMins(btn.dataset.dormancyMins);
        writeLocalPref(LS_KEY_DORMANCY_MINS, String(state.dormancyMins));
        settingsPopover.querySelectorAll('[data-dormancy-mins]').forEach((b) => {
          b.classList.toggle('active', Number(b.dataset.dormancyMins) === state.dormancyMins);
        });
      });
    });

    panel.addEventListener('click', () => {
      if (state.settingsOpen) {
        state.settingsOpen = false;
        settingsPopover.classList.remove('open');
      }
    });

    panel.querySelector('[data-action="capture"]').addEventListener('click', captureVideoFrame);
    panel.querySelector('[data-action="clear"]').addEventListener('click', clearAllScreenshots);
    panel.querySelector('[data-action="close"]').addEventListener('click', closePanel);

    panel.querySelectorAll('.bili-ext-tab').forEach((tabEl) => {
      tabEl.addEventListener('click', () => {
        state.activeTab = tabEl.dataset.tab;
        if (
          (state.activeTab === 'subCapture' || state.activeTab === 'subDownload') &&
          state.subVideoKey !== location.href
        ) {
          loadCurrentVideoSubtitles(false);
        }
        syncTabVisibility(panel);
      });
    });

    const foldToggle = panel.querySelector('#bili-ext-fold-toggle');
    foldToggle.checked = state.subtitleFold;
    foldToggle.addEventListener('change', () => {
      state.subtitleFold = foldToggle.checked;
      syncPanelState();
    });

    setupDualRangeSlider(panel);

    panel.querySelector('#bili-ext-btn-stitch').addEventListener('click', () => exportStitchedImage('download'));
    panel.querySelector('#bili-ext-btn-copy').addEventListener('click', () => exportStitchedImage('copy'));
    panel.querySelector('#bili-ext-btn-zip').addEventListener('click', () => exportScreenshotsAsZip(state.screenshots, '截图'));

    const updateZoom = (nextZoom) => {
      state.previewZoom = Math.max(50, Math.min(300, nextZoom));
      updateZoomVisuals(panel);
      applyFoldPreviewStyles(panel);
    };
    panel.querySelector('#bili-ext-zoom-in').addEventListener('click', () => updateZoom(state.previewZoom + 25));
    panel.querySelector('#bili-ext-zoom-out').addEventListener('click', () => updateZoom(state.previewZoom - 25));
    panel.querySelector('#bili-ext-zoom-reset').addEventListener('click', () => updateZoom(100));

    // Tab 2 事件（搜索防抖 + 列表事件委托 + 滚动增量加载，避免大量字幕卡顿）
    panel.querySelector('#bili-ext-sub-load').addEventListener('click', () => loadCurrentVideoSubtitles(true));
    panel.querySelector('#bili-ext-sub-track').addEventListener('change', (e) => {
      switchSubtitleTrack(Number(e.target.value));
    });
    panel.querySelector('#bili-ext-sub-search').addEventListener('input', (e) => {
      const val = e.target.value.trim().toLowerCase();
      clearTimeout(state.subSearchTimer);
      state.subSearchTimer = setTimeout(() => {
        state.subFilter = val;
        renderSubtitlesTab();
      }, 150);
    });
    panel.querySelector('#bili-ext-sub-select-all').addEventListener('click', () => {
      const targets = state.subFilteredItems.length > 0 || state.subFilter ? state.subFilteredItems : state.subItems;
      for (let i = 0; i < targets.length; i++) targets[i].selected = true;
      syncRenderedSubSelection(panel);
      updateSubCaptureFooter();
    });
    panel.querySelector('#bili-ext-sub-clear-sel').addEventListener('click', () => {
      for (let i = 0; i < state.subItems.length; i++) state.subItems[i].selected = false;
      syncRenderedSubSelection(panel);
      updateSubCaptureFooter();
    });
    panel.querySelector('#bili-ext-burn-sub-chk').addEventListener('change', (e) => {
      state.burnSubtitle = e.target.checked;
      GM_setValue(STORAGE_KEY_BURN_SUB, state.burnSubtitle);
    });
    panel.querySelector('#bili-ext-btn-sub-capture').addEventListener('click', () => batchCaptureSelectedSubtitles(false));
    panel.querySelector('#bili-ext-btn-sub-zip').addEventListener('click', () => batchCaptureSelectedSubtitles(true));

    const subListEl = panel.querySelector('#bili-ext-sub-list');
    subListEl.addEventListener('scroll', () => {
      if (state.subRenderedCount < state.subFilteredItems.length) {
        if (subListEl.scrollTop + subListEl.clientHeight >= subListEl.scrollHeight - 160) {
          appendMoreSubItems(subListEl);
        }
      }
    }, { passive: true });

    subListEl.addEventListener('click', (e) => {
      const row = e.target.closest('.bili-ext-sub-item');
      if (!row) return;
      const idx = Number(row.dataset.subIdx);
      const item = state.subItems[idx];
      if (!item) return;

      if (e.target.closest('.bili-ext-sub-time')) {
        const video = getVideoElement();
        if (video) {
          video.currentTime = (item.from + item.to) / 2;
          showToast(`已跳转至 ${item.timeLabel || formatTime(item.from, false)}`);
        }
        return;
      }

      const isChk = e.target.tagName === 'INPUT';
      if (e.shiftKey && state.lastCheckedSubIdx !== -1) {
        const min = Math.min(state.lastCheckedSubIdx, item.idx);
        const max = Math.max(state.lastCheckedSubIdx, item.idx);
        const targetState = isChk ? e.target.checked : !item.selected;
        for (let i = min; i <= max; i++) {
          if (state.subItems[i]) state.subItems[i].selected = targetState;
        }
        state.lastCheckedSubIdx = item.idx;
        syncRenderedSubSelection(panel);
        updateSubCaptureFooter();
        return;
      }

      item.selected = isChk ? e.target.checked : !item.selected;
      state.lastCheckedSubIdx = item.idx;
      const chk = row.querySelector('input[type="checkbox"]');
      if (chk) chk.checked = item.selected;
      row.classList.toggle('selected', item.selected);
      updateSubCaptureFooter();
    });

    // Tab 3 独立字幕下载事件
    panel.querySelector('#bili-ext-dl-load').addEventListener('click', () => loadCurrentVideoSubtitles(true));
    panel.querySelector('#bili-ext-dl-track').addEventListener('change', (e) => {
      switchSubtitleTrack(Number(e.target.value));
    });
    panel.querySelectorAll('[data-dl-fmt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        exportSubtitlesFile(btn.dataset.dlFmt);
      });
    });

    return panel;
  }

  const TAB_INDEX_MAP = {
    screenshots: 0,
    subCapture: 1,
    subDownload: 2,
  };

  function syncTabVisibility(panel) {
    const idx = TAB_INDEX_MAP[state.activeTab] ?? 0;
    panel.querySelectorAll('.bili-ext-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.tab === state.activeTab);
    });
    const indicator = panel.querySelector('#bili-ext-tab-indicator');
    if (indicator) {
      indicator.style.transform = `translateX(${idx * 100}%)`;
    }
    const track = panel.querySelector('#bili-ext-tabs-track');
    if (track) {
      track.style.transform = `translateX(${-idx * (100 / 3)}%)`;
    }
    if (state.activeTab === 'screenshots') {
      requestAnimationFrame(() => applyFoldPreviewStyles(panel));
    }
  }

  function getFilteredSubItems() {
    if (!state.subFilter) return state.subItems;
    return state.subItems.filter((it) => (it.textLower || it.text.toLowerCase()).includes(state.subFilter));
  }

  function updateSubCaptureFooter(runningLabel = null) {
    if (!cachedPanel || !cachedPanel.isConnected) return;
    const batchBtn = cachedPanel.querySelector('#bili-ext-btn-sub-capture');
    const zipBtn = cachedPanel.querySelector('#bili-ext-btn-sub-zip');
    let selectedCount = 0;
    for (let i = 0; i < state.subItems.length; i++) {
      if (state.subItems[i].selected) selectedCount++;
    }
    const disabled = selectedCount === 0 || state.subBatchRunning;
    if (batchBtn) {
      batchBtn.disabled = disabled;
      batchBtn.textContent = state.subBatchRunning
        ? (runningLabel || '截取中...')
        : `📸 批量截取选中字幕 (${selectedCount})`;
    }
    if (zipBtn) {
      zipBtn.disabled = disabled;
      zipBtn.textContent = state.subBatchRunning ? '⏳ 处理中...' : '📦 一键下载';
    }
  }

  function syncRenderedSubSelection(panel) {
    const rows = panel.querySelectorAll('#bili-ext-sub-list .bili-ext-sub-item');
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const item = state.subItems[Number(row.dataset.subIdx)];
      if (!item) continue;
      row.classList.toggle('selected', item.selected);
      const chk = row.firstElementChild;
      if (chk && chk.tagName === 'INPUT') chk.checked = item.selected;
    }
  }

  const SUB_RENDER_BATCH = 80;

  function appendMoreSubItems(listEl) {
    const filtered = state.subFilteredItems;
    const start = state.subRenderedCount;
    if (start >= filtered.length) return;
    const end = Math.min(filtered.length, start + SUB_RENDER_BATCH);
    const frag = document.createDocumentFragment();

    for (let i = start; i < end; i++) {
      const item = filtered[i];
      const row = document.createElement('div');
      row.className = item.selected ? 'bili-ext-sub-item selected' : 'bili-ext-sub-item';
      row.dataset.subIdx = item.idx;

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = item.selected;

      const timeSpan = document.createElement('span');
      timeSpan.className = 'bili-ext-sub-time';
      timeSpan.title = '点击跳转至此时间';
      timeSpan.textContent = item.timeLabel || formatTime(item.from, false);

      const textSpan = document.createElement('span');
      textSpan.className = 'bili-ext-sub-text';
      textSpan.textContent = item.text;

      row.appendChild(chk);
      row.appendChild(timeSpan);
      row.appendChild(textSpan);
      frag.appendChild(row);
    }

    listEl.appendChild(frag);
    state.subRenderedCount = end;
  }

  function renderSubDownloadTab() {
    const panel = ensureScreenshotPanel();
    const trackSelect = panel.querySelector('#bili-ext-dl-track');
    const statusEl = panel.querySelector('#bili-ext-dl-status');
    const previewEl = panel.querySelector('#bili-ext-dl-preview');
    const fmtBtns = panel.querySelectorAll('[data-dl-fmt]');

    if (state.subTracks.length > 0) {
      trackSelect.innerHTML = state.subTracks
        .map((t, i) => `<option value="${i}" ${i === state.subTrackIdx ? 'selected' : ''}>${t.label}</option>`)
        .join('');
    } else {
      trackSelect.innerHTML = '<option value="">尚未加载字幕</option>';
    }

    if (state.subLoading) {
      statusEl.textContent = '正在加载...';
      previewEl.textContent = '正在获取字幕轨道，请稍候...';
      fmtBtns.forEach((b) => (b.disabled = true));
      return;
    }

    if (state.subItems.length === 0) {
      statusEl.textContent = '未加载';
      previewEl.textContent = '点击「拉取字幕」后可在此预览文本内容，并一键导出为 SRT / ASS / MD / TXT。';
      fmtBtns.forEach((b) => (b.disabled = true));
      return;
    }

    statusEl.textContent = `共 ${state.subItems.length} 条字幕`;
    previewEl.textContent = state.subItems
      .slice(0, 60)
      .map((it) => `[${formatTime(it.from, false)}] ${it.text}`)
      .join('\n') + (state.subItems.length > 60 ? `\n\n... 其余 ${state.subItems.length - 60} 条将在导出文件中完整包含` : '');
    fmtBtns.forEach((b) => (b.disabled = false));
  }

  function renderSubtitlesTab() {
    const panel = ensureScreenshotPanel();
    const trackSelect = panel.querySelector('#bili-ext-sub-track');
    const listEl = panel.querySelector('#bili-ext-sub-list');

    if (state.subTracks.length > 0) {
      const trackSig = `${state.subTrackIdx}:${state.subTracks.map((t) => t.label).join('|')}`;
      if (trackSelect.dataset.sig !== trackSig) {
        trackSelect.dataset.sig = trackSig;
        trackSelect.innerHTML = state.subTracks
          .map((t, i) => `<option value="${i}" ${i === state.subTrackIdx ? 'selected' : ''}>${t.label}</option>`)
          .join('');
      }
    } else {
      trackSelect.dataset.sig = '';
      trackSelect.innerHTML = '<option value="">尚未加载字幕</option>';
    }

    updateSubCaptureFooter();

    if (state.subLoading) {
      state.subFilteredItems = [];
      state.subRenderedCount = 0;
      listEl.innerHTML = '<div class="bili-ext-ss-empty">正在加载字幕数据...</div>';
      return;
    }

    if (state.subItems.length === 0) {
      state.subFilteredItems = [];
      state.subRenderedCount = 0;
      listEl.innerHTML = `
        <div class="bili-ext-ss-empty">
          点击上方「拉取字幕」获取 AI / CC 字幕，<br/>
          勾选想要的台词即可按时间戳批量截取 720p 画面。
        </div>
      `;
      return;
    }

    const filtered = getFilteredSubItems();
    state.subFilteredItems = filtered;
    state.subRenderedCount = 0;

    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="bili-ext-ss-empty">没有匹配的台词</div>';
      return;
    }

    listEl.innerHTML = '';
    listEl.scrollTop = 0;
    appendMoreSubItems(listEl);
  }

  function setupDualRangeSlider(panel) {
    const track = panel.querySelector('#bili-ext-range-track');
    const thumbLeft = panel.querySelector('#bili-ext-thumb-left');
    const thumbRight = panel.querySelector('#bili-ext-thumb-right');

    let activeHandle = null;
    let rafPending = false;
    const MIN_GAP = 2;

    function schedulePreviewUpdate() {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        updateRangeVisuals(panel);
        applyFoldPreviewStyles(panel);
      });
    }

    function updateFromClientX(clientX) {
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = Math.round(Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)));

      if (activeHandle === 'left') {
        state.topCropPct = Math.min(pct, state.bottomCropPct - MIN_GAP);
      } else if (activeHandle === 'right') {
        state.bottomCropPct = Math.max(pct, state.topCropPct + MIN_GAP);
      }
      schedulePreviewUpdate();
    }

    thumbLeft.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      activeHandle = 'left';
      thumbLeft.setPointerCapture(e.pointerId);
    });

    thumbRight.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      activeHandle = 'right';
      thumbRight.setPointerCapture(e.pointerId);
    });

    track.addEventListener('pointerdown', (e) => {
      const rect = track.getBoundingClientRect();
      const clickPct = ((e.clientX - rect.left) / rect.width) * 100;
      const distL = Math.abs(clickPct - state.topCropPct);
      const distR = Math.abs(clickPct - state.bottomCropPct);
      activeHandle = distL <= distR ? 'left' : 'right';
      track.setPointerCapture(e.pointerId);
      updateFromClientX(e.clientX);
    });

    panel.addEventListener('pointermove', (e) => {
      if (!activeHandle) return;
      updateFromClientX(e.clientX);
    });

    window.addEventListener('pointerup', () => {
      if (!activeHandle) return;
      activeHandle = null;
      GM_setValue(STORAGE_KEY_TOP_CROP, state.topCropPct);
      GM_setValue(STORAGE_KEY_BOTTOM_CROP, state.bottomCropPct);
    });
  }

  function updateRangeVisuals(panel) {
    const fill = panel.querySelector('#bili-ext-range-fill');
    const thumbLeft = panel.querySelector('#bili-ext-thumb-left');
    const thumbRight = panel.querySelector('#bili-ext-thumb-right');
    const topVal = panel.querySelector('#bili-ext-top-val');
    const bottomVal = panel.querySelector('#bili-ext-bottom-val');

    thumbLeft.style.left = `${state.topCropPct}%`;
    thumbRight.style.left = `${state.bottomCropPct}%`;
    fill.style.left = `${state.topCropPct}%`;
    fill.style.width = `${state.bottomCropPct - state.topCropPct}%`;

    topVal.textContent = `${state.topCropPct}%`;
    bottomVal.textContent = `${state.bottomCropPct}%`;
  }

  function updateZoomVisuals(panel) {
    const valEl = panel.querySelector('#bili-ext-zoom-val');
    const outBtn = panel.querySelector('#bili-ext-zoom-out');
    const inBtn = panel.querySelector('#bili-ext-zoom-in');
    const resetBtn = panel.querySelector('#bili-ext-zoom-reset');
    if (valEl) valEl.textContent = `${state.previewZoom}%`;
    if (outBtn) outBtn.disabled = state.previewZoom <= 50;
    if (inBtn) inBtn.disabled = state.previewZoom >= 300;
    if (resetBtn) resetBtn.disabled = state.previewZoom === 100;
  }

  function applyFoldPreviewStyles(panel) {
    const listEl = panel.querySelector('#bili-ext-ss-list');
    const items = listEl.querySelectorAll('.bili-ext-ss-item');
    if (items.length === 0) return;

    const topPct = state.topCropPct;
    const bottomPct = state.bottomCropPct;
    const zoom = state.previewZoom / 100;
    const firstViewport = items[0].querySelector('.bili-ext-ss-zoom-viewport');
    const boxWidth = firstViewport?.clientWidth || 320;

    items.forEach((itemEl, index) => {
      const zoomViewport = itemEl.querySelector('.bili-ext-ss-zoom-viewport');
      const cropBox = itemEl.querySelector('.bili-ext-ss-crop-box');
      const img = cropBox.querySelector('img');
      const w = Number(itemEl.dataset.w) || 16;
      const h = Number(itemEl.dataset.h) || 9;
      const renderedFullH = (boxWidth * h) / w;

      if (!state.subtitleFold) {
        cropBox.style.height = `${renderedFullH}px`;
        img.style.marginTop = '0px';
        zoomViewport.style.height = zoom < 1 ? `${renderedFullH * zoom}px` : `${renderedFullH}px`;
      } else {
        const syRatio = index === 0 ? 0 : topPct / 100;
        const eyRatio = bottomPct / 100;
        const visibleH = Math.max(4, renderedFullH * (eyRatio - syRatio));
        const marginTop = -(renderedFullH * syRatio);

        cropBox.style.height = `${visibleH}px`;
        img.style.marginTop = `${marginTop}px`;
        // 首图放大时保持容器高度聚焦底部字幕区；折叠后的字幕条放大时同步增高，避免字幕上沿被裁切
        zoomViewport.style.height =
          index === 0
            ? (zoom < 1 ? `${visibleH * zoom}px` : `${visibleH}px`)
            : `${visibleH * zoom}px`;
      }

      cropBox.style.transform = zoom === 1 ? '' : `scale(${zoom})`;
    });
  }

  function refreshBadgesAndActions(panel) {
    const items = panel.querySelectorAll('.bili-ext-ss-item');
    items.forEach((itemEl, idx) => {
      const ss = state.screenshots[idx];
      if (!ss) return;
      const badge = itemEl.querySelector('.bili-ext-ss-badge');
      if (badge) badge.textContent = `#${idx + 1} · ${ss.timeText}`;
    });
  }

  function createScreenshotItemElement(ss, index) {
    const itemEl = document.createElement('div');
    itemEl.className = 'bili-ext-ss-item';
    itemEl.dataset.id = ss.id;
    itemEl.dataset.w = ss.width;
    itemEl.dataset.h = ss.height;

    itemEl.innerHTML = `
      <div class="bili-ext-ss-zoom-viewport">
        <div class="bili-ext-ss-crop-box">
          <img src="${ss.thumbUrl}" loading="lazy" decoding="async" alt="screenshot" />
        </div>
      </div>
      <div class="bili-ext-ss-badge">#${index + 1} · ${ss.timeText}</div>
      <div class="bili-ext-ss-item-actions">
        <button class="bili-ext-ss-mini-btn" data-act="dl" title="下载该张截图">下载</button>
        <button class="bili-ext-ss-mini-btn del" data-act="del" title="删除并释放内存">✕</button>
      </div>
    `;

    itemEl.querySelector('[data-act="dl"]').addEventListener('click', () => {
      downloadBlob(ss.blob, `${getVideoTitleSafe()}_${ss.timeText.replace(/:/g, '-')}.png`);
    });

    itemEl.querySelector('[data-act="del"]').addEventListener('click', () => {
      const idx = state.screenshots.findIndex((x) => x.id === ss.id);
      if (idx !== -1) {
        const removed = state.screenshots.splice(idx, 1)[0];
        releaseScreenshotMemory(removed, itemEl);
      } else {
        releaseScreenshotMemory(null, itemEl);
      }
      syncPanelState();
    });

    return itemEl;
  }

  function appendScreenshotItem(ss) {
    const panel = ensureScreenshotPanel();
    const listEl = panel.querySelector('#bili-ext-ss-list');
    const emptyEl = listEl.querySelector('.bili-ext-ss-empty');
    if (emptyEl) emptyEl.remove();

    const itemEl = createScreenshotItemElement(ss, state.screenshots.length - 1);
    listEl.appendChild(itemEl);
    syncPanelState(false);
  }

  function syncPanelState(rebuildEmptyIfNeeded = true) {
    updateFabStatus();
    if (!state.panelVisible && (!cachedPanel || !cachedPanel.isConnected)) return;
    const panel = ensureScreenshotPanel();
    panel.classList.toggle('dock-left', state.fabSide === 'left');
    if (state.panelVisible && !panel.classList.contains('visible')) {
      void panel.offsetWidth;
    }
    panel.classList.toggle('visible', state.panelVisible);
    syncTabVisibility(panel);

    panel.querySelector('[data-tab="screenshots"]').textContent = `🖼️ 长图截图 (${state.screenshots.length})`;
    panel.querySelector('#bili-ext-range-wrap').classList.toggle('active', state.subtitleFold);
    updateRangeVisuals(panel);
    updateZoomVisuals(panel);

    const listEl = panel.querySelector('#bili-ext-ss-list');
    listEl.classList.toggle('folded', state.subtitleFold);

    const hasItems = state.screenshots.length > 0;
    panel.querySelector('#bili-ext-btn-stitch').disabled = !hasItems;
    panel.querySelector('#bili-ext-btn-copy').disabled = !hasItems;
    panel.querySelector('#bili-ext-btn-zip').disabled = !hasItems;

    if (!hasItems && rebuildEmptyIfNeeded) {
      listEl.innerHTML = `
        <div class="bili-ext-ss-empty">
          暂无截图。<br/>
          按 <kbd style="background:rgba(255,255,255,.15);padding:1px 5px;border-radius:3px;">Shift + S</kbd> 或点击「+ 截一帧」，<br/>
          最早截取的画面将排在最上方，方便拼合长图。
        </div>
      `;
      return;
    }

    refreshBadgesAndActions(panel);
    requestAnimationFrame(() => applyFoldPreviewStyles(panel));
  }

  // =========================================================================
  // 8. 播放器控制栏挂载
  // =========================================================================
  function injectControlButtons() {
    ensureFloatingButton();

    if (mountedSsBtn && mountedSsBtn.isConnected && mountedFrameBtn && mountedFrameBtn.isConnected) {
      return;
    }

    const rightBar = getControlRightBar();
    if (!rightBar || rightBar.querySelector('.bili-ext-ss-ctrl')) return;

    const modeClass = IS_YOUTUBE ? ' yt-mode' : '';

    const frameBtn = document.createElement('div');
    frameBtn.className = `bili-ext-ctrl-btn bili-ext-frame-ctrl${modeClass}`;
    frameBtn.innerHTML = `
      <svg viewBox="0 0 24 24"><path d="M4 6h2v12H4V6zm4 6l8-6v12l-8-6zm10-6h2v12h-2V6z"/></svg>
      <span>${state.fps}fps</span>
      <div class="bili-ext-fps-popover">
        <div class="bili-ext-fps-row">
          <span>参考帧率</span>
          <div class="bili-ext-fps-pills">
            ${[24, 25, 30, 60]
              .map((f) => `<span class="bili-ext-fps-pill ${state.fps === f ? 'active' : ''}" data-fps="${f}">${f}</span>`)
              .join('')}
          </div>
        </div>
        <div class="bili-ext-fps-row">
          <span>微调时自动暂停</span>
          <label class="bili-ext-switch">
            <input type="checkbox" id="bili-ext-autopause-chk" ${state.autoPause ? 'checked' : ''} />
            <span class="bili-ext-switch-slider"></span>
          </label>
        </div>
        <div class="bili-ext-shortcut-tips">
          <div><span>单帧微调</span><span class="bili-ext-kbd">Shift + ←/→</span></div>
          <div><span>5 帧微调</span><span class="bili-ext-kbd">Ctrl + ←/→</span></div>
          <div><span>1 整秒微调</span><span class="bili-ext-kbd">Shift+Ctrl+←/→</span></div>
          <div><span>快捷截图</span><span class="bili-ext-kbd">Shift + S</span></div>
        </div>
      </div>
    `;

    const popover = frameBtn.querySelector('.bili-ext-fps-popover');
    frameBtn.addEventListener('click', (e) => {
      if (popover.contains(e.target)) return;
      state.fpsPopoverOpen = !state.fpsPopoverOpen;
      popover.classList.toggle('open', state.fpsPopoverOpen);
    });

    popover.querySelectorAll('.bili-ext-fps-pill').forEach((pill) => {
      pill.addEventListener('click', (e) => {
        e.stopPropagation();
        state.fps = Number(pill.dataset.fps);
        GM_setValue(STORAGE_KEY_FPS, state.fps);
        frameBtn.querySelector('span').textContent = `${state.fps}fps`;
        popover.querySelectorAll('.bili-ext-fps-pill').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        showToast(`逐帧参考帧率已切换为 ${state.fps} fps`);
      });
    });

    const autoPauseChk = popover.querySelector('#bili-ext-autopause-chk');
    autoPauseChk.addEventListener('change', (e) => {
      e.stopPropagation();
      state.autoPause = autoPauseChk.checked;
      GM_setValue(STORAGE_KEY_AUTOPAUSE, state.autoPause);
    });

    const ssBtn = document.createElement('div');
    ssBtn.className = `bili-ext-ctrl-btn bili-ext-ss-ctrl${modeClass}`;
    ssBtn.title = '截取当前帧 (快捷键 Shift+S)';
    ssBtn.innerHTML = `
      <svg viewBox="0 0 24 24"><path d="M9 2L7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5z"/></svg>
      <span>截图</span>
    `;
    ssBtn.addEventListener('click', captureVideoFrame);

    rightBar.prepend(ssBtn);
    rightBar.prepend(frameBtn);

    mountedSsBtn = ssBtn;
    mountedFrameBtn = frameBtn;
  }

  document.addEventListener('click', (e) => {
    if (state.fpsPopoverOpen && mountedFrameBtn && !mountedFrameBtn.contains(e.target)) {
      state.fpsPopoverOpen = false;
      mountedFrameBtn.querySelector('.bili-ext-fps-popover')?.classList.remove('open');
    }
    if (state.settingsOpen && cachedPanel && !cachedPanel.contains(e.target)) {
      state.settingsOpen = false;
      cachedPanel.querySelector('#bili-ext-settings-popover')?.classList.remove('open');
    }
  });

  injectControlButtons();
  setInterval(injectControlButtons, 1500);
})();