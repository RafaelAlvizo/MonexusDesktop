import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Btn, ErrorText } from '../ui.jsx';

const textLimit = 300000;
const elements = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
async function documentText(blob, type) {
  const { unzipSync } = await import('fflate');
  let budget = 24 * 1024 * 1024;
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()), {
    filter(entry) {
      if (
        !/^(word\/document\.xml|content\.xml|ppt\/slides\/slide\d+\.xml|xl\/(sharedStrings|worksheets\/sheet\d+)\.xml)$/.test(
          entry.name,
        )
      )
        return false;
      budget -= entry.originalSize;
      if (budget < 0) throw Error('This document exceeds the text preview limit.');
      return true;
    },
  });
  const xml = (path) => {
    const doc = new DOMParser().parseFromString(
      new TextDecoder().decode(files[path]),
      'application/xml',
    );
    if (doc.getElementsByTagName('parsererror').length)
      throw Error('The document could not be read.');
    return doc;
  };
  const paths = Object.keys(files).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (type.ext === 'xlsx') {
    const strings = files['xl/sharedStrings.xml']
      ? elements(xml('xl/sharedStrings.xml'), 'si').map((n) => n.textContent)
      : [];
    return paths
      .filter((p) => p.includes('/worksheets/'))
      .map((p, i) => {
        const rows = elements(xml(p), 'row').map((row) =>
          elements(row, 'c')
            .map((cell) => {
              const value = elements(cell, 'v')[0]?.textContent || '';
              return cell.getAttribute('t') === 's'
                ? strings[Number(value)] || ''
                : cell.getAttribute('t') === 'inlineStr'
                  ? cell.textContent
                  : value;
            })
            .join('\t'),
        );
        return 'Sheet ' + (i + 1) + '\n' + rows.join('\n');
      })
      .join('\n\n');
  }
  return paths
    .map((p) =>
      elements(xml(p), 'p')
        .map((para) =>
          p === 'content.xml'
            ? para.textContent
            : elements(para, 't')
                .map((t) => t.textContent)
                .join(''),
        )
        .join('\n'),
    )
    .join('\n\n');
}
export default function DocumentContents({ blob, type, toolbar, inspect }) {
  const [text, setText] = useState(null),
    [pdf, setPdf] = useState(null);
  const [page, setPage] = useState(1),
    [error, fail] = useState('');
  const canvas = useRef(null),
    [challenge, setChallenge] = useState(null),
    [password, setPassword] = useState('');

  useEffect(() => {
    let live = true,
      task;
    async function load() {
      if (type.kind === 'text') {
        const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
        const encoding =
          head[0] === 255 && head[1] === 254
            ? 'utf-16le'
            : head[0] === 254 && head[1] === 255
              ? 'utf-16be'
              : 'utf-8';
        const from = (page - 1) * textLimit,
          bytes = new Uint8Array(
            await blob.slice(from, Math.min(blob.size, from + textLimit + 4)).arrayBuffer(),
          );
        let start = 0,
          end = Math.min(bytes.length, textLimit);
        if (encoding === 'utf-8') {
          while (start < bytes.length && (bytes[start] & 192) === 128) start++;
          while (end < bytes.length && (bytes[end] & 192) === 128) end++;
        }
        if (live) setText(new TextDecoder(encoding).decode(bytes.subarray(start, end)));
        return;
      }
      if (type.kind !== 'pdf') {
        const value = await documentText(blob, type);
        if (live) setText(value);
        return;
      }
      const [lib, worker, bytes] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
        blob.arrayBuffer(),
      ]);
      if (!live) return;
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      const assets = new URL('/pdf/', location.href).href;
      task = lib.getDocument({
        data: new Uint8Array(bytes),
        useSystemFonts: true,
        isEvalSupported: false,
        cMapUrl: assets + 'cmaps/',
        cMapPacked: true,
        standardFontDataUrl: assets + 'standard_fonts/',
        iccUrl: assets + 'iccs/',
        wasmUrl: assets + 'wasm/',
      });
      task.onPassword = (unlock, reason) => {
        if (live) {
          setPassword('');
          setChallenge({ unlock, incorrect: reason === lib.PasswordResponses.INCORRECT_PASSWORD });
        }
      };
      const doc = await task.promise;
      if (live) setPdf(doc);
    }
    load().catch((e) => {
      if (live) fail(e.message);
    });
    return () => {
      live = false;
      task?.destroy().catch(() => {});
    };
  }, [blob, type.kind, type.ext, type.kind === 'text' ? page : 0]);
  useEffect(() => {
    if (!pdf) return;
    let live = true,
      render;
    pdf
      .getPage(page)
      .then(async (p) => {
        if (!live) return;
        const base = p.getViewport({ scale: 1 });
        const viewport = p.getViewport({
          scale: Math.min(2, 1600 / Math.max(base.width, base.height)),
        });
        const el = canvas.current;
        el.width = Math.ceil(viewport.width);
        el.height = Math.ceil(viewport.height);
        render = p.render({ canvas: el, viewport });
        await render.promise;
        if (live) p.cleanup();
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
      render?.cancel();
    };
  }, [pdf, page]);
  if (challenge)
    return (
      <form
        className="pdf-unlock form-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (!password) return;
          challenge.unlock(password);
          setPassword('');
          setChallenge(null);
        }}
      >
        <label>
          PDF password
          <input
            type="password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {challenge.incorrect && <ErrorText error="That password did not open this PDF." />}
        <Btn type="submit" disabled={!password}>
          Open PDF
        </Btn>
      </form>
    );
  if (error)
    return (
      <div className="preview-error">
        <ErrorText error={error} />
        {inspect && <Btn onClick={inspect}>Inspect file contents</Btn>}
      </div>
    );
  const pages =
    pdf?.numPages ||
    Math.max(1, Math.ceil((type.kind === 'text' ? blob.size : text?.length || 0) / textLimit));
  const controls = (pdf || pages > 1) && (
    <div className="reader-pages">
      <Btn disabled={page <= 1} onClick={() => setPage(page - 1)}>
        Previous
      </Btn>
      <span>
        Page {page} of {pages}
      </span>
      <Btn disabled={page >= pages} onClick={() => setPage(page + 1)}>
        Next
      </Btn>
    </div>
  );
  return (
    <>
      {pdf ? (
        <canvas ref={canvas} aria-label={'PDF page ' + page} />
      ) : text === null ? (
        <p role="status">Rendering preview…</p>
      ) : (
        <pre>
          {(type.kind === 'text' ? text : text.slice((page - 1) * textLimit, page * textLimit)) ||
            'This document contains no text.'}
        </pre>
      )}
      {toolbar && controls ? createPortal(controls, toolbar) : controls}
    </>
  );
}
