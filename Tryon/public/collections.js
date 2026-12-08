const $ = id => document.getElementById(id);
let db, bridge, records = [], urls = new Map(), busy = false;
const MAX_ITEMS = 40;
const message = text => { $('collectionStatus').textContent = text; };
function transact(mode, operation) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', mode);
    const request = operation(tx.objectStore('items'));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = () => reject(tx.error || new Error('Storage failed'));
    tx.onabort = () => reject(tx.error || new Error('Storage failed'));
  });
}
async function action(fn) {
  if (busy) return;
  if (!db) return message('Browser storage is unavailable. You can still use the mirror and download Photos.');
  busy = true;
  try { await fn(); } catch { message('Could not save the change. Storage may be full or blocked. Download a backup and remove unused items.'); }
  finally { busy = false; }
}
async function compress(blob) {
  if (!blob || blob.size > 25 * 1024 * 1024) throw new Error('Image too large');
  const bitmap = await createImageBitmap(blob);
  try {
    const ratio = Math.min(1, 960 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Encoding failed')), 'image/jpeg', .87));
  } finally { bitmap.close(); }
}
function button(text, callback) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'secondary'; b.textContent = text;
  b.addEventListener('click', callback); return b;
}
function image(item) {
  const img = document.createElement('img'); img.src = urls.get(item.id); img.alt = item.name; img.loading = 'lazy'; return img;
}
function download(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function fileName(name) { return name.replace(/[^a-z0-9_-]/gi, '-').slice(0,60) || 'my-look'; }
async function refresh() {
  records = (await transact('readonly', store => store.getAll())).filter(item => item.type === 'garment').sort((a,b) => b.created - a.created);
  for (const url of urls.values()) URL.revokeObjectURL(url);
  urls = new Map(records.map(item => [item.id, URL.createObjectURL(item.blob)]));
  render();
}
function renderGrid(type, target, filter) {
  target.replaceChildren();
  const items = records.filter(item => item.type === type && filter(item));
  if (!items.length) {
    const p = document.createElement('p'); p.className = 'collection-empty';
    p.textContent = 'Your wardrobe starts here. Select a clothing image above, name it, and save it.';
    target.append(p); return;
  }
  for (const item of items) {
    const card = document.createElement('article'); card.className = 'collection-card'; card.append(image(item));
    const title = document.createElement('h3'); title.textContent = item.name; card.append(title);
    const detail = document.createElement('p'); detail.className = 'tips'; detail.textContent = item.category; card.append(detail);
    const actions = document.createElement('div'); actions.className = 'card-actions';
    actions.append(button('Try this', () => {
      bridge.useGarment(new File([item.blob], 'garment.jpg', {type:'image/jpeg'}), item.prompt);
      message(item.name + ' selected. Start the mirror or press Apply garment.');
      $('drop').scrollIntoView({behavior:'smooth', block:'center'});
    }));
    actions.append(button('Download', () => download(item.blob, fileName(item.name)+'.jpg')));
    const renameInput = document.createElement('input'); renameInput.value=item.name; renameInput.maxLength=60; renameInput.className='hidden'; renameInput.setAttribute('aria-label','New name for '+item.name);
    card.append(renameInput);
    const rename = button('Rename', () => {
      if (renameInput.classList.contains('hidden')) { renameInput.classList.remove('hidden'); rename.textContent='Save name'; renameInput.focus(); return; }
      action(async()=>{const name=renameInput.value.trim().slice(0,60);if(!name)return message('Enter a name first.');await transact('readwrite', store=>store.put({...item,name}));await refresh();message('Name updated.');});
    });
    actions.append(rename);
    const remove = button('Delete', () => {
      if(remove.textContent==='Delete'){remove.textContent='Confirm delete';message('Click Confirm delete to remove '+item.name+' from this browser.');return;}
      action(async () => {
      await transact('readwrite', store => store.delete(item.id)); await refresh(); message('Item deleted.');
      });
    });
    actions.append(remove);
    card.append(actions); target.append(card);
  }
}
function render() {
  $('collectionCount').textContent = records.length + ' garments';
  renderGrid('garment', $('wardrobeGrid'), item => $('wardrobeFilter').value === 'All' || item.category === $('wardrobeFilter').value);
}
export async function initCollections(callbacks) {
  bridge=callbacks;
  $('wardrobeFilter').addEventListener('change', render);
  $('saveGarment').addEventListener('click',()=>action(async()=>{
    const {file,prompt}=bridge.getGarment(),name=$('garmentName').value.trim();
    if(!file) return message('Select a garment image in the Garment panel first.');
    if(!name) return message('Give your garment a name first.');
    if(records.filter(x=>x.type==='garment').length>=MAX_ITEMS) return message('Wardrobe limit: 40 garments. Remove an unused item first.');
    const blob=await compress(file);
    await transact('readwrite',s=>s.put({id:crypto.randomUUID(),type:'garment',name:name.slice(0,60),category:$('garmentCategory').value,prompt,blob,created:Date.now()}));
    $('garmentName').value=''; await refresh(); message('Garment saved. Choose Try this whenever you want to reuse it.');
  }));
  try {
    db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open('tryon-style-studio',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('items',{keyPath:'id'});
      req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error); req.onblocked=()=>reject(new Error('Storage blocked'));
    });
    db.onversionchange=()=>{db.close();db=null;message('Please refresh to reopen your collection.');};
    await refresh(); message('Ready. Save up to 40 garments in this browser.');
  } catch { db=null; message('Browser storage is unavailable. The mirror and photo downloads still work.'); }
}
window.addEventListener('pagehide',()=>{for(const url of urls.values())URL.revokeObjectURL(url);});
window.addEventListener('pageshow',e=>{if(e.persisted&&db)refresh().catch(()=>message('Refresh to reopen your collection.'));});
