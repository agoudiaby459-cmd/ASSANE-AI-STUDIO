/**
 * ASSANE AI Studio — Preview Inspection Bridge & User Action Simulator (bridge.js)
 *
 * Injects a lightweight, nonce-authenticated surveillance and control script into the
 * preview <iframe>. Parent communicates strictly via window.postMessage verifying
 * event.source === iframe.contentWindow and a random per-session cryptographic nonce.
 */

import html2canvas from 'html2canvas';

export interface BridgeCapturedError {
  kind: 'onerror' | 'unhandledrejection' | 'console.error' | 'fetch' | 'xhr';
  message: string;
  url?: string;
  status?: number;
  timestamp: string;
}

export interface BridgeDownloadCheckResult {
  status: 'verified' | 'failed' | 'unverified';
  triggered: boolean;
  selector?: string;
  filename?: string;
  href?: string;
  byteSize?: number;
  contentType?: string;
  source?: 'blob' | 'data-uri' | 'http' | 'none';
  reason: string;
  newErrors: BridgeCapturedError[];
}

export interface BridgeRuntimeAudit {
  ok: boolean;
  probeKind: 'client-iframe-browser';
  jsExecuted: true;
  blankScreen: boolean;
  textLength: number;
  headingsCount: number;
  buttonsCount: number;
  linksCount: number;
  inputsCount: number;
  formsCount: number;
  videosCount: number;
  downloadLinksCount: number;
  brokenImages: string[];
  deadButtons: string[];
  hasHorizontalOverflow: boolean;
  rootEmpty?: boolean;
  interactiveElements?: {
    inputs: Array<{ type: string; placeholder: string; name: string }>;
    buttons: string[];
  };
  capturedErrors: BridgeCapturedError[];
  failedNetworkRequests: BridgeCapturedError[];
  runtimeJsErrors: BridgeCapturedError[];
  consoleErrors: BridgeCapturedError[];
  textSnippet: string;
}

export interface BridgeActionResult {
  ok: boolean;
  action: 'type' | 'click' | 'wait';
  selector?: string;
  matchedTag?: string;
  matchedText?: string;
  message: string;
  domState: {
    textSnippet: string;
    videos: Array<{ src: string; hasSrc: boolean }>;
    downloadLinks: Array<{ text: string; href: string }>;
    errorTexts: string[];
    inputs: Array<{ placeholder: string; type: string; valuePreview: string }>;
  };
  newErrors: BridgeCapturedError[];
}

export interface BridgeVisualCaptureResult {
  ok: boolean;
  imageDataUrl?: string;
  fallbackNote?: string;
}

export interface PreviewBridgeController {
  inspectRuntime: () => Promise<BridgeRuntimeAudit>;
  verifyDownload: (selector?: string) => Promise<BridgeDownloadCheckResult>;
  simulateUserAction: (params: {
    selector?: string;
    action: 'type' | 'click' | 'wait';
    value?: string;
    ms?: number;
  }) => Promise<BridgeActionResult>;
  captureVisualSnapshot: () => Promise<BridgeVisualCaptureResult>;
  isReady: () => boolean;
  waitForReady: (timeoutMs?: number) => Promise<boolean>;
  markReloading: () => void;
  getErrors: () => BridgeCapturedError[];
  clearErrors: () => void;
}

export function createBridgeNonce(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Fallback below
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

/**
 * Generates the injectable bridge.js script for preview iframes.
 * Supports:
 * - Live error interception: window.onerror, unhandledrejection, console.error, fetch/XHR failures
 * - DOM audit: inspect_runtime
 * - User interaction simulator: type (React-safe), click, wait
 */
export function buildBridgeScriptTag(
  nonce: string,
  options?: { runtimeOrigin?: string; projectId?: string }
): string {
  const safeNonce = JSON.stringify(nonce);
  const safeOrigin = JSON.stringify(
    options?.runtimeOrigin && /^https?:\/\//i.test(options.runtimeOrigin)
      ? options.runtimeOrigin.replace(/\/+$/, '')
      : ''
  );
  const safeProjectId = JSON.stringify(
    options?.projectId ? String(options.projectId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) : 'default'
  );
  return `<script data-assane-bridge="true">
(function(){
  if (window.__ASSANE_BRIDGE_LOADED__) return;
  window.__ASSANE_BRIDGE_LOADED__ = true;
  var NONCE = ${safeNonce};
  var RUNTIME_ORIGIN = ${safeOrigin};
  var PROJECT_ID = ${safeProjectId};
  window.__ASSANE_RUNTIME_BASE__ = RUNTIME_ORIGIN;
  window.__ASSANE_PROJECT_ID__ = PROJECT_ID;
  var capturedErrors = [];
  var blobRegistry = {};
  var recentDownloads = [];

  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    var origCreateObjectURL = URL.createObjectURL;
    URL.createObjectURL = function(obj) {
      var res = origCreateObjectURL.call(URL, obj);
      try {
        if (obj && typeof obj.size === 'number') {
          blobRegistry[res] = { size: obj.size, type: obj.type || 'application/octet-stream' };
        }
      } catch (e) {}
      return res;
    };
  }

  function recordDownloadAttempt(el) {
    try {
      if (!el || !el.tagName || el.tagName.toLowerCase() !== 'a') return;
      var dlAttr = el.getAttribute('download');
      var href = el.getAttribute('href') || '';
      if (dlAttr === null && !/download/i.test(href)) return;
      recentDownloads.push({
        href: href,
        filename: (dlAttr || '').trim(),
        timestamp: Date.now()
      });
      if (recentDownloads.length > 20) recentDownloads.shift();
    } catch (e) {}
  }

  document.addEventListener('click', function(evt) {
    var target = evt && evt.target;
    if (target && target.closest) {
      var anchor = target.closest('a');
      if (anchor) recordDownloadAttempt(anchor);
    }
  }, true);

  if (typeof HTMLAnchorElement !== 'undefined' && HTMLAnchorElement.prototype && HTMLAnchorElement.prototype.click) {
    var origAnchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function() {
      recordDownloadAttempt(this);
      return origAnchorClick.apply(this, arguments);
    };
  }

  function computeDataUriBytes(dataUri) {
    try {
      var commaIdx = dataUri.indexOf(',');
      if (commaIdx === -1) return { bytes: 0, type: '' };
      var meta = dataUri.slice(5, commaIdx);
      var body = dataUri.slice(commaIdx + 1);
      var mime = (meta.split(';')[0] || 'application/octet-stream');
      if (/;base64/i.test(meta)) {
        var clean = body.replace(/\\s+/g, '');
        var pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
        return { bytes: Math.max(0, Math.floor((clean.length * 3) / 4) - pad), type: mime };
      }
      var decoded = decodeURIComponent(body);
      return { bytes: decoded.length, type: mime };
    } catch (e) {
      return { bytes: 0, type: '' };
    }
  }

  function recordError(kind, message, url, status) {
    var entry = {
      kind: kind,
      message: String(message || 'Erreur inconnue').slice(0, 500),
      url: url ? String(url).slice(0, 300) : undefined,
      status: typeof status === 'number' ? status : undefined,
      timestamp: new Date().toISOString()
    };
    capturedErrors.push(entry);
    if (capturedErrors.length > 60) capturedErrors.shift();
    try {
      window.parent.postMessage({
        channel: 'assane-qa-bridge',
        nonce: NONCE,
        type: 'error_event',
        error: entry
      }, '*');
    } catch (e) {}
  }

  window.addEventListener('error', function(event) {
    var target = event && event.target;
    if (target && target.tagName && target.tagName.toLowerCase() === 'img') {
      recordError('onerror', 'Image introuvable : ' + (target.src || ''), target.src || '', 404);
      return;
    }
    var msg = (event && event.error && event.error.message) || (event && event.message) || 'Erreur JS';
    recordError('onerror', msg, event && event.filename);
  }, true);

  window.addEventListener('unhandledrejection', function(event) {
    var r = event && event.reason;
    var msg = (r && r.message) ? r.message : String(r || 'Promesse rejetée non gérée');
    recordError('unhandledrejection', msg);
  });

  var origConsoleError = console.error;
  console.error = function() {
    try {
      var parts = [];
      for (var i = 0; i < arguments.length; i++) {
        var a = arguments[i];
        parts.push(a && a.message ? a.message : String(a));
      }
      recordError('console.error', parts.join(' '));
    } catch (e) {}
    if (origConsoleError) return origConsoleError.apply(console, arguments);
  };

  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch;
    window.fetch = function(input, init) {
      var reqUrl = typeof input === 'string' ? input : (input && input.url) || '';
      var actualInput = input;
      if (RUNTIME_ORIGIN && typeof reqUrl === 'string' && reqUrl.indexOf('/api/runtime/') === 0) {
        reqUrl = RUNTIME_ORIGIN + reqUrl;
        actualInput = reqUrl;
      }
      return origFetch.call(this, actualInput, init).then(function(resp) {
        if (!resp.ok && resp.status >= 400) {
          recordError('fetch', 'HTTP ' + resp.status + ' sur ' + reqUrl, reqUrl, resp.status);
        }
        return resp;
      }).catch(function(err) {
        recordError('fetch', 'Échec réseau / CORS sur ' + reqUrl + ' : ' + ((err && err.message) || err), reqUrl);
        throw err;
      });
    };
  }

  if (typeof window.XMLHttpRequest === 'function') {
    var origOpen = XMLHttpRequest.prototype.open;
    var origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url) {
      this.__assaneUrl = url;
      return origOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function() {
      var xhr = this;
      xhr.addEventListener('load', function() {
        if (xhr.status >= 400) {
          recordError('xhr', 'XHR HTTP ' + xhr.status + ' sur ' + (xhr.__assaneUrl || ''), xhr.__assaneUrl, xhr.status);
        }
      });
      xhr.addEventListener('error', function() {
        recordError('xhr', 'Erreur XHR / CORS sur ' + (xhr.__assaneUrl || ''), xhr.__assaneUrl);
      });
      return origSend.apply(this, arguments);
    };
  }

  function findElement(selector) {
    if (!selector) return null;
    var s = String(selector).trim();
    try {
      var direct = document.querySelector(s);
      if (direct) return direct;
    } catch (e) {}
    var lower = s.toLowerCase();
    var candidates = document.querySelectorAll('button, a, input, textarea, select, [role="button"], label');
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      var txt = ((el.innerText || el.textContent || el.value || el.getAttribute('placeholder') || el.getAttribute('aria-label') || '') + '').trim().toLowerCase();
      if (txt && txt.indexOf(lower) !== -1) return el;
    }
    return null;
  }

  function collectDomState() {
    var text = (document.body && document.body.innerText ? document.body.innerText : '').replace(/\\s+/g, ' ').trim();
    var videos = [];
    var videoEls = document.querySelectorAll('video');
    for (var i = 0; i < videoEls.length && i < 10; i++) {
      var src = videoEls[i].getAttribute('src') || videoEls[i].currentSrc || '';
      videos.push({ src: src.slice(0, 200), hasSrc: Boolean(src) });
    }
    var downloadLinks = [];
    var dlEls = document.querySelectorAll('a[download], a[href*="download" i]');
    for (var j = 0; j < dlEls.length && j < 10; j++) {
      downloadLinks.push({
        text: (dlEls[j].innerText || dlEls[j].textContent || '').trim().slice(0, 80),
        href: (dlEls[j].getAttribute('href') || '').slice(0, 200)
      });
    }
    var errorTexts = [];
    var errEls = document.querySelectorAll('[role="alert"], .error, .alert-error, .text-rose-600, .text-red-600, .text-red-500');
    for (var k = 0; k < errEls.length && k < 6; k++) {
      var t = (errEls[k].innerText || '').trim();
      if (t) errorTexts.push(t.slice(0, 180));
    }
    var inputs = [];
    var inputEls = document.querySelectorAll('input, textarea, select');
    for (var m = 0; m < inputEls.length && m < 10; m++) {
      inputs.push({
        placeholder: (inputEls[m].getAttribute('placeholder') || '').slice(0, 80),
        type: (inputEls[m].getAttribute('type') || inputEls[m].tagName || '').toLowerCase(),
        valuePreview: String(inputEls[m].value || '').slice(0, 80)
      });
    }
    return {
      textSnippet: text.slice(0, 1000),
      videos: videos,
      downloadLinks: downloadLinks,
      errorTexts: errorTexts,
      inputs: inputs
    };
  }

  function runInspectRuntime() {
    var body = document.body;
    var text = (body && body.innerText ? body.innerText : '').replace(/\\s+/g, ' ').trim();
    var brokenImages = [];
    var imgs = document.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      if (imgs[i].complete && imgs[i].naturalWidth === 0) {
        brokenImages.push(imgs[i].getAttribute('src') || '(img sans src)');
      }
    }
    var deadButtons = [];
    var btns = document.querySelectorAll('button');
    for (var j = 0; j < btns.length; j++) {
      var b = btns[j];
      var hasTypeSubmit = (b.getAttribute('type') || '').toLowerCase() === 'submit' && Boolean(b.closest('form'));
      var hasInline = Boolean(b.getAttribute('onclick') || b.onclick);
      var hasReactProp = false;
      for (var prop in b) {
        if (prop.indexOf('__reactProps') === 0 && b[prop] && typeof b[prop].onClick === 'function') {
          hasReactProp = true;
          break;
        }
      }
      var hasAriaOrData = Boolean(b.getAttribute('data-action') || b.getAttribute('aria-controls'));
      if (!hasTypeSubmit && !hasInline && !hasReactProp && !hasAriaOrData && !b.disabled) {
        var bTxt = (b.innerText || b.getAttribute('aria-label') || 'bouton').trim().slice(0, 40);
        if (bTxt) deadButtons.push(bTxt);
      }
    }
    var docEl = document.documentElement;
    var rootEl = document.getElementById('root');
    var rootEmpty = rootEl ? (rootEl.innerHTML.trim().length === 0 && text.length === 0) : false;
    var hasHorizontalOverflow = Boolean(docEl && docEl.scrollWidth > docEl.clientWidth + 4);
    var blankScreen = rootEmpty || (text.length === 0 && imgs.length === 0 && document.querySelectorAll('svg, canvas, video').length === 0);
    var inputEls = document.querySelectorAll('input, textarea, select');
    var interactiveInputs = [];
    for (var k = 0; k < Math.min(inputEls.length, 15); k++) {
      var ie = inputEls[k];
      interactiveInputs.push({
        type: (ie.getAttribute('type') || ie.tagName || '').toLowerCase(),
        placeholder: (ie.getAttribute('placeholder') || '').slice(0, 60),
        name: (ie.getAttribute('name') || ie.getAttribute('aria-label') || ie.id || '').slice(0, 40)
      });
    }
    var interactiveButtons = [];
    for (var m = 0; m < Math.min(btns.length, 15); m++) {
      var bt = (btns[m].innerText || btns[m].getAttribute('aria-label') || btns[m].getAttribute('title') || '').replace(/\\s+/g, ' ').trim().slice(0, 45);
      if (bt) interactiveButtons.push(bt);
    }
    var runtimeJsErrors = [];
    var consoleErrors = [];
    var failedNetworkRequests = [];
    for (var ei = 0; ei < capturedErrors.length; ei++) {
      var er = capturedErrors[ei];
      if (er.kind === 'onerror' || er.kind === 'unhandledrejection') runtimeJsErrors.push(er);
      else if (er.kind === 'console.error') consoleErrors.push(er);
      else if (er.kind === 'fetch' || er.kind === 'xhr') failedNetworkRequests.push(er);
    }
    return {
      ok: !blankScreen && brokenImages.length === 0 && capturedErrors.length === 0,
      probeKind: 'client-iframe-browser',
      jsExecuted: true,
      blankScreen: blankScreen,
      rootEmpty: rootEmpty,
      textLength: text.length,
      headingsCount: document.querySelectorAll('h1, h2, h3').length,
      buttonsCount: btns.length,
      linksCount: document.querySelectorAll('a').length,
      inputsCount: inputEls.length,
      formsCount: document.querySelectorAll('form').length,
      videosCount: document.querySelectorAll('video').length,
      downloadLinksCount: document.querySelectorAll('a[download]').length,
      interactiveElements: {
        inputs: interactiveInputs,
        buttons: interactiveButtons
      },
      brokenImages: brokenImages.slice(0, 10),
      deadButtons: deadButtons.slice(0, 10),
      hasHorizontalOverflow: hasHorizontalOverflow,
      capturedErrors: capturedErrors.slice(-30),
      runtimeJsErrors: runtimeJsErrors.slice(-20),
      consoleErrors: consoleErrors.slice(-20),
      failedNetworkRequests: failedNetworkRequests.slice(-20),
      textSnippet: text.slice(0, 800)
    };
  }

  function setNativeValue(el, value) {
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    var descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function respond(requestId, payload) {
    try {
      window.parent.postMessage({
        channel: 'assane-qa-bridge',
        nonce: NONCE,
        type: 'response',
        requestId: requestId,
        payload: payload
      }, '*');
    } catch (e) {}
  }

  window.addEventListener('message', function(event) {
    var data = event.data;
    if (!data || data.channel !== 'assane-qa-bridge' || data.nonce !== NONCE || data.type !== 'command') return;
    var requestId = data.requestId;
    var cmd = data.command;
    var args = data.args || {};

    if (cmd === 'ping') {
      var rEl = document.getElementById('root');
      respond(requestId, {
        ok: true,
        ready: true,
        rootMounted: Boolean(rEl && rEl.innerHTML.trim().length > 0)
      });
      return;
    }
    if (cmd === 'clear_errors') {
      capturedErrors = [];
      respond(requestId, { ok: true });
      return;
    }
    if (cmd === 'inspect_runtime') {
      respond(requestId, runInspectRuntime());
      return;
    }
    if (cmd === 'verify_download') {
      var dlBeforeErrLen = capturedErrors.length;
      var dlBeforeCount = recentDownloads.length;
      var dlSelector = args.selector ? String(args.selector) : '';
      var dlTarget = dlSelector
        ? findElement(dlSelector)
        : (document.querySelector('a[download]') || findElement('télécharger') || findElement('download') || findElement('exporter'));
      if (!dlTarget) {
        respond(requestId, {
          status: 'unverified',
          triggered: false,
          selector: dlSelector || undefined,
          source: 'none',
          reason: 'Aucun bouton ou lien de téléchargement trouvé dans l’aperçu.',
          newErrors: capturedErrors.slice(dlBeforeErrLen)
        });
        return;
      }
      try {
        dlTarget.click();
      } catch (dlErr) {
        recordError('onerror', (dlErr && dlErr.message) ? dlErr.message : String(dlErr));
      }
      setTimeout(function() {
        var newAttempts = recentDownloads.slice(dlBeforeCount);
        var attempt = newAttempts.length > 0 ? newAttempts[newAttempts.length - 1] : null;
        if (!attempt && dlTarget.tagName && dlTarget.tagName.toLowerCase() === 'a' && dlTarget.getAttribute('href')) {
          attempt = {
            href: dlTarget.getAttribute('href') || '',
            filename: (dlTarget.getAttribute('download') || '').trim(),
            timestamp: Date.now()
          };
        }
        var freshErrors = capturedErrors.slice(dlBeforeErrLen);
        if (!attempt) {
          respond(requestId, {
            status: 'unverified',
            triggered: false,
            selector: dlSelector || undefined,
            source: 'none',
            reason: 'Clic exécuté mais aucun lien <a download> ni événement de téléchargement observable dans le DOM sandboxé.',
            newErrors: freshErrors
          });
          return;
        }
        var href = String(attempt.href || '');
        var filename = String(attempt.filename || '').trim();
        if (!filename && href && !href.startsWith('blob:') && !href.startsWith('data:')) {
          try {
            var pathPart = href.split('?')[0].split('#')[0];
            var seg = pathPart.split('/').pop() || '';
            if (seg.indexOf('.') !== -1) filename = seg;
          } catch (e) {}
        }
        if (href.startsWith('blob:')) {
          var meta = blobRegistry[href];
          if (!meta) {
            respond(requestId, {
              status: 'unverified',
              triggered: true,
              filename: filename || undefined,
              href: href.slice(0, 120),
              source: 'blob',
              reason: 'URL blob déclenchée, mais taille du Blob inaccessible depuis le bridge (vérification non concluante).',
              newErrors: freshErrors
            });
            return;
          }
          if (meta.size <= 0) {
            respond(requestId, {
              status: 'failed',
              triggered: true,
              filename: filename || undefined,
              href: href.slice(0, 120),
              byteSize: 0,
              contentType: meta.type,
              source: 'blob',
              reason: 'Téléchargement déclenché mais le fichier Blob est vide (0 octet).',
              newErrors: freshErrors
            });
            return;
          }
          if (!filename) {
            respond(requestId, {
              status: 'unverified',
              triggered: true,
              href: href.slice(0, 120),
              byteSize: meta.size,
              contentType: meta.type,
              source: 'blob',
              reason: 'Blob non vide (' + meta.size + ' octets), mais attribut download/nom de fichier absent.',
              newErrors: freshErrors
            });
            return;
          }
          respond(requestId, {
            status: freshErrors.length > 0 ? 'failed' : 'verified',
            triggered: true,
            filename: filename,
            href: href.slice(0, 120),
            byteSize: meta.size,
            contentType: meta.type,
            source: 'blob',
            reason: freshErrors.length > 0
              ? 'Téléchargement déclenché mais une erreur runtime est survenue.'
              : 'Téléchargement vérifié : "' + filename + '" (' + meta.size + ' octets, ' + meta.type + ').',
            newErrors: freshErrors
          });
          return;
        }
        if (href.startsWith('data:')) {
          var info = computeDataUriBytes(href);
          if (info.bytes <= 0) {
            respond(requestId, {
              status: 'failed',
              triggered: true,
              filename: filename || undefined,
              byteSize: 0,
              source: 'data-uri',
              reason: 'Lien data: vide ou illisible (0 octet).',
              newErrors: freshErrors
            });
            return;
          }
          if (!filename) {
            respond(requestId, {
              status: 'unverified',
              triggered: true,
              byteSize: info.bytes,
              contentType: info.type,
              source: 'data-uri',
              reason: 'Contenu data: non vide (' + info.bytes + ' octets) mais nom de fichier absent.',
              newErrors: freshErrors
            });
            return;
          }
          respond(requestId, {
            status: freshErrors.length > 0 ? 'failed' : 'verified',
            triggered: true,
            filename: filename,
            byteSize: info.bytes,
            contentType: info.type,
            source: 'data-uri',
            reason: freshErrors.length > 0
              ? 'Téléchargement déclenché mais erreur runtime détectée.'
              : 'Téléchargement vérifié : "' + filename + '" (' + info.bytes + ' octets, ' + info.type + ').',
            newErrors: freshErrors
          });
          return;
        }
        // HTTP/relative URL: attempt read-only check if CORS/same-origin permits
        if (typeof window.fetch === 'function' && href) {
          fetch(href, { method: 'GET' }).then(function(resp) {
            if (!resp.ok) {
              respond(requestId, {
                status: 'failed',
                triggered: true,
                filename: filename || undefined,
                href: href.slice(0, 160),
                source: 'http',
                reason: 'La ressource de téléchargement a retourné HTTP ' + resp.status + '.',
                newErrors: capturedErrors.slice(dlBeforeErrLen)
              });
              return null;
            }
            return resp.blob().then(function(b) {
              var size = b ? b.size : 0;
              var ctype = (resp.headers && resp.headers.get('content-type')) || (b && b.type) || '';
              if (size <= 0) {
                respond(requestId, {
                  status: 'failed',
                  triggered: true,
                  filename: filename || undefined,
                  href: href.slice(0, 160),
                  byteSize: 0,
                  contentType: ctype,
                  source: 'http',
                  reason: 'Réponse HTTP 200 mais fichier vide (0 octet).',
                  newErrors: capturedErrors.slice(dlBeforeErrLen)
                });
                return;
              }
              respond(requestId, {
                status: filename ? 'verified' : 'unverified',
                triggered: true,
                filename: filename || undefined,
                href: href.slice(0, 160),
                byteSize: size,
                contentType: ctype,
                source: 'http',
                reason: filename
                  ? 'Téléchargement vérifié via requête HTTP : "' + filename + '" (' + size + ' octets).'
                  : 'Ressource HTTP non vide (' + size + ' octets), mais nom de fichier non confirmé.',
                newErrors: capturedErrors.slice(dlBeforeErrLen)
              });
            });
          }).catch(function() {
            respond(requestId, {
              status: 'unverified',
              triggered: true,
              filename: filename || undefined,
              href: href.slice(0, 160),
              source: 'http',
              reason: 'Iframe sandboxée ou CORS empêche la vérification réelle du fichier téléchargé. Test laissé « non vérifié ».',
              newErrors: capturedErrors.slice(dlBeforeErrLen)
            });
          });
          return;
        }
        respond(requestId, {
          status: 'unverified',
          triggered: true,
          filename: filename || undefined,
          href: href.slice(0, 160),
          source: 'none',
          reason: 'Le navigateur/iframe sandboxé ne permet pas de confirmer le téléchargement OS réel. Test laissé « non vérifié ».',
          newErrors: freshErrors
        });
      }, 400);
      return;
    }
    if (cmd === 'simulate_user_action') {
      var beforeLen = capturedErrors.length;
      var action = args.action || 'click';
      if (action === 'wait') {
        var ms = Math.max(50, Math.min(4000, Number(args.ms) || 600));
        setTimeout(function() {
          respond(requestId, {
            ok: true,
            action: 'wait',
            message: 'Attente de ' + ms + ' ms terminée.',
            domState: collectDomState(),
            newErrors: capturedErrors.slice(beforeLen)
          });
        }, ms);
        return;
      }

      var el = findElement(args.selector);
      if (!el) {
        respond(requestId, {
          ok: false,
          action: action,
          selector: args.selector,
          message: 'Élément introuvable pour le sélecteur ou texte : ' + String(args.selector || ''),
          domState: collectDomState(),
          newErrors: capturedErrors.slice(beforeLen)
        });
        return;
      }

      try {
        if (typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
        if (action === 'type') {
          el.focus();
          setNativeValue(el, String(args.value !== undefined ? args.value : ''));
        } else if (action === 'click') {
          el.focus();
          el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
          el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
          el.click();
        }
      } catch (actErr) {
        recordError('onerror', (actErr && actErr.message) ? actErr.message : String(actErr));
      }

      setTimeout(function() {
        respond(requestId, {
          ok: true,
          action: action,
          selector: args.selector,
          matchedTag: el.tagName.toLowerCase(),
          matchedText: (el.innerText || el.getAttribute('placeholder') || '').trim().slice(0, 80),
          message: action === 'type'
            ? 'Saisie effectuée dans <' + el.tagName.toLowerCase() + '>.'
            : 'Clic effectué sur <' + el.tagName.toLowerCase() + '>.',
          domState: collectDomState(),
          newErrors: capturedErrors.slice(beforeLen)
        });
      }, 280);
      return;
    }
  });

  var bridgeReadySent = false;
  function sendBridgeReady() {
    var rootEl = document.getElementById('root');
    var rootMounted = Boolean(rootEl && rootEl.innerHTML.trim().length > 0);
    if (bridgeReadySent && !rootMounted) return;
    bridgeReadySent = true;
    try {
      window.parent.postMessage({
        channel: 'assane-qa-bridge',
        nonce: NONCE,
        type: 'BRIDGE_READY',
        rootMounted: rootMounted
      }, '*');
    } catch (e) {}
  }

  window.addEventListener('load', sendBridgeReady);
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    setTimeout(sendBridgeReady, 0);
  } else {
    document.addEventListener('DOMContentLoaded', sendBridgeReady);
  }
  try {
    var observer = new MutationObserver(function() {
      var rootEl = document.getElementById('root');
      if (rootEl && rootEl.children.length > 0) {
        sendBridgeReady();
        observer.disconnect();
      }
    });
    observer.observe(document.documentElement || document, { childList: true, subtree: true });
  } catch (e) {}
  // Safety fallback in case load/DOMContentLoaded fired before listener
  setTimeout(sendBridgeReady, 250);
})();
</script>`;
}

export function injectBridgeIntoHtml(
  html: string,
  nonce: string,
  options?: { runtimeOrigin?: string; projectId?: string }
): string {
  const tag = buildBridgeScriptTag(nonce, options);
  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, (m) => `${m}\n${tag}`);
  }
  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b[^>]*>/i, (m) => `${m}\n<head>${tag}</head>`);
  }
  return `${tag}\n${html}`;
}

export function inlineProjectWithBridge(
  files: Record<string, string>,
  nonce: string,
  options?: { runtimeOrigin?: string; projectId?: string }
): string {
  const indexKey =
    (files['dist/index.html'] && 'dist/index.html') ||
    (files['preview/index.html'] && 'preview/index.html') ||
    (files['index.html'] && 'index.html') ||
    Object.keys(files).find((k) => k.toLowerCase().endsWith('.html')) ||
    '';

  if (!indexKey) {
    return injectBridgeIntoHtml(
      '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Aperçu vide</title></head><body></body></html>',
      nonce,
      options
    );
  }

  let html = files[indexKey] || '';

  const resolveRel = (ref: string): string => {
    const clean = ref.split('?')[0].split('#')[0].trim().replace(/^\.\//, '').replace(/^\/+/, '');
    if (clean in files) return clean;
    const baseParts = indexKey.includes('/') ? indexKey.split('/').slice(0, -1) : [];
    const joined = [...baseParts, ...clean.split('/')].filter((p) => p && p !== '.').join('/');
    return joined;
  };

  const isExternal = (ref: string) =>
    /^(?:https?:|\/\/|data:|blob:|#|mailto:|tel:)/i.test(ref.trim());

  html = html.replace(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*\/?>/gi, (full, href: string) => {
    if (!/rel\s*=\s*["']stylesheet["']/i.test(full) || isExternal(href)) return full;
    const key = resolveRel(href);
    const css = files[key];
    if (typeof css !== 'string') return full;
    return `<style data-inlined="${key}">\n${css.replace(/<\/style/gi, '<\\/style')}\n</style>`;
  });

  html = html.replace(
    /<script\b([^>]*)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (full, before: string, src: string, after: string) => {
      if (isExternal(src)) return full;
      const key = resolveRel(src);
      const js = files[key];
      if (typeof js !== 'string') return full;
      const attrs = `${before} ${after}`;
      const isModule = /\btype\s*=\s*["']module["']/i.test(attrs);
      return `<script${isModule ? ' type="module"' : ''} data-inlined="${key}">\n${js.replace(/<\/script/gi, '<\\/script')}\n</script>`;
    }
  );

  return injectBridgeIntoHtml(html, nonce, options);
}

/**
 * Attaches a secure parent-side controller to a live iframe element.
 */
export function createPreviewBridgeController(
  getIframe: () => HTMLIFrameElement | null,
  nonce: string
): PreviewBridgeController {
  const errorBuffer: BridgeCapturedError[] = [];
  const pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (err: Error) => void; timer: number }
  >();
  let ready = false;
  const readyWaiters = new Set<(ok: boolean) => void>();

  const resolveReady = () => {
    ready = true;
    readyWaiters.forEach((fn) => fn(true));
    readyWaiters.clear();
  };

  const onMessage = (event: MessageEvent) => {
    const iframe = getIframe();
    if (!iframe || !iframe.contentWindow || event.source !== iframe.contentWindow) return;
    const data = event.data as {
      channel?: string;
      nonce?: string;
      type?: string;
      requestId?: string;
      payload?: unknown;
      error?: BridgeCapturedError;
    } | null;
    if (!data || data.channel !== 'assane-qa-bridge' || data.nonce !== nonce) return;

    if (data.type === 'BRIDGE_READY' || data.type === 'ready') {
      resolveReady();
      return;
    }

    if (data.type === 'error_event' && data.error) {
      errorBuffer.push(data.error);
      if (errorBuffer.length > 60) errorBuffer.shift();
      return;
    }

    if (data.type === 'response' && data.requestId) {
      if (!ready) resolveReady();
      const waiter = pending.get(data.requestId);
      if (waiter) {
        pending.delete(data.requestId);
        window.clearTimeout(waiter.timer);
        waiter.resolve(data.payload);
      }
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('message', onMessage);
  }

  const sendCommand = <T,>(command: string, args?: Record<string, unknown>, timeoutMs = 4500): Promise<T> => {
    const iframe = getIframe();
    if (!iframe || !iframe.contentWindow) {
      return Promise.reject(new Error('Aperçu iframe indisponible.'));
    }
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pending.delete(requestId);
        reject(new Error(`Délai dépassé sur la commande bridge "${command}".`));
      }, timeoutMs);
      pending.set(requestId, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });
      iframe.contentWindow?.postMessage(
        {
          channel: 'assane-qa-bridge',
          nonce,
          type: 'command',
          requestId,
          command,
          args: args || {},
        },
        '*'
      );
    });
  };

  return {
    async inspectRuntime() {
      return sendCommand<BridgeRuntimeAudit>('inspect_runtime');
    },
    async verifyDownload(selector?: string) {
      return sendCommand<BridgeDownloadCheckResult>(
        'verify_download',
        selector ? { selector } : {},
        6500
      );
    },
    async simulateUserAction(params) {
      return sendCommand<BridgeActionResult>(
        'simulate_user_action',
        params as unknown as Record<string, unknown>,
        Math.max(4500, (params.ms || 0) + 2500)
      );
    },
    async captureVisualSnapshot(): Promise<BridgeVisualCaptureResult> {
      const iframe = getIframe();
      if (!iframe) {
        return { ok: false, fallbackNote: 'Iframe d’aperçu non montée.' };
      }
      try {
        // Attempt direct DOM capture when same-origin preview is accessible
        const doc = iframe.contentDocument;
        if (doc && doc.body) {
          const canvas = await html2canvas(doc.body, {
            useCORS: true,
            allowTaint: false,
            scale: 0.75,
            backgroundColor: '#ffffff',
            logging: false,
          });
          return { ok: true, imageDataUrl: canvas.toDataURL('image/png', 0.85) };
        }
      } catch {
        // Expected on strictly sandboxed srcdoc iframes without allow-same-origin
      }
      return {
        ok: false,
        fallbackNote:
          'Capture pixels indisponible dans l’iframe sandboxée isolée (sécurité navigateur). Utilisez inspect_runtime() et simulate_user_action() pour l’audit structurel et fonctionnel complet.',
      };
    },
    isReady() {
      return ready;
    },
    markReloading() {
      ready = false;
    },
    async waitForReady(timeoutMs = 5000): Promise<boolean> {
      if (ready && getIframe()?.contentWindow) return true;
      return new Promise<boolean>((resolve) => {
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          window.clearInterval(pingInterval);
          readyWaiters.delete(finish);
          resolve(ok);
        };
        readyWaiters.add(finish);
        const timer = window.setTimeout(() => finish(false), timeoutMs);
        const tryPing = () => {
          const iframe = getIframe();
          if (!iframe || !iframe.contentWindow) return;
          sendCommand<{ ok?: boolean }>('ping', {}, 900)
            .then((res) => {
              if (res && res.ok) finish(true);
            })
            .catch(() => {});
        };
        tryPing();
        const pingInterval = window.setInterval(tryPing, 350);
      });
    },
    getErrors() {
      return [...errorBuffer];
    },
    clearErrors() {
      errorBuffer.length = 0;
      void sendCommand('clear_errors').catch(() => {});
    },
  };
}
