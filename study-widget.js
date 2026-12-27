(() => {
  const STORAGE_KEY = 'studyNotebooksV1';
  const REVIEW_KEY = 'studyFlashcardReviewV1';
  const WIDGET_STATE_KEY = 'studyFlashcardWidgetStateV1';
  const cardNode = document.getElementById('study-flashcards-widget');
  if (!cardNode || typeof chrome === 'undefined' || !chrome.storage?.local) return;
  const empty = document.getElementById('study-widget-empty');
  const content = document.getElementById('study-widget-content');
  const questionNode = document.getElementById('study-widget-question');
  const answerNode = document.getElementById('study-widget-answer');
  const metaNode = document.getElementById('study-widget-meta');
  const revealButton = document.getElementById('study-widget-reveal');
  const againButton = document.getElementById('study-widget-again');
  const knowButton = document.getElementById('study-widget-know');
  const notebookSelect = document.getElementById('study-widget-book');
  let queue = [];
  let review = {};
  let widgetState = {};
  let activeCard = null;

  const storageGet = (keys) => chrome.storage.local.get(keys);
  const storageSet = (values) => chrome.storage.local.set(values);
  const cardKey = (book, card, index) => `${book.id}:${card.id || index}`;
  const isDue = (key) => !Number(review[key]?.dueAt) || Number(review[key].dueAt) <= Date.now();

  function buildQueue(books, selectedBookId) {
    return (Array.isArray(books) ? books : []).filter((book) => book.id === selectedBookId).flatMap((book) => (book.generated?.flashcards || []).map((card, index) => ({
      key: cardKey(book, card, index), bookId: book.id, bookTitle: book.title || 'Cuaderno',
      question: String(card.question || ''), answer: String(card.answer || ''), topic: String(card.topic || '')
    })).filter((card) => card.question && card.answer));
  }

  function renderCard() {
    if (!queue.length) {
      empty.hidden = false; content.hidden = true;
      empty.textContent = !notebookSelect.value
        ? (notebookSelect.options.length > 1 ? 'Selecciona un cuaderno para repasar sus flashcards.' : 'Crea un cuaderno en Cuadernos para empezar a repasar.')
        : 'Este cuaderno todavía no tiene flashcards. Genera material para empezar a repasar.';
      return;
    }
    let current = queue.find((card) => card.key === widgetState.cardKey);
    if (!current || (!isDue(current.key) && queue.some((item) => isDue(item.key)))) current = queue.find((item) => isDue(item.key)) || queue[0];
    activeCard = current;
    widgetState.cardKey = current.key;
    questionNode.textContent = current.question;
    answerNode.textContent = current.answer;
    answerNode.hidden = true;
    revealButton.hidden = false;
    againButton.hidden = true; knowButton.hidden = true;
    const dueCount = queue.filter((item) => isDue(item.key)).length;
    metaNode.textContent = `${current.bookTitle}${current.topic ? ` · ${current.topic}` : ''} · ${dueCount} por repasar`;
    empty.hidden = true; content.hidden = false;
  }

  async function load() {
    const saved = await storageGet([STORAGE_KEY, REVIEW_KEY, WIDGET_STATE_KEY]);
    review = saved[REVIEW_KEY] && typeof saved[REVIEW_KEY] === 'object' ? saved[REVIEW_KEY] : {};
    widgetState = saved[WIDGET_STATE_KEY] && typeof saved[WIDGET_STATE_KEY] === 'object' ? saved[WIDGET_STATE_KEY] : {};
    const books = Array.isArray(saved[STORAGE_KEY]) ? saved[STORAGE_KEY] : [];
    const currentBookId = notebookSelect.value || widgetState.bookId || '';
    notebookSelect.replaceChildren(new Option('Selecciona un cuaderno', ''));
    books.slice().sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'es')).forEach((book) => {
      const option = new Option(book.title || 'Cuaderno', book.id); notebookSelect.append(option);
    });
    notebookSelect.value = books.some((book) => book.id === currentBookId) ? currentBookId : '';
    widgetState.bookId = notebookSelect.value;
    queue = buildQueue(books, widgetState.bookId);
    renderCard();
  }

  notebookSelect.addEventListener('change', async () => {
    widgetState.bookId = notebookSelect.value;
    widgetState.cardKey = null;
    queue = [];
    await storageSet({ [WIDGET_STATE_KEY]: widgetState });
    await load();
  });

  revealButton.addEventListener('click', () => {
    if (!activeCard) return;
    answerNode.hidden = false; revealButton.hidden = true; againButton.hidden = false; knowButton.hidden = false;
  });

  async function reviewCard(known) {
    if (!activeCard) return;
    const previous = review[activeCard.key] || {};
    const interval = known ? Math.max(1, Math.min(30, (Number(previous.intervalDays) || 0) + (Number(previous.intervalDays) || 1))) : 0;
    review[activeCard.key] = { intervalDays: interval, dueAt: known ? Date.now() + interval * 86400000 : Date.now(), lastReviewedAt: Date.now(), known: Boolean(known) };
    const currentIndex = queue.findIndex((item) => item.key === activeCard.key);
    const ordered = queue.slice(currentIndex + 1).concat(queue.slice(0, currentIndex + 1));
    const next = ordered.find((item) => isDue(item.key) && item.key !== activeCard.key) || ordered.find((item) => item.key !== activeCard.key) || activeCard;
    widgetState.cardKey = next.key;
    await storageSet({ [REVIEW_KEY]: review, [WIDGET_STATE_KEY]: widgetState });
    renderCard();
  }
  againButton.addEventListener('click', () => reviewCard(false));
  knowButton.addEventListener('click', () => reviewCard(true));
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && (changes[STORAGE_KEY] || changes[REVIEW_KEY] || changes[WIDGET_STATE_KEY])) load().catch(() => {});
  });
  load().catch(() => { empty.hidden = false; empty.textContent = 'No se pudieron cargar tus flashcards.'; content.hidden = true; });
})();
