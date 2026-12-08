import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import TurndownService from 'turndown';
import { Bold, Italic, Heading, List, ChevronDown, ChevronUp } from 'lucide-react';
import { openLink } from '../ui.jsx';

const fromHtml = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced' });
fromHtml.remove(['script', 'style', 'img', 'iframe']);
const formats = [[Bold, 'Bold', '**', '**'], [Italic, 'Italic', '*', '*'], [Heading, 'Heading', '### ', ''], [List, 'Bulleted list', '- ', '']];
const elements = {
  a: ({ href, children }) => /^https?:\/\//i.test(href || '') ?
    <a href={href} onClick={e => { e.preventDefault(); openLink(href); }}>{children}</a> : <>{children}</>,
  img: ({alt}) => <>{alt}</>,
};
export function DescriptionText({ value }) {
  return <div className="description-text"><Markdown remarkPlugins={[remarkGfm]} components={elements}>{value}</Markdown></div>;
}
export default function DescriptionField({ value = '', change, disabled, initiallyEditing = false, maxLength = 16000, name = 'Description', 'aria-labelledby': labelId }) {
  const [editing, edit] = useState(initiallyEditing), [expanded, expand] = useState(true);
  const area = useRef(null), panel = useId();
  const writing = editing && !disabled;
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    function fit() { el.style.height = '0px'; el.style.height = (el.scrollHeight + el.offsetHeight - el.clientHeight) + 'px'; }
    fit();
    let lastWidth = el.clientWidth;
    const resize = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) { lastWidth = el.clientWidth; fit(); }
    });
    resize.observe(el);
    return () => resize.disconnect();
  }, [value, writing, expanded]);
  function replace(start, end, inserted, selectStart, selectEnd) {
    if (value.length - (end - start) + inserted.length > maxLength) return false;
    change(value.slice(0, start) + inserted + value.slice(end));
    requestAnimationFrame(() => { area.current?.focus(); area.current?.setSelectionRange(selectStart, selectEnd); });
    return true;
  }
  function format(prefix, suffix) {
    const el = area.current, a = el.selectionStart, b = el.selectionEnd;
    if (!suffix) {
      const start = value.lastIndexOf('\n', a - 1) + 1;
      const lines = value.slice(start, b).split('\n').map(s => prefix + s).join('\n');
      replace(start,b,lines,start + prefix.length,start + lines.length);
    } else replace(a,b,prefix + value.slice(a,b) + suffix,a + prefix.length,b + prefix.length);
  }
  function paste(e) {
    const html = e.clipboardData.getData('text/html');
    if (!/<(?:strong|b|em|i|h[1-6]|li|pre|code|blockquote|a)\b/i.test(html)) return;
    const plain = e.clipboardData.getData('text/plain');
    const content = /^#{1,6} |\*\*[^\n]+?\*\*/m.test(plain) ? plain : fromHtml.turndown(html);
    if (!content) return;
    const el = e.currentTarget, end = el.selectionStart + content.length;
    if (replace(el.selectionStart,el.selectionEnd,content,end,end)) e.preventDefault();
  }
  return <div className="description-field">
    <div className="description-tools">
      {expanded && writing && formats.map(([Icon,label,prefix,suffix]) => <button type="button" key={label} aria-label={label} title={label}
        onMouseDown={e=>e.preventDefault()} onClick={()=>format(prefix,suffix)}><Icon size={15}/></button>)}
      {expanded && writing && <button type="button" className="description-mode" onClick={()=>edit(!editing)}>Preview</button>}
      <button type="button" aria-expanded={expanded} aria-controls={panel} onClick={()=>expand(!expanded)}>
        {expanded ? <ChevronUp size={15}/> : <ChevronDown size={15}/>} {expanded ? 'Minimize' : 'Expand'}</button>
    </div>
    {expanded && <div id={panel} className={!disabled && !writing ? 'editable-description' : undefined}
      role={!disabled && !writing ? 'button' : undefined} tabIndex={!disabled && !writing ? 0 : undefined}
      onClick={e => { if (!disabled && !writing && !e.target.closest('a')) edit(true); }}
      onKeyDown={e => { if (!disabled && !writing && e.target===e.currentTarget && ['Enter',' '].includes(e.key)) { e.preventDefault(); edit(true); } }}>{writing ? <textarea autoFocus={!initiallyEditing} ref={area} rows={2} maxLength={maxLength} value={value}
      aria-label={labelId ? undefined : name} aria-labelledby={labelId} onPaste={paste} onChange={e=>change(e.target.value)}/>
      : value ? <DescriptionText value={value}/> : <small className="muted">No description yet.</small>}</div>}
  </div>;
}
