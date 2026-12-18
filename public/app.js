// =====================================================
// かんたんタスク管理アプリ（Trello風）
// =====================================================
//
// 画面のプログラム。データの保存はサーバー（SQLite）が担当する。
// このファイルは API を呼び出して、画面を描画・更新するだけ。
// -----------------------------------------------------

const SORT_KEY = "kanban-sort-mode";

let board = null;
let currentUser = null;
let sortMode = "manual"; // "manual" | "priority" | "due"

const boardEl = document.getElementById("board");
const sortPriorityEl = document.getElementById("sort-priority");
const sortDueEl = document.getElementById("sort-due");
const sortHintEl = document.getElementById("sort-hint");
const toastEl = document.getElementById("toast");
const authScreenEl = document.getElementById("auth-screen");
const appEl = document.getElementById("app");
const authFormEl = document.getElementById("auth-form");
const authUsernameEl = document.getElementById("auth-username");
const authPasswordEl = document.getElementById("auth-password");
const authErrorEl = document.getElementById("auth-error");
const registerBtnEl = document.getElementById("register-btn");
const logoutBtnEl = document.getElementById("logout-btn");
const currentUserEl = document.getElementById("current-user");

// ===== API =====

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    ...options,
  });
  if (res.status === 204) return null;
  if (!res.ok) {
    let message = "通信に失敗しました。";
    try {
      const body = await res.json();
      if (body && body.error) message = body.error;
    } catch (e) {
      // JSON でないエラー応答はそのまま扱う
    }
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function loadBoard() {
  board = await api("/api/board");
  render();
}

// ===== 並び順 =====

function loadSortMode() {
  const saved = localStorage.getItem(SORT_KEY);
  if (saved === "priority" || saved === "due") sortMode = saved;
  else sortMode = "manual";
  syncSortSwitches();
}

function setSortMode(mode) {
  sortMode = mode;
  localStorage.setItem(SORT_KEY, mode);
  syncSortSwitches();
  render();
}

function syncSortSwitches() {
  sortPriorityEl.checked = sortMode === "priority";
  sortDueEl.checked = sortMode === "due";
  if (sortMode === "priority") {
    sortHintEl.textContent = "列の中は優先度順。列への移動はドラッグのままです";
  } else if (sortMode === "due") {
    sortHintEl.textContent = "列の中は期限が近い順。列への移動はドラッグのままです";
  } else {
    sortHintEl.textContent = "ドラッグで好きな位置に置けます";
  }
}

function visibleCards(list) {
  const cards = list.cards.slice();
  if (sortMode === "priority") {
    cards.sort((a, b) => {
      const pa = a.priority == null ? 99 : a.priority;
      const pb = b.priority == null ? 99 : b.priority;
      if (pa !== pb) return pa - pb;
      return a.position - b.position;
    });
  } else if (sortMode === "due") {
    cards.sort((a, b) => {
      if (!a.dueDate && !b.dueDate) return a.position - b.position;
      if (!a.dueDate) return 1;
      if (!b.dueDate) return -1;
      if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
      return a.position - b.position;
    });
  }
  return cards;
}

sortPriorityEl.addEventListener("change", () => {
  setSortMode(sortPriorityEl.checked ? "priority" : "manual");
});

sortDueEl.addEventListener("change", () => {
  setSortMode(sortDueEl.checked ? "due" : "manual");
});

// ===== データ操作 =====

async function addCard(listId, text) {
  await api("/api/cards", {
    method: "POST",
    body: JSON.stringify({ listId, text }),
  });
  await loadBoard();
}

async function deleteCard(id) {
  await api("/api/cards/" + id, { method: "DELETE" });
  await loadBoard();
}

async function patchCard(id, fields) {
  const updated = await api("/api/cards/" + id, {
    method: "PUT",
    body: JSON.stringify(fields),
  });
  const card = findCard(id);
  if (card) Object.assign(card, updated);
  return updated;
}

async function saveOrderFromDom() {
  if (!board) return;
  const lists = board.lists.map((list) => {
    const listEl = document.querySelector(
      '.list[data-list-id="' + list.id + '"]'
    );
    const cardIds = Array.from(listEl.querySelectorAll(".card")).map((el) =>
      Number(el.dataset.id)
    );
    return { listId: list.id, cardIds };
  });

  const result = await api("/api/lists/reorder", {
    method: "PUT",
    body: JSON.stringify({ lists }),
  });
  board.lists = result.lists;
}

async function moveCardToList(cardId, newListId) {
  if (!board) return;
  let moved = null;
  board.lists.forEach((list) => {
    const index = list.cards.findIndex((c) => c.id === cardId);
    if (index !== -1) {
      moved = list.cards.splice(index, 1)[0];
    }
  });
  if (!moved) return;

  const target = board.lists.find((list) => list.id === newListId);
  if (!target) return;
  moved.listId = newListId;
  target.cards.push(moved);

  const lists = board.lists.map((list) => ({
    listId: list.id,
    cardIds: list.cards.map((card) => card.id),
  }));

  const result = await api("/api/lists/reorder", {
    method: "PUT",
    body: JSON.stringify({ lists }),
  });
  board.lists = result.lists;
  render();
}

function findCard(id) {
  if (!board) return null;
  for (const list of board.lists) {
    const card = list.cards.find((c) => c.id === id);
    if (card) return card;
  }
  return null;
}

// ===== 画面を作る =====

function render() {
  boardEl.innerHTML = "";
  if (!board) return;

  board.lists.forEach((list) => {
    const colEl = document.createElement("div");
    colEl.className = "column";

    const titleEl = document.createElement("h2");
    titleEl.textContent = list.name;
    colEl.appendChild(titleEl);

    const listEl = document.createElement("div");
    listEl.className = "list";
    listEl.dataset.listId = String(list.id);
    visibleCards(list).forEach((card) => {
      listEl.appendChild(createCardEl(card));
    });
    colEl.appendChild(listEl);

    colEl.appendChild(createAddForm(list.id));
    boardEl.appendChild(colEl);
  });

  enableDragAndDrop();
}

function createCardEl(card) {
  const cardEl = document.createElement("div");
  cardEl.className = "card";
  cardEl.dataset.id = String(card.id);

  const mainEl = document.createElement("div");
  mainEl.className = "card-main";

  const textEl = document.createElement("span");
  textEl.className = "card-text";
  textEl.textContent = card.text;
  textEl.title = "クリックして編集";
  textEl.addEventListener("click", (e) => {
    e.stopPropagation();
    startEdit(mainEl, card, textEl);
  });
  mainEl.appendChild(textEl);

  const delBtn = document.createElement("button");
  delBtn.className = "delete-btn";
  delBtn.type = "button";
  delBtn.textContent = "×";
  delBtn.title = "削除";
  delBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    deleteCard(card.id).catch(showError);
  });
  mainEl.appendChild(delBtn);
  cardEl.appendChild(mainEl);

  const metaEl = document.createElement("div");
  metaEl.className = "card-meta";

  const priorityEl = document.createElement("select");
  priorityEl.title = "優先度";
  [
    { value: "", label: "優先度なし" },
    { value: "1", label: "優先度 高" },
    { value: "2", label: "優先度 中" },
    { value: "3", label: "優先度 低" },
  ].forEach((opt) => {
    const option = document.createElement("option");
    option.value = opt.value;
    option.textContent = opt.label;
    priorityEl.appendChild(option);
  });
  priorityEl.value = card.priority == null ? "" : String(card.priority);
  applyPriorityClass(priorityEl, card.priority);
  priorityEl.addEventListener("change", () => {
    const value = priorityEl.value === "" ? null : Number(priorityEl.value);
    patchCard(card.id, { priority: value })
      .then(() => {
        applyPriorityClass(priorityEl, value);
        if (sortMode === "priority") render();
      })
      .catch(showError);
  });
  metaEl.appendChild(priorityEl);

  const dueEl = document.createElement("input");
  dueEl.type = "date";
  dueEl.title = "期限";
  dueEl.value = card.dueDate || "";
  dueEl.addEventListener("change", () => {
    const value = dueEl.value || null;
    patchCard(card.id, { dueDate: value })
      .then(() => {
        if (sortMode === "due") render();
      })
      .catch(showError);
  });
  metaEl.appendChild(dueEl);

  cardEl.appendChild(metaEl);
  return cardEl;
}

function applyPriorityClass(selectEl, priority) {
  selectEl.classList.remove("priority-high", "priority-mid", "priority-low");
  if (priority === 1) selectEl.classList.add("priority-high");
  if (priority === 2) selectEl.classList.add("priority-mid");
  if (priority === 3) selectEl.classList.add("priority-low");
}

function createAddForm(listId) {
  const form = document.createElement("form");
  form.className = "add-form";

  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "新しいカード...";

  const btn = document.createElement("button");
  btn.type = "submit";
  btn.textContent = "+ 追加";

  form.appendChild(input);
  form.appendChild(btn);

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const value = input.value.trim();
    if (!value) return;
    addCard(listId, value)
      .then(() => {
        input.value = "";
      })
      .catch(showError);
  });

  return form;
}

// ===== カードのその場編集 =====

function startEdit(mainEl, card, textEl) {
  if (mainEl.querySelector(".card-edit")) return;

  const original = card.text;
  const input = document.createElement("input");
  input.type = "text";
  input.className = "card-edit";
  input.value = original;

  textEl.replaceWith(input);
  input.focus();
  input.select();

  let finished = false;

  function restore(text) {
    const span = document.createElement("span");
    span.className = "card-text";
    span.textContent = text;
    span.title = "クリックして編集";
    span.addEventListener("click", (e) => {
      e.stopPropagation();
      startEdit(mainEl, card, span);
    });
    input.replaceWith(span);
  }

  async function commit() {
    if (finished) return;
    finished = true;
    const next = input.value.trim();
    if (!next || next === original) {
      restore(original);
      return;
    }
    try {
      await patchCard(card.id, { text: next });
      restore(next);
    } catch (err) {
      restore(original);
      showError(err);
    }
  }

  function cancel() {
    if (finished) return;
    finished = true;
    restore(original);
  }

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    }
  });
  input.addEventListener("blur", commit);
}

// ===== ドラッグ＆ドロップ =====

function enableDragAndDrop() {
  if (typeof Sortable === "undefined") {
    console.warn(
      "SortableJS が読み込めませんでした（ネット接続を確認）。ドラッグ移動は無効です。"
    );
    return;
  }

  const manual = sortMode === "manual";

  document.querySelectorAll(".list").forEach((listEl) => {
    new Sortable(listEl, {
      group: "kanban",
      animation: 150,
      sort: manual,
      filter: ".card-edit, .delete-btn, .card-meta, select, input",
      preventOnFilter: false,
      onEnd: (evt) => {
        const cardId = Number(evt.item.dataset.id);
        const newListId = Number(evt.to.dataset.listId);
        if (manual) {
          saveOrderFromDom().catch(showError);
        } else if (evt.from !== evt.to) {
          moveCardToList(cardId, newListId).catch(showError);
        } else {
          render();
        }
      },
    });
  });
}

function showError(err) {
  if (err && err.status === 401) {
    showLogin();
    return;
  }
  console.error(err);
  alert(err.message || "操作に失敗しました。");
}

// ===== ログイン画面 =====

function showAuthError(message) {
  authErrorEl.hidden = !message;
  authErrorEl.textContent = message || "";
}

function showLogin() {
  currentUser = null;
  appEl.hidden = true;
  authScreenEl.hidden = false;
  showAuthError("");
  authPasswordEl.value = "";
  authUsernameEl.focus();
}

function showApp(username) {
  currentUser = username;
  currentUserEl.textContent = username;
  authScreenEl.hidden = true;
  appEl.hidden = false;
}

let toastTimer = null;

function showToast(message) {
  clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.hidden = false;
  // hidden 解除直後に class を付けないとトランジションが効かないため1フレーム遅らせる
  requestAnimationFrame(() => toastEl.classList.add("show"));
  toastTimer = setTimeout(() => {
    toastEl.classList.remove("show");
    setTimeout(() => {
      toastEl.hidden = true;
    }, 250);
  }, 2200);
}

function scrollToAppTop() {
  window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
  appEl.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function submitAuth(path, successMessage) {
  showAuthError("");
  try {
    const user = await api(path, {
      method: "POST",
      body: JSON.stringify({
        username: authUsernameEl.value,
        password: authPasswordEl.value,
      }),
    });
    showApp(user.username);
    await loadBoard();
    showToast(successMessage + "：" + user.username + " さん");
    scrollToAppTop();
  } catch (err) {
    showAuthError(err.message || "操作に失敗しました。");
  }
}

authFormEl.addEventListener("submit", (e) => {
  e.preventDefault();
  submitAuth("/api/login", "ログインしました");
});

registerBtnEl.addEventListener("click", () => {
  submitAuth("/api/register", "アカウントを作成しました");
});

logoutBtnEl.addEventListener("click", () => {
  api("/api/logout", { method: "POST" })
    .catch(() => {})
    .finally(showLogin);
});

async function boot() {
  loadSortMode();
  try {
    const me = await api("/api/me");
    showApp(me.username);
    await loadBoard();
  } catch (err) {
    showLogin();
  }
}

boot();
