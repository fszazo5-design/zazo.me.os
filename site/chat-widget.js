/* ZazoBrain site assistant widget - standalone, no build step, no dependencies.
   Talks to https://zazo-chat.fszazo5.workers.dev/api/chat */
(function () {
  'use strict';
  if (window.__zazoChatLoaded) return;
  window.__zazoChatLoaded = true;

  var API = 'https://zazo-chat.fszazo5.workers.dev/api/chat';
  var WHATSAPP = 'https://wa.me/201091288031';
  var GREETING = 'أهلاً بيك في ZazoBrain 👋 اسألني عن الخدمات أو المشاريع، أو قولّي فكرتك.';
  var isOpen = false;
  var busy = false;
  var messages = [{ role: 'bot', text: GREETING }];
  var errorText = '';

  function dark() {
    var root = document.documentElement;
    if (root.classList.contains('dark')) return true;
    if (root.classList.contains('light')) return false;
    try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { return false; }
  }

  function sessionId() {
    try {
      var saved = localStorage.getItem('zazo_chat_session');
      if (saved) return saved;
      var created = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 's-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem('zazo_chat_session', created);
      return created;
    } catch (e) {
      return 's-' + Date.now();
    }
  }

  var css = ''
    + '.zbw-btn{position:fixed;bottom:20px;right:20px;z-index:60;width:56px;height:56px;border-radius:999px;border:0;cursor:pointer;'
    + 'background:linear-gradient(135deg,#7c3aed,#2563eb);color:#fff;box-shadow:0 12px 30px rgba(124,58,237,.45);display:flex;align-items:center;justify-content:center;transition:transform .15s ease}'
    + '.zbw-btn:hover{transform:scale(1.05)}.zbw-btn svg{width:26px;height:26px}'
    + '.zbw-panel{position:fixed;bottom:88px;right:20px;z-index:60;width:340px;max-width:calc(100vw - 32px);height:430px;max-height:calc(100vh - 120px);'
    + 'display:flex;flex-direction:column;border-radius:20px;overflow:hidden;background:#fff;color:#111827;direction:rtl;'
    + 'box-shadow:0 24px 60px rgba(15,23,42,.28);border:1px solid #e5e7eb;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif}'
    + '.zbw-head{display:flex;align-items:center;gap:10px;padding:12px 14px;background:linear-gradient(135deg,#7c3aed,#2563eb);color:#fff}'
    + '.zbw-head-ico{width:34px;height:34px;border-radius:10px;background:rgba(255,255,255,.18);display:flex;align-items:center;justify-content:center}'
    + '.zbw-head-ico svg{width:19px;height:19px}'
    + '.zbw-title{font-size:14px;font-weight:800;line-height:1.2}.zbw-sub{font-size:11px;opacity:.8;line-height:1.4}'
    + '.zbw-close{margin-inline-start:auto;width:30px;height:30px;border:0;border-radius:9px;background:rgba(255,255,255,.16);color:#fff;cursor:pointer;font-size:16px;line-height:1}'
    + '.zbw-log{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px;background:#f9fafb}'
    + '.zbw-msg{max-width:85%;padding:9px 12px;border-radius:16px;font-size:13.5px;line-height:1.65;white-space:pre-wrap;word-wrap:break-word}'
    + '.zbw-me{align-self:flex-start;background:#7c3aed;color:#fff}'
    + '.zbw-bot{align-self:flex-end;background:#fff;color:#111827;border:1px solid #e5e7eb}'
    + '.zbw-err{align-self:stretch;background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;font-size:12px;padding:8px 10px;border-radius:12px}'
    + '.zbw-wa{display:flex;align-items:center;justify-content:center;gap:6px;padding:8px;border-top:1px solid #e5e7eb;background:#fff;color:#047857;font-size:12px;font-weight:700;text-decoration:none}'
    + '.zbw-form{display:flex;gap:8px;padding:10px;border-top:1px solid #e5e7eb;background:#fff}'
    + '.zbw-input{flex:1;min-width:0;padding:10px 12px;border-radius:12px;border:1px solid #e5e7eb;background:#f9fafb;color:inherit;font-size:13.5px;font-family:inherit;outline:none}'
    + '.zbw-input:focus{border-color:#a78bfa}'
    + '.zbw-send{width:42px;height:42px;border:0;border-radius:12px;background:#7c3aed;color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center}'
    + '.zbw-send:disabled{opacity:.4;cursor:default}.zbw-send svg{width:17px;height:17px}'
    + 'html.dark .zbw-panel{background:#0f172a;color:#e5e7eb;border-color:#1f2937}'
    + 'html.dark .zbw-log{background:#020617}html.dark .zbw-bot{background:#111c2e;color:#e5e7eb;border-color:#1f2937}'
    + 'html.dark .zbw-wa{background:#0f172a;border-color:#1f2937;color:#34d399}'
    + 'html.dark .zbw-form{background:#0f172a;border-color:#1f2937}'
    + 'html.dark .zbw-input{background:#020617;border-color:#1f2937;color:#e5e7eb}'
    + 'html.dark .zbw-err{background:#3f1d1d;border-color:#7f1d1d;color:#fca5a5}';

  var botIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="12" rx="3"/><path d="M12 8V5"/><circle cx="12" cy="3.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="8.5" cy="14" r="1.2" fill="currentColor" stroke="none"/><circle cx="15.5" cy="14" r="1.2" fill="currentColor" stroke="none"/></svg>';
  var sendIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7Z"/></svg>';

  function el(tag, cls, html) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (html !== undefined) node.innerHTML = html;
    return node;
  }

  // The model answers in light markdown (**bold**, "* " bullets). Render the
  // bold safely and turn the bullets into a dot, without injecting any HTML.
  function paintText(node, text) {
    node.textContent = '';
    var parts = String(text).split('**');
    for (var i = 0; i < parts.length; i += 1) {
      var chunk = parts[i].replace(/^\s*\*\s+/gm, '\u2022 ');
      if (!chunk) continue;
      if (i % 2 === 1) {
        var strong = document.createElement('strong');
        strong.textContent = chunk;
        node.appendChild(strong);
      } else {
        node.appendChild(document.createTextNode(chunk));
      }
    }
  }

  function renderLog(log) {
    log.innerHTML = '';
    messages.forEach(function (message) {
      log.appendChild(el('div', 'zbw-msg ' + (message.role === 'user' ? 'zbw-me' : 'zbw-bot'), ''));
      var bubble = log.lastChild;
      if (message.role === 'user') bubble.textContent = message.text;
      else paintText(bubble, message.text);
    });
    if (busy) {
      var typing = el('div', 'zbw-msg zbw-bot');
      typing.textContent = 'بيكتب...';
      log.appendChild(typing);
    }
    if (errorText) {
      var err = el('div', 'zbw-err');
      err.textContent = errorText;
      log.appendChild(err);
    }
    log.scrollTop = log.scrollHeight;
  }

  function build() {
    var style = el('style');
    style.textContent = css;
    document.head.appendChild(style);

    var panel = el('div', 'zbw-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'محادثة مع عقل زازو');
    panel.style.display = 'none';

    var head = el('div', 'zbw-head');
    head.appendChild(el('span', 'zbw-head-ico', botIcon));
    var titles = el('span');
    titles.appendChild(el('span', 'zbw-title', 'عقل زازو'));
    var sub = el('div', 'zbw-sub', 'مساعد الموقع');
    titles.appendChild(sub);
    titles.style.display = 'flex';
    titles.style.flexDirection = 'column';
    head.appendChild(titles);
    var close = el('button', 'zbw-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'إغلاق المحادثة');
    head.appendChild(close);
    panel.appendChild(head);

    var log = el('div', 'zbw-log');
    panel.appendChild(log);

    var wa = el('a', 'zbw-wa', 'تحب تكلمني على واتساب؟');
    wa.href = WHATSAPP;
    wa.target = '_blank';
    wa.rel = 'noopener noreferrer';
    panel.appendChild(wa);

    var form = el('form', 'zbw-form');
    var input = el('input', 'zbw-input');
    input.placeholder = 'اكتب سؤالك...';
    input.setAttribute('aria-label', 'رسالتك');
    input.maxLength = 1500;
    var send = el('button', 'zbw-send', sendIcon);
    send.type = 'submit';
    send.setAttribute('aria-label', 'إرسال');
    form.appendChild(input);
    form.appendChild(send);
    panel.appendChild(form);

    var button = el('button', 'zbw-btn', botIcon);
    button.type = 'button';
    button.setAttribute('aria-label', 'افتح محادثة مع عقل زازو');

    document.body.appendChild(panel);
    document.body.appendChild(button);

    renderLog(log);

    function toggle(open) {
      isOpen = open;
      panel.style.display = open ? 'flex' : 'none';
      button.innerHTML = open ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>' : botIcon;
      button.setAttribute('aria-label', open ? 'إغلاق المحادثة' : 'افتح محادثة مع عقل زازو');
      if (open) { renderLog(log); input.focus(); }
    }

    button.addEventListener('click', function () { toggle(!isOpen); });
    close.addEventListener('click', function () { toggle(false); });

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var text = input.value.trim();
      if (!text || busy) return;
      input.value = '';
      errorText = '';
      messages.push({ role: 'user', text: text });
      busy = true;
      renderLog(log);
      send.disabled = true;

      // Stream the answer: words show up as the model produces them.
      var bubble = el('div', 'zbw-msg zbw-bot');
      var answer = '';
      var started = false;
      log.appendChild(bubble);
      bubble.textContent = 'بيكتب...';
      log.scrollTop = log.scrollHeight;

      function paint(chunk) {
        if (!started) { started = true; }
        answer += chunk;
        paintText(bubble, answer);
        log.scrollTop = log.scrollHeight;
      }

      function done() {
        if (!answer) throw new Error('مفيش رد، جرب تاني');
        messages.push({ role: 'bot', text: answer });
        busy = false;
        send.disabled = false;
        renderLog(log);
        input.focus();
      }

      function fail(message) {
        if (answer) { messages.push({ role: 'bot', text: answer }); }
        else if (bubble.parentNode) { bubble.parentNode.removeChild(bubble); }
        errorText = message;
        busy = false;
        send.disabled = false;
        renderLog(log);
        input.focus();
      }

      fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, session: sessionId(), stream: true })
      }).then(function (response) {
        if (!response.ok) {
          return response.json().catch(function () { return {}; }).then(function (data) {
            throw new Error(data.error || 'حصلت مشكلة مؤقتة');
          });
        }
        // Browsers without a readable stream body fall back to one JSON reply.
        if (!response.body || !response.body.getReader) {
          return response.json().then(function (data) {
            paint(data.answer || data.reply || '');
          });
        }
        var reader = response.body.getReader();
        var decoder = new TextDecoder('utf-8');
        function pump() {
          return reader.read().then(function (result) {
            if (result.done) return;
            paint(decoder.decode(result.value, { stream: true }));
            return pump();
          });
        }
        return pump();
      }).then(done).catch(function (err) {
        fail((err && err.message) || 'حصلت مشكلة في الاتصال، جرب تاني');
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }
})();
