(() => {
  const BOOKS_KEY='studyNotebooksV1', LOCK_KEY='studyExamLockV1';
  const bookId=new URLSearchParams(location.search).get('book');
  const content=document.getElementById('exam-content');
  const title=document.getElementById('exam-book-title');
  const subtitle=document.getElementById('exam-subtitle');
  let books=[],book=null,exam=null;
  const storageGet=keys=>chrome.storage.local.get(keys);
  const storageSet=values=>chrome.storage.local.set(values);
  const escapeText=value=>String(value||'');

  function persist(){book.updatedAt=Date.now();return storageSet({[BOOKS_KEY]:books});}
  function chooseExam(){
    const exams=book.generated?.exams||[];
    const options=exams.filter(item=>item.id!==book.progress.lastExamVersionId);
    exam=(options.length?options:exams)[Math.floor(Math.random()*(options.length||exams.length))];
    book.progress.lastExamVersionId=exam.id;book.progress.examVersionId=exam.id;book.progress.examQuestionIndex=0;book.progress.examAnswers={};book.progress.examCompleted=false;
    return persist();
  }
  async function lockOtherTabs(){
    let current=await chrome.tabs.getCurrent().catch(()=>null);
    if(!current?.id){const active=await chrome.tabs.query({active:true,lastFocusedWindow:true});current=active[0]||null;}
    if(!current?.id)return;
    const lock={tabId:current.id,bookId:book.id,url:location.href,startedAt:Date.now()};
    await chrome.storage.local.set({[LOCK_KEY]:lock});
    const tabs=await chrome.tabs.query({});
    const others=tabs.filter(tab=>Number.isInteger(tab.id)&&tab.id!==current.id).map(tab=>tab.id);
    if(others.length)await chrome.tabs.remove(others).catch(()=>{});
  }
  function paragraph(parent,text,className='exam-note') {const node=document.createElement('p');node.className=className;node.textContent=text;parent.append(node);return node;}
  function renderError(message){content.replaceChildren();paragraph(content,message,'exam-error');}
  function renderQuestion(){
    if(!exam)return renderError('Este cuaderno no tiene exámenes generados. Vuelve a Cuadernos y genera el material.');
    if(book.progress.examCompleted)return renderResults();
    const questions=exam.questions||[],index=Math.min(Math.max(0,Number(book.progress.examQuestionIndex)||0),Math.max(questions.length-1,0)),question=questions[index];
    if(!question){book.progress.examCompleted=true;persist();return renderResults();}
    content.replaceChildren();subtitle.textContent=`${exam.title||'Versión aleatoria'} · Responde una pregunta a la vez.`;
    const progress=document.createElement('div');progress.className='exam-progress';const left=document.createElement('span');left.textContent=`Pregunta ${index+1} de ${questions.length}`;const right=document.createElement('span');right.textContent=`${Math.round((index/questions.length)*100)}%`;progress.append(left,right);
    const bar=document.createElement('div');bar.className='exam-progress-track';const fill=document.createElement('span');fill.style.width=`${(index/questions.length)*100}%`;bar.append(fill);
    const prompt=document.createElement('h2');prompt.className='exam-question';prompt.textContent=escapeText(question.question);const options=document.createElement('div');options.className='exam-options';
    question.options.forEach((option,i)=>{const label=document.createElement('label');label.className='exam-option';const radio=document.createElement('input');radio.type='radio';radio.name='exam-answer';radio.value=String(i);radio.checked=Number(book.progress.examAnswers[index])===i;radio.addEventListener('change',()=>{book.progress.examAnswers[index]=i;persist();});const text=document.createElement('span');text.textContent=escapeText(option);label.append(radio,text);options.append(label);});
    const actions=document.createElement('div');actions.className='exam-next';const next=document.createElement('button');next.type='button';next.textContent=index+1<questions.length?'Siguiente pregunta →':'Terminar examen';next.addEventListener('click',async()=>{if(!Number.isInteger(Number(book.progress.examAnswers[index]))){paragraph(content,'Selecciona una respuesta para continuar.','exam-error');return;}if(index+1<questions.length)book.progress.examQuestionIndex=index+1;else book.progress.examCompleted=true;await persist();renderQuestion();});actions.append(next);content.append(progress,bar,prompt,options,actions);
  }
  function renderResults(){
    const questions=exam.questions||[],answers=book.progress.examAnswers||{},correct=questions.reduce((sum,item,index)=>sum+(Number(answers[index])===Number(item.correctIndex)?1:0),0);
    content.replaceChildren();subtitle.textContent='Terminaste el examen.';const h=document.createElement('h2');h.textContent='Resultados';const score=document.createElement('strong');score.className='exam-result-score';score.textContent=`${correct} / ${questions.length}`;paragraph(content,'Respuestas correctas y explicaciones:');const list=document.createElement('div');list.className='exam-result-list';
    questions.forEach((item,index)=>{const row=document.createElement('article');row.className='exam-result-item';const q=document.createElement('strong');q.textContent=`${index+1}. ${item.question}`;const a=document.createElement('p');a.textContent=`${Number(answers[index])===Number(item.correctIndex)?'Correcta':'Tu respuesta: '+(item.options[Number(answers[index])]||'Sin respuesta')} · Correcta: ${item.options[item.correctIndex]||'—'}${item.explanation?' · '+item.explanation:''}`;row.append(q,a);list.append(row);});
    const retake=document.createElement('button');retake.type='button';retake.className='exam-retake';retake.textContent='Hacer otro examen';retake.addEventListener('click',async()=>{await chooseExam();renderQuestion();});content.append(h,score,list,retake);
  }
  async function exitExam(){await chrome.storage.local.remove(LOCK_KEY);location.href=`study.html?book=${encodeURIComponent(book?.id||bookId||'')}`;}
  document.getElementById('exam-exit').addEventListener('click',exitExam);
  async function initialize(){
    const saved=await storageGet(BOOKS_KEY);books=Array.isArray(saved[BOOKS_KEY])?saved[BOOKS_KEY]:[];book=books.find(item=>item.id===bookId);
    if(!book){renderError('No se encontró el cuaderno del examen.');subtitle.textContent='';return;}
    title.textContent=book.title||'Examen';book.progress=book.progress&&typeof book.progress==='object'?book.progress:{};
    const exams=book.generated?.exams||[];if(exams.length!==3){renderError('Este cuaderno necesita material generado con las tres versiones de examen.');subtitle.textContent='';return;}
    exam=exams.find(item=>item.id===book.progress.examVersionId);
    if(!exam||book.progress.examCompleted)await chooseExam();
    await lockOtherTabs();
    renderQuestion();
  }
  initialize().catch(error=>renderError(error?.message||'No se pudo cargar el examen.'));
})();
