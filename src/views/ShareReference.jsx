import React, {useState} from 'react';
import {channelAllows,newId} from '../../functions/core/model.mjs';
import {Btn,Modal,Label,ErrorText,useJob,useLoad} from '../ui.jsx';
import {parseWorkspaceLink} from '../workspaceLinks.mjs';

export default function ShareReference({api,me,members,link,close,tell}) {
  const channels=useLoad(()=>api.command('channel.list'),[api]);
  const [destination,choose]=useState(''), [id]=useState(()=>newId('msg'));
  const job=useJob();
  return <Modal title="Share in chat" subtitle={parseWorkspaceLink(link).label} onClose={()=>!job.busy && close()}>
    <div className="form-body stack"><Label name="Send to"><select value={destination} onChange={e=>choose(e.target.value)} disabled={job.busy}>
      <option value="">Choose a conversation</option>
      <optgroup label="Channels">{channels.data?.filter(c=>c.kind!=='direct' && channelAllows(c,me,'post')).map(c=><option key={c.id} value={'channel/'+c.id}>{c.name}</option>)}</optgroup>
      <optgroup label="Members">{members.filter(m=>m.active && m.id!==me.id).map(m=><option key={m.id} value={'peer/'+m.id}>{m.name}</option>)}</optgroup>
    </select></Label><small>Recipients need access to open this reference.</small><ErrorText error={job.error || channels.error}/></div>
    <footer><Btn onClick={()=>job.run(async()=>{await navigator.clipboard.writeText(link);tell('Reference copied.');})}>Copy reference</Btn>
    <Btn kind="primary" disabled={job.busy || !destination} onClick={()=>job.run(async()=>{
      const [kind,target]=destination.split('/');
      const channel=kind==='peer'?(await api.command('channel.direct',{target})).id:target;
      await api.command('channel.post',{id,channel,body:link});close();tell('Reference sent.');
    })}>Share</Btn></footer></Modal>;
}
