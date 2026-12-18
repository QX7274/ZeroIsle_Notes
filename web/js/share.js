/**
 * 公开分享阅读页（NA-SHARE-05）。
 *
 * 纯静态页：从 `/share/<code>` 或 `?code=<code>` 取分享码，匿名调用后端
 * `GET /notes/shares/by_code/`；密码分享再调用 `verify_password`。
 *
 * 后端地址优先级：
 * 1. `window.ZEROISLE_API_BASE`
 * 2. `<meta name="zeroisle-api-base" content="...">`
 * 3. 同源 `/api/v1`（由反向代理转发到 Django）
 *
 * 不要把后端内部地址写死在这里；部署时改 meta 或注入 window 变量。
 */
(function (global) {
  'use strict';

  var UNSUPPORTED_TYPES = ['pdf', 'canvas', 'paged_note', 'file'];

  function parseShareCode(locationLike) {
    if (!locationLike) {
      return null;
    }

    var search = String(locationLike.search || '');
    var queryMatch = search.match(/[?&]code=([^&#]+)/);
    if (queryMatch) {
      return decodeURIComponent(queryMatch[1]);
    }

    var hash = String(locationLike.hash || '');
    var hashMatch = hash.match(/\/share\/([^/?#]+)/);
    if (hashMatch) {
      return decodeURIComponent(hashMatch[1]);
    }

    var pathname = String(locationLike.pathname || '');
    var pathMatch = pathname.match(/\/share\/([^/?#]+)\/?$/);
    if (pathMatch) {
      return decodeURIComponent(pathMatch[1]);
    }
    return null;
  }

  function buildApiBase(doc, win) {
    if (win && win.ZEROISLE_API_BASE) {
      return String(win.ZEROISLE_API_BASE);
    }
    if (doc && typeof doc.querySelector === 'function') {
      var meta = doc.querySelector('meta[name="zeroisle-api-base"]');
      if (meta && meta.content) {
        return String(meta.content);
      }
    }
    if (win && win.location && win.location.origin) {
      return win.location.origin + '/api/v1';
    }
    return 'http://127.0.0.1:8001/api/v1';
  }

  function buildApiUrl(base, path) {
    var normalizedBase = String(base || '').replace(/\/+$/, '');
    var normalizedPath = String(path || '');
    if (!normalizedPath.startsWith('/')) {
      normalizedPath = '/' + normalizedPath;
    }
    return normalizedBase + normalizedPath;
  }

  function normalizePayload(payload) {
    if (!payload) {
      return { kind: 'error', message: '分享内容为空' };
    }
    if (payload.requires_password) {
      if (!payload.share) {
        return { kind: 'error', message: '分享信息不完整' };
      }
      return { kind: 'password', share: payload.share };
    }

    var detail = payload.note_detail;
    if (!detail && payload.note_content != null) {
      detail = {
        title: payload.note_title,
        content: payload.note_content,
        note_type: payload.note_type,
        updated_at: payload.note_updated_at,
      };
    }
    if (!detail) {
      return { kind: 'error', message: '分享内容不可用' };
    }
    return { kind: 'content', share: payload, note: detail };
  }

  async function requestJson(url, options) {
    var headers = { Accept: 'application/json' };
    if (options && options.body) {
      headers['Content-Type'] = 'application/json';
    }
    var response = await fetch(url, Object.assign({ headers: headers }, options || {}));
    var data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    if (!response.ok) {
      var message =
        (data && (data.error || data.detail)) || '请求失败（' + response.status + '）';
      throw new Error(message);
    }
    return data;
  }

  function loadShare(code) {
    var base = buildApiBase(
      typeof document !== 'undefined' ? document : null,
      typeof window !== 'undefined' ? window : null,
    );
    var url =
      buildApiUrl(base, '/notes/shares/by_code/') +
      '?code=' +
      encodeURIComponent(code);
    return requestJson(url);
  }

  function verifyPassword(shareId, password) {
    var base = buildApiBase(
      typeof document !== 'undefined' ? document : null,
      typeof window !== 'undefined' ? window : null,
    );
    var url =
      buildApiUrl(base, '/notes/shares/' + encodeURIComponent(shareId) + '/verify_password/');
    return requestJson(url, {
      method: 'POST',
      body: JSON.stringify({ password: password }),
    });
  }

  function init() {
    var els = {
      loading: document.getElementById('share-loading'),
      error: document.getElementById('share-error'),
      errorMessage: document.getElementById('share-error-message'),
      retry: document.getElementById('share-retry'),
      password: document.getElementById('share-password'),
      passwordForm: document.getElementById('share-password-form'),
      passwordInput: document.getElementById('share-password-input'),
      passwordError: document.getElementById('share-password-error'),
      passwordSubmit: document.getElementById('share-password-submit'),
      content: document.getElementById('share-content'),
      noteTitle: document.getElementById('share-note-title'),
      noteMeta: document.getElementById('share-note-meta'),
      noteBody: document.getElementById('share-note-body'),
      unsupported: document.getElementById('share-unsupported'),
    };

    var currentShare = null;
    var currentCode = parseShareCode(window.location);

    function show(name) {
      ['loading', 'error', 'password', 'content'].forEach(function (key) {
        if (els[key]) {
          els[key].hidden = key !== name;
        }
      });
    }

    function showError(message) {
      if (els.errorMessage) {
        els.errorMessage.textContent = message || '分享不可用';
      }
      show('error');
    }

    function handlePayload(payload) {
      var normalized = normalizePayload(payload);
      if (normalized.kind === 'error') {
        showError(normalized.message);
        return;
      }
      if (normalized.kind === 'password') {
        currentShare = normalized.share;
        if (els.passwordError) {
          els.passwordError.textContent = '';
        }
        show('password');
        if (els.passwordInput) {
          els.passwordInput.focus();
        }
        return;
      }

      var note = normalized.note;
      document.title = (note.title || '分享笔记') + ' · 零屿笔记';
      if (els.noteTitle) {
        els.noteTitle.textContent = note.title || '未命名笔记';
      }
      if (els.noteMeta) {
        var meta = '分享自零屿笔记';
        if (note.updated_at) {
          try {
            meta += ' · 更新于 ' + new Date(note.updated_at).toLocaleString();
          } catch (error) {
            // 忽略无效时间
          }
        }
        els.noteMeta.textContent = meta;
      }

      var unsupported =
        UNSUPPORTED_TYPES.indexOf(note.note_type) !== -1 && !note.content;
      if (els.noteBody) {
        els.noteBody.hidden = unsupported;
        els.noteBody.textContent = note.content || '（无内容）';
      }
      if (els.unsupported) {
        els.unsupported.hidden = !unsupported;
      }
      show('content');
    }

    function open(code) {
      if (!code) {
        showError('链接缺少分享码');
        return;
      }
      currentCode = code;
      show('loading');
      loadShare(code).then(handlePayload).catch(function (error) {
        showError(error && error.message);
      });
    }

    if (els.retry) {
      els.retry.addEventListener('click', function () {
        open(currentCode);
      });
    }

    if (els.passwordForm) {
      els.passwordForm.addEventListener('submit', function (event) {
        event.preventDefault();
        if (!currentShare || !currentShare.id) {
          showError('分享信息不完整');
          return;
        }
        var value = els.passwordInput ? els.passwordInput.value.trim() : '';
        if (!value) {
          if (els.passwordError) {
            els.passwordError.textContent = '请输入访问密码';
          }
          return;
        }
        if (els.passwordSubmit) {
          els.passwordSubmit.disabled = true;
        }
        if (els.passwordError) {
          els.passwordError.textContent = '';
        }
        verifyPassword(currentShare.id, value)
          .then(handlePayload)
          .catch(function (error) {
            if (els.passwordError) {
              els.passwordError.textContent =
                (error && error.message) || '密码错误';
            }
          })
          .finally(function () {
            if (els.passwordSubmit) {
              els.passwordSubmit.disabled = false;
            }
          });
      });
    }

    open(currentCode);
  }

  var api = {
    parseShareCode: parseShareCode,
    buildApiBase: buildApiBase,
    buildApiUrl: buildApiUrl,
    normalizePayload: normalizePayload,
    loadShare: loadShare,
    verifyPassword: verifyPassword,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
