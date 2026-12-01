import React, { useLayoutEffect, useRef, useState } from 'react';

import FileViewer from './FileViewer.jsx';
import { Btn, ErrorText } from '../ui.jsx';
const imageKey = /^f_[a-f0-9-]{36}$/i;
const rasterType = (value) =>
  /^image\/(png|jpeg|webp|gif|bmp|avif)$/.test(value || '') ? value : 'image/png';
const imageWidth = (v) => Math.max(40, Math.min(4096, parseInt(v, 10) || 480));
const tags = new Set([
  'B',
  'STRONG',
  'I',
  'EM',
  'U',
  'MARK',
  'BR',
  'DIV',
  'P',
  'UL',
  'OL',
  'LI',
  'FONT',
  'SPAN',
]);
const fonts = ['Arial', 'Georgia', 'Verdana', 'Courier New'];
function safeFragment(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  function copy(source, parent) {
    for (const node of source.childNodes) {
      if (node.nodeType === 3) {
        parent.append(document.createTextNode(node.data));
        continue;
      }
      if (node.nodeType !== 1 || ['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT'].includes(node.tagName))
        continue;
      if (node.tagName === 'IMG' && imageKey.test(node.dataset.noteImage || '')) {
        const image = document.createElement('img');
        image.dataset.noteImage = node.dataset.noteImage;
        image.dataset.noteMime = rasterType(node.dataset.noteMime);
        image.alt = 'Screenshot';
        image.width = imageWidth(node.getAttribute('width'));
        parent.append(image);
        continue;
      }
      if (!tags.has(node.tagName)) {
        copy(node, parent);
        continue;
      }
      const el = document.createElement(node.tagName);
      if (node.tagName === 'FONT') {
        if (fonts.includes(node.face)) el.face = node.face;
        if (/^[1-7]$/.test(node.size)) el.size = node.size;
      }
      const color = node.style.backgroundColor;
      if (/^(#[0-9a-f]{3,8}|rgb\([0-9, ]+\)|yellow)$/i.test(color))
        el.style.backgroundColor = color;
      copy(node, el);
      parent.append(el);
    }
  }
  const result = document.createDocumentFragment();
  copy(template.content, result);
  return result;
}
export default function NoteBody({ note, change, api, book }) {
  const [selected, select] = useState(null),
    [view, setView] = useState(null),
    [error, fail] = useState(''),
    [pending, setPending] = useState(0);
  const cache = useRef(new Map());
  function hydrate() {
    const el = editor.current;
    if (!el) return;
    const used = new Set();
    for (const image of el.querySelectorAll('img[data-note-image]')) {
      const key = image.dataset.noteImage;
      used.add(key);
      let entry = cache.current.get(key);
      if (!entry) {
        const abort = new AbortController();
        entry = { abort };
        cache.current.set(key, entry);
        const local = book.picture(key)?.file;
        if (local) entry.url = URL.createObjectURL(local);
        else
          api
            .fileBlob(key, abort.signal)
            .then((data) => {
              if (abort.signal.aborted) return;
              entry.url = URL.createObjectURL(data);
              for (const node of el.querySelectorAll('img[data-note-image="' + key + '"]'))
                node.src = entry.url;
            })
            .catch((e) => {
              if (!abort.signal.aborted) {
                entry.failed = true;
                fail(e.message);
              }
            });
      }
      if (entry.url && image.getAttribute('src') !== entry.url) image.src = entry.url;
    }
    for (const [key, entry] of cache.current)
      if (!used.has(key)) {
        entry.abort.abort();
        if (entry.url) URL.revokeObjectURL(entry.url);
        cache.current.delete(key);
      }
  }
  useLayoutEffect(() => {
    hydrate();
    return () => {
      for (const entry of cache.current.values()) {
        entry.abort.abort();
        if (entry.url) URL.revokeObjectURL(entry.url);
      }
      cache.current.clear();
    };
  }, [api, note.id]);
  const editor = useRef(null),
    last = useRef(null),
    selection = useRef(null);
  useLayoutEffect(() => {
    if (last.current === note.rich && (note.rich || editor.current.innerText === note.body)) return;
    const el = editor.current;
    if (note.rich) el.replaceChildren(safeFragment(note.rich));
    else el.innerText = note.body;
    last.current = note.rich;
    hydrate();
  }, [note.rich, note.body]);
  function publish() {
    const el = editor.current;
    const markup = document.createElement('div');
    markup.append(safeFragment(el.innerHTML));
    last.current = markup.innerHTML;
    const text = el.innerText.replaceAll('\u00a0', ' ');
    change({
      body: text.trim() || !markup.querySelector('img') ? text : '[Screenshot]',
      rich: last.current,
    });
    hydrate();
  }
  function attach(key, file) {
    setPending((n) => n + 1);
    fail('');
    const task = book.uploadPicture(note.id, key, file);
    hydrate();
    task.catch((e) => fail(e.message)).finally(() => setPending((n) => n - 1));
  }
  function paste(event) {
    if (!change) return;
    event.preventDefault();
    const images = Array.from(event.clipboardData.items || [])
      .filter(
        (item) => item.kind === 'file' && /^image\/(png|jpeg|webp|gif|bmp|avif)$/i.test(item.type),
      )
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (!images.length) {
      document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
      return;
    }
    for (const data of images) {
      const key = 'f_' + crypto.randomUUID(),
        image = document.createElement('img');
      image.dataset.noteImage = key;
      image.dataset.noteMime = rasterType(data.type);
      image.alt = 'Screenshot';
      image.width = 480;
      const file = new File([data], 'Screenshot.' + data.type.split('/')[1], { type: data.type });
      // Register the local bitmap before insertHTML fires the editor's input event.
      const abort = new AbortController(),
        url = URL.createObjectURL(data);
      cache.current.set(key, { abort, url });
      image.src = url;
      document.execCommand('insertHTML', false, image.outerHTML);
      publish();
      attach(key, file);
      select({ key, width: 480 });
    }
  }
  function resize(width) {
    const image = editor.current.querySelector('img[data-note-image="' + selected.key + '"]');
    if (!image) return;
    image.width = imageWidth(width);
    select({ key: selected.key, width: image.width });
    publish();
  }
  function remember() {
    const s = window.getSelection();
    if (s.rangeCount && editor.current.contains(s.anchorNode))
      selection.current = s.getRangeAt(0).cloneRange();
  }
  function format(command, value) {
    editor.current.focus();
    const s = window.getSelection();
    if (selection.current && editor.current.contains(selection.current.commonAncestorContainer)) {
      s.removeAllRanges();
      s.addRange(selection.current);
    }
    document.execCommand(command, false, value);
    remember();
    publish();
  }
  const previewType =
    view &&
    rasterType(
      editor.current?.querySelector('img[data-note-image="' + view + '"]')?.dataset.noteMime,
    );
  return (
    <>
      {change && (
        <div className="note-format" role="toolbar" aria-label="Text formatting">
          {[
            ['bold', 'Bold'],
            ['italic', 'Italic'],
            ['insertUnorderedList', 'Bullets'],
            ['insertOrderedList', 'Numbered'],
            ['hiliteColor', 'Highlight'],
          ].map(([cmd, label]) => (
            <button
              type="button"
              key={cmd}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => format(cmd, cmd === 'hiliteColor' ? '#ffe68a' : undefined)}
            >
              {label}
            </button>
          ))}
          <select
            aria-label="Font family"
            defaultValue=""
            onChange={(e) => format('fontName', e.target.value)}
          >
            <option disabled value="">
              Font
            </option>
            {fonts.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <select
            aria-label="Font size"
            defaultValue=""
            onChange={(e) => format('fontSize', e.target.value)}
          >
            <option disabled value="">
              Size
            </option>
            {['Small', 'Normal', 'Medium', 'Large', 'Heading'].map((x, i) => (
              <option key={x} value={i + 2}>
                {x}
              </option>
            ))}
          </select>
        </div>
      )}
      {change && selected && (
        <div className="note-image-tools" role="toolbar" aria-label="Screenshot options">
          <label>
            Image width{' '}
            <input
              type="range"
              aria-label="Image width"
              min="40"
              max={Math.max(1440, selected.width)}
              step="1"
              value={selected.width}
              onChange={(e) => resize(e.target.value)}
            />
            <output>{selected.width} px</output>
          </label>
          <Btn onClick={() => setView(selected.key)}>Open screenshot</Btn>
          {book.picture(selected.key) && !pending && (
            <Btn onClick={() => attach(selected.key, book.picture(selected.key).file)}>
              Retry upload
            </Btn>
          )}
        </div>
      )}
      {pending > 0 && <small role="status">Saving screenshot…</small>}
      {error && (
        <div>
          <ErrorText error={error} />
          <Btn
            onClick={() => {
              fail('');
              for (const [key, v] of cache.current) if (v.failed) cache.current.delete(key);
              hydrate();
            }}
          >
            Retry image
          </Btn>
        </div>
      )}
      {view && (
        <FileViewer
          api={api}
          file={{ id: view, name: 'Screenshot.' + previewType.split('/')[1], mime: previewType }}
          blob={book.picture(view)?.file}
          close={() => setView(null)}
        />
      )}
      <div
        className="rich-note"
        role={change ? 'textbox' : 'document'}
        aria-label="Note body"
        aria-multiline={change ? true : undefined}
        contentEditable={!!change}
        suppressContentEditableWarning
        ref={editor}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        autoComplete="off"
        data-gramm="false"
        data-gramm_editor="false"
        data-enable-grammarly="false"
        onInput={change ? publish : undefined}
        onMouseUp={remember}
        onKeyUp={remember}
        onBlur={remember}
        onDrop={(e) => e.preventDefault()}
        onClick={(e) => {
          const image = e.target.closest('img[data-note-image]');
          if (image) {
            if (change)
              select({
                key: image.dataset.noteImage,
                width: imageWidth(image.getAttribute('width')),
              });
            else setView(image.dataset.noteImage);
          } else select(null);
        }}
        onPaste={paste}
      />
    </>
  );
}
