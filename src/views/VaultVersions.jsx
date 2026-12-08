import React,{useState} from 'react';
import {Download,Eye} from 'lucide-react';
import {Btn,ErrorText,Label,Modal,More,saveBlob,useJob,useLoad,usePages} from '../ui.jsx';
import FileViewer from './FileViewer.jsx';

function base64(blob) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(Error('Unable to read this file.'));
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(blob);
  });
}

export function VaultEditor({api,item,close,saved}) {
  const [name,rename]=useState(item.name),[draft,change]=useState(null),[file,pick]=useState(null);
  const isText=item.kind==='text';
  const canType=isText || /^text\//i.test(item.mime) || /\.(txt|md|json|csv|ya?ml|ini|env|log)$/i.test(item.name);
  const original=useLoad(async()=>{
    if(!canType)return null;
    const bytes=await (await api.vaultVersion(item.id,item.version || 1)).arrayBuffer();
    try { return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes); }
    catch { if(isText)throw Error('Unable to read this text.');return null; }
  },[api,item.id,item.version]);
  const job=useJob();
  const text=draft ?? original.data ?? '';
  const changed=name.trim()!==item.name || !!file || (draft!==null && draft!==original.data);
  async function save() {
    let content=text,mime=item.mime;
    if(!isText) {
      const blob=file || (original.data!==null && draft!==null ? new Blob([text]) : await api.vaultVersion(item.id,item.version || 1));
      if(!blob.size || blob.size>3*1024*1024)throw Error('Choose a nonempty file up to 3 MiB.');
      content=await base64(blob);if(file)mime=file.type || 'application/octet-stream';
    }
    await api.command('vault.edit',{id:item.id,rev:item.rev,name:name.trim(),content,mime});
    saved();
  }
  return <Modal wide title="Edit content" subtitle={item.name} onClose={()=>!job.busy && close()}>
    <div className="form-body stack scroll">
      <Label name="Name"><input maxLength={160} value={name} onChange={e=>rename(e.target.value)}/></Label>
      {!isText && <Label name="Replace file"><input type="file" onChange={e=>{const f=e.target.files[0];pick(f || null);if(f)rename(f.name.slice(0,160));}}/></Label>}
      {original.loading && canType && <p role="status">Opening text…</p>}
      {canType && !file && typeof original.data==='string' && <Label name="File content">
        <textarea rows={12} value={text} onChange={e=>change(e.target.value)}/></Label>}
      <small>Saving creates a version and keeps the previous content in Version history.</small>
      <ErrorText error={original.error || job.error}/>
    </div>
    <footer><Btn onClick={close} disabled={job.busy}>Cancel</Btn>
      <Btn kind="primary" disabled={job.busy || !changed || !name.trim() || (!file && (original.loading || !!original.error))}
        onClick={()=>job.run(save)}>Save version</Btn></footer>
  </Modal>;
}
export function VaultHistory({api,item,members,close}) {
  const page=usePages(api,'vault.history',{id:item.id}),job=useJob(),[view,show]=useState(null);
  async function open(v,download) {
    const blob=await api.vaultVersion(item.id,v.version);
    if(download)saveBlob(blob,v.name);
    else show({file:{...v,id:item.id},blob,text:v.kind==='text' ? await blob.text() : undefined});
  }
  if(view?.text!==undefined)return <Modal wide title={view.file.name} subtitle={'Version '+view.file.version} onClose={()=>show(null)}>
    <div className="form-body scroll"><pre className="secret">{view.text}</pre></div></Modal>;
  if(view)return <FileViewer file={view.file} blob={view.blob} close={()=>show(null)}/>;
  return <Modal wide title="Version history" subtitle={item.name} onClose={close}>
    <div className="form-body scroll">{page.items.map(v=><div className="resource-row" key={v.version}>
      <span className="resource-name"><strong>Version {v.version} · {v.name}</strong>
        <small>{[v.at && new Date(v.at).toLocaleString(),members.find(m=>m.id===v.by)?.name,v.size.toLocaleString()+' bytes'].filter(Boolean).join(' · ')}</small></span>
      <Btn icon={Eye} disabled={job.busy} onClick={()=>job.run(()=>open(v,false))}>View</Btn>
      <Btn icon={Download} disabled={job.busy} onClick={()=>job.run(()=>open(v,true))}>Download</Btn>
    </div>)}<More page={page}/><ErrorText error={job.error}/></div>
  </Modal>;
}
