import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export default function LabelSelect({ options, value = [], change, disabled, labelId }) {
  const [open, setOpen] = useState(false), trigger = useRef(null), menu = useRef(null);
  const id = useId(), selectedId = useId();
  const selected = options.filter(o => value.includes(o.id)).map(o => o.label);
  useLayoutEffect(() => {
    if (!open) return;
    function position() {
      const box = trigger.current.getBoundingClientRect(), el = menu.current;
      const below = window.innerHeight - box.bottom - 8, above = box.top - 8;
      const up = below < Math.min(220,el.scrollHeight) && above > below;
      Object.assign(el.style, {left:box.left+'px', width:box.width+'px', maxHeight:Math.max(36,Math.min(240,up ? above : below))+'px',
        top:up ? 'auto' : box.bottom+2+'px', bottom:up ? innerHeight-box.top+2+'px' : 'auto'});
    }
    position();
    window.addEventListener('scroll', position, true); window.addEventListener('resize', position);
    return () => { window.removeEventListener('scroll', position, true); window.removeEventListener('resize', position); };
  }, [open]);
  return <div className="label-select" onKeyDown={e=>{
    if (open && e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); menu.current.hidePopover(); trigger.current.focus(); }
  }} onBlur={e=>{if(open && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) menu.current.hidePopover();}}>
    <button ref={trigger} type="button" className="label-select-trigger" popoverTarget={id} title={selected.join(', ')} disabled={disabled} aria-expanded={open}
      aria-controls={id} aria-labelledby={labelId+' '+selectedId}><span id={selectedId}>{selected.join(', ') || 'Choose…'}</span><ChevronDown size={15}/></button>
    <div ref={menu} id={id} popover="auto" className="label-select-options" role="group" aria-labelledby={labelId} onToggle={e=>setOpen(e.newState==='open')}>
      {options.filter(o=>o.active || value.includes(o.id)).map(o=><label key={o.id}>
        <input type="checkbox" disabled={disabled} checked={value.includes(o.id)} onChange={e=>change(e.target.checked ? [...value,o.id] : value.filter(k=>k!==o.id))}/>
        {o.label}{o.active ? '' : ' (retired)'}</label>)}
    </div>
  </div>;
}
