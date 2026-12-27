(() => {
  const BOOKS_KEY='studyNotebooksV1', NOTEBOOK_KEY='notebookWorkspace', REVIEW_KEY='studyFlashcardReviewV1', NOTEBOOK_TIME_KEY='studyNotebookTimeSessionsV1';
  const $=s=>document.querySelector(s), byId=id=>document.getElementById(id);
  const library=byId('study-library'), detail=byId('study-detail'), createPanel=byId('study-create-panel'), createForm=byId('study-create-form');
  const createStatus=byId('study-create-status'), detailStatus=byId('study-detail-status'), materialPanel=byId('study-material-panel');
  const materialDialog=byId('study-material-dialog'),generateDialog=byId('study-generate-dialog'),generateForm=byId('study-generate-form'),examConfirmDialog=byId('study-exam-confirm-dialog'),splitMaterialHost=byId('study-split-material-host');
  const state={books:[],notebook:{folders:[],notes:[],tags:[]},activeBook:null,saveTimer:0,generating:false,openResultAfterGenerate:false};
  let editingBookId=null;
  let notebookTimeStartedAt=0, notebookTimeTimer=0, notebookTimeQueue=Promise.resolve();
  const get=keys=>chrome.storage.local.get(keys), set=values=>chrome.storage.local.set(values);
  const id=()=>crypto.randomUUID?.()||`study-${Date.now()}-${Math.random().toString(36).slice(2,10)}`;
  const escapeHtml=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const selected=selector=>[...document.querySelectorAll(`${selector}:checked`)].map(node=>node.value);
  function progress(p){const value={section:'flashcards',flashcardIndex:0,flashcardRevealed:false,reflection:'',examVersionId:null,examQuestionIndex:0,examAnswers:{},examCompleted:false,lastExamVersionId:null,todoItems:[],...(p&&typeof p==='object'?p:{})};if(!Array.isArray(value.todoItems))value.todoItems=[];if(!p||!Object.prototype.hasOwnProperty.call(p,'repasoText'))delete value.repasoText;return value;}
  function normalizeBook(book){return book&&typeof book.id==='string'?{...book,title:typeof book.title==='string'?book.title:'Cuaderno',folderIds:Array.isArray(book.folderIds)?book.folderIds:[],noteIds:Array.isArray(book.noteIds)?book.noteIds:[],tagIds:Array.isArray(book.tagIds)?book.tagIds:[],generated:book.generated&&typeof book.generated==='object'?book.generated:null,materialPreferences:book.materialPreferences&&typeof book.materialPreferences==='object'?book.materialPreferences:{},progress:progress(book.progress)}:null;}
  function readPlainNote(note){
    if(note?.contentFormat!=='html')return String(note?.content||'').trim();
    const parsed=new DOMParser().parseFromString(String(note?.content||''),'text/html');
    parsed.querySelectorAll('script,style,button,.note-sticky-header,.note-sticky-toggle,.note-sticky-drag-handle').forEach(node=>node.remove());
    const walk=node=>{if(node.nodeType===Node.TEXT_NODE)return node.nodeValue||'';if(node.nodeType!==Node.ELEMENT_NODE)return '';const tag=node.tagName.toLowerCase();if(tag==='img')return node.getAttribute('alt')?`[Imagen: ${node.getAttribute('alt')}]`:'';const inner=[...node.childNodes].map(walk).join('');if(tag==='br')return '\n';return ['p','div','li','h1','h2','h3','h4','blockquote','pre'].includes(tag)?`${inner}\n`:inner;};
    return [...parsed.body.childNodes].map(walk).join('').replace(/\u00a0/g,' ').replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
  }
  function noteToHtml(value){return String(value||'').split(/\r?\n/).map(line=>`<p>${escapeHtml(line)||'<br>'}</p>`).join('');}
  function folderPath(folder,folders){const names=[],map=new Map(folders.map(item=>[item.id,item]));let current=folder;const seen=new Set();while(current&&!seen.has(current.id)){seen.add(current.id);names.unshift(current.name);current=current.parentId?map.get(current.parentId):null;}return names.join(' / ');}
  function status(node,message,error=false){node.textContent=message;node.classList.toggle('is-error',error);}
  function commitNotebookTime(pause=false){const book=state.activeBook,startedAt=notebookTimeStartedAt,endedAt=Date.now();if(pause)notebookTimeStartedAt=0;else if(startedAt)notebookTimeStartedAt=endedAt;if(!book||!startedAt||document.visibilityState==='hidden')return;const durationSeconds=Math.floor((endedAt-startedAt)/1000);if(durationSeconds<1)return;const operation=notebookTimeQueue.catch(()=>{}).then(async()=>{const saved=await get(NOTEBOOK_TIME_KEY),sessions=Array.isArray(saved[NOTEBOOK_TIME_KEY])?saved[NOTEBOOK_TIME_KEY]:[];sessions.push({id:id(),source:'notebook',sourceId:book.id,startedAt,endedAt,durationSeconds});await set({[NOTEBOOK_TIME_KEY]:sessions.slice(-5000)});});notebookTimeQueue=operation;return operation;}
  function startNotebookTime(){if(!state.activeBook||document.visibilityState==='hidden'||notebookTimeStartedAt)return;notebookTimeStartedAt=Date.now();if(!notebookTimeTimer)notebookTimeTimer=window.setInterval(()=>{void commitNotebookTime(false)?.catch(()=>{});},15000);}
  function stopNotebookTime(){void commitNotebookTime(true)?.catch(()=>{});if(notebookTimeTimer)window.clearInterval(notebookTimeTimer);notebookTimeTimer=0;}
  function materialTitle(){const names={flashcards:'Flashcards',summary:'Resumen',topics:'Temas',glossary:'Glosario',exam:'Hacer un examen'};return names[state.activeBook?.progress.section||'flashcards']||'Material';}
  function updateMaterialTitles(){const title=materialTitle();byId('study-material-dialog-title').textContent=title;byId('study-split-material-title').textContent=title;}
  function closeSplitMaterial(){document.body.classList.remove('study-split-review');splitMaterialHost.hidden=true;if(materialPanel.parentElement!==materialDialog)materialDialog.append(materialPanel);}
  function openMaterialPopup(){closeSplitMaterial();updateMaterialTitles();if(!materialDialog.open)materialDialog.showModal();}
  function openMaterialSplit(){if(materialDialog.open)materialDialog.close();updateMaterialTitles();splitMaterialHost.hidden=false;splitMaterialHost.append(materialPanel);document.body.classList.add('study-split-review');}
  function appendOptions(container,options,emptyText){if(!options.length){const p=document.createElement('p');p.className='study-source-empty';p.textContent=emptyText;container.append(p);return;}const fragment=document.createDocumentFragment();options.forEach(item=>{const label=document.createElement('label');label.className='study-option';const input=document.createElement('input');input.type='checkbox';input.value=item.id;const copy=document.createElement('span');copy.append(document.createTextNode(item.name));if(item.detail&&item.detail!==item.name){const small=document.createElement('small');small.textContent=item.detail;copy.append(small);}label.append(input,copy);fragment.append(label);});container.append(fragment);}
  function renderOptions(){
    const folderBox=byId('study-folder-options'),noteBox=byId('study-note-options'),tagBox=byId('study-tag-options');folderBox.replaceChildren();noteBox.replaceChildren();tagBox.replaceChildren();
    const folders=[...state.notebook.folders].sort((a,b)=>folderPath(a,state.notebook.folders).localeCompare(folderPath(b,state.notebook.folders),'es'));
    const notes=state.notebook.notes.filter(n=>!n.deletedAt).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
    appendOptions(folderBox,folders.map(f=>({id:f.id,name:f.name,detail:folderPath(f,state.notebook.folders)})),'No hay carpetas. Crea una en Notas antes de crear un cuaderno.');
    appendOptions(noteBox,notes.map(n=>({id:n.id,name:n.title||'Sin título',detail:readPlainNote(n).slice(0,100)||'Sin texto'})),'No hay notas individuales disponibles.');
    appendOptions(tagBox,[...state.notebook.tags].sort((a,b)=>a.name.localeCompare(b.name,'es')).map(t=>({id:t.id,name:t.name})),'No hay etiquetas creadas.');
  }
  function showLibrary(){stopNotebookTime();closeSplitMaterial();if(materialDialog.open)materialDialog.close();library.hidden=false;detail.hidden=true;document.body.classList.remove('study-in-detail','study-repaso-expanded');byId('study-gemini-settings').hidden=true;history.replaceState(null,'','study.html');renderBooks();}
  async function showBook(book,push=true){
    closeSplitMaterial();if(materialDialog.open)materialDialog.close();
    if(state.activeBook?.id!==book.id)stopNotebookTime();state.activeBook=book;startNotebookTime();library.hidden=true;detail.hidden=false;document.body.classList.add('study-in-detail');document.body.classList.remove('study-repaso-expanded');byId('study-gemini-settings').hidden=true;byId('study-current-title').textContent=book.title;
    if(push)history.pushState({bookId:book.id},'',`study.html?book=${encodeURIComponent(book.id)}`);
    renderBookRelatedPages(book);renderBookRelatedTasks(book);
    const note=await ensureRepaso(book),legacyText=typeof book.progress.repasoText==='string'?book.progress.repasoText:'';
    if(!readPlainNote(note)&&legacyText){note.contentFormat='html';note.content=noteToHtml(legacyText);note.updatedAt=Date.now();await set({[NOTEBOOK_KEY]:state.notebook});}
    const editor=byId('study-repaso-editor'),editorSrc=`notes.html?noteId=${encodeURIComponent(note.id)}&studyEmbed=1`;
    if(editor.getAttribute('src')!==editorSrc)editor.src=editorSrc;
    document.querySelectorAll('[data-study-section]').forEach(button=>button.classList.toggle('is-active',button.dataset.studySection===book.progress.section));renderMaterial();renderTodo();status(detailStatus,'');
  }
  async function renderBookRelatedPages(book){
    const section=byId('study-related-pages'),list=byId('study-related-page-list');if(!section||!list)return;const saved=await get(['savedPagesV1']);const pages=saved.savedPagesV1?.pages||[];if(state.activeBook?.id!==book.id)return;list.replaceChildren();const related=(book.relatedPageIds||[]).map(id=>pages.find(page=>page.id===id)).filter(Boolean);section.hidden=!related.length;related.forEach(page=>{const row=document.createElement('div');row.className='study-related-page';const link=document.createElement('a');link.href=page.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=`↗ ${page.title||page.url}`;const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','Quitar página relacionada');remove.addEventListener('click',async()=>{book.relatedPageIds=(book.relatedPageIds||[]).filter(id=>id!==page.id);page.links=(page.links||[]).filter(item=>!(item.type==='book'&&item.id===book.id));await Promise.all([set({[BOOKS_KEY]:state.books}),chrome.storage.local.set({savedPagesV1:saved.savedPagesV1})]);renderBookRelatedPages(book);});row.append(link,remove);list.append(row);});
  }
  function renderBookRelatedTasks(book){
    const section=byId('study-related-tasks'),list=byId('study-related-task-list');if(!section||!list)return;let tasks=[];try{tasks=JSON.parse(localStorage.getItem('mistareas')||'[]');}catch(_error){}if(state.activeBook?.id!==book.id)return;list.replaceChildren();const related=(book.relatedTaskIds||[]).map(id=>tasks.find(task=>String(task.id)===String(id))).filter(Boolean);section.hidden=!related.length;related.forEach(task=>{const row=document.createElement('div');row.className='study-related-page';const link=document.createElement('a');link.href=chrome.runtime.getURL(`hello.html?openTodo=${encodeURIComponent(task.id)}`);link.textContent=`✓ ${task.titulo||'Tarea'}`;link.title=task.description||task.titulo||'Tarea relacionada';const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','Quitar tarea relacionada');remove.addEventListener('click',async()=>{task.relatedBookIds=(task.relatedBookIds||[]).filter(id=>String(id)!==String(book.id));localStorage.setItem('mistareas',JSON.stringify(tasks));book.relatedTaskIds=(book.relatedTaskIds||[]).filter(id=>String(id)!==String(task.id));await set({[BOOKS_KEY]:state.books});renderBookRelatedTasks(book);});row.append(link,remove);list.append(row);});
  }
  function renderBooks(){
    const box=byId('study-books-list'),empty=byId('study-books-empty');box.replaceChildren();const books=[...state.books].sort((a,b)=>(b.updatedAt||b.createdAt||0)-(a.updatedAt||a.createdAt||0));
    byId('study-book-count').textContent=String(books.length);empty.hidden=books.length>0;const fragment=document.createDocumentFragment();
    books.forEach(book=>{const card=document.createElement('article');card.className='study-book-card';const open=document.createElement('button');open.type='button';open.className='study-book-open';const title=document.createElement('strong');title.textContent=book.title;const folders=book.folderIds.map(fid=>state.notebook.folders.find(f=>f.id===fid)).filter(Boolean);const info=document.createElement('small');info.textContent=`${folders.length?'':'Carpeta no disponible · '}${book.generated?.flashcards?.length||0} flashcards`;const footer=document.createElement('span');footer.className='study-book-footer';const folderRow=document.createElement('span');folderRow.className='study-book-folders';const visibleFolders=folders.slice(0,2);visibleFolders.forEach(folder=>{const pill=document.createElement('span');const label=(folder.name||'').trim();pill.className='study-folder-pill';if(label.length<=1)pill.classList.add('is-single');pill.textContent=label;pill.title=folder.name;folderRow.append(pill);});if(folders.length>2){const rest=folders.slice(2).map(f=>f.name).filter(Boolean);const more=document.createElement('span');more.className='study-folder-pill study-folder-more is-single';more.textContent='+';more.dataset.tooltip=rest.join(', ');more.setAttribute('aria-label',`Más carpetas: ${rest.join(', ')}`);folderRow.append(more);}if(folderRow.childElementCount)footer.append(folderRow);const tags=document.createElement('span');tags.className='study-book-tags';book.tagIds.map(t=>state.notebook.tags.find(tag=>tag.id===t)?.name).filter(Boolean).forEach(name=>{const chip=document.createElement('span');chip.className='study-chip';chip.textContent=name;tags.append(chip);});if(tags.childElementCount)footer.append(tags);open.append(title,info,footer);open.addEventListener('click',()=>showBook(book));const actions=document.createElement('div');actions.className='workspace-card-top-actions';const edit=document.createElement('button');edit.type='button';edit.className='workspace-card-edit';edit.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16.5-.8 4.3 4.3-.8L20 7.5 16.5 4Z"/><path d="m14.8 5.7 3.5 3.5"/></svg>';edit.title='Editar cuaderno';edit.setAttribute('aria-label',`Editar ${book.title}`);edit.addEventListener('click',()=>openBookEditor(book));const remove=document.createElement('button');remove.type='button';remove.className='workspace-card-delete';remove.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg>';remove.title='Eliminar cuaderno';remove.setAttribute('aria-label',`Eliminar ${book.title}`);remove.addEventListener('click',()=>deleteBook(book));actions.append(edit,remove);card.append(actions,open);fragment.append(card);});box.append(fragment);
  }
  function renderTodo(){
    const book=state.activeBook,list=byId('study-todo-list');if(!book||!list)return;const items=book.progress.todoItems;list.replaceChildren();byId('study-todo-empty').hidden=items.length>0;byId('study-todo-count').textContent=String(items.filter(item=>!item.done).length);
    items.forEach((item,index)=>{const row=document.createElement('li');row.className='study-todo-item';if(item.done)row.classList.add('is-done');const check=document.createElement('input');check.type='checkbox';check.checked=Boolean(item.done);check.setAttribute('aria-label','Marcar tarea como terminada');check.addEventListener('change',()=>{item.done=check.checked;scheduleBookSave();renderTodo();});const text=document.createElement('input');text.type='text';text.maxLength=180;text.value=item.text||'';text.setAttribute('aria-label','Editar tarea');text.addEventListener('input',()=>{item.text=text.value;scheduleBookSave();});const up=document.createElement('button');up.type='button';up.textContent='↑';up.title='Mover arriba';up.setAttribute('aria-label','Mover tarea arriba');up.disabled=index===0;up.addEventListener('click',()=>moveTodoItem(index,-1));const down=document.createElement('button');down.type='button';down.textContent='↓';down.title='Mover abajo';down.setAttribute('aria-label','Mover tarea abajo');down.disabled=index===items.length-1;down.addEventListener('click',()=>moveTodoItem(index,1));const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.title='Eliminar tarea';remove.setAttribute('aria-label','Eliminar tarea');remove.addEventListener('click',()=>{items.splice(index,1);scheduleBookSave();renderTodo();});row.append(check,text,up,down,remove);list.append(row);});
  }
  function normalizeTodoText(text){return String(text||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();}
  function applyGeneratedStudyPlan(book,studyPlan){
    const current=Array.isArray(book.progress.todoItems)?book.progress.todoItems:[],previous=new Map(),manual=current.filter(item=>item?.source!=='study-plan');
    const steps=Array.isArray(studyPlan)?studyPlan.filter(step=>String(step?.task||'').trim()):[];if(!steps.length)return 0;
    current.filter(item=>item?.source==='study-plan').forEach(item=>{const key=item.planKey||normalizeTodoText(item.text);if(key&&!previous.has(key))previous.set(key,item);});
    const labels={estudiar:'Estudiar',actividad:'Actividad',practicar:'Practicar',tarea:'Tarea',repasar:'Repasar'},seen=new Set(),planned=[];
    steps.forEach(step=>{
      const task=String(step?.task||'').trim();if(!task)return;const type=String(step?.type||'estudiar').toLowerCase(),text=`${labels[type]||labels.estudiar}: ${task}`.slice(0,180),key=normalizeTodoText(text);
      if(!key||seen.has(key)||manual.some(item=>normalizeTodoText(item?.text)===key))return;seen.add(key);
      const old=previous.get(key);planned.push({id:old?.id||id(),text,done:Boolean(old?.done),source:'study-plan',planKey:key});
    });
    book.progress.todoItems=[...planned,...manual];return planned.length;
  }
  function moveTodoItem(index,direction){const items=state.activeBook?.progress.todoItems;if(!items)return;const target=index+direction;if(target<0||target>=items.length)return;[items[index],items[target]]=[items[target],items[index]];scheduleBookSave();renderTodo();}
  async function ensureRepaso(book){
    state.notebook.notes=Array.isArray(state.notebook.notes)?state.notebook.notes:[];let note=state.notebook.notes.find(item=>item.id===book.repasoNoteId&&!item.deletedAt);
    const folderId=book.folderIds.find(fid=>state.notebook.folders.some(f=>f.id===fid))||null;
    if(!note){const now=Date.now();note={id:id(),folderId,title:'Repaso',content:'',contentFormat:'html',createdAt:now,updatedAt:now,pinned:false,deletedAt:null,linkedTaskKey:null,tagIds:[...book.tagIds],attachments:[]};state.notebook.notes.push(note);book.repasoNoteId=note.id;}return note;
  }
  async function persistRepaso(){
    const book=state.activeBook;if(!book)return;const note=await ensureRepaso(book),editor=byId('study-repaso-editor');
    try{const doc=editor.contentDocument,title=doc?.getElementById('note-title')?.value?.trim(),content=doc?.getElementById('note-content')?.innerHTML;if(typeof content==='string'){note.contentFormat='html';note.content=content;if(title)note.title=title;note.updatedAt=Date.now();}}catch(_error){}
    await set({[BOOKS_KEY]:state.books,[NOTEBOOK_KEY]:state.notebook});
  }
  function scheduleBookSave(){if(!state.activeBook)return;state.activeBook.updatedAt=Date.now();clearTimeout(state.saveTimer);state.saveTimer=setTimeout(()=>set({[BOOKS_KEY]:state.books}).catch(()=>{}),220);}
  async function setSection(section){if(!state.activeBook)return;state.activeBook.progress.section=section;document.querySelectorAll('[data-study-section]').forEach(button=>button.classList.toggle('is-active',button.dataset.studySection===section));scheduleBookSave();if(section==='exam'){await persistRepaso();location.href=`exam.html?book=${encodeURIComponent(state.activeBook.id)}`;return;}renderMaterial();if(document.body.classList.contains('study-split-review'))updateMaterialTitles();else openMaterialPopup();}
  function paragraph(container,text){const p=document.createElement('p');p.textContent=text;container.append(p);return p;}
  function renderMaterial(){
    const book=state.activeBook;if(!book)return;materialPanel.replaceChildren();const generated=book.generated,section=book.progress.section||'flashcards',generate=byId('study-generate-material');
    generate.textContent=state.generating?'Generando…':(generated?'Regenerar material':'Generar material');generate.disabled=state.generating;
    updateMaterialTitles();
    if(!generated){paragraph(materialPanel,'Todavía no hay material en este cuaderno.');const create=document.createElement('button');create.type='button';create.className='study-button study-primary';create.textContent='Generar material';create.addEventListener('click',()=>openGenerateDialog(true));materialPanel.append(create);return;}
    if(section==='flashcards')renderFlashcards(materialPanel,book);else if(section==='summary'){const h=document.createElement('h3');h.textContent='Resumen';materialPanel.append(h);paragraph(materialPanel,generated.summary||'No hay resumen generado.');}else if(section==='topics')renderCollection(materialPanel,'Temas para estudiar',generated.topics||[],'title','explanation');else if(section==='glossary')renderCollection(materialPanel,'Glosario',generated.glossary||[],'term','definition');else if(section==='exam')renderExam(materialPanel,book);
  }
  function collectBookNotes(book){
    const folders=state.notebook.folders||[],notes=state.notebook.notes||[],folderById=new Map(folders.map(folder=>[folder.id,folder])),includedFolders=new Set(book.folderIds||[]);
    let changed=true;while(changed){changed=false;for(const folder of folders){if(folder.parentId&&includedFolders.has(folder.parentId)&&!includedFolders.has(folder.id)){includedFolders.add(folder.id);changed=true;}}}
    const selectedTags=new Set(book.tagIds||[]),selectedNotes=new Set(book.noteIds||[]);if(book.repasoNoteId)selectedNotes.add(book.repasoNoteId);
    return notes.filter(note=>!note.deletedAt&&(includedFolders.has(note.folderId)||selectedNotes.has(note.id)||(note.tagIds||[]).some(tagId=>selectedTags.has(tagId))))
      .map(note=>({title:folderById.has(note.folderId)?`${folderPath(folderById.get(note.folderId),folders)} · ${note.title||'Sin título'}`:(note.title||'Sin título'),content:readPlainNote(note)}))
      .filter(note=>note.content.trim());
  }
  function openGenerateDialog(openResultAfterGenerate=false){
    const book=state.activeBook;if(!book||state.generating)return;
    state.openResultAfterGenerate=openResultAfterGenerate;
    const preferences=book.materialPreferences||{};
    byId('study-generate-title').textContent=book.generated?'Personalizar regeneración':'Personalizar material';
    byId('study-generate-submit').textContent=book.generated?'Regenerar material':'Generar material';
    byId('study-focus-general').value=preferences.general||'';
    document.querySelectorAll('[data-material-focus]').forEach(field=>{field.value=preferences[field.dataset.materialFocus]||'';});
    if(materialDialog.open)materialDialog.close();
    if(!generateDialog.open)generateDialog.showModal();
  }
  function readMaterialPreferences(){
    const preferences={general:byId('study-focus-general').value.trim().slice(0,180)};
    document.querySelectorAll('[data-material-focus]').forEach(field=>{preferences[field.dataset.materialFocus]=field.value.trim().slice(0,240);});
    return preferences;
  }
  async function generateBookMaterial(customization={}){
    const book=state.activeBook;if(!book||state.generating)return;
    const saved=await get(['geminiApiKey','geminiStudyConsentV1','groqApiKey','groqStudyConsentV1']);
    const geminiConsent=saved.geminiStudyConsentV1||{},canUseGemini=Boolean(saved.geminiApiKey&&geminiConsent.adult&&geminiConsent.professional&&geminiConsent.data);
    const canUseGroq=Boolean(saved.groqApiKey&&saved.groqStudyConsentV1?.data);
    if(!canUseGemini&&!canUseGroq){status(detailStatus,'Configura una clave de Gemini o una clave gratuita de Groq en Configurar IA.',true);return false;}
    try{
      state.generating=true;renderMaterial();status(detailStatus,'Guardando la nota Repaso y preparando las notas seleccionadas…');
      await persistRepaso();const fresh=await get([NOTEBOOK_KEY]);if(fresh[NOTEBOOK_KEY])state.notebook={...fresh[NOTEBOOK_KEY],folders:fresh[NOTEBOOK_KEY].folders||[],notes:fresh[NOTEBOOK_KEY].notes||[],tags:fresh[NOTEBOOK_KEY].tags||[]};const notes=collectBookNotes(book);if(!notes.length)throw new Error('No se encontraron notas con texto en las carpetas, etiquetas o notas seleccionadas.');
      let result=null,provider='';let geminiError='';
      if(canUseGemini){
        status(detailStatus,'Enviando las notas a Gemini…');
        try{
          const response=await chrome.runtime.sendMessage({type:'GEMINI_GENERATE_STUDY',notes,customization});
          if(response&&!response.error){result=response;provider='Gemini';}else geminiError=response?.error||'No se pudo contactar con Gemini.';
        }catch(error){geminiError=error?.message||'No se pudo contactar con Gemini.';}
      }
      if(!result&&canUseGroq){
        status(detailStatus,canUseGemini?'Gemini no respondió; usando Groq gratis como respaldo…':'Enviando las notas a Groq…');
        const response=await chrome.runtime.sendMessage({type:'GROQ_GENERATE_STUDY',notes,customization});
        if(!response||response.error)throw new Error(`${geminiError?`Gemini: ${geminiError} · `:''}Groq: ${response?.error||'no se pudo completar la solicitud.'}`);
        result=response;provider='Groq';
      }
      if(!result)throw new Error(geminiError||'Gemini no está habilitado. Configura Groq como respaldo gratuito o revisa la configuración de Gemini.');
      book.generated={...result,generatedAt:Date.now()};const plannedCount=applyGeneratedStudyPlan(book,book.generated.studyPlan);book.progress.flashcardIndex=0;book.progress.flashcardRevealed=false;book.progress.examVersionId=null;book.progress.examQuestionIndex=0;book.progress.examAnswers={};book.progress.examCompleted=false;
      await set({[BOOKS_KEY]:state.books});renderTodo();status(detailStatus,plannedCount?`Material de estudio generado con ${provider}; ${plannedCount} pasos ordenados agregados al To do.`:`Material de estudio generado con ${provider} y guardado.`);
      return true;
    }catch(error){status(detailStatus,error.message||'No se pudo generar el material.',true);return false;}
    finally{state.generating=false;renderMaterial();}
  }
  async function initializeGeminiSettings(){
    const saved=await get(['geminiApiKey','geminiStudyConsentV1','groqApiKey','groqStudyConsentV1']);const consent=saved.geminiStudyConsentV1||{};
    byId('study-gemini-key').value=saved.geminiApiKey||'';byId('study-groq-key').value=saved.groqApiKey||'';byId('study-gemini-adult').checked=consent.adult===true;byId('study-gemini-professional').checked=consent.professional===true;byId('study-gemini-data-consent').checked=consent.data===true;byId('study-groq-data-consent').checked=saved.groqStudyConsentV1?.data===true;
  }
  async function saveGeminiSettings(event){
    event.preventDefault();const key=byId('study-gemini-key').value.trim(),groqKey=byId('study-groq-key').value.trim();
    if(!key&&!groqKey){status(byId('study-gemini-settings-status'),'Agrega una clave de Gemini o una clave gratuita de Groq.',true);return;}
    const consent={adult:byId('study-gemini-adult').checked,professional:byId('study-gemini-professional').checked,data:byId('study-gemini-data-consent').checked};
    const groqConsent={data:byId('study-groq-data-consent').checked};
    if(groqKey&&!groqConsent.data){status(byId('study-gemini-settings-status'),'Acepta el envío de notas a Groq si guardarás su clave.',true);return;}
    await set({geminiApiKey:key,geminiStudyConsentV1:consent,groqApiKey:groqKey,groqStudyConsentV1:groqConsent});await chrome.storage.local.remove(['openaiApiKey','openaiStudyConsentV1']);status(byId('study-gemini-settings-status'),'Claves guardadas localmente. Gemini se intentará primero si cumple sus requisitos; Groq gratis quedará como respaldo.');
  }
  async function removeGeminiKey(){await chrome.storage.local.remove(['geminiApiKey','geminiStudyConsentV1','groqApiKey','groqStudyConsentV1','openaiApiKey','openaiStudyConsentV1']);byId('study-gemini-key').value='';byId('study-groq-key').value='';byId('study-gemini-adult').checked=false;byId('study-gemini-professional').checked=false;byId('study-gemini-data-consent').checked=false;byId('study-groq-data-consent').checked=false;status(byId('study-gemini-settings-status'),'Claves y preferencias eliminadas.');}
  function renderCollection(container,title,items,head,body){const h=document.createElement('h3');h.textContent=title;container.append(h);if(!items.length){paragraph(container,'No hay contenido todavía.');return;}const list=document.createElement('div');list.className='study-material-list';items.forEach(item=>{const card=document.createElement('article');card.className='study-material-item';const strong=document.createElement('strong');strong.textContent=item[head]||'';const p=document.createElement('p');p.textContent=item[body]||'';card.append(strong,p);list.append(card);});container.append(list);}
  function renderFlashcards(container,book){
    const h=document.createElement('h3');h.textContent='Flashcards';container.append(h);const cards=book.generated?.flashcards||[];if(!cards.length){paragraph(container,'Aún no hay flashcards en este cuaderno.');return;}
    const index=Math.min(Math.max(0,Number(book.progress.flashcardIndex)||0),cards.length-1),card=cards[index],face=document.createElement('article');face.className='study-flashcard';const meta=document.createElement('p');meta.className='study-eyebrow';meta.textContent=`${index+1} / ${cards.length}${card.topic?` · ${card.topic}`:''}`;const question=document.createElement('div');question.className='study-flashcard-question';question.textContent=card.question;face.append(meta,question);
    if(book.progress.flashcardRevealed){const answer=document.createElement('div');answer.className='study-flashcard-answer';answer.textContent=card.answer;face.append(answer);}const actions=document.createElement('div');actions.className='study-flashcard-actions';
    if(!book.progress.flashcardRevealed){const reveal=document.createElement('button');reveal.type='button';reveal.className='study-button study-primary';reveal.textContent='Ver respuesta';reveal.addEventListener('click',()=>{book.progress.flashcardRevealed=true;scheduleBookSave();renderMaterial();});actions.append(reveal);}else{const again=document.createElement('button');again.type='button';again.className='study-button study-secondary';again.textContent='Repasar pronto';again.addEventListener('click',()=>rateCard(book,card,false));const know=document.createElement('button');know.type='button';know.className='study-button study-primary';know.textContent='Lo sé';know.addEventListener('click',()=>rateCard(book,card,true));actions.append(again,know);}
    const next=document.createElement('button');next.type='button';next.className='study-button study-secondary';next.textContent='Siguiente →';next.addEventListener('click',()=>{book.progress.flashcardIndex=(index+1)%cards.length;book.progress.flashcardRevealed=false;scheduleBookSave();renderMaterial();});actions.append(next);face.append(actions);container.append(face);
  }

  async function rateCard(book,card,known){const key=`${book.id}:${card.id}`,saved=await get([REVIEW_KEY]),review=saved[REVIEW_KEY]&&typeof saved[REVIEW_KEY]==='object'?saved[REVIEW_KEY]:{},previous=review[key]||{};const interval=known?Math.max(1,Math.min(30,(Number(previous.intervalDays)||0)+(Number(previous.intervalDays)||1))):0;review[key]={intervalDays:interval,dueAt:known?Date.now()+interval*86400000:Date.now(),lastReviewedAt:Date.now(),known:Boolean(known)};await set({[REVIEW_KEY]:review});const cards=book.generated.flashcards||[];book.progress.flashcardIndex=(Number(book.progress.flashcardIndex||0)+1)%Math.max(cards.length,1);book.progress.flashcardRevealed=false;scheduleBookSave();renderMaterial();}
  function startRandomExam(book){const exams=book.generated?.exams||[];if(!exams.length)return;const chosen=exams[Math.floor(Math.random()*exams.length)];book.progress.lastExamVersionId=chosen.id;book.progress.examVersionId=chosen.id;book.progress.examQuestionIndex=0;book.progress.examAnswers={};book.progress.examCompleted=false;scheduleBookSave();renderMaterial();}
  function renderExam(container,book){
    const h=document.createElement('h3');h.textContent='Examen';container.append(h);const exams=book.generated?.exams||[];if(exams.length!==3){paragraph(container,'Vuelve a generar el material para crear tres versiones del examen.');return;}
    const exam=exams.find(item=>item.id===book.progress.examVersionId);if(!exam||book.progress.examCompleted){paragraph(container,exam?`Terminaste “${exam.title}”. Al iniciar otro examen se sorteará una versión.`:'Hay tres versiones distintas; se sorteará una al azar al iniciar.');if(exam&&book.progress.examCompleted)renderExamResults(container,exam,book.progress.examAnswers||{});const start=document.createElement('button');start.type='button';start.className='study-button study-primary';start.textContent='Hacer un examen aleatorio';start.addEventListener('click',()=>startRandomExam(book));container.append(start);return;}
    const questions=exam.questions||[],index=Math.min(Math.max(0,Number(book.progress.examQuestionIndex)||0),Math.max(questions.length-1,0)),question=questions[index];if(!question){book.progress.examCompleted=true;scheduleBookSave();renderMaterial();return;}
    const meta=document.createElement('p');meta.className='study-eyebrow';meta.textContent=`${exam.title} · Pregunta ${index+1} de ${questions.length}`;const box=document.createElement('div');box.className='study-exam-question';const prompt=document.createElement('strong');prompt.textContent=question.question;box.append(prompt);
    question.options.forEach((option,i)=>{const label=document.createElement('label');label.className='study-exam-option';const radio=document.createElement('input');radio.type='radio';radio.name=`exam-${exam.id}-${index}`;radio.value=String(i);radio.checked=Number(book.progress.examAnswers[index])===i;radio.addEventListener('change',()=>{book.progress.examAnswers[index]=i;scheduleBookSave();});const text=document.createElement('span');text.textContent=option;label.append(radio,text);box.append(label);});
    const next=document.createElement('button');next.type='button';next.className='study-button study-primary';next.textContent=index+1<questions.length?'Siguiente pregunta →':'Terminar examen';next.addEventListener('click',()=>{if(!Number.isInteger(Number(book.progress.examAnswers[index]))){status(detailStatus,'Elige una respuesta para continuar.',true);return;}status(detailStatus,'');if(index+1<questions.length)book.progress.examQuestionIndex=index+1;else book.progress.examCompleted=true;scheduleBookSave();renderMaterial();});container.append(meta,box,next);
  }
  function renderExamResults(container,exam,answers){const questions=exam.questions||[],correct=questions.reduce((sum,q,index)=>sum+(Number(answers[index])===Number(q.correctIndex)?1:0),0),result=document.createElement('div');result.className='study-exam-result';const score=document.createElement('strong');score.textContent=`${correct} / ${questions.length}`;const caption=document.createElement('p');caption.textContent='Respuestas y explicaciones';result.append(score,caption);questions.forEach((q,index)=>{const item=document.createElement('article');item.className='study-material-item';const title=document.createElement('strong');title.textContent=`${index+1}. ${q.question}`;const answer=document.createElement('p');const correctText=q.options[q.correctIndex]||'—';answer.textContent=`${Number(answers[index])===Number(q.correctIndex)?'Correcta':`Tu respuesta: ${q.options[Number(answers[index])]||'Sin respuesta'}`} · Correcta: ${correctText}${q.explanation?` · ${q.explanation}`:''}`;item.append(title,answer);result.append(item);});container.append(result);}
  function openBookEditor(book){editingBookId=book.id;byId('study-book-edit-name').value=book.title||'';const options=byId('study-book-edit-folders');options.replaceChildren();appendOptions(options,state.notebook.folders.map(folder=>({id:folder.id,name:folder.name,detail:folderPath(folder,state.notebook.folders)})),'No hay carpetas disponibles.');options.querySelectorAll('input[type="checkbox"]').forEach(input=>{input.checked=(book.folderIds||[]).includes(input.value);});byId('study-book-edit-status').textContent='';byId('study-book-edit-dialog').showModal();byId('study-book-edit-name').focus();}
  async function saveBookEditor(event){event.preventDefault();const book=state.books.find(item=>item.id===editingBookId);if(!book)return;const title=byId('study-book-edit-name').value.trim(),folderIds=selected('#study-book-edit-folders input');if(!title){status(byId('study-book-edit-status'),'Escribe un título.',true);return;}if(!folderIds.length){status(byId('study-book-edit-status'),'Selecciona al menos una carpeta.',true);return;}book.title=title;book.folderIds=folderIds;book.updatedAt=Date.now();await set({[BOOKS_KEY]:state.books});byId('study-book-edit-dialog').close();renderBooks();if(state.activeBook?.id===book.id)byId('study-current-title').textContent=title;}
  async function deleteBook(book){if(!confirm(`¿Eliminar el cuaderno “${book.title}”? Se borrarán sus flashcards, material y progreso. Las notas se conservarán.`))return;state.books=state.books.filter(item=>item.id!==book.id);const saved=await get([REVIEW_KEY,'studyFlashcardWidgetStateV1','savedPagesV1']);const review=saved[REVIEW_KEY]&&typeof saved[REVIEW_KEY]==='object'?saved[REVIEW_KEY]:{};Object.keys(review).forEach(key=>{if(key.startsWith(`${book.id}:`))delete review[key];});const widget=saved.studyFlashcardWidgetStateV1&&typeof saved.studyFlashcardWidgetStateV1==='object'?saved.studyFlashcardWidgetStateV1:{};if(String(widget.bookId)===String(book.id)){widget.bookId='';widget.cardKey=null;}const pages=saved.savedPagesV1&&typeof saved.savedPagesV1==='object'?saved.savedPagesV1:{pages:[],folders:[]};(pages.pages||[]).forEach(page=>{page.links=(page.links||[]).filter(link=>!(link.type==='book'&&String(link.id)===String(book.id)));});let tasks=[];try{tasks=JSON.parse(localStorage.getItem('mistareas')||'[]');}catch(_error){}tasks.forEach(task=>{task.relatedBookIds=(task.relatedBookIds||[]).filter(id=>String(id)!==String(book.id));});localStorage.setItem('mistareas',JSON.stringify(tasks));await set({[BOOKS_KEY]:state.books,[REVIEW_KEY]:review,studyFlashcardWidgetStateV1:widget,savedPagesV1:pages});if(state.activeBook?.id===book.id)showLibrary();renderBooks();}
  async function createBook(event){
    event.preventDefault();status(createStatus,'');const title=byId('study-title-input').value.trim(),folderIds=selected('#study-folder-options input'),noteIds=selected('#study-note-options input'),tagIds=selected('#study-tag-options input');
    if(!title){status(createStatus,'Escribe un título para el cuaderno.',true);return;}if(!folderIds.length){status(createStatus,'Selecciona por lo menos una carpeta; es obligatorio.',true);return;}
    const saved=await get([NOTEBOOK_KEY]);if(saved[NOTEBOOK_KEY]&&typeof saved[NOTEBOOK_KEY]==='object')state.notebook=saved[NOTEBOOK_KEY];const book={id:id(),title,folderIds,noteIds,tagIds,repasoNoteId:null,createdAt:Date.now(),updatedAt:Date.now(),generated:null,progress:progress({section:'flashcards'})};
    await ensureRepaso(book);state.books.unshift(book);state.activeBook=book;await set({[BOOKS_KEY]:state.books,[NOTEBOOK_KEY]:state.notebook});if(createPanel.open)createPanel.close();createForm.reset();showBook(book);status(detailStatus,'Cuaderno creado. La nota Repaso y tu progreso se guardarán automáticamente.');
  }
  async function initialize(){
    const saved=await get([BOOKS_KEY,NOTEBOOK_KEY]);state.books=(Array.isArray(saved[BOOKS_KEY])?saved[BOOKS_KEY]:[]).map(normalizeBook).filter(Boolean);state.notebook=saved[NOTEBOOK_KEY]&&typeof saved[NOTEBOOK_KEY]==='object'?saved[NOTEBOOK_KEY]:{folders:[],notes:[],tags:[]};
    state.notebook.folders=Array.isArray(state.notebook.folders)?state.notebook.folders:[];state.notebook.notes=Array.isArray(state.notebook.notes)?state.notebook.notes:[];state.notebook.tags=Array.isArray(state.notebook.tags)?state.notebook.tags:[];renderOptions();renderBooks();
    const requested=new URLSearchParams(location.search).get('book'),book=state.books.find(item=>item.id===requested);if(book)showBook(book,false);if(!state.notebook.folders.length){byId('study-create-submit').disabled=true;status(createStatus,'Crea una carpeta en Notas para poder iniciar un cuaderno.',true);}if(new URLSearchParams(location.search).get('create')==='1'&&state.notebook.folders.length){if(!createPanel.open)createPanel.showModal();requestAnimationFrame(()=>byId('study-title-input').focus());}
  }
  byId('study-create-toggle').addEventListener('click',()=>{if(createPanel.open){createPanel.close();}else{createPanel.showModal();requestAnimationFrame(()=>byId('study-title-input').focus());}});
  byId('study-gemini-settings-toggle').addEventListener('click',async()=>{await initializeGeminiSettings();byId('study-gemini-settings').hidden=!byId('study-gemini-settings').hidden;});
  byId('study-gemini-settings-close').addEventListener('click',()=>{byId('study-gemini-settings').hidden=true;});
  byId('study-gemini-settings-form').addEventListener('submit',saveGeminiSettings);
  byId('study-gemini-key-remove').addEventListener('click',removeGeminiKey);
  byId('study-create-cancel').addEventListener('click',()=>{if(createPanel.open)createPanel.close();});
  createPanel.addEventListener('click',(event)=>{if(event.target===createPanel&&createPanel.open)createPanel.close();});
  createForm.addEventListener('submit',createBook);byId('study-back').addEventListener('click',showLibrary);byId('study-book-edit-form').addEventListener('submit',saveBookEditor);byId('study-book-edit-close').addEventListener('click',()=>byId('study-book-edit-dialog').close());byId('study-book-edit-cancel').addEventListener('click',()=>byId('study-book-edit-dialog').close());
  document.querySelectorAll('[data-study-section]').forEach(button=>button.addEventListener('click',()=>{if(button.dataset.studySection==='exam'){if(!state.activeBook?.generated?.exams?.length){status(detailStatus,'Primero genera el material del cuaderno para crear el examen.',true);return;}examConfirmDialog.showModal();return;}setSection(button.dataset.studySection).catch(error=>status(detailStatus,error.message||'No se pudo abrir el apartado.',true));}));
  byId('study-exam-confirm-close').addEventListener('click',()=>examConfirmDialog.close());
  byId('study-exam-cancel').addEventListener('click',()=>examConfirmDialog.close());
  byId('study-exam-confirm').addEventListener('click',()=>{examConfirmDialog.close();setSection('exam').catch(error=>status(detailStatus,error.message||'No se pudo abrir el examen.',true));});
  byId('study-generate-material').addEventListener('click',()=>openGenerateDialog(false));
  byId('study-generate-close').addEventListener('click',()=>generateDialog.close());
  byId('study-generate-cancel').addEventListener('click',()=>generateDialog.close());
  generateForm.addEventListener('submit',async event=>{
    event.preventDefault();const book=state.activeBook;if(!book||state.generating)return;
    const customization=readMaterialPreferences(),openResult=state.openResultAfterGenerate;state.openResultAfterGenerate=false;
    book.materialPreferences=customization;book.updatedAt=Date.now();
    try{await set({[BOOKS_KEY]:state.books});}catch(error){status(detailStatus,error.message||'No se pudo guardar la personalización.',true);return;}
    generateDialog.close();const generated=await generateBookMaterial(customization);
    if(generated&&openResult&&state.activeBook===book)openMaterialPopup();
  });
  byId('study-material-dialog-close').addEventListener('click',()=>materialDialog.close());
  byId('study-material-split').addEventListener('click',openMaterialSplit);
  byId('study-split-popup').addEventListener('click',openMaterialPopup);
  byId('study-split-close').addEventListener('click',closeSplitMaterial);
  const studyWidgetsFrame = document.querySelector('.study-right-column iframe');
  window.addEventListener('message', event => {
    if (event.source !== studyWidgetsFrame?.contentWindow || event.origin !== location.origin || event.data?.type !== 'STUDY_WIDGET_TASK_MODAL') return;
    if (event.data.open) {
      document.body.classList.add('study-task-modal-open');
      studyWidgetsFrame.classList.add('task-modal-open');
    } else {
      document.body.classList.remove('study-task-modal-open');
      studyWidgetsFrame.classList.remove('task-modal-open');
    }
    void studyWidgetsFrame.offsetWidth;
    event.source?.postMessage({ type: 'EMBEDDED_TASK_MODAL_READY', open: Boolean(event.data.open) }, location.origin);
  });
  window.addEventListener('message',event=>{
    const editor=byId('study-repaso-editor');if(event.origin!==location.origin||event.source!==editor.contentWindow)return;
    if(event.data?.type==='STUDY_REPASO_FOCUS')document.body.classList.toggle('study-repaso-expanded',event.data.active===true);
    if(event.data?.type==='STUDY_REPASO_SAVE_STATUS'){
      const saveStatus=byId('study-repaso-status');
      saveStatus.textContent=typeof event.data.text==='string'&&event.data.text.trim()?event.data.text:'Sin cambios';
      saveStatus.dataset.state=String(event.data.state||'idle');
    }
  });
  byId('study-todo-form').addEventListener('submit',event=>{event.preventDefault();const text=byId('study-todo-input').value.trim();if(!state.activeBook||!text)return;state.activeBook.progress.todoItems.push({id:id(),text,done:false});byId('study-todo-input').value='';scheduleBookSave();renderTodo();});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')void commitNotebookTime(true)?.catch(()=>{});else startNotebookTime();});
  window.addEventListener('pagehide',()=>{stopNotebookTime();clearTimeout(state.saveTimer);if(state.activeBook){persistRepaso().catch(()=>{});set({[BOOKS_KEY]:state.books}).catch(()=>{});}});
  window.addEventListener('popstate',()=>{const requested=new URLSearchParams(location.search).get('book'),book=state.books.find(item=>item.id===requested);if(book)showBook(book,false);else showLibrary();});
  chrome.storage.onChanged?.addListener((changes,area)=>{if(area!=='local')return;if(changes[NOTEBOOK_KEY]){const next=changes[NOTEBOOK_KEY].newValue||{folders:[],notes:[],tags:[]};state.notebook={...next,folders:Array.isArray(next.folders)?next.folders:[],notes:Array.isArray(next.notes)?next.notes:[],tags:Array.isArray(next.tags)?next.tags:[]};renderOptions();renderBooks();byId('study-create-submit').disabled=!state.notebook.folders.length;}if(changes[BOOKS_KEY]){state.books=(Array.isArray(changes[BOOKS_KEY].newValue)?changes[BOOKS_KEY].newValue:[]).map(normalizeBook).filter(Boolean);if(state.activeBook){const updated=state.books.find(book=>book.id===state.activeBook.id);if(updated){state.activeBook=updated;renderBookRelatedPages(updated);renderBookRelatedTasks(updated);}}renderBooks();}});
  window.addEventListener('storage',event=>{if(event.key==='mistareas'&&state.activeBook)renderBookRelatedTasks(state.activeBook);});
  initialize().catch(()=>status(createStatus,'No se pudieron cargar las carpetas y notas.',true));
})();
