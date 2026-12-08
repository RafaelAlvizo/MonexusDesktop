import {useEffect,useRef,useState} from 'react';

function edgeSpeed(point,start,end) {
  const edge=36;
  if(point<start || point>end) return 0;
  if(point<start+edge) return -Math.ceil((start+edge-point)/4);
  if(point>end-edge) return Math.ceil((point-end+edge)/4);
  return 0;
}

export function useTicketDrag(board,move,boardId,enabled) {
  const [card,setCard]=useState(null),[target,setTarget]=useState(null);
  const overlay=useRef(null),cancel=useRef(null),save=useRef(move);
  save.current=move;
  useEffect(()=>()=>cancel.current?.(),[boardId,enabled]);
  function start(e,t) {
    if(!enabled || !e.isPrimary || e.button!==0 || cancel.current) return;
    const surface=board.current, source=e.currentTarget, id=e.pointerId;
    const box=source.getBoundingClientRect(), startX=e.clientX,startY=e.clientY;
    let x=startX,y=startY,active=false,frame=0,destination=null;
    function update(scroll) {
      if(!surface.isConnected) { finish(); return; }
      const bounds=surface.getBoundingClientRect();
      if(scroll && y>=bounds.top && y<=bounds.bottom) surface.scrollLeft+=edgeSpeed(x,bounds.left,bounds.right);
      const hit=document.elementFromPoint(x,y);
      const lane=hit?.closest('[data-column]');
      let next=null;
      if(lane && surface.contains(lane)) {
        const list=lane.querySelector('.lane-cards'),rect=list.getBoundingClientRect();
        if(scroll) list.scrollTop+=edgeSpeed(y,rect.top,rect.bottom);
        const cards=Array.from(list.children).filter(el=>el.dataset.ticket || el.dataset.origin);
        const anchor=cards.find(el=>{const r=el.getBoundingClientRect();return y<r.top+r.height/2;});
        const sibling=anchor || cards.at(-1);
        next={col:lane.dataset.column,id:sibling?.dataset.ticket || sibling?.dataset.origin,side:anchor?'before':'after'};
      }
      if(next?.col!==destination?.col || next?.id!==destination?.id || next?.side!==destination?.side) {
        destination=next;setTarget(next);
      }
      if(overlay.current) overlay.current.style.transform='translate3d('+(x-startX)+'px,'+(y-startY)+'px,0)';
    }
    function tick(){update(true);if(active) frame=requestAnimationFrame(tick);}
    function travel(event) {
      if(event.pointerId!==id)return;
      x=event.clientX;y=event.clientY;
      if(!active && Math.hypot(x-startX,y-startY)>=5) {
        active=true;surface.setPointerCapture(id);
        setCard({t,width:box.width,height:box.height,left:box.left,top:box.top,
          transform:'translate3d('+(x-startX)+'px,'+(y-startY)+'px,0)'});
        frame=requestAnimationFrame(tick);
      }
      if(active) {event.preventDefault();update(false);}
    }
    function finish() {
      const wasActive=active;
      active=false;cancelAnimationFrame(frame);cancel.current=null;
      window.removeEventListener('pointermove',travel,true);
      window.removeEventListener('pointerup',release,true);
      window.removeEventListener('pointercancel',abort,true);
      window.removeEventListener('keydown',key,true);
      window.removeEventListener('blur',finish);
      surface.removeEventListener('lostpointercapture',lost);
      if(surface.hasPointerCapture(id))surface.releasePointerCapture(id);
      if(wasActive) {
        const suppress=event=>{event.preventDefault();event.stopImmediatePropagation();};
        window.addEventListener('click',suppress,true);
        setTimeout(()=>window.removeEventListener('click',suppress,true),0);
        setCard(null);setTarget(null);
      }
    }
    function release(event) {
      if(event.pointerId!==id)return;
      if(active){x=event.clientX;y=event.clientY;update(false);}
      const drop=active && destination;
      const position=overlay.current?.getBoundingClientRect();
      finish();
      if(drop)save.current(t,drop.col,drop.id,drop.side,position);
    }
    function abort(event){if(event.pointerId===id)finish();}
    function lost(event){if(event.target===surface)abort(event);}
    function key(event){if(event.key==='Escape'){event.preventDefault();finish();}}
    cancel.current=finish;
    window.addEventListener('pointermove',travel,{capture:true,passive:false});
    window.addEventListener('pointerup',release,true);
    window.addEventListener('pointercancel',abort,true);
    window.addEventListener('keydown',key,true);
    window.addEventListener('blur',finish);
    surface.addEventListener('lostpointercapture',lost);
  }
  return {start,card,target,overlay};
}
