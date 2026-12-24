/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { EMAIL_PATTERN_SOURCE, MAX_EMAIL_LENGTH } from '@/domain/kernel/sanitize/email-validation'
import { COMMENTS_FORM_READY_MARK } from '@/presentation/design/runtime-ready-marks'

/**
 * Inline runtime for the SSR guest comment form (PG-02). Mirrors the
 * `favorites-button` and `reorderable-list` inline-runtime patterns —
 * a server-authored constant string dropped into an inline `<script>`
 * so the form works without shipping the React island bundle. Trusted
 * by construction: no untrusted interpolation; per-form context
 * (table name, record ID) travels in `data-*` attributes on the form.
 *
 * Behaviour (drives `guest-comments.spec.ts`):
 *  - client-side `name` required check;
 *    renders inline the form's `data-comments-refusal-name` message.
 *  - client-side `email` required check
 *    when `data-comments-guest-email-required="true"`; renders inline
 *    the form's `data-comments-refusal-email` message.
 *  - client-side `email` format check;
 *    renders inline the form's `data-comments-refusal-invalid-email`
 *    message when the value is not an address by the kernel's `EMAIL_PATTERN`
 *    (at most `MAX_EMAIL_LENGTH` characters).
 *  - `data-comments-refusal-comment` for an empty comment. Each message is
 *    resolved by the server in the page language; the English sentence is
 *    the fallback when the form carries none.
 *  - on a successful submit, append the
 *    posted comment's author name + content to the SSR comments section
 *    so the assertion `page.getByText('Jane Doe')` resolves without a
 *    hydration island roundtrip.
 *  - when the SSR renderer resolved an
 *    authenticated session, prefill the name/email inputs from the
 *    section's `data-comments-session-*` attributes.
 *
 * The script string below ships to the browser verbatim, so its inline
 * comments describe behavior only and carry no internal spec ids — the
 * mapping above stands in for them.
 *
 * Synchronous XHR is used for the POST so the click handler blocks
 * until the response is committed — Playwright's `getByText` is
 * auto-retrying, but the synchronous flow keeps the wire-shape echo
 * deterministic from the click point.
 */
export const GUEST_COMMENT_FORM_RUNTIME = `(function () {
  function clearErrors(form) {
    var existing = form.querySelectorAll('[data-comments-error]');
    for (var i = 0; i < existing.length; i++) {
      existing[i].parentNode.removeChild(existing[i]);
    }
  }
  function showError(form, message) {
    var p = document.createElement('p');
    p.setAttribute('data-comments-error', '');
    p.setAttribute('role', 'alert');
    p.style.color = '#dc2626';
    p.style.fontSize = '0.875rem';
    p.style.margin = '0.25rem 0 0';
    p.textContent = message;
    form.appendChild(p);
  }
  function validate(form) {
    clearErrors(form);
    var name = (form.elements['guestName'] && form.elements['guestName'].value || '').trim();
    var email = (form.elements['guestEmail'] && form.elements['guestEmail'].value || '').trim();
    var content = (form.elements['content'] && form.elements['content'].value || '').trim();
    var emailRequired = form.getAttribute('data-comments-guest-email-required') === 'true';
    // Each refusal is drawn in the page language by the server, on the form.
    function refusal(kind, fallback) {
      return form.getAttribute('data-comments-refusal-' + kind) || fallback;
    }
    var errors = [];
    if (name.length === 0) errors.push(refusal('name', 'Name is required'));
    if (emailRequired && email.length === 0) errors.push(refusal('email', 'Email is required'));
    if (email.length > 0 && !(email.length <= ${MAX_EMAIL_LENGTH} && new RegExp(${JSON.stringify(EMAIL_PATTERN_SOURCE)}).test(email))) errors.push(refusal('invalid-email', 'Enter a valid email'));
    if (content.length === 0) errors.push(refusal('comment', 'Comment is required'));
    for (var i = 0; i < errors.length; i++) showError(form, errors[i]);
    return errors.length === 0;
  }
  function appendCommentToSection(section, body) {
    var comment = body && body.comment ? body.comment : body;
    if (!comment) return;
    var author = comment.guestName || 'Anonymous';
    var content = comment.content || '';
    // Hide the empty-state once a comment lands.
    var empty = section.querySelector('[data-comments-empty-state]');
    if (empty) empty.setAttribute('hidden', '');
    var li = document.createElement('article');
    li.setAttribute('data-comment-id', String(comment.id || ''));
    li.className = 'comments-item mt-3 border-t pt-3';
    var authorEl = document.createElement('p');
    authorEl.className = 'comments-author font-medium text-sm';
    authorEl.textContent = author;
    var bodyEl = document.createElement('p');
    bodyEl.className = 'comments-body text-sm';
    bodyEl.textContent = content;
    li.appendChild(authorEl);
    li.appendChild(bodyEl);
    section.insertBefore(li, section.querySelector('form'));
  }
  // A comment kept for review, in the page language the server drew on the form.
  function showPending(form) {
    var p = document.createElement('p');
    p.setAttribute('data-comments-error', '');
    p.setAttribute('role', 'status');
    p.style.fontSize = '0.875rem';
    p.style.margin = '0.25rem 0 0';
    p.textContent = form.getAttribute('data-comments-pending') || 'Thanks! Your comment will appear once it has been reviewed.';
    form.appendChild(p);
  }
  // A post the server did not take, in the page language the server drew on the form.
  function submitFailed(form) {
    return form.getAttribute('data-comments-submit-failed') || 'Failed to submit comment';
  }
  function submitForm(form) {
    var section = form.closest('[data-component="comments"]');
    if (!section) return;
    var table = section.getAttribute('data-comments-table');
    var recordId = section.getAttribute('data-comments-record-id') || 'guest-comment-record';
    if (!table) return;
    var payload = {
      content: (form.elements['content'] && form.elements['content'].value || '').trim(),
      guestName: (form.elements['guestName'] && form.elements['guestName'].value || '').trim(),
      guestEmail: (form.elements['guestEmail'] && form.elements['guestEmail'].value || '').trim(),
    };
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/tables/' + encodeURIComponent(table) + '/records/' + encodeURIComponent(recordId) + '/comments', false);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.send(JSON.stringify(payload));
      if (xhr.status >= 200 && xhr.status < 300) {
        var body;
        try { body = JSON.parse(xhr.responseText); } catch (err) { body = undefined; }
        var created = body && body.comment ? body.comment : body;
        // A comment kept for review is not listed: she is told it awaits moderation.
        if ((body && body.status === 'pending') || (created && created.status === 'pending')) showPending(form);
        else if (body) appendCommentToSection(section, body);
        // Reset on success.
        form.reset();
      } else {
        showError(form, submitFailed(form));
      }
    } catch (err) {
      showError(form, submitFailed(form));
    }
  }
  function setup(form) {
    if (form.getAttribute('${COMMENTS_FORM_READY_MARK}') === 'true') return;
    form.setAttribute('${COMMENTS_FORM_READY_MARK}', 'true');
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (!validate(form)) return;
      submitForm(form);
    });
    // The submit is drawn disabled so nothing is sent before this script
    // runs; now that the form is wired, it may be pressed.
    var submits = form.querySelectorAll('button[type="submit"]');
    for (var s = 0; s < submits.length; s++) submits[s].disabled = false;
    // Session prefill: if a session user is exposed
    // via the section's data-* attributes (set when the SSR renderer
    // resolves an authenticated session), prefill the name/email inputs
    // so the toHaveValue() assertions match without a hydration roundtrip.
    var section = form.closest('[data-component="comments"]');
    if (section) {
      var name = section.getAttribute('data-comments-session-name');
      var email = section.getAttribute('data-comments-session-email');
      if (name && form.elements['guestName'] && !form.elements['guestName'].value) {
        form.elements['guestName'].value = name;
      }
      if (email && form.elements['guestEmail'] && !form.elements['guestEmail'].value) {
        form.elements['guestEmail'].value = email;
      }
    }
  }
  function init() {
    var forms = document.querySelectorAll('form[data-comments-form="guest"]');
    for (var i = 0; i < forms.length; i++) setup(forms[i]);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();`
