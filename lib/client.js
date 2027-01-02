/**
 * dsh-thought-narrator — browser half.
 *
 * Shows only the latest narration entry. Layout follows DSH's context panel
 * when it is visible and falls back to a wide strip above the composer.
 * Appearance lives in a right-click settings popover and a DSH Settings section.
 */
window.__ModuleLoader__.load({
  id: 'dsh-thought-narrator',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports
    var React = require('react')
    var ReactDOM = require('react-dom')

    var PACKAGE_ID = 'dsh-thought-narrator'
    // The dock slot sits in normal document flow directly above the composer.
    // Rendering the fallback here avoids covering the thinking/status/time rows.
    var SLOT_NAME = 'conversation.input.dock'
    var SETTINGS_SLOT_NAME = 'settings.section'
    var ENTRY_ID = 'thought-narrator'
    var SETTINGS_ID = 'thought-narrator-settings'
    // DSH ships its todo dock at order 0; a negative order keeps our inline
    // fallback above the task box instead of between the task box and input.
    var ENTRY_ORDER = -10
    var SETTINGS_ORDER = 80
    var PROJECTION_KEY = 'thoughtNarrator'
    var STYLE_ID = PACKAGE_ID + '-style'
    var STYLE_KEY = PACKAGE_ID + ':style'
    var APPEARANCE_KEY = PACKAGE_ID + ':appearance'
    var TIP_KEY = PACKAGE_ID + ':tip-dismissed'
    var PROGRESS_KEY = PACKAGE_ID + ':progress-estimate'
    var PROGRESS_ROUTE = '/thought-narrator/progress'

    var GAP = 8
    var MARGIN = 10
    var MIN_WIDTH = 240
    var MAX_WIDTH = 960
    var INLINE_MIN_WIDTH = 300
    var INLINE_MAX_WIDTH = MAX_WIDTH // fallback width for a manually positioned strip; auto inline uses its container width
    var INLINE_TEXT_OVERHEAD = 220
    var INLINE_TEXT_FACTOR = 1
    var SNAP_TOLERANCE = 18
    var DEFAULT_FONT_SIZE = 12.5
    var DEFAULT_OPACITY = 90

    var PHASES = {
      thinking: { label: '理解', color: '#8b5cf6' },
      reasoning: { label: '思考', color: '#6366f1' },
      tool: { label: '准备工具', color: '#0ea5e9' },
      result: { label: '核对结果', color: '#14b8a6' },
      answer: { label: '组织回答', color: '#f59e0b' },
      retry: { label: '调整', color: '#f97316' },
      done: { label: '完成', color: '#22c55e' },
      idle: { label: '待命', color: '#94a3b8' },
    }

    var STYLE_OPTIONS = [
      {
        id: 'natural',
        label: '自然句',
        example: '正在核对结果、排查问题，确认下一步是否需要调整。',
        hint: '可由辅助模型按需润色，语气更自然。',
      },
      {
        id: 'compact',
        label: '精简短语',
        example: '核对结果 · 排查问题并确认下一步',
        hint: '始终取自本地模板，切换后立即生效，适合快速扫一眼。',
      },
    ]

    var CSS = [
      '.tn-anchor{display:inline-block;flex:none;width:0;height:0;pointer-events:none}',
      '.tn-panel{position:fixed;z-index:2147483000;box-sizing:border-box;display:flex;flex-direction:column;gap:3px;padding:6px 10px 5px;border:1px solid color-mix(in srgb,CanvasText 15%,transparent);border-radius:12px;background:color-mix(in srgb,Canvas var(--tn-bg,90%),transparent);color:CanvasText;font:inherit;font-size:var(--tn-font-size,12.5px);line-height:1.32}',
      '.tn-panel.is-active{border-color:color-mix(in srgb,var(--tn-phase,#6366f1) 38%,transparent)}',
      '.tn-panel.is-dragging{user-select:none}',
      '.tn-head{display:flex;align-items:center;gap:6px;min-width:0;flex:none;touch-action:none}',
      '.tn-panel:not(.is-locked) .tn-head{cursor:grab}',
      '.tn-panel.is-dragging .tn-head{cursor:grabbing}',
      '.tn-panel.is-locked .tn-head{user-select:none;-webkit-user-select:none}',
      '.tn-head-icon{flex:none;width:20px;height:20px;display:flex;align-items:center;justify-content:center;border-radius:7px;color:#fff;background:#6366f1}',
      '.tn-head-title{min-width:0;flex:1;font-size:1.02em;font-weight:650;letter-spacing:.01em;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.tn-status{display:inline-flex;align-items:center;gap:4px;flex:none;padding:1px 6px;border-radius:999px;background:color-mix(in srgb,CanvasText 6%,transparent);color:color-mix(in srgb,CanvasText 64%,transparent);font-size:.82em;line-height:1.35;white-space:nowrap}',
      '.tn-status-dot{width:5px;height:5px;border-radius:50%;background:color-mix(in srgb,CanvasText 36%,transparent);flex:none}',
      '.tn-panel.is-active .tn-status-dot{background:var(--tn-phase,#6366f1)}',
      '.tn-body{min-width:0}',
      '.tn-current-text{margin:0;color:CanvasText;font-size:1.02em;line-height:1.32;font-weight:500;overflow-wrap:anywhere;word-break:break-word}',
      '.tn-empty{color:color-mix(in srgb,CanvasText 60%,transparent);font-size:.94em;line-height:1.35}',
      '.tn-progress{display:flex;align-items:center;gap:6px;min-width:0;padding-top:2px;border-top:1px solid color-mix(in srgb,CanvasText 9%,transparent);color:color-mix(in srgb,CanvasText 60%,transparent);font-size:.8em;line-height:1.25}',
      '.tn-progress-label{flex:none;white-space:nowrap;font-weight:550;color:color-mix(in srgb,CanvasText 58%,transparent)}',
      '.tn-progress-track{flex:1;height:4px;min-width:22px;border-radius:999px;overflow:hidden;background:color-mix(in srgb,CanvasText 10%,transparent)}',
      '.tn-progress-fill{display:block;height:100%;border-radius:inherit;background:#94a3b8}',
      '.tn-progress.is-tone-low .tn-progress-fill{background:#f97316}',
      '.tn-progress.is-tone-mid .tn-progress-fill{background:#eab308}',
      '.tn-progress.is-tone-high .tn-progress-fill{background:#0ea5e9}',
      '.tn-progress.is-tone-complete .tn-progress-fill{background:#a78bfa}',
      '.tn-progress.is-tone-stopped .tn-progress-fill{background:#ef4444}',
      '.tn-progress.is-tone-low .tn-progress-value{color:#ea580c;font-weight:600}',
      '.tn-progress.is-tone-mid .tn-progress-value{color:#ca8a04;font-weight:600}',
      '.tn-progress.is-tone-high .tn-progress-value{color:#0284c7;font-weight:600}',
      '.tn-progress.is-tone-complete .tn-progress-value{color:#a78bfa;font-weight:600}',
      '.tn-progress.is-tone-stopped .tn-progress-value{color:#dc2626}',
      '.tn-progress-value{flex:none;white-space:nowrap;font-variant-numeric:tabular-nums;color:color-mix(in srgb,CanvasText 66%,transparent)}',
      '.tn-progress.is-unknown .tn-progress-track{display:none}',
      '.tn-panel.is-inline{position:relative;z-index:2;align-self:flex-end;flex:none;margin-left:auto;max-width:min(100%,calc(100vw - 20px));contain:layout style}',
      '.tn-panel.is-strip{flex-direction:row;align-items:center;gap:8px;min-height:36px;padding:6px 10px;border-radius:11px}',
      '.tn-panel.is-strip .tn-head{flex:none;gap:5px}',
      '.tn-panel.is-strip .tn-head-icon{width:19px;height:19px;border-radius:6px}',
      '.tn-panel.is-strip .tn-head-title{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}',
      '.tn-panel.is-strip .tn-status{font-size:.78em;padding:1px 5px}',
      '.tn-panel.is-strip .tn-body{flex:1;min-width:0}',
      '.tn-panel.is-strip .tn-current-text,.tn-panel.is-strip .tn-empty{display:block;margin:0;font-size:1em;line-height:1.35;white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere;word-break:break-word}',
      '.tn-panel.is-strip .tn-progress{flex:none;gap:5px;padding-top:0;border-top:0}',
      '.tn-panel.is-strip .tn-progress-label{display:none}',
      '.tn-panel.is-strip .tn-progress-track{flex:none;width:34px;min-width:26px}',
      '.tn-panel.is-strip .tn-progress-value{font-size:1em}',
      '.tn-tip{position:fixed;z-index:2147483400;box-sizing:border-box;width:280px;padding:10px 11px 9px;border:1px solid color-mix(in srgb,#6366f1 34%,CanvasText 12%);border-radius:12px;background:color-mix(in srgb,Canvas 97%,transparent);color:CanvasText;font:inherit;font-size:12px;line-height:1.5}',
      '.tn-tip-title{display:block;padding-right:20px;font-size:12.5px;font-weight:650;line-height:1.4}',
      '.tn-tip-text{margin:2px 0 0;color:color-mix(in srgb,CanvasText 68%,transparent);font-size:11.5px;line-height:1.5}',
      '.tn-tip-close{position:absolute;right:5px;top:4px;appearance:none;-webkit-appearance:none;border:0;width:22px;height:22px;border-radius:7px;background:transparent;color:color-mix(in srgb,CanvasText 52%,transparent);font:inherit;font-size:16px;line-height:20px;cursor:pointer}',
      '.tn-tip-close:hover{background:color-mix(in srgb,CanvasText 8%,transparent);color:CanvasText}',
      '.tn-tip-actions{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:7px}',
      '.tn-tip-check{display:inline-flex;align-items:center;gap:5px;color:color-mix(in srgb,CanvasText 68%,transparent);font-size:11.5px;line-height:1.4;cursor:pointer;user-select:none}',
      '.tn-tip-check input{accent-color:#6366f1;margin:0}',
      '.tn-tip-ok{appearance:none;-webkit-appearance:none;margin:0;padding:3px 9px;border:1px solid color-mix(in srgb,CanvasText 15%,transparent);border-radius:7px;background:color-mix(in srgb,CanvasText 4%,transparent);color:CanvasText;font:inherit;font-size:11.5px;line-height:1.4;cursor:pointer}',
      '.tn-tip-ok:hover{background:color-mix(in srgb,CanvasText 9%,transparent)}',
      '.tn-menu{position:fixed;z-index:2147483500;box-sizing:border-box;width:304px;max-height:calc(100vh - 16px);overflow:auto;padding:10px 11px 11px;border:1px solid color-mix(in srgb,CanvasText 16%,transparent);border-radius:13px;background:color-mix(in srgb,Canvas 97%,transparent);color:CanvasText;font:inherit;font-size:12px;line-height:1.4}',
      '.tn-menu-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}',
      '.tn-menu-title{font-size:13px;font-weight:650;line-height:1.4}',
      '.tn-menu-close{appearance:none;-webkit-appearance:none;margin:0;border:0;width:24px;height:24px;border-radius:7px;background:transparent;color:color-mix(in srgb,CanvasText 56%,transparent);font:inherit;font-size:17px;line-height:22px;cursor:pointer}',
      '.tn-menu-close:hover{background:color-mix(in srgb,CanvasText 8%,transparent);color:CanvasText}',
      '.tn-field{margin-top:8px}',
      '.tn-field-head{display:flex;align-items:center;justify-content:space-between;gap:8px;color:color-mix(in srgb,CanvasText 74%,transparent);font-size:11.5px;line-height:1.4}',
      '.tn-field-value{flex:none;color:color-mix(in srgb,CanvasText 52%,transparent);font-size:11px;font-variant-numeric:tabular-nums}',
      '.tn-menu input[type="range"]{display:block;width:100%;height:16px;margin:4px 0 0;padding:0;accent-color:#6366f1;cursor:pointer}',
      '.tn-menu input[type="range"]:disabled{opacity:.42;cursor:default}',
      '.tn-menu .tn-seg{display:flex;margin-top:4px}',
      '.tn-menu .tn-seg button{flex:1;padding:4px 8px;font-size:11.5px}',
      '.tn-evidence-check{display:flex;align-items:center;gap:7px;margin-top:9px;color:color-mix(in srgb,CanvasText 72%,transparent);font-size:11.5px;line-height:1.4;cursor:pointer;user-select:none}',
      '.tn-evidence-check input{accent-color:#6366f1;margin:0}',
      '.tn-menu-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}',
      '.tn-menu-btn{appearance:none;-webkit-appearance:none;margin:0;padding:4px 8px;border:1px solid color-mix(in srgb,CanvasText 15%,transparent);border-radius:7px;background:color-mix(in srgb,CanvasText 3%,Canvas);color:CanvasText;font:inherit;font-size:11px;line-height:1.4;cursor:pointer}',
      '.tn-menu-btn:hover:not(:disabled){border-color:color-mix(in srgb,CanvasText 30%,transparent);background:color-mix(in srgb,CanvasText 7%,Canvas)}',
      '.tn-menu-btn:disabled{opacity:.45;cursor:default}',
      '.tn-menu-btn.is-accent{border-color:color-mix(in srgb,#6366f1 45%,transparent);color:#6366f1}',
      '.tn-menu-btn.is-danger{color:#d97706}',
      '.tn-menu-hint{margin:7px 0 0;color:color-mix(in srgb,CanvasText 52%,transparent);font-size:10.5px;line-height:1.45}',
      // DSH's image preview is a body-level modal portal with z-index 1000. Our
      // docked panel and portaled menu use much higher z-index values, so hide
      // them while a modal is open; visibility keeps the slot height stable.
      'body:has(> [role="dialog"][aria-modal="true"]) .tn-panel,body:has(> [role="dialog"][aria-modal="true"]) .tn-tip,body:has(> [role="dialog"][aria-modal="true"]) .tn-menu{visibility:hidden!important;pointer-events:none!important}',
      '.tn-seg{display:inline-flex;flex:none;gap:2px;padding:2px;border-radius:8px;background:color-mix(in srgb,CanvasText 7%,transparent)}',
      '.tn-seg button{appearance:none;-webkit-appearance:none;margin:0;border:0;padding:3px 7px;border-radius:6px;background:transparent;color:color-mix(in srgb,CanvasText 60%,transparent);font:inherit;font-size:10.5px;line-height:1.35;cursor:pointer}',
      '.tn-seg button:hover{color:CanvasText}',
      '.tn-seg button.is-on{background:Canvas;color:CanvasText}',
      '.tn-seg button:focus-visible,.tn-tip button:focus-visible,.tn-tip input:focus-visible,.tn-menu button:focus-visible,.tn-menu input:focus-visible,.tn-option:focus-visible{outline:2px solid #6366f1;outline-offset:2px}',
      '.tn-settings{box-sizing:border-box;width:100%;max-width:720px;margin:0 auto;padding:6px 4px 24px;color:CanvasText;font:inherit}',
      '.tn-settings h2{margin:0 0 6px;font-size:18px;line-height:1.35;font-weight:650}',
      '.tn-settings-intro{margin:0 0 16px;color:color-mix(in srgb,CanvasText 66%,transparent);font-size:13px;line-height:1.65}',
      '.tn-options{display:flex;flex-direction:column;gap:10px;margin:0;padding:0;border:0}',
      '.tn-option{box-sizing:border-box;display:flex;align-items:flex-start;gap:11px;width:100%;margin:0;padding:12px 14px;border:1px solid color-mix(in srgb,CanvasText 14%,transparent);border-radius:12px;background:color-mix(in srgb,CanvasText 2%,Canvas);color:CanvasText;font:inherit;text-align:left;cursor:pointer}',
      '.tn-option:hover{border-color:color-mix(in srgb,CanvasText 28%,transparent)}',
      '.tn-option.is-on{border-color:#6366f1;background:color-mix(in srgb,#6366f1 7%,Canvas)}',
      '.tn-radio{box-sizing:border-box;flex:none;width:16px;height:16px;margin-top:2px;border:1.5px solid color-mix(in srgb,CanvasText 36%,transparent);border-radius:50%;display:flex;align-items:center;justify-content:center}',
      '.tn-option.is-on .tn-radio{border-color:#6366f1}',
      '.tn-option.is-on .tn-radio::after{content:"";display:block;width:8px;height:8px;border-radius:50%;background:#6366f1}',
      '.tn-option-body{min-width:0;flex:1}',
      '.tn-option-title{font-size:13.5px;font-weight:650;line-height:1.4}',
      '.tn-option-example{margin-top:4px;color:CanvasText;font-size:12.5px;line-height:1.55}',
      '.tn-option-hint{margin-top:3px;color:color-mix(in srgb,CanvasText 56%,transparent);font-size:12px;line-height:1.5}',
      '.tn-settings-note{margin:14px 0 0;padding:11px 13px;border-radius:10px;background:color-mix(in srgb,CanvasText 4%,transparent);color:color-mix(in srgb,CanvasText 64%,transparent);font-size:12px;line-height:1.65}',
      '.tn-settings-note strong{color:color-mix(in srgb,CanvasText 82%,transparent);font-weight:600}',
      '.tn-settings-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}',
      '.tn-settings-btn{appearance:none;-webkit-appearance:none;margin:0;padding:6px 11px;border:1px solid color-mix(in srgb,CanvasText 16%,transparent);border-radius:8px;background:color-mix(in srgb,CanvasText 3%,Canvas);color:CanvasText;font:inherit;font-size:12px;line-height:1.4;cursor:pointer}',
      '.tn-settings-btn:hover:not(:disabled){border-color:color-mix(in srgb,CanvasText 32%,transparent)}',
      '.tn-settings-btn:disabled{opacity:.45;cursor:default}',
      '.tn-settings-btn.is-primary{border-color:color-mix(in srgb,#6366f1 48%,transparent);color:#6366f1}',
      '.tn-settings-toggle{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:14px;padding:12px 14px;border:1px solid color-mix(in srgb,CanvasText 14%,transparent);border-radius:12px;background:color-mix(in srgb,CanvasText 2%,Canvas)}',
      '.tn-settings-toggle-copy{min-width:0;flex:1}',
      '.tn-settings-toggle-title{display:block;font-size:13.5px;font-weight:650;line-height:1.4}',
      '.tn-settings-toggle-hint{display:block;margin-top:3px;color:color-mix(in srgb,CanvasText 58%,transparent);font-size:12px;line-height:1.55}',
      '.tn-switch{appearance:none;-webkit-appearance:none;flex:none;min-width:62px;margin:0;padding:5px 10px;border:1px solid color-mix(in srgb,CanvasText 18%,transparent);border-radius:999px;background:color-mix(in srgb,CanvasText 4%,transparent);color:color-mix(in srgb,CanvasText 66%,transparent);font:inherit;font-size:12px;line-height:1.4;cursor:pointer}',
      '.tn-switch:hover{border-color:color-mix(in srgb,CanvasText 34%,transparent)}',
      '.tn-switch.is-on{border-color:color-mix(in srgb,#6366f1 55%,transparent);background:color-mix(in srgb,#6366f1 14%,Canvas);color:#6366f1;font-weight:600}',
      '@media (max-width:560px){.tn-panel{padding-left:8px;padding-right:8px}.tn-menu{width:288px}}',
    ].join('\n')

    function installStyles() {
      if (typeof document === 'undefined' || !document.head) return
      var style = document.getElementById(STYLE_ID)
      if (!style) {
        style = document.createElement('style')
        style.id = STYLE_ID
        style.setAttribute('data-dsh-plugin', PACKAGE_ID)
        document.head.appendChild(style)
      }
      if (style.textContent !== CSS) style.textContent = CSS
    }

    function clamp(value, min, max) {
      if (max < min) return min
      return Math.min(max, Math.max(min, value))
    }

    function hasOwn(object, key) {
      return Boolean(object) && Object.prototype.hasOwnProperty.call(object, key)
    }

    function surfaceKeyFor(mode) {
      return mode === 'dock' ? 'dock' : 'inline'
    }

    function normalizeWidthValue(value) {
      var width = Number(value)
      return Number.isFinite(width) && width > 0 ? clamp(Math.round(width), MIN_WIDTH, MAX_WIDTH) : null
    }

    function normalizeFontValue(value) {
      var fontSize = Number(value)
      return Number.isFinite(fontSize) && fontSize > 0 ? clamp(Math.round(fontSize * 2) / 2, 11, 16) : DEFAULT_FONT_SIZE
    }

    // Width, type size and the size lock belong to the layout surface:
    // "dock" is the vertical card under the context panel; "inline" covers the
    // right-aligned normal-flow strip while the context panel is hidden (and a
    // strip the user moved out of that flow). Position coordinates, opacity and
    // the position lock remain shared.
    function surfaceValues(settings, surface) {
      var source = settings && typeof settings === 'object' ? settings : {}
      var key = surface === 'dock' ? 'dock' : 'inline'
      var widths = source.widths && typeof source.widths === 'object' ? source.widths : null
      var fontSizes = source.fontSizes && typeof source.fontSizes === 'object' ? source.fontSizes : null
      var sizeLocks = source.sizeLocks && typeof source.sizeLocks === 'object' ? source.sizeLocks : null
      var legacyWidth = normalizeWidthValue(source.width)
      var legacyFont = normalizeFontValue(source.fontSize)
      return {
        key: key,
        width: widths ? (hasOwn(widths, key) ? normalizeWidthValue(widths[key]) : null) : legacyWidth,
        fontSize: fontSizes ? (hasOwn(fontSizes, key) ? normalizeFontValue(fontSizes[key]) : DEFAULT_FONT_SIZE) : legacyFont,
        sizeLocked: sizeLocks ? (hasOwn(sizeLocks, key) ? sizeLocks[key] === true : source.sizeLocked === true) : source.sizeLocked === true,
      }
    }

    // ---------------------------------------------------------------------
    // Style store (natural / compact)
    // ---------------------------------------------------------------------

    var styleListeners = new Set()
    var memoryStyle = 'natural'

    function normalizeStyle(value) {
      return value === 'compact' ? 'compact' : 'natural'
    }

    function readStyle() {
      try {
        if (typeof localStorage !== 'undefined') {
          var stored = localStorage.getItem(STYLE_KEY)
          if (stored === 'natural' || stored === 'compact') {
            memoryStyle = stored
            return stored
          }
        }
      } catch (error) {}
      return memoryStyle
    }

    function writeStyle(value) {
      var next = normalizeStyle(value)
      memoryStyle = next
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(STYLE_KEY, next)
      } catch (error) {}
      styleListeners.forEach(function (listener) {
        try { listener() } catch (error) {}
      })
      return next
    }

    function subscribeStyle(listener) {
      styleListeners.add(listener)
      var onStorage = function (event) {
        if (!event || !event.key || event.key === STYLE_KEY) {
          try { listener() } catch (error) {}
        }
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('storage', onStorage)
      }
      return function () {
        styleListeners.delete(listener)
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          window.removeEventListener('storage', onStorage)
        }
      }
    }

    function useNarrationStyle() {
      var state = React.useState(readStyle)
      var style = state[0]
      var setStyle = state[1]
      React.useEffect(function () {
        return subscribeStyle(function () { setStyle(readStyle()) })
      }, [])
      return [style, function (value) { setStyle(writeStyle(value)) }]
    }

    // ---------------------------------------------------------------------
    // Appearance store (position / size / opacity / hidden)
    // ---------------------------------------------------------------------

    var appearanceListeners = new Set()
    var memoryAppearance = null

    function defaultAppearance() {
      return {
        left: null,
        top: null,
        manualMode: null,
        widths: { dock: null, inline: null },
        fontSizes: { dock: DEFAULT_FONT_SIZE, inline: DEFAULT_FONT_SIZE },
        sizeLocks: { dock: false, inline: false },
        opacity: DEFAULT_OPACITY,
        locked: false,
        hidden: false,
      }
    }

    function normalizeAppearance(value) {
      var v = value && typeof value === 'object' ? value : {}
      var opacity = Number(v.opacity)
      var hasLeft = v.left !== null && v.left !== '' && Number.isFinite(Number(v.left))
      var hasTop = v.top !== null && v.top !== '' && Number.isFinite(Number(v.top))
      var rawWidths = v.widths && typeof v.widths === 'object' ? v.widths : null
      var rawFontSizes = v.fontSizes && typeof v.fontSizes === 'object' ? v.fontSizes : null
      var rawSizeLocks = v.sizeLocks && typeof v.sizeLocks === 'object' ? v.sizeLocks : null
      var legacyWidth = normalizeWidthValue(v.width)
      var legacyFont = normalizeFontValue(v.fontSize)
      var legacyLock = v.sizeLocked === true
      // v0.7 and earlier stored one width for both layouts. Keep it on the
      // surface the old drag state indicates (dock by default), and let the
      // context-hidden strip start from its new longer automatic width.
      var legacyWidthSurface = v.manualMode === 'strip' ? 'inline' : 'dock'
      var widths = rawWidths
        ? {
            dock: hasOwn(rawWidths, 'dock') ? normalizeWidthValue(rawWidths.dock) : null,
            inline: hasOwn(rawWidths, 'inline') ? normalizeWidthValue(rawWidths.inline) : null,
          }
        : {
            dock: legacyWidthSurface === 'dock' ? legacyWidth : null,
            inline: legacyWidthSurface === 'inline' ? legacyWidth : null,
          }
      var fontSizes = rawFontSizes
        ? {
            dock: hasOwn(rawFontSizes, 'dock') ? normalizeFontValue(rawFontSizes.dock) : DEFAULT_FONT_SIZE,
            inline: hasOwn(rawFontSizes, 'inline') ? normalizeFontValue(rawFontSizes.inline) : DEFAULT_FONT_SIZE,
          }
        : { dock: legacyFont, inline: legacyFont }
      var sizeLocks = rawSizeLocks
        ? {
            dock: hasOwn(rawSizeLocks, 'dock') ? rawSizeLocks.dock === true : legacyLock,
            inline: hasOwn(rawSizeLocks, 'inline') ? rawSizeLocks.inline === true : legacyLock,
          }
        : { dock: legacyLock, inline: legacyLock }
      return {
        left: hasLeft ? clamp(Math.round(Number(v.left)), 0, 100000) : null,
        top: hasTop ? clamp(Math.round(Number(v.top)), 0, 100000) : null,
        manualMode: v.manualMode === 'strip' ? 'strip' : v.manualMode === 'dock' ? 'dock' : null,
        widths: widths,
        fontSizes: fontSizes,
        sizeLocks: sizeLocks,
        opacity: Number.isFinite(opacity) && opacity > 0 ? clamp(Math.round(opacity), 45, 100) : DEFAULT_OPACITY,
        locked: v.locked === true,
        hidden: v.hidden === true,
      }
    }

    function readAppearance() {
      try {
        if (typeof localStorage !== 'undefined') {
          var raw = localStorage.getItem(APPEARANCE_KEY)
          if (raw) {
            var parsed = JSON.parse(raw)
            memoryAppearance = normalizeAppearance(parsed)
            return memoryAppearance
          }
        }
      } catch (error) {}
      return normalizeAppearance(memoryAppearance || defaultAppearance())
    }

    function saveAppearance(next) {
      memoryAppearance = normalizeAppearance(next)
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(APPEARANCE_KEY, JSON.stringify(memoryAppearance))
      } catch (error) {}
      appearanceListeners.forEach(function (listener) {
        try { listener() } catch (error) {}
      })
      return memoryAppearance
    }

    function updateAppearance(patch) {
      var current = readAppearance()
      var p = patch && typeof patch === 'object' ? patch : {}
      var next = Object.assign({}, current, p)
      if (p.widths && typeof p.widths === 'object') next.widths = Object.assign({}, current.widths, p.widths)
      if (p.fontSizes && typeof p.fontSizes === 'object') next.fontSizes = Object.assign({}, current.fontSizes, p.fontSizes)
      if (p.sizeLocks && typeof p.sizeLocks === 'object') next.sizeLocks = Object.assign({}, current.sizeLocks, p.sizeLocks)
      return saveAppearance(next)
    }

    function resetAppearance() {
      return saveAppearance(defaultAppearance())
    }

    function subscribeAppearance(listener) {
      appearanceListeners.add(listener)
      var onStorage = function (event) {
        if (!event || !event.key || event.key === APPEARANCE_KEY) {
          try { listener() } catch (error) {}
        }
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('storage', onStorage)
      }
      return function () {
        appearanceListeners.delete(listener)
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          window.removeEventListener('storage', onStorage)
        }
      }
    }

    function useAppearance() {
      var state = React.useState(readAppearance)
      var setState = state[1]
      React.useEffect(function () {
        return subscribeAppearance(function () { setState(readAppearance()) })
      }, [])
      return [state[0], updateAppearance]
    }

    var memoryTipDismissed = false

    function readTipDismissed() {
      try {
        if (typeof localStorage !== 'undefined') {
          memoryTipDismissed = localStorage.getItem(TIP_KEY) === '1'
          return memoryTipDismissed
        }
      } catch (error) {}
      return memoryTipDismissed
    }

    function writeTipDismissed(value) {
      memoryTipDismissed = value === true
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(TIP_KEY, memoryTipDismissed ? '1' : '0')
      } catch (error) {}
      return memoryTipDismissed
    }

    function resetAllPreferences() {
      writeStyle('natural')
      writeTipDismissed(false)
      return resetAppearance()
    }

    // ---------------------------------------------------------------------
    // Real task progress estimation setting (persisted + synced to the host)
    // ---------------------------------------------------------------------

    var progressListeners = new Set()
    var memoryProgressEstimate = true

    function rawStoredProgressEstimate() {
      try {
        if (typeof localStorage !== 'undefined') {
          var stored = localStorage.getItem(PROGRESS_KEY)
          if (stored === '1') return true
          if (stored === '0') return false
        }
      } catch (error) {}
      return null
    }

    function readProgressEstimate() {
      var stored = rawStoredProgressEstimate()
      if (stored !== null) memoryProgressEstimate = stored
      return memoryProgressEstimate
    }

    function notifyProgressEstimate() {
      progressListeners.forEach(function (listener) {
        try { listener() } catch (error) {}
      })
    }

    function requestProgressSync(enabled) {
      if (typeof fetch !== 'function') return Promise.resolve(readProgressEstimate())
      var options = enabled === undefined
        ? { method: 'GET', credentials: 'same-origin' }
        : {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ enabled: enabled === true }),
          }
      return fetch(PROGRESS_ROUTE, options)
        .then(function (response) { return response && response.ok ? response.json() : null })
        .then(function (data) {
          // A user toggle may have happened while GET was in flight; never let
          // an older response overwrite an explicit local preference.
          if (enabled === undefined && rawStoredProgressEstimate() === null && data && typeof data.enabled === 'boolean') {
            memoryProgressEstimate = data.enabled
            notifyProgressEstimate()
          }
          return readProgressEstimate()
        })
        .catch(function () { return readProgressEstimate() })
    }

    function writeProgressEstimate(value) {
      var next = value === true
      memoryProgressEstimate = next
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(PROGRESS_KEY, next ? '1' : '0')
      } catch (error) {}
      notifyProgressEstimate()
      requestProgressSync(next)
      return next
    }

    function subscribeProgressEstimate(listener) {
      progressListeners.add(listener)
      var onStorage = function (event) {
        if (!event || !event.key || event.key === PROGRESS_KEY) {
          try { listener() } catch (error) {}
        }
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('storage', onStorage)
      }
      return function () {
        progressListeners.delete(listener)
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          window.removeEventListener('storage', onStorage)
        }
      }
    }

    function useProgressEstimate() {
      var state = React.useState(readProgressEstimate)
      var enabled = state[0]
      var setEnabled = state[1]
      React.useEffect(function () {
        var alive = true
        var unsubscribe = subscribeProgressEstimate(function () { setEnabled(readProgressEstimate()) })
        // An explicit local preference (including "off") is sent back to the
        // host on startup, so restarting DSH cannot silently re-enable paid
        // estimation. With no local preference, adopt the host's GET value.
        var stored = rawStoredProgressEstimate()
        requestProgressSync(stored === null ? undefined : stored).then(function (value) {
          if (alive) setEnabled(value)
        })
        return function () {
          alive = false
          unsubscribe()
        }
      }, [])
      return [enabled, function (value) {
        var next = writeProgressEstimate(value)
        setEnabled(next)
        return next
      }]
    }

    // ---------------------------------------------------------------------
    // Projection and data helpers
    // ---------------------------------------------------------------------

    function normalizeProgress(value) {
      if (!value || typeof value !== 'object' || value.source !== 'model') return null
      var total = Math.round(Number(value.total))
      var completed = Math.round(Number(value.completed))
      if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(completed) || completed < 0 || completed > total) return null
      var activeInput = Array.isArray(value.active)
        ? value.active
        : typeof value.activeTask === 'string' && value.activeTask
          ? [{ index: value.activeIndex, task: value.activeTask, fraction: value.fraction }]
          : []
      var active = []
      for (var i = 0; i < activeInput.length && i < 40; i++) {
        var item = activeInput[i]
        if (!item || typeof item !== 'object') continue
        var index = Math.round(Number(item.index))
        var fraction = Number(item.fraction)
        if (!Number.isFinite(index) || index < 0 || typeof item.task !== 'string' || !item.task) continue
        if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue
        active.push({ index: index, task: item.task.slice(0, 160), fraction: Math.min(0.98, fraction) })
      }
      if (!active.length) return null
      var usage = value.turnUsage
      var turnUsage = usage && typeof usage === 'object'
        ? {
            inputTokens: Math.max(0, Math.round(Number(usage.inputTokens) || 0)),
            outputTokens: Math.max(0, Math.round(Number(usage.outputTokens) || 0)),
            cacheReadTokens: Math.max(0, Math.round(Number(usage.cacheReadTokens) || 0)),
            cacheWriteTokens: Math.max(0, Math.round(Number(usage.cacheWriteTokens) || 0)),
            totalTokens: Math.max(0, Math.round(Number(usage.totalTokens) || 0)),
          }
        : null
      return {
        active: active,
        activeIndex: active[0].index,
        activeTask: active[0].task,
        total: total,
        completed: completed,
        fraction: active[0].fraction,
        source: 'model',
        call: Number.isFinite(Number(value.call)) ? Math.max(0, Math.round(Number(value.call))) : 0,
        updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : 0,
        turnUsage: turnUsage,
      }
    }

    function normalizeView(value) {
      if (!value || typeof value !== 'object' || !Array.isArray(value.entries)) {
        return { entries: [], activeId: null, runStatus: 'idle', completedAt: null, progress: null }
      }
      var entries = []
      for (var i = 0; i < value.entries.length && i < 60; i++) {
        var item = value.entries[i]
        if (!item || typeof item.id !== 'string' || typeof item.text !== 'string') continue
        if (item.state !== 'active' && item.state !== 'done') continue
        entries.push({
          id: item.id,
          text: item.text,
          compact: typeof item.compact === 'string' && item.compact ? item.compact : item.text,
          phase: typeof item.phase === 'string' && PHASES[item.phase] ? item.phase : 'reasoning',
          state: item.state,
          step: Number.isFinite(item.step) ? item.step : 0,
          at: Number.isFinite(item.at) ? item.at : 0,
        })
      }
      var wantedActive = typeof value.activeId === 'string' ? value.activeId : null
      var activeId = null
      for (var j = 0; j < entries.length; j++) {
        if (entries[j].id === wantedActive && entries[j].state === 'active') {
          activeId = wantedActive
          break
        }
      }
      var runStatus = activeId
        ? 'running'
        : value.runStatus === 'running' || value.runStatus === 'completed' || value.runStatus === 'stopped'
          ? value.runStatus
          : entries.length ? 'completed' : 'idle'
      if (runStatus === 'idle' && !activeId && entries.length) runStatus = 'completed'
      return {
        entries: entries,
        activeId: activeId,
        runStatus: runStatus,
        completedAt: Number.isFinite(value.completedAt) ? value.completedAt : null,
        progress: normalizeProgress(value.progress),
      }
    }

    function phaseOf(name) {
      return PHASES[name] || PHASES.reasoning
    }

    function computeProgress(value, runState, estimate) {
      var runStatus = typeof runState === 'string' ? runState : runState && typeof runState.runStatus === 'string' ? runState.runStatus : ''
      var finished = runStatus === 'completed'
      var stopped = runStatus === 'stopped'
      var running = !finished && !stopped
      var items = Array.isArray(value) ? value : value && Array.isArray(value.items) ? value.items : null
      if (finished) {
        var finishedItems = items || []
        var finishedTotal = 0
        var finishedDone = 0
        for (var f = 0; f < finishedItems.length; f++) {
          var finishedItem = finishedItems[f]
          if (!finishedItem || typeof finishedItem !== 'object') continue
          finishedTotal++
          if (finishedItem.status === 'completed') finishedDone++
        }
        return {
          available: true,
          done: finishedDone,
          total: finishedTotal,
          completed: finishedDone,
          percent: 100,
          tone: 'complete',
          finished: true,
          stopped: false,
          finishing: false,
          modelEstimated: false,
          estimated: false,
          activeIndex: -1,
          activeTask: '',
          activeFraction: 0,
          activeCount: 0,
          active: [],
          rawPercent: 100,
        }
      }
      if (!items || !items.length) {
        return {
          available: false,
          done: 0,
          total: 0,
          completed: 0,
          percent: null,
          tone: stopped ? 'stopped' : 'zero',
          finished: false,
          stopped: stopped,
          finishing: false,
          modelEstimated: false,
          estimated: false,
          activeIndex: -1,
          activeTask: '',
          activeFraction: 0,
          activeCount: 0,
          active: [],
          rawPercent: null,
        }
      }
      var total = 0
      var completed = 0
      var active = []
      for (var i = 0; i < items.length; i++) {
        var item = items[i]
        if (!item || typeof item !== 'object') continue
        var position = total
        total++
        if (item.status === 'completed') {
          completed++
        } else if (item.status === 'in_progress' || item.status === 'in-progress' || item.status === 'running' || item.status === 'active') {
          var taskName = typeof item.content === 'string' ? item.content : typeof item.title === 'string' ? item.title : typeof item.text === 'string' ? item.text : ''
          active.push({ index: position, task: taskName })
        }
      }
      if (!total) {
        return {
          available: false,
          done: 0,
          total: 0,
          completed: 0,
          percent: null,
          tone: stopped ? 'stopped' : 'zero',
          finished: false,
          stopped: stopped,
          finishing: false,
          modelEstimated: false,
          estimated: false,
          activeIndex: -1,
          activeTask: '',
          activeFraction: 0,
          activeCount: 0,
          active: [],
          rawPercent: null,
        }
      }
      var fractions = {}
      var estimateFresh = false
      if (active.length && estimate && estimate.source === 'model'
        && estimate.total === total && estimate.completed === completed
        && Array.isArray(estimate.active) && estimate.active.length === active.length) {
        estimateFresh = true
        for (var e = 0; e < estimate.active.length; e++) {
          var est = estimate.active[e]
          var fraction = est ? Number(est.fraction) : NaN
          if (!est || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
            estimateFresh = false
            break
          }
          fractions[Math.round(Number(est.index)) + '\u0000' + est.task] = Math.min(0.98, fraction)
        }
        for (var k = 0; k < active.length && estimateFresh; k++) {
          if (!Object.prototype.hasOwnProperty.call(fractions, active[k].index + '\u0000' + active[k].task)) estimateFresh = false
        }
      }
      var modeled = 0
      var activeFraction = 0
      if (estimateFresh) {
        for (var j = 0; j < active.length; j++) {
          var valueForTask = fractions[active[j].index + '\u0000' + active[j].task]
          active[j].fraction = valueForTask
          modeled += valueForTask
        }
        activeFraction = active[0].fraction
      }
      var allDone = active.length === 0 && completed >= total
      // Without a fresh multi-task estimate, show only real completed items.
      // No fake 10% credit is added for an active item.
      var done = completed + (estimateFresh ? modeled : 0)
      var finishing = running && allDone
      var rawPercent = Math.min(100, (done / total) * 100)
      var percent = finishing ? 99 : Math.min(100, Math.floor(rawPercent))
      var tone = stopped
        ? 'stopped'
        : percent >= 67
          ? 'high'
          : percent >= 34
            ? 'mid'
            : percent > 0 ? 'low' : 'zero'
      return {
        available: true,
        done: done,
        total: total,
        completed: completed,
        percent: percent,
        tone: tone,
        finished: false,
        stopped: stopped,
        finishing: finishing,
        modelEstimated: estimateFresh,
        estimated: estimateFresh,
        activeIndex: active.length ? active[0].index : -1,
        activeTask: active.length ? active[0].task : '',
        activeFraction: activeFraction,
        activeCount: active.length,
        active: active,
        rawPercent: rawPercent,
      }
    }

    // ---------------------------------------------------------------------
    // DOM geometry helpers. They use stable structural hints with fallbacks;
    // no dependency on dsh-context's internals or network data.
    // ---------------------------------------------------------------------

    function rectOf(el) {
      var r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom }
    }

    function rectVisible(rect, vw, vh) {
      if (!rect || !(rect.width > 1) || !(rect.height > 1)) return false
      return rect.right > 0 && rect.bottom > 0 && rect.left < vw && rect.top < vh
    }

    function findSessionAside() {
      if (typeof document === 'undefined') return null
      var vw = window.innerWidth || 1536
      var vh = window.innerHeight || 816
      var nodes = document.querySelectorAll('aside[id^="dsh-session-panel-"]')
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i]
        var rect = rectOf(el)
        if (rectVisible(rect, vw, vh)) return { el: el, rect: rect }
      }
      return null
    }

    function findContextPanel() {
      var aside = findSessionAside()
      if (!aside) return null
      // Presence is controlled by DSH rendering the session aside, never by
      // its inner text (which can be virtualized, localized or mid-transition).
      return aside.rect
    }

    function findComposerRect() {
      if (typeof document === 'undefined') return null
      var vw = window.innerWidth || 1536
      var vh = window.innerHeight || 816
      var seats = document.querySelectorAll('[data-composer-seat],[class*="_composerSeat"]')
      var best = null
      for (var i = 0; i < seats.length; i++) {
        var rect = rectOf(seats[i])
        if (!rectVisible(rect, vw, vh) || rect.width < 220 || rect.height < 40) continue
        if (!best || rect.bottom > best.bottom) best = rect
      }
      if (best) return best
      var editables = document.querySelectorAll('textarea,[contenteditable="true"],[role="textbox"]')
      for (var j = 0; j < editables.length; j++) {
        var node = editables[j]
        var r = rectOf(node)
        if (!rectVisible(r, vw, vh) || r.width < 180 || r.bottom < vh * 0.55) continue
        var p = node
        for (var depth = 0; depth < 6 && p && p !== document.body; depth++) {
          var pr = rectOf(p)
          var cs = window.getComputedStyle(p)
          if ((cs.position === 'sticky' || cs.position === 'fixed') && pr.width > vw * 0.4 && pr.height < vh * 0.55) return pr
          p = p.parentElement
        }
        return { left: r.left - 10, top: r.top - 8, width: r.width + 20, height: r.height + 16, right: r.right + 10, bottom: r.bottom + 8 }
      }
      return null
    }

    /**
     * Horizontal alignment target for the fallback strip: the task box above
     * the prompt when one is visible, otherwise the prompt card itself.
     */
    function findAlignmentRect(composerRect) {
      if (typeof document === 'undefined') return composerRect || null
      var vw = window.innerWidth || 1536
      var vh = window.innerHeight || 816
      var bestTodo = null
      var todos = document.querySelectorAll('[data-testid="todo-panel"]')
      for (var i = 0; i < todos.length; i++) {
        var tr = rectOf(todos[i])
        if (!rectVisible(tr, vw, vh) || tr.width < 220 || tr.height < 18 || tr.bottom < vh * 0.45) continue
        if (!bestTodo || tr.bottom > bestTodo.bottom) bestTodo = tr
      }
      if (bestTodo) return bestTodo

      var bestCard = null
      var cards = document.querySelectorAll('[data-composer-card]')
      for (var j = 0; j < cards.length; j++) {
        var cr = rectOf(cards[j])
        if (!rectVisible(cr, vw, vh) || cr.width < 220 || cr.height < 30 || cr.bottom < vh * 0.45) continue
        if (!bestCard || cr.bottom > bestCard.bottom) bestCard = cr
      }
      if (bestCard) return bestCard
      return composerRect || null
    }

    function intersects(a, b, gap) {
      if (!a || !b) return false
      var g = gap || 0
      return a.left < b.left + b.width + g && a.left + a.width + g > b.left && a.top < b.top + b.height + g && a.top + a.height + g > b.top
    }

    function autoInlineWidth(settings, contentText, availableWidth) {
      var surface = surfaceValues(settings, 'inline')
      var textLength = Array.from(String(contentText || '')).length
      var upper = Number.isFinite(availableWidth) ? Math.max(180, Math.round(availableWidth)) : INLINE_MAX_WIDTH
      var lower = Math.min(INLINE_MIN_WIDTH, upper)
      return clamp(
        Math.round(INLINE_TEXT_OVERHEAD + textLength * surface.fontSize * INLINE_TEXT_FACTOR),
        lower,
        upper
      )
    }

    /**
     * Pure default-layout calculation (also used by tests).
     * Automatic modes: "dock" below the context aside whenever it exists, or
     * "inline" in normal flow above the composer while it is hidden. "strip"
     * and an explicit manual "dock" are user-positioned overlays.
     */
    function computeLayout(input) {
      var settings = input.settings || defaultAppearance()
      var vw = input.vw || 1536
      var vh = input.vh || 816
      var mode = input.mode === 'strip' ? 'strip' : 'dock'
      var actual = input.actualHeight || 0
      var dockH = mode === 'dock' && actual > 0 ? actual : (input.dockHeightEstimate || 80)
      var stripH = (mode === 'strip' || mode === 'inline') && actual > 0 ? actual : (input.stripHeightEstimate || 38)
      var composer = input.composerRect || null
      var alignRect = input.alignRect || input.composerCardRect || composer
      var context = input.contextRect || null
      var composerTop = composer ? composer.top : alignRect ? alignRect.top : vh - 130
      var manual = Number.isFinite(settings.left) && Number.isFinite(settings.top)

      if (manual) {
        var manualMode = settings.manualMode === 'strip' ? 'strip' : 'dock'
        var manualSurface = surfaceValues(settings, surfaceKeyFor(manualMode))
        var mw = manualSurface.width || (manualMode === 'strip' ? autoInlineWidth(settings, input.contentText) : 300)
        mw = Math.min(mw, Math.max(200, vw - 2 * MARGIN))
        var mh = manualMode === 'strip' ? stripH : dockH
        var ml = clamp(settings.left, MARGIN, Math.max(MARGIN, vw - mw - MARGIN))
        var mt = clamp(settings.top, MARGIN, Math.max(MARGIN, vh - mh - MARGIN))
        return { mode: manualMode, left: ml, top: mt, width: mw, height: mh }
      }

      if (context) {
        var dockSurface = surfaceValues(settings, 'dock')
        var cw = dockSurface.width || clamp(context.width, MIN_WIDTH, 420)
        cw = Math.min(cw, Math.max(200, vw - 2 * MARGIN))
        var contextRight = Number.isFinite(context.right) ? context.right : context.left + context.width
        var cl = clamp(contextRight - cw, MARGIN, Math.max(MARGIN, vw - cw - MARGIN))
        var ct = context.bottom + GAP
        // Context presence, not free space or turn state, decides docking.
        // This keeps the card attached when the context widget appears at end
        // of a turn as well as during long-running tasks.
        return { mode: 'dock', left: cl, top: ct, width: cw, height: dockH }
      }

      var alignRight = alignRect
        ? (Number.isFinite(alignRect.right) ? alignRect.right : alignRect.left + alignRect.width)
        : vw
      var inlineSurface = surfaceValues(settings, 'inline')
      var availableWidth = Math.max(180, Math.round((alignRect && Number.isFinite(alignRect.width) ? alignRect.width : vw) - 24))
      var autoWidth = autoInlineWidth(settings, input.contentText, availableWidth)
      var sw = inlineSurface.width || autoWidth
      sw = Math.min(sw, availableWidth, Math.max(180, vw - 2 * MARGIN))
      sw = Math.max(Math.min(180, availableWidth), sw)
      var sh = stripH
      // The normal-flow strip is right-aligned with the todo box above the
      // prompt, or with the prompt card itself when there is no todo box.
      var sl = alignRight - sw
      var st = composerTop - GAP - sh
      sl = clamp(sl, MARGIN, Math.max(MARGIN, vw - sw - MARGIN))
      st = clamp(st, MARGIN, Math.max(MARGIN, vh - sh - MARGIN))
      return { mode: 'inline', left: sl, top: st, width: sw, height: sh }
    }

    /** Leftward visual shift for an inline flex child whose host shrink-wraps at the window edge. */
    function computeInlineShift(naturalRight, targetRight, minRight) {
      var floor = Number.isFinite(minRight) ? minRight : MARGIN
      var wanted = Math.max(floor, Number.isFinite(targetRight) ? targetRight : floor)
      return clamp(Math.round(naturalRight - wanted), 0, Math.max(0, Math.ceil(naturalRight - floor)))
    }

    /** True only when the dragged card's top-left corner nears the dock slot. */
    function isNearSnapTarget(x, y, target, padding) {
      if (!target || target.mode !== 'dock') return false
      var pad = Number.isFinite(padding) ? padding : SNAP_TOLERANCE
      return Math.abs(x - target.left) <= pad && Math.abs(y - target.top) <= pad
    }

    function computeTipPosition(input) {
      var p = input.panel
      var tw = input.tipWidth || 280
      var th = input.tipHeight || 84
      var vw = input.vw || 1536
      var vh = input.vh || 816
      var composer = input.composerRect || null
      var aside = input.asideRect || null
      var maxBottom = Math.min(vh - GAP, composer ? composer.top - GAP : vh - GAP)
      var sideTop = clamp(p.top, GAP, Math.max(GAP, maxBottom - th))
      var panelRect = { left: p.left, top: p.top, width: p.width, height: p.height || 80 }
      var above = { left: clamp(p.left + p.width - tw, GAP, Math.max(GAP, vw - tw - GAP)), top: p.top - th - GAP }
      var left = { left: p.left - tw - GAP, top: sideTop }
      var below = { left: above.left, top: p.top + (p.height || 80) + GAP }
      var right = { left: p.left + p.width + GAP, top: sideTop }
      // A wide strip has room directly above it, which keeps the tip away from
      // the left sidebar. A docked card reads best with the tip to its left.
      var preferSide = input.mode === 'inline' || p.width <= 520
      var candidates = preferSide ? [left, above, below, right] : [above, left, below, right]
      for (var i = 0; i < candidates.length; i++) {
        var c = candidates[i]
        var rect = { left: c.left, top: c.top, width: tw, height: th }
        if (rect.left < GAP || rect.top < GAP || rect.left + tw > vw - GAP || rect.top + th > maxBottom) continue
        if (intersects(rect, panelRect, GAP)) continue
        if (composer && intersects(rect, composer, 0)) continue
        if (aside && intersects(rect, aside, 4)) continue
        return { left: Math.round(rect.left), top: Math.round(rect.top), ready: true }
      }
      var fallbackLeft = clamp(p.left - tw - GAP, GAP, Math.max(GAP, vw - tw - GAP))
      var fallbackTop = clamp(p.top - th - GAP, GAP, Math.max(GAP, maxBottom - th))
      return { left: Math.round(fallbackLeft), top: Math.round(fallbackTop), ready: true }
    }

    // ---------------------------------------------------------------------
    // Presentation components
    // ---------------------------------------------------------------------

    function SparkleIcon(props) {
      var size = props && props.size ? props.size : 14
      return React.createElement(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        React.createElement('path', {
          d: 'M7 1.2l1.35 4.05L12.4 6.6 8.35 7.95 7 12 5.65 7.95 1.6 6.6l4.05-1.35L7 1.2z',
          fill: 'currentColor',
        }),
        React.createElement('path', {
          d: 'M12.4 10.1l.62 1.58 1.58.62-1.58.62-.62 1.58-.62-1.58-1.58-.62 1.58-.62.62-1.58z',
          fill: 'currentColor',
          opacity: '0.72',
        }),
      )
    }

    function StyleSwitch(props) {
      return React.createElement(
        'div',
        { className: 'tn-seg', role: 'group', 'aria-label': '旁白风格' },
        STYLE_OPTIONS.map(function (option) {
          var on = props.value === option.id
          return React.createElement(
            'button',
            {
              key: option.id,
              type: 'button',
              className: on ? 'is-on' : '',
              'aria-pressed': on ? 'true' : 'false',
              title: option.hint,
              onClick: function () { props.onChange(option.id) },
            },
            option.label,
          )
        }),
      )
    }

    function formatProgressUnits(value) {
      var number = Number(value)
      if (!Number.isFinite(number)) return '0'
      return String(Math.round(number * 100) / 100)
    }

    function ProgressView(props) {
      var progress = props.progress || { available: false, done: 0, total: 0, percent: null }
      var step = props.step
      var hasStep = Number.isFinite(step) && step >= 0
      var finished = progress.finished === true
      var stopped = progress.stopped === true
      var finishing = !finished && !stopped && (progress.finishing === true
        || (progress.available === true && progress.activeIndex < 0 && progress.done >= progress.total && progress.total > 0))
      var strip = props.mode === 'strip' || props.mode === 'inline'
      var estimating = !finished && !finishing && !stopped && progress.available === true && progress.estimated === true
      var modelEstimated = estimating && progress.modelEstimated === true
      var label = finished
        ? '任务完成'
        : stopped
          ? '已中止'
          : finishing
            ? '任务清单'
            : hasStep
              ? '第 ' + (Math.floor(step) + 1) + ' 步 · ' + (modelEstimated ? '模型估算' : '任务进度')
              : modelEstimated ? '模型估算' : '任务进度'
      var value
      if (finished) {
        value = strip ? '100% · 任务完成' : '100%'
      } else if (finishing) {
        value = progress.done + '/' + progress.total + ' · 收尾中'
      } else if (stopped) {
        value = progress.available ? (strip ? progress.percent + '% · 已中止' : progress.percent + '%') : '已中止'
      } else {
        value = progress.available ? progress.percent + '% · ' + formatProgressUnits(progress.done) + '/' + progress.total : '进度未知'
      }
      var activeTask = typeof progress.activeTask === 'string' ? progress.activeTask.slice(0, 52) : ''
      var activeNames = Array.isArray(progress.active)
        ? progress.active.map(function (item) {
            return '「' + String(item.task || '').slice(0, 36) + '」' + Math.round(Number(item.fraction) * 100) + '%'
          }).join('、')
        : ''
      var title = finished
        ? '本次任务已结束，进度按 100% 显示'
        : finishing
          ? '任务清单已完成（' + progress.done + '/' + progress.total + '），但本轮回复仍在继续；结束后才会显示 100% 任务完成'
        : stopped
          ? progress.available
            ? '本次任务已中止，任务清单完成度为 ' + progress.percent + '%（' + progress.done + ' / ' + progress.total + '）'
            : '本次任务已中止'
          : progress.available
            ? modelEstimated
              ? '模型按实际进展估算：' + activeNames + '。折算总进度 ' + progress.percent + '%，' + formatProgressUnits(progress.done) + '/' + progress.total + '。'
              : progress.activeCount > 0
                ? '有 ' + progress.activeCount + ' 项任务进行中，尚未取得本轮模型估值；暂只计入已完成项（' + progress.done + ' / ' + progress.total + '）。'
                : '任务清单完成度：' + formatProgressUnits(progress.done) + ' / ' + progress.total + ' 项已完成（' + progress.percent + '%）'
            : '当前会话没有可用的任务清单，无法计算百分比'
      var tone = progress.tone || (finished ? 'complete' : 'zero')
      var unknown = !progress.available && !finished
      return React.createElement(
        'div',
        {
          className: 'tn-progress is-tone-' + tone + (unknown ? ' is-unknown' : ''),
          role: 'status',
          title: title,
          'aria-label': title,
          'data-progress': finished ? '100' : progress.available ? String(progress.percent) : 'unknown',
          'data-tone': tone,
          'data-finished': finished ? 'true' : 'false',
          'data-finishing': finishing ? 'true' : 'false',
          'data-estimated': estimating ? 'true' : 'false',
          'data-model-estimated': modelEstimated ? 'true' : 'false',
        },
        React.createElement('span', { className: 'tn-progress-label' }, label),
        React.createElement(
          'span',
          { className: 'tn-progress-track', 'aria-hidden': 'true' },
          progress.available || finished
            ? React.createElement('span', { className: 'tn-progress-fill', style: { width: progress.percent + '%' } })
            : null,
        ),
        React.createElement('span', { className: 'tn-progress-value' }, value),
      )
    }

    /**
     * One fixed narrator card/strip. It intentionally receives only the current
     * entry, never a history list. Style switching lives in the right-click menu.
     */
    function NarratorPanel(props) {
      var current = props.current
      var style = props.style
      var settings = props.settings || defaultAppearance()
      var active = Boolean(props.active && current)
      var runStatus = props.runStatus || (active ? 'running' : current ? 'completed' : 'idle')
      var meta = current ? phaseOf(current.phase) : PHASES.idle
      var statusText = active
        ? '进行中 · ' + meta.label
        : current && runStatus === 'completed'
          ? '已完成 · 任务完成'
          : current && runStatus === 'stopped'
            ? '已中止 · 等待下一步'
            : current && runStatus === 'running'
              ? '进行中 · ' + meta.label
              : current ? '已完成 · ' + meta.label : '待命'
      var shownText = current ? (style === 'compact' ? current.compact : current.text) : ''
      var position = props.position
      var mode = props.mode === 'strip' ? 'strip' : props.mode === 'inline' ? 'inline' : 'dock'
      var surface = surfaceValues(settings, surfaceKeyFor(mode))
      var drag = props.dragPos
      var left = drag ? drag.left : position.left
      var top = drag ? drag.top : position.top
      var inlineStyle = { width: position.width + 'px' }
      if (position.inlineShift) inlineStyle.transform = 'translateX(-' + position.inlineShift + 'px)'
      var headTitle = settings.locked
        ? '位置已锁定，可在右键设置中解锁'
        : '按住拖动可移动位置；右键打开设置'
      var styleVars = {
        '--tn-phase': meta.color,
        '--tn-bg': (Number.isFinite(settings.opacity) ? settings.opacity : DEFAULT_OPACITY) + '%',
        '--tn-font-size': surface.fontSize + 'px',
        visibility: position.ready ? 'visible' : 'hidden',
      }
      var section = React.createElement(
        'section',
        {
          className: 'tn-panel is-' + mode + (mode === 'inline' ? ' is-strip' : '') + (active ? ' is-active' : '') + (settings.locked ? ' is-locked' : '') + (drag ? ' is-dragging' : ''),
          ref: props.panelRef,
          role: 'region',
          'aria-label': '思考旁白',
          'data-dsh-thought-narrator': 'panel',
          'data-surface': surface.key,
          'data-phase': active ? current.phase : 'idle',
          'data-mode': mode,
          onContextMenu: props.onContextMenu,
          style: Object.assign(
            styleVars,
            mode === 'inline' && !drag
              ? inlineStyle
              : { left: left + 'px', top: top + 'px', width: position.width + 'px' },
          ),
        },
          React.createElement(
            'div',
            { className: 'tn-head', onPointerDown: props.onDragStart, title: headTitle },
            React.createElement('div', { className: 'tn-head-icon' }, React.createElement(SparkleIcon, { size: 13 })),
            React.createElement('div', { className: 'tn-head-title' }, '思考旁白'),
            React.createElement(
              'div',
              { className: 'tn-status' },
              React.createElement('span', { className: 'tn-status-dot', 'aria-hidden': 'true' }),
              React.createElement('span', null, statusText),
            ),
          ),
          React.createElement(
            'div',
            { className: 'tn-body', 'aria-live': 'polite', 'aria-atomic': 'true' },
            current
              ? React.createElement('p', { className: 'tn-current-text', 'data-style': style, title: shownText }, shownText)
              : React.createElement('div', { className: 'tn-empty' }, '等待模型开始思考。开始后，这里只显示当前这一步在做什么。'),
          ),
          React.createElement(ProgressView, { progress: props.progress, step: current ? current.step : null, mode: mode }),
      )
      // Inline mode participates in the composer's normal flex flow, so it can
      // never cover the thinking strip or the completed-message time row.
      return mode === 'inline' && !drag ? section : ReactDOM.createPortal(section, document.body)
    }

    function FirstRunTip(props) {
      var pos = props.position || { left: 0, top: 0, ready: false }
      return ReactDOM.createPortal(
        React.createElement(
          'aside',
          {
            className: 'tn-tip',
            ref: props.tipRef,
            role: 'note',
            'aria-label': '思考旁白首次使用提示',
            'data-dsh-thought-narrator': 'tip',
            style: { left: pos.left + 'px', top: pos.top + 'px', visibility: pos.ready ? 'visible' : 'hidden' },
          },
          React.createElement('button', {
            type: 'button',
            className: 'tn-tip-close',
            'aria-label': '关闭提示',
            title: '关闭提示',
            onClick: props.onClose,
          }, '×'),
          React.createElement('strong', { className: 'tn-tip-title' }, '右键可以设置旁白'),
          React.createElement('p', { className: 'tn-tip-text' }, '在面板上右键调整位置、大小、透明度与语句风格，也可以暂时隐藏。'),
          React.createElement(
            'div',
            { className: 'tn-tip-actions' },
            React.createElement(
              'label',
              { className: 'tn-tip-check' },
              React.createElement('input', {
                type: 'checkbox',
                checked: props.checked === true,
                onChange: function (event) { props.onCheckChange(Boolean(event.target.checked)) },
              }),
              '不再提示',
            ),
            React.createElement('button', { type: 'button', className: 'tn-tip-ok', onClick: props.onClose }, '知道了'),
          ),
        ),
        document.body,
      )
    }

    function formatNumber(value) {
      return Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10)
    }

    function NarratorMenu(props) {
      var appearance = props.appearance
      var surface = surfaceValues(appearance, props.surface === 'inline' ? 'inline' : 'dock')
      var surfaceLabel = surface.key === 'dock' ? '上下文显示时' : '上下文隐藏时'
      var currentWidth = clamp(Math.round(props.currentWidth || 300), MIN_WIDTH, MAX_WIDTH)
      var widthValue = surface.width !== null && surface.width !== undefined ? surface.width : currentWidth
      var widthLabel = surface.width !== null && surface.width !== undefined ? surface.width + ' px' : '自动 · ' + currentWidth + ' px'
      var sizeLocked = surface.sizeLocked === true
      function change(patch) {
        props.onChange(patch)
      }
      function changeSurface(field, value) {
        var patch = {}
        patch[field] = {}
        patch[field][surface.key] = value
        change(patch)
      }
      return React.createElement(
        'div',
        {
          className: 'tn-menu',
          ref: props.menuRef,
          role: 'dialog',
          'aria-label': '思考旁白设置',
          'data-dsh-thought-narrator': 'menu',
          style: { left: props.left + 'px', top: props.top + 'px' },
          onContextMenu: function (event) { event.preventDefault(); event.stopPropagation() },
          onPointerDown: function (event) { event.stopPropagation() },
        },
        React.createElement(
          'div',
          { className: 'tn-menu-head' },
          React.createElement('strong', { className: 'tn-menu-title' }, '思考旁白设置'),
          React.createElement('button', {
            type: 'button',
            className: 'tn-menu-close',
            'aria-label': '关闭设置',
            title: '关闭设置',
            onClick: props.onClose,
          }, '×'),
        ),
        React.createElement(
          'div',
          { className: 'tn-field' },
          React.createElement('div', { className: 'tn-field-head' }, React.createElement('span', null, '语句风格')),
          React.createElement(StyleSwitch, { value: props.style, onChange: props.onStyleChange }),
        ),
        React.createElement(
          'div',
          { className: 'tn-field' },
          React.createElement(
            'div',
            { className: 'tn-field-head' },
            React.createElement('span', null, '面板宽度 · ' + surfaceLabel),
            React.createElement('span', { className: 'tn-field-value' }, widthLabel),
          ),
          React.createElement('input', {
            type: 'range',
            min: MIN_WIDTH,
            max: MAX_WIDTH,
            step: 10,
            value: widthValue,
            'aria-label': '面板宽度',
            disabled: sizeLocked,
            onChange: function (event) { changeSurface('widths', Number(event.target.value)) },
          }),
        ),
        React.createElement(
          'div',
          { className: 'tn-field' },
          React.createElement(
            'div',
            { className: 'tn-field-head' },
            React.createElement('span', null, '字号 · ' + surfaceLabel),
            React.createElement('span', { className: 'tn-field-value' }, formatNumber(surface.fontSize) + ' px'),
          ),
          React.createElement('input', {
            type: 'range',
            min: 11,
            max: 16,
            step: 0.5,
            value: surface.fontSize,
            'aria-label': '字号',
            disabled: sizeLocked,
            onChange: function (event) { changeSurface('fontSizes', Number(event.target.value)) },
          }),
        ),
        React.createElement(
          'div',
          { className: 'tn-field' },
          React.createElement(
            'div',
            { className: 'tn-field-head' },
            React.createElement('span', null, '背景不透明度'),
            React.createElement('span', { className: 'tn-field-value' }, appearance.opacity + '%'),
          ),
          React.createElement('input', {
            type: 'range',
            min: 45,
            max: 100,
            step: 5,
            value: appearance.opacity,
            'aria-label': '背景不透明度',
            onChange: function (event) { change({ opacity: Number(event.target.value) }) },
          }),
        ),
        React.createElement(
          'label',
          { className: 'tn-evidence-check', title: '锁定后按住标题栏也不会移动面板，仍可通过右键设置解除。' },
          React.createElement('input', {
            type: 'checkbox',
            checked: appearance.locked === true,
            onChange: function (event) { change({ locked: Boolean(event.target.checked) }) },
          }),
          '锁定位置，防止误拖',
        ),
        React.createElement(
          'label',
          { className: 'tn-evidence-check', title: '只锁定当前布局（' + surfaceLabel + '）的宽度和字号；不透明度仍可调整，另一种布局的大小组独立保存。' },
          React.createElement('input', {
            type: 'checkbox',
            checked: sizeLocked,
            onChange: function (event) { changeSurface('sizeLocks', Boolean(event.target.checked)) },
          }),
          '锁定大小，防止误改',
        ),
        React.createElement(
          'label',
          { className: 'tn-evidence-check', title: '开启后由辅助模型同时生成旁白和所有并行子任务的完成比例，每次只发一个请求；关闭后不再估算进度。' },
          React.createElement('input', {
            type: 'checkbox',
            checked: props.progressEnabled !== false,
            'data-progress-toggle': 'menu',
            onChange: function (event) { props.onProgressChange(Boolean(event.target.checked)) },
          }),
          '用模型估算实际任务进度（额外调用）',
        ),
        React.createElement(
          'div',
          { className: 'tn-menu-actions' },
          React.createElement('button', {
            type: 'button',
            className: 'tn-menu-btn',
            onClick: props.onResetPosition,
          }, '恢复默认位置'),
          React.createElement('button', {
            type: 'button',
            className: 'tn-menu-btn',
            disabled: sizeLocked,
            onClick: props.onResetSize,
          }, '恢复当前默认大小'),
          React.createElement('button', {
            type: 'button',
            className: 'tn-menu-btn is-danger',
            onClick: props.onHide,
          }, '暂时隐藏'),
          React.createElement('button', {
            type: 'button',
            className: 'tn-menu-btn is-accent',
            onClick: props.onResetAll,
          }, '全部重置'),
        ),
        React.createElement('p', { className: 'tn-menu-hint' }, '左键按住标题栏拖动以移动；宽度、字号与大小锁只作用于当前布局（' + surfaceLabel + '），修改会立即保存。点击空白处或按 Esc 关闭菜单。“暂时隐藏”后可到 DSH 设置 → 思考旁白重新显示。'),
      )
    }

    function NarratorControl(props) {
      var projection = props.useProjection(PROJECTION_KEY)
      var todos = props.useProjection('todos')
      var view = normalizeView(projection)
      var progressSetting = useProgressEstimate()
      var progressEstimateEnabled = progressSetting[0]
      var setProgressEstimateEnabled = progressSetting[1]
      var progress = computeProgress(todos, view.runStatus, progressEstimateEnabled ? view.progress : null)
      var entries = view.entries
      var active = null
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].id === view.activeId && entries[i].state === 'active') {
          active = entries[i]
          break
        }
      }
      var current = active || (entries.length ? entries[entries.length - 1] : null)
      var styleState = useNarrationStyle()
      var style = styleState[0]
      var setStyle = styleState[1]
      var appearanceState = useAppearance()
      var settings = appearanceState[0]
      var setSettings = appearanceState[1]

      var modeState = React.useState('dock')
      var mode = modeState[0]
      var setMode = modeState[1]
      var layoutState = React.useState({ left: 12, top: 12, width: 300, height: 84, mode: 'dock', ready: false })
      var layout = layoutState[0]
      var setLayout = layoutState[1]
      var dragState = React.useState(null)
      var dragPos = dragState[0]
      var setDragPos = dragState[1]
      var menuState = React.useState(null)
      var menu = menuState[0]
      var setMenu = menuState[1]
      var tipState = React.useState(null)
      var tipPosition = tipState[0]
      var setTipPosition = tipState[1]
      var dismissedState = React.useState(readTipDismissed)
      var tipDismissed = dismissedState[0]
      var setTipDismissed = dismissedState[1]
      var hiddenState = React.useState(false)
      var tipSessionHidden = hiddenState[0]
      var setTipSessionHidden = hiddenState[1]

      var anchorRef = React.useRef(null)
      var panelRef = React.useRef(null)
      var menuRef = React.useRef(null)
      var tipRef = React.useRef(null)
      var dragCleanupRef = React.useRef(null)
      var dockHeightRef = React.useRef(80)
      var stripHeightRef = React.useRef(38)
      var settingsRef = React.useRef(settings)
      settingsRef.current = settings
      var modeRef = React.useRef(mode)
      modeRef.current = mode
      var inlineShiftRef = React.useRef(0)
      var contentTextRef = React.useRef('')

      var currentId = current ? current.id : ''
      var currentText = current ? (style === 'compact' ? current.compact : current.text) : ''
      contentTextRef.current = currentText
      var activeKey = active ? active.id + ':' + active.state : ''
      var progressKey = view.runStatus + ':' + progress.tone + ':' + progress.finished + ':' + progress.stopped + ':' + (progress.available ? progress.done + '/' + progress.total + '@' + progress.percent : 'unknown')
      var showTip = !settings.hidden && !tipDismissed && !tipSessionHidden && layout.ready

      var place = React.useCallback(function () {
        var panel = panelRef.current
        var currentSettings = settingsRef.current
        var currentMode = modeRef.current
        if (!panel || typeof window === 'undefined' || currentSettings.hidden) return
        var actual = panel.offsetHeight || 0
        if (currentMode === 'dock' && actual > 0) dockHeightRef.current = actual
        if ((currentMode === 'strip' || currentMode === 'inline') && actual > 0) stripHeightRef.current = actual
        var vw = window.innerWidth || 1536
        var vh = window.innerHeight || 816
        var contextRect = findContextPanel()
        var asideHit = findSessionAside()
        var asideRect = asideHit ? asideHit.rect : null
        var composerRect = findComposerRect()
        var alignRect = findAlignmentRect(composerRect)
        var next = computeLayout({
          settings: currentSettings,
          mode: currentMode,
          actualHeight: actual,
          dockHeightEstimate: dockHeightRef.current,
          stripHeightEstimate: stripHeightRef.current,
          contextRect: contextRect,
          asideRect: asideRect,
          composerRect: composerRect,
          alignRect: alignRect,
          contentText: contentTextRef.current,
          vw: vw,
          vh: vh,
        })
        var inlineApplied = currentMode === 'inline' && panel.getAttribute('data-mode') === 'inline'
        var appliedShift = inlineApplied ? inlineShiftRef.current : 0
        if (next.mode === 'inline' && inlineApplied) {
          var measured = rectOf(panel)
          var targetRight = alignRect
            ? (Number.isFinite(alignRect.right) ? alignRect.right : alignRect.left + alignRect.width)
            : composerRect
              ? (Number.isFinite(composerRect.right) ? composerRect.right : composerRect.left + composerRect.width)
              : vw - MARGIN
          targetRight = clamp(targetRight, MARGIN, Math.max(MARGIN, vw - MARGIN))
          // The dock slot may shrink-wrap its child at the window edge. Measure
          // its untransformed right edge, then translate the card to the todo
          // box / composer right edge without feeding the transform back in.
          var naturalRight = measured.right + appliedShift
          var naturalLeft = measured.left + appliedShift
          var inlineShift = computeInlineShift(naturalRight, targetRight, MARGIN)
          inlineShiftRef.current = inlineShift
          next = {
            mode: 'inline',
            left: Math.round(naturalLeft - inlineShift),
            top: Math.round(measured.top),
            width: next.width,
            height: Math.round(measured.height),
            inlineShift: inlineShift,
            ready: true,
          }
        } else if (next.mode !== 'inline') {
          inlineShiftRef.current = 0
        }
        if (next.mode !== currentMode) {
          modeRef.current = next.mode
          setMode(next.mode)
        }
        setLayout(function (previous) {
          var nextShift = next.inlineShift || 0
          if (previous.left === next.left && previous.top === next.top && previous.width === next.width && previous.height === next.height && previous.mode === next.mode && (previous.inlineShift || 0) === nextShift && previous.ready) return previous
          return { left: next.left, top: next.top, width: next.width, height: next.height, inlineShift: nextShift, mode: next.mode, ready: true }
        })
      }, [])

      var placeRef = React.useRef(place)
      placeRef.current = place

      React.useLayoutEffect(function () {
        placeRef.current()
      }, [settings, style, showTip, currentText, layout.mode])

      React.useLayoutEffect(function () {
        var observed = new Set()
        var settle = null
        var resizeObserver = null
        var geometrySelector = 'aside[id^="dsh-session-panel-"],[data-composer-seat],[class*="_composerSeat"],[data-composer-card],[data-testid="todo-panel"]'
        function observeTargets() {
          if (!resizeObserver || typeof document === 'undefined') return
          var nodes = document.querySelectorAll(geometrySelector)
          for (var i = 0; i < nodes.length; i++) {
            if (observed.has(nodes[i])) continue
            try {
              resizeObserver.observe(nodes[i])
              observed.add(nodes[i])
            } catch (error) {}
          }
          observed.forEach(function (node) {
            if (node && node.isConnected) return
            try { resizeObserver.unobserve(node) } catch (error) {}
            observed.delete(node)
          })
        }
        var schedule = function () {
          // A single trailing pass: never measure or render on every resize
          // frame while the user drags a splitter or a sidebar transition runs.
          if (settle !== null) window.clearTimeout(settle)
          settle = window.setTimeout(function () {
            settle = null
            observeTargets()
            placeRef.current()
          }, 90)
        }
        var onTransition = function (event) {
          var target = event && event.target
          if (target && target.matches && target.matches('aside[id^="dsh-session-panel-"], [data-composer-seat], [class*="_composerSeat"], [data-composer-card]')) schedule()
        }
        // DSH can reveal the context aside without changing the window size.
        // React commits the sidebar before the pointer/keyup event finishes
        // bubbling, so one deferred pass discovers newly mounted geometry
        // targets without observing every DOM mutation in the whole app.
        var onInteractionEnd = function (event) {
          if (event && event.type === 'keyup' && event.isTrusted === false) return
          schedule()
        }
        window.addEventListener('resize', schedule, { passive: true })
        document.addEventListener('transitionend', onTransition, true)
        document.addEventListener('pointerup', onInteractionEnd, true)
        document.addEventListener('keyup', onInteractionEnd, true)
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(schedule)
          observeTargets()
        }
        return function () {
          window.removeEventListener('resize', schedule)
          document.removeEventListener('transitionend', onTransition, true)
          document.removeEventListener('pointerup', onInteractionEnd, true)
          document.removeEventListener('keyup', onInteractionEnd, true)
          if (resizeObserver) resizeObserver.disconnect()
          if (settle !== null) window.clearTimeout(settle)
        }
      }, [])

      function handleContextMenu(event) {
        event.preventDefault()
        event.stopPropagation()
        if (typeof window === 'undefined') return
        var vw = window.innerWidth || 1536
        var vh = window.innerHeight || 816
        setMenu({
          anchorX: event.clientX,
          anchorY: event.clientY,
          left: clamp(event.clientX, 8, Math.max(8, vw - 312)),
          top: clamp(event.clientY, 8, Math.max(8, vh - 360)),
        })
      }

      function handleDragStart(event) {
        if (event.button !== 0 || dragPos) return
        if (event.target && typeof event.target.closest === 'function' && event.target.closest('button,input,a')) return
        event.preventDefault()
        try {
          var selection = window.getSelection && window.getSelection()
          if (selection && selection.removeAllRanges) selection.removeAllRanges()
        } catch (error) {}
        setMenu(null)
        // Keep the locked card non-selectable too: without preventDefault a
        // drag starting on the overlay would select chat text underneath it.
        if (settings.locked) return
        var startX = event.clientX
        var startY = event.clientY
        var startRect = panelRef.current
          ? rectOf(panelRef.current)
          : { left: layout.left, top: layout.top, width: layout.width, height: layout.height }
        var startLeft = startRect.left
        var startTop = startRect.top
        var panelWidth = startRect.width || layout.width
        var panelHeight = startRect.height || layout.height
        var droppedMode = layout.mode === 'inline' ? 'strip' : layout.mode
        var dragSurface = surfaceKeyFor(layout.mode)
        var dragSize = surfaceValues(settings, dragSurface)
        // Freeze an automatic width at the moment the user takes manual
        // control. Freezing goes only to the surface being dragged, never to
        // the other layout.
        var frozenWidths = null
        if (dragSize.width === null) {
          frozenWidths = {}
          frozenWidths[dragSurface] = Math.round(panelWidth)
        }
        var vw = window.innerWidth || 1536
        var vh = window.innerHeight || 816
        var contextRect = findContextPanel()
        var asideHit = findSessionAside()
        var composerRect = findComposerRect()
        var autoSettings = Object.assign({}, settings, { left: null, top: null, manualMode: null })
        var snapTarget = contextRect
          ? computeLayout({
              settings: autoSettings,
              mode: 'dock',
              actualHeight: 0,
              dockHeightEstimate: dockHeightRef.current,
              stripHeightEstimate: stripHeightRef.current,
              contextRect: contextRect,
              asideRect: asideHit ? asideHit.rect : null,
              composerRect: composerRect,
              alignRect: findAlignmentRect(composerRect),
              vw: vw,
              vh: vh,
            })
          : null
        if (snapTarget && snapTarget.mode !== 'dock') snapTarget = null
        var moved = false
        var snapped = false
        var lastPos = null
        function onMove(ev) {
          var dx = ev.clientX - startX
          var dy = ev.clientY - startY
          if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return
          moved = true
          var candidateLeft = Math.round(clamp(startLeft + dx, MARGIN, Math.max(MARGIN, vw - panelWidth - MARGIN)))
          var candidateTop = Math.round(clamp(startTop + dy, MARGIN, Math.max(MARGIN, vh - panelHeight - MARGIN)))
          if (isNearSnapTarget(candidateLeft, candidateTop, snapTarget, SNAP_TOLERANCE)) {
            snapped = true
            lastPos = { left: snapTarget.left, top: snapTarget.top }
            setDragPos(lastPos)
            return
          }
          snapped = false
          lastPos = { left: candidateLeft, top: candidateTop }
          setDragPos(lastPos)
        }
        function cleanup() {
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
          window.removeEventListener('pointercancel', onUp)
          dragCleanupRef.current = null
        }
        function onUp() {
          cleanup()
          setDragPos(null)
          if (moved && lastPos) {
            if (snapped) {
              // Rejoin the automatic dock slot under the context panel.
              setSettings({ left: null, top: null, manualMode: null })
            } else {
              var dragPatch = {
                left: lastPos.left,
                top: lastPos.top,
                manualMode: droppedMode,
              }
              if (frozenWidths) dragPatch.widths = frozenWidths
              setSettings(dragPatch)
            }
          }
        }
        dragCleanupRef.current = cleanup
        window.addEventListener('pointermove', onMove, { passive: true })
        window.addEventListener('pointerup', onUp)
        window.addEventListener('pointercancel', onUp)
      }

      React.useEffect(function () {
        return function () {
          if (dragCleanupRef.current) dragCleanupRef.current()
        }
      }, [])

      React.useEffect(function () {
        if (!menu) return
        function onOutside(ev) {
          var target = ev.target
          if (menuRef.current && menuRef.current.contains(target)) return
          if (panelRef.current && panelRef.current.contains(target)) return
          setMenu(null)
        }
        function onKey(ev) {
          if (ev.key === 'Escape') setMenu(null)
        }
        window.addEventListener('pointerdown', onOutside, true)
        window.addEventListener('keydown', onKey, true)
        return function () {
          window.removeEventListener('pointerdown', onOutside, true)
          window.removeEventListener('keydown', onKey, true)
        }
      }, [Boolean(menu)])

      React.useLayoutEffect(function () {
        if (!menu || !menuRef.current || typeof window === 'undefined') return
        var rect = menuRef.current.getBoundingClientRect()
        var vw = window.innerWidth || 1536
        var vh = window.innerHeight || 816
        var left = clamp(menu.anchorX, 8, Math.max(8, vw - rect.width - 8))
        var top = clamp(menu.anchorY, 8, Math.max(8, vh - rect.height - 8))
        if (Math.abs(left - menu.left) >= 0.5 || Math.abs(top - menu.top) >= 0.5) {
          setMenu(Object.assign({}, menu, { left: left, top: top }))
        }
      }, [menu])

      React.useLayoutEffect(function () {
        if (!showTip || !tipRef.current || !layout.ready || typeof window === 'undefined') {
          if (tipPosition) setTipPosition(null)
          return
        }
        var tipRect = tipRef.current.getBoundingClientRect()
        var tw = tipRect.width || 280
        var th = tipRect.height || 84
        var vw = window.innerWidth || 1536
        var vh = window.innerHeight || 816
        var panelHeight = panelRef.current ? panelRef.current.offsetHeight : layout.height
        var asideHit = findSessionAside()
        var next = computeTipPosition({
          panel: { left: layout.left, top: layout.top, width: layout.width, height: panelHeight },
          mode: layout.mode,
          tipWidth: tw,
          tipHeight: th,
          composerRect: findComposerRect(),
          asideRect: asideHit ? asideHit.rect : null,
          vw: vw,
          vh: vh,
        })
        if (!tipPosition || tipPosition.left !== next.left || tipPosition.top !== next.top || tipPosition.ready !== true) setTipPosition(next)
      }, [showTip, layout.left, layout.top, layout.width, layout.height, layout.mode, tipPosition])

      function handleResetAll() {
        resetAllPreferences()
        setTipDismissed(false)
        setTipSessionHidden(false)
        setDragPos(null)
        setMenu(null)
      }

      function handleTipCheck(checked) {
        writeTipDismissed(checked)
        setTipDismissed(checked)
        if (checked) setTipSessionHidden(false)
      }

      var tipNode = null
      if (showTip) {
        tipNode = React.createElement(FirstRunTip, {
          position: tipPosition || { left: 0, top: 0, ready: false },
          tipRef: tipRef,
          checked: tipDismissed,
          onCheckChange: handleTipCheck,
          onClose: function () { setTipSessionHidden(true) },
        })
      }

      var menuNode = null
      if (menu) {
        var menuSurface = surfaceKeyFor(layout.mode)
        menuNode = ReactDOM.createPortal(
          React.createElement(NarratorMenu, {
            appearance: settings,
            surface: menuSurface,
            style: style,
            currentWidth: layout.width,
            left: menu.left,
            top: menu.top,
            menuRef: menuRef,
            progressEnabled: progressEstimateEnabled,
            onStyleChange: setStyle,
            onProgressChange: setProgressEstimateEnabled,
            onChange: setSettings,
            onClose: function () { setMenu(null) },
            onResetPosition: function () { setSettings({ left: null, top: null, manualMode: null }) },
            onResetSize: function () {
              var resetSize = { widths: {}, fontSizes: {} }
              resetSize.widths[menuSurface] = null
              resetSize.fontSizes[menuSurface] = DEFAULT_FONT_SIZE
              setSettings(resetSize)
            },
            onHide: function () { setMenu(null); setSettings({ hidden: true }) },
            onResetAll: handleResetAll,
          }),
          document.body,
        )
      }

      var displayedMode = dragPos && layout.mode === 'inline' ? 'strip' : layout.mode
      return React.createElement(
        React.Fragment,
        null,
        settings.hidden
          ? null
          : React.createElement(NarratorPanel, {
              current: current,
              active: active,
              runStatus: view.runStatus,
              style: style,
              progress: progress,
              settings: settings,
              position: layout,
              mode: displayedMode,
              dragPos: dragPos,
              onContextMenu: handleContextMenu,
              onDragStart: handleDragStart,
              panelRef: panelRef,
            }),
        tipNode,
        menuNode,
      )
    }

    function SettingsSection() {
      var styleState = useNarrationStyle()
      var style = styleState[0]
      var setStyle = styleState[1]
      var appearanceState = useAppearance()
      var settings = appearanceState[0]
      var setSettings = appearanceState[1]
      var progressSetting = useProgressEstimate()
      var progressEstimateEnabled = progressSetting[0]
      var setProgressEstimateEnabled = progressSetting[1]
      function restoreAppearance() {
        resetAppearance()
      }
      return React.createElement(
        'div',
        { className: 'tn-settings', 'data-dsh-thought-narrator': 'settings' },
        React.createElement('h2', null, '思考旁白'),
        React.createElement('p', { className: 'tn-settings-intro' }, '模型思考时，用一句简短的话说明它当前这一步在做什么、想达成什么。只要上下文面板出现，旁白就会自动贴在它下方；上下文面板隐藏时，旁白在输入框上方的正常排版流里右对齐显示，不遮挡思考、状态与耗时。在旁白面板上右键可随时调整位置、宽度、字号、透明度与语句风格。'),
        React.createElement(
          'div',
          { className: 'tn-options', role: 'radiogroup', 'aria-label': '旁白风格' },
          STYLE_OPTIONS.map(function (option) {
            var on = style === option.id
            return React.createElement(
              'button',
              {
                key: option.id,
                type: 'button',
                role: 'radio',
                'aria-checked': on ? 'true' : 'false',
                className: 'tn-option' + (on ? ' is-on' : ''),
                onClick: function () { setStyle(option.id) },
              },
              React.createElement('span', { className: 'tn-radio', 'aria-hidden': 'true' }),
              React.createElement(
                'span',
                { className: 'tn-option-body' },
                React.createElement('span', { className: 'tn-option-title' }, option.label),
                React.createElement('span', { className: 'tn-option-example', style: { display: 'block' } }, option.example),
                React.createElement('span', { className: 'tn-option-hint', style: { display: 'block' } }, option.hint),
              ),
            )
          }),
        ),
        React.createElement(
          'div',
          { className: 'tn-settings-toggle' },
          React.createElement(
            'span',
            { className: 'tn-settings-toggle-copy' },
            React.createElement('span', { className: 'tn-settings-toggle-title' }, '按实际任务估算进度'),
            React.createElement('span', { className: 'tn-settings-toggle-hint' }, '开启后由辅助模型同时估算所有「进行中」的子任务；混合模式下的思考阶段会把旁白与进度合并为一次请求。关闭后不再估算，只统计真正完成的任务项。'),
          ),
          React.createElement('button', {
            type: 'button',
            role: 'switch',
            className: 'tn-switch' + (progressEstimateEnabled ? ' is-on' : ''),
            'aria-checked': progressEstimateEnabled ? 'true' : 'false',
            'aria-label': '按实际任务估算进度',
            'data-progress-toggle': 'settings',
            onClick: function () { setProgressEstimateEnabled(!progressEstimateEnabled) },
          }, progressEstimateEnabled ? '已开启' : '已关闭'),
        ),
        React.createElement(
          'div',
          { className: 'tn-settings-actions' },
          React.createElement('button', {
            type: 'button',
            className: 'tn-settings-btn is-primary',
            disabled: settings.hidden !== true,
            onClick: function () { setSettings({ hidden: false }) },
          }, settings.hidden ? '显示思考旁白' : '思考旁白正在显示'),
          React.createElement('button', {
            type: 'button',
            className: 'tn-settings-btn',
            onClick: restoreAppearance,
          }, '恢复默认外观'),
        ),
        React.createElement(
          'p',
          { className: 'tn-settings-note' },
          React.createElement('strong', null, '默认采用混合模式：'),
          '阶段与工具旁白先在本地即时显示；需要理解意图时，再由轻量辅助模型润色自然句。精简短语直接展示本地模板；混合模式下辅助模型仍会按宿主配置在后台运行，可在配置中把 ai.enabled 设为 false 完全关闭。辅助模型不可用时会自动退回本地旁白。任务进度来自当前会话的 DSH 任务清单；只有本轮回复真正结束才显示 100% 与「任务完成」，没有清单时显示“进度未知”。',
          React.createElement('br'),
          React.createElement('br'),
          React.createElement('strong', null, '多任务进度估算（模型调用合并）：'),
          '开启后，模型会根据任务说明、当前进行中的全部子任务、最近工具结果和推理摘录，为每项正在进行的工作给出 0–100% 的完成比例，再按“已完成项数 + 各进行中项估算值”折算总进度并标为“模型估算”。完成项计入整数，单次估值最多到 98%，不会提前显示 100%。混合模式的思考阶段会把旁白与进度估算合并为一个结构化请求，不再分别调用两次；清单全部勾选但回复尚未结束时显示「清单 已完成/总数 · 收尾中」，最终结束才显示 100% 与「任务完成」。关闭后不发起估算请求；暂时没有估值时只计入已完成项，不添加虚假的 10% 或 50%。“全部重置”会恢复外观与旁白风格，但不会改变这个计费相关开关。',
        ),
      )
    }

    class NarratorBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { failed: false }
      }

      static getDerivedStateFromError() {
        return { failed: true }
      }

      componentDidCatch(error) {
        try {
          console.warn('[thought-narrator] 界面组件出错，已隐藏旁白控件：', error)
        } catch (ignored) {}
      }

      render() {
        return this.state.failed ? null : this.props.children
      }
    }

    function SafeNarratorControl(props) {
      if (typeof props.useProjection !== 'function') return null
      return React.createElement(
        NarratorBoundary,
        null,
        React.createElement(NarratorControl, props),
      )
    }

    function SafeSettingsSection(props) {
      return React.createElement(
        NarratorBoundary,
        null,
        React.createElement(SettingsSection, props),
      )
    }

    var inject = ['slots']

    function register(ctx, slotName, id, order, label, Component) {
      try {
        ctx.slots.inject(slotName, function () {
          return ctx.slots.register(
            {
              name: slotName,
              id: id,
              order: order,
              label: label,
            },
            Component,
          )
        })
      } catch (error) {
        try {
          console.warn('[thought-narrator] ' + slotName + ' 注册失败，不影响其他界面：', error)
        } catch (ignored) {}
      }
    }

    function apply(ctx) {
      installStyles()
      register(ctx, SLOT_NAME, ENTRY_ID, ENTRY_ORDER, function () { return '思考旁白' }, SafeNarratorControl)
      register(ctx, SETTINGS_SLOT_NAME, SETTINGS_ID, SETTINGS_ORDER, function () { return '思考旁白' }, SafeSettingsSection)
    }

    exports.apply = apply
    exports.inject = inject
    exports.__internals = {
      CSS: CSS,
      PHASES: PHASES,
      STYLE_OPTIONS: STYLE_OPTIONS,
      STYLE_KEY: STYLE_KEY,
      APPEARANCE_KEY: APPEARANCE_KEY,
      TIP_KEY: TIP_KEY,
      PROGRESS_KEY: PROGRESS_KEY,
      PROGRESS_ROUTE: PROGRESS_ROUTE,
      normalizeStyle: normalizeStyle,
      readStyle: readStyle,
      writeStyle: writeStyle,
      useNarrationStyle: useNarrationStyle,
      defaultAppearance: defaultAppearance,
      normalizeAppearance: normalizeAppearance,
      readAppearance: readAppearance,
      updateAppearance: updateAppearance,
      resetAppearance: resetAppearance,
      useAppearance: useAppearance,
      readTipDismissed: readTipDismissed,
      writeTipDismissed: writeTipDismissed,
      resetAllPreferences: resetAllPreferences,
      readProgressEstimate: readProgressEstimate,
      writeProgressEstimate: writeProgressEstimate,
      requestProgressSync: requestProgressSync,
      useProgressEstimate: useProgressEstimate,
      normalizeView: normalizeView,
      normalizeProgress: normalizeProgress,
      computeProgress: computeProgress,
      computeLayout: computeLayout,
      computeInlineShift: computeInlineShift,
      isNearSnapTarget: isNearSnapTarget,
      computeTipPosition: computeTipPosition,
      phaseOf: phaseOf,
      SLOT_NAME: SLOT_NAME,
      SETTINGS_SLOT_NAME: SETTINGS_SLOT_NAME,
      ENTRY_ID: ENTRY_ID,
      SETTINGS_ID: SETTINGS_ID,
      PROJECTION_KEY: PROJECTION_KEY,
      NarratorControl: NarratorControl,
      NarratorPanel: NarratorPanel,
      NarratorMenu: NarratorMenu,
      FirstRunTip: FirstRunTip,
      ProgressView: ProgressView,
      StyleSwitch: StyleSwitch,
      SettingsSection: SettingsSection,
      NarratorBoundary: NarratorBoundary,
    }

    return module.exports
  },
})
