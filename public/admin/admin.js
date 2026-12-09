// Staff app for the Section 3 quarterly report. Opened from Quickbase.
// All data on screen is written with textContent, never as HTML, because contractor
// names and file names come from a public form.
(function () {
  'use strict';

  var QB_LAUNCH = 'https://byrdsonservices.quickbase.com/db/buskqh26r?a=dbpage&pagename=Section3_Quarterly_Reports.html';
  var MONTHS = ['January - March', 'April - June', 'July - September', 'October - December'];
  var RANGE_ES = ['1 de enero a 31 de marzo', '1 de abril a 30 de junio', '1 de julio a 30 de septiembre', '1 de octubre a 31 de diciembre'];
  var SLOT_LABEL = { business: 'Business self-certification', workers: 'Worker self-certifications', hours: 'Hours worked report' };
  var MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png', zip: 'application/zip' };
  var state = { user: '', checklist: [], period: null, data: null, photoCache: {} };
  var app = document.getElementById('app');

  // ---------- small helpers ----------
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null || c === false) continue;
      (Array.isArray(c) ? c : [c]).forEach(function (x) { if (x != null && x !== false) el.appendChild(typeof x === 'string' ? document.createTextNode(x) : x); });
    }
    return el;
  }
  function link(text, url) { return h('a', { href: url, target: '_blank', rel: 'noopener', text: text }); }
  function fmtDate(v) { var d = new Date(v); return isNaN(d) ? '' : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }); }
  function show() { app.replaceChildren.apply(app, arguments); }
  function latin(s) { return String(s || '').replace(/[^\x20-\x7E -ÿ]/g, '?'); }

  async function api(action, body, query) {
    var qs = new URLSearchParams(Object.assign({ a: action }, query || {})).toString();
    var r = await fetch('/api/admin?' + qs, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
    var j = await r.json().catch(function () { return {}; });
    if (r.status === 401) { gate(); throw new Error('sign_in_required'); }
    if (!r.ok || !j.ok) throw new Error(j.detail || j.error || ('error ' + r.status));
    return j;
  }
  function pq() { return { y: state.period.y, q: state.period.q }; }

  function putToDrive(url, blob, mime, onProgress) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open('PUT', url);
      x.setRequestHeader('Content-Type', mime);
      if (onProgress) x.upload.onprogress = function (e) { if (e.lengthComputable) onProgress(Math.round(e.loaded / e.total * 100)); };
      x.onload = function () {
        var id = '';
        try { id = JSON.parse(x.responseText).id || ''; } catch (e) { /* not JSON */ }
        if (x.status >= 200 && x.status < 300 && id) resolve(id); else reject(new Error('Drive upload failed (' + x.status + ')'));
      };
      x.onerror = function () { reject(new Error('Network error during upload')); };
      x.send(blob);
    });
  }

  // Upload one or more named files to the quarter's staff folder. Returns Drive file IDs.
  async function uploadNamed(folder, items, onStep) {
    var res = await api('upload_links', Object.assign({ folder: folder, files: items.map(function (i) { return { name: i.name, ext: i.ext }; }) }, pq()));
    var ids = [];
    for (var i = 0; i < items.length; i++) {
      if (onStep) onStep(i + 1, items.length);
      ids.push(await putToDrive(res.links[i].url, items[i].blob, MIME[items[i].ext]));
    }
    return { ids: ids, names: res.links.map(function (l) { return l.name; }) };
  }

  async function signed(ids) {
    var out = {};
    for (var i = 0; i < ids.length; i += 200) {
      var r = await api('sign', Object.assign({ ids: ids.slice(i, i + 200) }, pq()));
      Object.assign(out, r.urls);
    }
    return out;
  }
  async function download(url) {
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        var r = await fetch(url);
        if (r.ok) return new Uint8Array(await r.arrayBuffer());
      } catch (e) { /* retry once */ }
    }
    throw new Error('Could not download a file from Drive');
  }
  function kind(bytes) {
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf';
    if (bytes[0] === 0xFF && bytes[1] === 0xD8) return 'jpg';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return 'png';
    return '';
  }
  function extOf(file) {
    var byType = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
    if (byType[file.type]) return byType[file.type];
    var m = /\.(pdf|jpe?g|png)$/i.exec(file.name);
    return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : '';
  }

  // ---------- sign-in gate ----------
  function gate(message) {
    document.getElementById('who').textContent = '';
    show(h('div', { class: 'panel gate' },
      h('div', { class: 'eyebrow', text: 'Staff only' }),
      h('h1', { text: 'Sign in through Quickbase' }),
      h('p', { class: 'sub', text: message || 'This page opens only from Quickbase, for signed-in Quickbase users.' }),
      h('a', { class: 'btn', href: QB_LAUNCH, text: 'Open from Quickbase \u2192' })));
  }

  // Second step when Google sign-in is switched on: connect a company Google account.
  function googleGate(g) {
    var slot = h('div', { style: 'display:flex;justify-content:center;margin-top:14px' });
    var msg = h('p', { class: 'status' });
    show(h('div', { class: 'panel gate' },
      h('div', { class: 'eyebrow', text: 'One more step' }),
      h('h1', { text: 'Connect your Byrdson Google account' }),
      h('p', { class: 'sub', text: 'Sign in with your @' + g.domain + ' Google account to open the quarterly reports.' }),
      slot, msg));
    var s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = function () {
      window.google.accounts.id.initialize({
        client_id: g.clientId, hd: g.domain, auto_select: false,
        callback: async function (resp) {
          msg.className = 'status'; msg.textContent = 'Checking your account...';
          var r = await fetch('/api/admin?a=google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential: resp.credential }) });
          if (r.ok) return start();
          msg.className = 'status err'; msg.textContent = 'That Google account is not allowed. Use your @' + g.domain + ' account.';
        },
      });
      window.google.accounts.id.renderButton(slot, { theme: 'filled_blue', size: 'large', text: 'signin_with', shape: 'pill' });
    };
    s.onerror = function () { msg.className = 'status err'; msg.textContent = 'Could not load Google sign-in. Check your connection and reload.'; };
    document.head.appendChild(s);
  }

  async function start() {
    var hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    var pass = hash.get('pass');
    if (pass) {
      history.replaceState(null, '', location.pathname);
      var r = await fetch('/api/admin?a=login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pass: pass, user: hash.get('u') || '' }) });
      if (!r.ok) return gate('Quickbase did not accept the pass. Open the page again from Quickbase. If it keeps failing, your Quickbase role may not have access to the Section 3 Reports table.');
    }
    var info;
    try { info = await api('session_info'); } catch (e) { return; }
    state.user = info.user; state.checklist = info.checklist;
    document.getElementById('who').textContent = info.user || 'Signed in';
    if (info.google && info.google.required && !info.google.done) return googleGate(info.google);
    home();
  }

  // ---------- home: quarters ----------
  async function home() {
    state.period = null;
    show(h('div', { class: 'panel' }, 'Loading quarters...'));
    var res;
    try { res = await api('periods'); } catch (e) { return fail(e); }
    var kids = [h('h2', { class: 'section', text: 'Select a Quarter' }), h('p', { class: 'sub', text: 'Each panel opens that quarter: what subcontractors submitted and the document checklist.' })];
    var year = null; var grid = null;
    res.periods.forEach(function (p) {
      if (p.y !== year) { year = p.y; kids.push(h('div', { class: 'year', text: String(p.y) })); grid = h('div', { class: 'grid' }); kids.push(grid); }
      grid.appendChild(h('div', { class: 'panel feature' },
        h('div', null,
          h('div', { class: 'eyebrow', text: 'Quarter ' + p.q + ' \u00b7 ' + p.y }),
          h('h3', { class: 'big', text: MONTHS[p.q - 1] }),
          h('div', { class: 'meta', text: p.submissions + ' submission' + (p.submissions === 1 ? '' : 's') + ' from ' + p.contractors + ' subcontractor' + (p.contractors === 1 ? '' : 's') })),
        h('button', { class: 'btn period', text: 'Open Quarter \u2192', onclick: function () { openPeriod(p.y, p.q); } })));
    });
    show.apply(null, kids);
  }
  function fail(e) {
    if (String(e.message) === 'sign_in_required') return;
    show(h('div', { class: 'panel' }, h('h2', { text: 'Something went wrong' }), h('p', { class: 'status err', text: String(e.message || e) }),
      h('button', { class: 'btn ghost', text: 'Back to quarters', onclick: home })));
  }

  // ---------- one quarter ----------
  function groups(reports) {
    var map = new Map();
    reports.forEach(function (r) {
      var k = r.contractor.toLowerCase();
      if (!map.has(k)) map.set(k, { name: r.contractor, subs: [] });
      map.get(k).subs.push(r); // already newest first per contractor
    });
    return Array.from(map.values());
  }

  async function openPeriod(y, q) {
    state.period = { y: y, q: q };
    show(h('div', { class: 'panel' }, 'Loading quarter...'));
    try { state.data = await api('period', null, { y: y, q: q }); } catch (e) { return fail(e); }
    renderPeriod();
  }

  function renderPeriod() {
    var d = state.data; var y = d.y; var q = d.q;
    var gs = groups(d.reports);
    var subs = h('div', { class: 'panel' }, h('div', { class: 'eyebrow', text: 'Step 1' }), h('h2', { text: 'Subcontractors Submitted Files' }));
    if (!gs.length) subs.appendChild(h('p', { class: 'meta', text: 'No submissions for this quarter yet.' }));
    gs.forEach(function (g) {
      var body = h('div', { class: 'body' });
      g.subs.forEach(function (r, i) {
        var list = h('ul', { class: 'files' });
        r.files.forEach(function (f) { list.appendChild(h('li', null, link(SLOT_LABEL[f.slot] + (r.files.filter(function (x) { return x.slot === f.slot; }).length > 1 ? ' ' + f.n : ''), f.url))); });
        if (r.signature) list.appendChild(h('li', null, link('Signature', r.signature)));
        body.appendChild(h('div', { style: i ? 'margin-top:12px;padding-top:10px;border-top:1px dashed var(--line)' : '' },
          h('div', null, h('b', { text: 'Submitted ' + fmtDate(r.created) }), ' ', h('span', { class: 'tag', text: i ? 'Earlier submission' : (r.status || 'Pending Review') })),
          h('div', { class: 'meta', text: [r.rep, r.email, r.phone].filter(Boolean).join(' | ') }),
          h('div', { class: 'meta', text: 'Total workers: ' + (r.totalWorkers == null ? '' : r.totalWorkers) + ' | Cases worked: ' + (r.casesWorked == null ? '' : r.casesWorked) }),
          list,
          r.folder ? h('div', { style: 'margin-top:4px' }, link('Open Drive folder', r.folder)) : null));
      });
      var count = g.subs[0].files.length;
      subs.appendChild(h('details', { class: 'sc' }, h('summary', null, h('span', { text: g.name }), h('span', { class: 'meta', text: count + ' file' + (count === 1 ? '' : 's') + (g.subs.length > 1 ? ' | ' + g.subs.length + ' submissions' : '') })), body));
    });

    var check = h('div', { class: 'panel' }, h('div', { class: 'eyebrow', text: 'Step 2' }), h('h2', { text: 'Document Checklist' }));
    state.checklist.forEach(function (c, i) {
      var docs = d.docs.filter(function (x) { return x.item === c.item; });
      var doc = docs[0];
      var info = h('div', null, h('h3', { text: c.title }));
      if (c.kind === 'upload') {
        // Every file added stays on the list. Each one has its own Remove.
        docs.slice().reverse().forEach(function (x) {
          info.appendChild(h('div', { class: 'meta filerow' }, link(x.fileName || 'Open file', x.url), ' | ' + fmtDate(x.created) + (x.by ? ' | ' + x.by : '') + ' ',
            h('button', { class: 'linkbtn', text: 'Remove', onclick: function () { removeDoc(x); } })));
        });
        if (!docs.length) info.appendChild(h('div', { class: 'meta', text: 'Add one or more files (PDF, JPG or PNG).' }));
      } else if (doc) info.appendChild(h('div', { class: 'meta' }, link(doc.fileName || 'Open file', doc.url), ' | ' + fmtDate(doc.created) + (doc.by ? ' | ' + doc.by : '')));
      else if (c.kind === 'merge') info.appendChild(h('div', { class: 'meta', text: 'Merges the latest submission from each subcontractor into one PDF (' + gs.length + ' subcontractor' + (gs.length === 1 ? '' : 's') + ').' }));
      else info.appendChild(h('div', { class: 'meta', text: d.cases.total ? d.cases.withPhoto + ' of ' + d.cases.total + ' cases have a photo.' : 'Case list not opened yet.' }));
      var acts = h('div', { class: 'acts' }, h('span', { class: 'tag ' + (doc ? 'ok' : 'miss'), text: doc ? (c.kind === 'upload' && docs.length > 1 ? docs.length + ' files' : 'On file') : 'Missing' }));
      if (c.kind === 'merge') acts.appendChild(h('button', { class: 'btn', text: doc ? 'Merge again' : 'Merge', disabled: !gs.length, onclick: function (e) { merge(e.target); } }));
      if (c.kind === 'cases') acts.appendChild(h('button', { class: 'btn', text: 'Open case list', onclick: openCases }));
      if (c.kind === 'upload') {
        var input = h('input', { type: 'file', multiple: true, accept: 'application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png', hidden: true, onchange: function (e) { var fs = Array.from(e.target.files); e.target.value = ''; manualUpload(c, fs, docs.length, btn); } });
        var btn = h('button', { class: 'btn', text: doc ? 'Add files' : 'Upload', onclick: function () { input.click(); } });
        acts.appendChild(input); acts.appendChild(btn);
      }
      if (doc && c.kind !== 'upload') acts.appendChild(h('button', { class: 'btn danger', text: 'Remove', onclick: function () { removeDoc(doc); } }));
      check.appendChild(h('div', { class: 'item' }, h('div', { class: 'num', text: (i + 1) + '.' }), info, acts));
    });
    check.appendChild(h('div', { class: 'zipbar' },
      h('div', { class: 'meta', text: d.docs.length ? 'Email every file on this checklist to yourself as one zip file' + (state.user ? ' (' + state.user + ').' : '.') : 'Nothing on the checklist to email yet.' }),
      h('button', { class: 'btn ghost', text: 'Email documents as zip', disabled: !d.docs.length, onclick: function (e) { emailZip(e.target); } })));
    check.appendChild(h('p', { class: 'status', id: 'checkStatus' }));

    show(h('button', { class: 'back', text: '\u2190 Back to quarters', onclick: home }),
      h('h2', { class: 'section', text: 'Quarter ' + q + ' ' + y }), h('p', { class: 'sub', text: MONTHS[q - 1] + ' ' + y }), subs, check);
  }
  function setStatus(text, err) { var el = document.getElementById('checkStatus'); if (el) { el.textContent = text; el.className = 'status' + (err ? ' err' : ''); } }
  async function reload() { state.data = await api('period', null, pq()); renderPeriod(); }

  // Adds files to a checklist item. Files already on the item stay.
  async function manualUpload(c, files, have, btn) {
    if (!files.length) return;
    if (files.some(function (f) { return !extOf(f); })) return setStatus('Only PDF, JPG or PNG files are accepted.', true);
    btn.disabled = true;
    try {
      var items = files.map(function (f, i) { var n = have + i + 1; return { name: c.title + (n > 1 ? ' (' + n + ')' : ''), ext: extOf(f), blob: f }; });
      var up = await uploadNamed('checklist', items, function (n, total) { setStatus('Uploading file ' + n + ' of ' + total + '...'); });
      for (var i = 0; i < items.length; i++) await api('doc_save', Object.assign({ item: c.item, fileId: up.ids[i], fileName: up.names[i] }, pq()));
      await reload(); setStatus(files.length + (files.length === 1 ? ' file' : ' files') + ' added to ' + c.title + '.');
    } catch (e) { btn.disabled = false; setStatus(String(e.message || e), true); }
  }
  async function removeDoc(doc) {
    try { await api('doc_remove', Object.assign({ rid: doc.rid }, pq())); await reload(); setStatus('Removed from the checklist. The file is still in Drive.'); }
    catch (e) { setStatus(String(e.message || e), true); }
  }

  // ---------- email the checklist as a zip ----------
  async function emailZip(btn) {
    var y = state.period.y; var q = state.period.q;
    var docs = state.data.docs.filter(function (x) { return x.fileId; });
    if (!docs.length) return;
    btn.disabled = true;
    try {
      setStatus('Collecting ' + docs.length + ' file' + (docs.length === 1 ? '' : 's') + '...');
      var urls = await signed(docs.map(function (x) { return x.fileId; }));
      var zip = new window.JSZip();
      var used = {}; var names = []; var lost = [];
      for (var i = 0; i < docs.length; i++) {
        var doc = docs[i];
        setStatus('Adding file ' + (i + 1) + ' of ' + docs.length + ' to the zip...');
        try {
          var bytes = await download(urls[doc.fileId]);
          var name = String(doc.fileName || ('Document ' + (i + 1))).replace(/[\\/:*?"<>|]/g, '_');
          if (used[name.toLowerCase()]) { var dot = name.lastIndexOf('.'); name = (dot > 0 ? name.slice(0, dot) : name) + ' (' + (i + 1) + ')' + (dot > 0 ? name.slice(dot) : ''); }
          used[name.toLowerCase()] = true;
          zip.file(name, bytes); names.push(name);
        } catch (e) { lost.push(doc.fileName || doc.item); }
      }
      if (!names.length) throw new Error('None of the files could be downloaded from Drive.');
      setStatus('Building the zip...');
      var blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      setStatus('Saving the zip to Drive...');
      var up = await uploadNamed('checklist', [{ name: 'Section 3 Quarterly Report Q' + q + ' ' + y + ' - Documents', ext: 'zip', blob: blob }]);
      setStatus('Sending the email...');
      var r = await api('email_zip', Object.assign({ fileId: up.ids[0], files: names }, pq()));
      btn.disabled = false;
      setStatus('Email sent to ' + r.to + (r.attached ? ' with the zip attached (' : '. The zip was too large to attach, so the email has a Drive link (') + names.length + ' file' + (names.length === 1 ? '' : 's') + ').'
        + (lost.length ? ' Left out because they could not be downloaded: ' + lost.join(', ') : ''), !!lost.length);
    } catch (e) {
      btn.disabled = false;
      var m = String(e.message || e);
      setStatus(m === 'no_company_email' ? 'Your Byrdson email address is not known for this session. Open the page again from Quickbase.' : m === 'email_failed' ? 'The zip was saved to Drive, but the email could not be sent.' : m, true);
    }
  }

  // ---------- merge subcontractor documents ----------
  async function merge(btn) {
    var PDF = window.PDFLib;
    var gs = groups(state.data.reports);
    var y = state.period.y; var q = state.period.q;
    btn.disabled = true;
    try {
      var wanted = [];
      gs.forEach(function (g) { g.subs[0].files.forEach(function (f) { wanted.push(f.id); }); });
      if (!wanted.length) throw new Error('There are no files to merge.');
      setStatus('Preparing ' + wanted.length + ' files...');
      var urls = await signed(wanted);
      var out = await PDF.PDFDocument.create();
      var font = await out.embedFont(PDF.StandardFonts.Helvetica);
      var bold = await out.embedFont(PDF.StandardFonts.HelveticaBold);
      var done = 0; var skipped = [];
      for (var gi = 0; gi < gs.length; gi++) {
        var g = gs[gi]; var r = g.subs[0];
        var cover = out.addPage([612, 792]);
        cover.drawText('Section 3 Supporting Documents', { x: 60, y: 660, size: 13, font: font, color: PDF.rgb(0.35, 0.4, 0.46) });
        cover.drawText(latin(g.name).slice(0, 60), { x: 60, y: 620, size: 24, font: bold, color: PDF.rgb(0.122, 0.22, 0.392) });
        cover.drawText('Quarter ' + q + ' ' + y + ' (' + MONTHS[q - 1] + ')', { x: 60, y: 590, size: 13, font: font });
        cover.drawText('Submitted ' + fmtDate(r.created) + (r.rep ? ' by ' + latin(r.rep).slice(0, 50) : ''), { x: 60, y: 570, size: 11, font: font });
        var ty = 530;
        r.files.forEach(function (f) { cover.drawText('- ' + SLOT_LABEL[f.slot] + ' ' + f.n, { x: 70, y: ty, size: 11, font: font }); ty -= 16; });
        for (var fi = 0; fi < r.files.length; fi++) {
          var f = r.files[fi];
          done += 1; setStatus('Merging file ' + done + ' of ' + wanted.length + ' (' + g.name + ')...');
          try {
            if (!urls[f.id]) throw new Error('no link');
            var bytes = await download(urls[f.id]);
            var k = kind(bytes);
            if (k === 'pdf') {
              var src = await PDF.PDFDocument.load(bytes, { ignoreEncryption: true });
              (await out.copyPages(src, src.getPageIndices())).forEach(function (p) { out.addPage(p); });
            } else if (k === 'jpg' || k === 'png') {
              var img = k === 'jpg' ? await out.embedJpg(bytes) : await out.embedPng(bytes);
              var page = out.addPage([612, 792]);
              var s = Math.min(552 / img.width, 732 / img.height, 1);
              page.drawImage(img, { x: (612 - img.width * s) / 2, y: (792 - img.height * s) / 2, width: img.width * s, height: img.height * s });
            } else throw new Error('unknown type');
          } catch (e) { skipped.push(g.name + ': ' + SLOT_LABEL[f.slot] + ' ' + f.n); }
        }
      }
      setStatus('Saving the merged PDF to Drive...');
      var c = state.checklist.filter(function (x) { return x.kind === 'merge'; })[0];
      var blob = new Blob([await out.save()], { type: 'application/pdf' });
      var up = await uploadNamed('checklist', [{ name: c.title, ext: 'pdf', blob: blob }]);
      await api('doc_save', Object.assign({ item: c.item, fileId: up.ids[0], fileName: up.names[0] }, pq()));
      await reload();
      setStatus(skipped.length ? 'Merged, but ' + skipped.length + ' file(s) could not be read and were left out: ' + skipped.join('; ') : 'Merged PDF saved (' + wanted.length + (wanted.length === 1 ? ' file, ' : ' files, ') + gs.length + (gs.length === 1 ? ' subcontractor).' : ' subcontractors).'), !!skipped.length);
    } catch (e) { btn.disabled = false; setStatus(String(e.message || e), true); }
  }

  // ---------- case progress ----------
  var cases = [];
  function closeModal() { document.getElementById('modalRoot').replaceChildren(); reload().catch(function () {}); }
  function cStatus(text, err) { var el = document.getElementById('caseStatus'); if (el) { el.textContent = text; el.className = 'status' + (err ? ' err' : ''); } }

  async function openCases() {
    var root = document.getElementById('modalRoot');
    root.replaceChildren(h('div', { class: 'modal' }, h('div', { class: 'sheet' }, 'Loading cases...')));
    try {
      var res = await api('cases', null, pq());
      cases = res.cases;
      renderCases(res.loadedFromCanopy ? res.loadedFromCanopy + ' cases loaded from Canopy.' : '');
    } catch (e) { root.replaceChildren(h('div', { class: 'modal' }, h('div', { class: 'sheet' }, h('p', { class: 'status err', text: String(e.message || e) }), h('button', { class: 'btn ghost', text: 'Close', onclick: closeModal })))); }
  }

  function renderCases(note) {
    var y = state.period.y; var q = state.period.q;
    var withPhoto = cases.filter(function (c) { return c.photoId; }).length;
    var body = h('tbody');
    cases.forEach(function (c) {
      var input = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: function (e) { var f = e.target.files[0]; e.target.value = ''; if (f) savePhotos([{ c: c, file: f }]); } });
      var cached = state.photoCache[c.rid];
      var photo = h('td', null,
        cached ? h('img', { class: 'thumb', src: cached.url, alt: '' }) : null, cached ? ' ' : null,
        c.photoId ? link('View', c.photoUrl) : h('span', { class: 'tag miss', text: 'No photo' }));
      body.appendChild(h('tr', null, h('td', { text: c.caseId }), h('td', { text: c.scope }), h('td', { text: c.goal }), photo,
        h('td', null, h('div', { class: 'acts' }, input,
          h('button', { class: 'btn ghost', text: c.photoId ? 'Replace photo' : 'Upload photo', onclick: function () { input.click(); } }),
          h('button', { class: 'btn danger', text: 'Delete', onclick: function () { removeCase(c); } })))));
    });
    var bulk = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: function (e) { var fs = Array.from(e.target.files); e.target.value = ''; bulkPhotos(fs); } });
    var id = h('input', { type: 'text', placeholder: 'Case ID, for example PR-R3-12345', size: 30 });
    var scope = h('input', { type: 'text', placeholder: 'Scope type (optional)', size: 18 });
    var goal = h('input', { type: 'text', placeholder: 'Milestone goal (optional)', size: 20 });
    var sheet = h('div', { class: 'sheet' },
      h('div', { style: 'display:flex;justify-content:space-between;gap:10px;align-items:flex-start' },
        h('div', null, h('div', { class: 'eyebrow', text: 'Case Progress' }), h('h2', { text: 'Quarter ' + q + ' ' + y + ' case list' }), h('div', { class: 'meta', text: cases.length + ' cases | ' + withPhoto + ' with a photo | ' + (cases.length - withPhoto) + ' still need one' })),
        h('button', { class: 'btn ghost', text: 'Close', onclick: closeModal })),
      h('div', { class: 'bar' }, bulk,
        h('button', { class: 'btn', text: 'Generate Case Progress PDF', disabled: !cases.length, onclick: function (e) { generate(e.target); } }),
        h('button', { class: 'btn ghost', text: 'Upload photos by file name', onclick: function () { bulk.click(); } }),
        h('button', { class: 'btn ghost', text: 'Refresh from Canopy', onclick: refreshCases })),
      h('div', { class: 'meta', text: 'Upload photos by file name: pick many photos at once. A photo is matched to a case when its file name contains the Case ID, for example PR-R3-12345.jpg.' }),
      h('div', { class: 'bar' }, id, scope, goal, h('button', { class: 'btn ghost', text: 'Add case', onclick: function () { addCase(id.value, scope.value, goal.value); } })),
      h('p', { class: 'status', id: 'caseStatus', text: note || '' }),
      h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null, h('th', { text: 'Case ID' }), h('th', { text: 'Scope Type' }), h('th', { text: 'Current Milestone Goal' }), h('th', { text: 'Photo' }), h('th', { text: '' }))), body)));
    document.getElementById('modalRoot').replaceChildren(h('div', { class: 'modal' }, sheet));
  }

  async function addCase(caseId, scope, goal) {
    if (!caseId.trim()) return cStatus('Type a Case ID first.', true);
    try { cStatus('Adding...'); var r = await api('case_add', Object.assign({ caseId: caseId, scope: scope, goal: goal }, pq())); cases = r.cases; renderCases(caseId.trim() + ' added.'); }
    catch (e) { cStatus(String(e.message || e), true); }
  }
  async function removeCase(c) {
    try { await api('case_remove', Object.assign({ rid: c.rid }, pq())); cases = cases.filter(function (x) { return x.rid !== c.rid; }); renderCases(c.caseId + ' deleted from this report.'); }
    catch (e) { cStatus(String(e.message || e), true); }
  }
  async function refreshCases() {
    try { cStatus('Checking Canopy...'); var r = await api('cases_sync', pq()); cases = r.cases; renderCases(r.changed ? r.changed + ' case(s) added or updated from Canopy.' : 'Already up to date with Canopy.'); }
    catch (e) { cStatus(String(e.message || e), true); }
  }

  // Shrink a phone photo so the report stays a reasonable size.
  async function shrink(file) {
    var bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { bmp = await createImageBitmap(file); }
    var s = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
    var c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return new Promise(function (resolve, reject) { c.toBlob(function (b) { b ? resolve(b) : reject(new Error('Could not read the photo')); }, 'image/jpeg', 0.82); });
  }

  async function savePhotos(pairs) {
    var saved = 0;
    try {
      for (var i = 0; i < pairs.length; i += 15) {
        var chunk = pairs.slice(i, i + 15);
        var items = [];
        for (var j = 0; j < chunk.length; j++) {
          cStatus('Preparing photo ' + (i + j + 1) + ' of ' + pairs.length + '...');
          items.push({ name: chunk[j].c.caseId, ext: 'jpg', blob: await shrink(chunk[j].file) });
        }
        var up = await uploadNamed('photos', items, function (n) { cStatus('Uploading photo ' + (i + n) + ' of ' + pairs.length + '...'); });
        for (var k = 0; k < chunk.length; k++) {
          var c = chunk[k].c;
          await api('case_photo', Object.assign({ rid: c.rid, fileId: up.ids[k] }, pq()));
          c.photoId = up.ids[k]; c.photoUrl = 'https://drive.google.com/file/d/' + up.ids[k] + '/view';
          if (state.photoCache[c.rid]) URL.revokeObjectURL(state.photoCache[c.rid].url);
          state.photoCache[c.rid] = { id: up.ids[k], blob: items[k].blob, url: URL.createObjectURL(items[k].blob) };
          saved += 1;
        }
      }
      renderCases(saved + ' photo' + (saved === 1 ? '' : 's') + ' saved.');
    } catch (e) { renderCases(''); cStatus((saved ? saved + ' saved, then: ' : '') + String(e.message || e), true); }
  }

  function bulkPhotos(files) {
    if (!files.length) return;
    var norm = function (s) { return s.toLowerCase().replace(/[^a-z0-9]/g, ''); };
    // Longest Case IDs first so "PR-R3-12345 (BR)" wins over "PR-R3-12345".
    var byLen = cases.slice().sort(function (a, b) { return b.caseId.length - a.caseId.length; });
    var pairs = []; var unmatched = []; var used = {};
    files.forEach(function (f) {
      var n = norm(f.name.replace(/\.[^.]+$/, ''));
      var hit = byLen.filter(function (c) { return !used[c.rid] && norm(c.caseId) && n.indexOf(norm(c.caseId)) >= 0; })[0];
      if (hit) { used[hit.rid] = true; pairs.push({ c: hit, file: f }); } else unmatched.push(f.name);
    });
    if (!pairs.length) return cStatus('No file names matched a Case ID. Not matched: ' + unmatched.slice(0, 8).join(', '), true);
    savePhotos(pairs).then(function () { if (unmatched.length) cStatus(pairs.length + ' matched and saved. Not matched: ' + unmatched.slice(0, 8).join(', ') + (unmatched.length > 8 ? ' and ' + (unmatched.length - 8) + ' more' : ''), true); });
  }

  // Build the Case Progress PDF in the same layout as the Excel template:
  // title, date range, then Case ID | Scope Type | Current Milestone Goal | Foto del Proyecto, 7 cases per page.
  async function generate(btn) {
    var PDF = window.PDFLib;
    var y = state.period.y; var q = state.period.q;
    var missing = cases.filter(function (c) { return !c.photoId; }).length;
    if (missing && !window.confirm(missing + ' of ' + cases.length + ' cases have no photo. Generate the report anyway? Those rows will have an empty photo box.')) return;
    btn.disabled = true;
    try {
      var need = cases.filter(function (c) { return c.photoId && !(state.photoCache[c.rid] && state.photoCache[c.rid].id === c.photoId); });
      var urls = need.length ? await signed(need.map(function (c) { return c.photoId; })) : {};
      var bytesFor = {}; var next = 0; var got = 0; var lost = [];
      async function worker() {
        while (next < need.length) {
          var c = need[next++];
          try { bytesFor[c.rid] = await download(urls[c.photoId]); } catch (e) { lost.push(c.caseId); }
          got += 1; cStatus('Loading photos ' + got + ' of ' + need.length + '...');
        }
      }
      await Promise.all([worker(), worker(), worker()]);
      cStatus('Building the PDF...');
      var doc = await PDF.PDFDocument.create();
      var font = await doc.embedFont(PDF.StandardFonts.Helvetica);
      var bold = await doc.embedFont(PDF.StandardFonts.HelveticaBold);
      var W = 612; var H = 792; var M = 40; var cols = [125, 115, 140, 152]; var heads = ['Case ID', 'Scope Type', 'Current Milestone Goal', 'Foto del Proyecto'];
      var logo = null;
      try { var lr = await fetch('/img/byrdson-logo.jpg'); if (lr.ok) logo = await doc.embedJpg(new Uint8Array(await lr.arrayBuffer())); } catch (e) { logo = null; }
      var logoH = logo ? 46 : 0; var logoGap = logo ? 12 : 0;
      var perPage = 7; var headH = 26; var top = H - M - 54 - logoH - logoGap;
      var rowH = Math.min(88, Math.floor((top - headH - 40) / perPage));
      var capH = bold.heightAtSize(10, { descender: false });
      var line = PDF.rgb(0.6, 0.64, 0.7);
      var pages = Math.max(1, Math.ceil(cases.length / perPage));
      for (var p = 0; p < pages; p++) {
        var page = doc.addPage([W, H]);
        var t1 = 'Reporte Trimestral ' + y;
        var ty = H - M - logoH - logoGap;
        if (logo) { var lw = logo.width * (logoH / logo.height); page.drawImage(logo, { x: (W - lw) / 2, y: H - M - logoH, width: lw, height: logoH }); }
        page.drawText(t1, { x: (W - bold.widthOfTextAtSize(t1, 15)) / 2, y: ty - 14, size: 15, font: bold });
        page.drawText(RANGE_ES[q - 1], { x: (W - font.widthOfTextAtSize(RANGE_ES[q - 1], 12)) / 2, y: ty - 32, size: 12, font: font });
        var x = M;
        page.drawRectangle({ x: M, y: top - headH, width: W - 2 * M, height: headH, color: PDF.rgb(0.9, 0.93, 0.96), borderColor: line, borderWidth: 0.8 });
        heads.forEach(function (t, i) {
          page.drawText(t, { x: x + (cols[i] - bold.widthOfTextAtSize(t, 10)) / 2, y: top - headH + (headH - capH) / 2, size: 10, font: bold });
          x += cols[i];
          if (i < heads.length - 1) page.drawLine({ start: { x: x, y: top - headH }, end: { x: x, y: top }, thickness: 0.8, color: line });
        });
        var rows = cases.slice(p * perPage, (p + 1) * perPage);
        for (var r = 0; r < rows.length; r++) {
          var c = rows[r]; var ry = top - headH - (r + 1) * rowH;
          page.drawRectangle({ x: M, y: ry, width: W - 2 * M, height: rowH, borderColor: line, borderWidth: 0.8 });
          var cx = M;
          [c.caseId, c.scope, c.goal].forEach(function (t, i) {
            page.drawText(latin(t).slice(0, 26), { x: cx + 6, y: ry + rowH / 2 - 4, size: 10, font: font });
            cx += cols[i];
            page.drawLine({ start: { x: cx, y: ry }, end: { x: cx, y: ry + rowH }, thickness: 0.8, color: line });
          });
          var cache = state.photoCache[c.rid];
          var bytes = bytesFor[c.rid] || (cache && cache.id === c.photoId ? new Uint8Array(await cache.blob.arrayBuffer()) : null);
          if (bytes) {
            try {
              var k = kind(bytes);
              var img = k === 'png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
              var s = Math.min((cols[3] - 10) / img.width, (rowH - 10) / img.height);
              page.drawImage(img, { x: cx + (cols[3] - img.width * s) / 2, y: ry + (rowH - img.height * s) / 2, width: img.width * s, height: img.height * s });
            } catch (e) { lost.push(c.caseId); }
          }
        }
        var pn = String(p + 1);
        page.drawText(pn, { x: (W - font.widthOfTextAtSize(pn, 9)) / 2, y: 22, size: 9, font: font });
      }
      cStatus('Saving the PDF to Drive...');
      var now = new Date();
      var stamp = now.getFullYear() + '_' + String(now.getMonth() + 1).padStart(2, '0') + '_' + String(now.getDate()).padStart(2, '0');
      var blob = new Blob([await doc.save()], { type: 'application/pdf' });
      var up = await uploadNamed('checklist', [{ name: 'Byrdson Services LLC - Case Progress ' + stamp, ext: 'pdf', blob: blob }]);
      await api('doc_save', Object.assign({ item: 'Case Progress', fileId: up.ids[0], fileName: up.names[0] }, pq()));
      btn.disabled = false;
      cStatus('Case Progress PDF saved to Drive and added to the checklist (' + cases.length + ' cases, ' + pages + (pages === 1 ? ' page' : ' pages') + ').' + (lost.length ? ' Photos that could not be loaded: ' + lost.join(', ') : ''), !!lost.length);
    } catch (e) { btn.disabled = false; cStatus(String(e.message || e), true); }
  }

  window.addEventListener('hashchange', function () { if (/pass=/.test(location.hash)) start().catch(fail); });
  start().catch(fail);
})();
