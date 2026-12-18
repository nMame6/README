// =====================================================
// APIサーバーの起動
// =====================================================
//
// ログインしたユーザーだけが、自分のボードを操作できる。
// 列の作成・削除 API は用意しない（ユーザー登録時に 3 列を作る）。
// -----------------------------------------------------

const path = require("path");
const crypto = require("crypto");
const express = require("express");
const db = require("./db");

const app = express();
const PORT = 3000;
const SESSION_DAYS = 7;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
const COOKIE_NAME = "session";

app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));

// ===== パスワードとセッション =====

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return salt + ":" + hash;
}

function verifyPassword(password, stored) {
  const parts = String(stored).split(":");
  if (parts.length !== 2) return false;
  const [salt, hash] = parts;
  const next = crypto.scryptSync(password, salt, 64).toString("hex");
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(next, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const out = {};
  header.split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(value);
  });
  return out;
}

function setSessionCookie(res, token) {
  res.setHeader(
    "Set-Cookie",
    COOKIE_NAME +
      "=" +
      encodeURIComponent(token) +
      "; HttpOnly; Path=/; SameSite=Lax; Max-Age=" +
      SESSION_DAYS * 24 * 60 * 60
  );
}

function clearSessionCookie(res) {
  res.setHeader(
    "Set-Cookie",
    COOKIE_NAME + "=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0"
  );
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = Date.now() + SESSION_MS;
  db.prepare(
    "INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)"
  ).run(token, userId, expiresAt);
  return token;
}

function getUserFromRequest(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT users.id, users.username, sessions.expires_at
       FROM sessions
       JOIN users ON users.id = sessions.user_id
       WHERE sessions.token = ?`
    )
    .get(token);
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
    return null;
  }
  return { id: row.id, username: row.username };
}

function requireAuth(req, res, next) {
  const user = getUserFromRequest(req);
  if (!user) {
    return res.status(401).json({ error: "ログインしてください。" });
  }
  req.user = user;
  next();
}

function parseUsername(value) {
  if (typeof value !== "string") return null;
  const username = value.trim();
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) return null;
  return username;
}

function parsePassword(value) {
  if (typeof value !== "string") return null;
  if (value.length < 8 || value.length > 72) return null;
  return value;
}

// ===== ボード =====

function createBoardForUser(userId) {
  const insertBoard = db.prepare(
    "INSERT INTO boards (name, user_id) VALUES (?, ?)"
  );
  const insertList = db.prepare(
    "INSERT INTO lists (board_id, name, position) VALUES (?, ?, ?)"
  );
  const insertCard = db.prepare(
    "INSERT INTO cards (list_id, text, position) VALUES (?, ?, ?)"
  );

  const seed = db.transaction(() => {
    const boardId = insertBoard.run("マイボード", userId).lastInsertRowid;
    const todo = insertList.run(boardId, "未着手", 0).lastInsertRowid;
    const doing = insertList.run(boardId, "作業中", 1).lastInsertRowid;
    const done = insertList.run(boardId, "完了", 2).lastInsertRowid;

    insertCard.run(todo, "牛乳を買う", 0);
    insertCard.run(todo, "部屋を掃除する", 1);
    insertCard.run(doing, "このアプリを作る", 0);
    insertCard.run(done, "VS Code をインストール", 0);

    db.prepare(
      "UPDATE cards SET priority = 2, due_date = date('now', '+1 day') WHERE id = ?"
    ).run(
      db.prepare("SELECT id FROM cards WHERE list_id = ? AND text = ?").get(todo, "牛乳を買う").id
    );
    db.prepare(
      "UPDATE cards SET priority = 3, due_date = date('now', '+7 day') WHERE id = ?"
    ).run(
      db.prepare("SELECT id FROM cards WHERE list_id = ? AND text = ?").get(todo, "部屋を掃除する").id
    );
    db.prepare(
      "UPDATE cards SET priority = 1, due_date = date('now') WHERE id = ?"
    ).run(
      db.prepare("SELECT id FROM cards WHERE list_id = ? AND text = ?").get(doing, "このアプリを作る").id
    );

    return boardId;
  });

  return db.prepare("SELECT * FROM boards WHERE id = ?").get(seed());
}

function getBoardForUser(userId) {
  const owned = db.prepare("SELECT * FROM boards WHERE user_id = ?").get(userId);
  if (owned) return owned;

  const orphan = db
    .prepare("SELECT * FROM boards WHERE user_id IS NULL ORDER BY id LIMIT 1")
    .get();
  if (orphan) {
    db.prepare("UPDATE boards SET user_id = ? WHERE id = ?").run(userId, orphan.id);
    return db.prepare("SELECT * FROM boards WHERE id = ?").get(orphan.id);
  }

  return createBoardForUser(userId);
}

function getListsWithCards(boardId) {
  const lists = db
    .prepare("SELECT * FROM lists WHERE board_id = ? ORDER BY position")
    .all(boardId);

  const selectCards = db.prepare(
    "SELECT * FROM cards WHERE list_id = ? ORDER BY position"
  );

  return lists.map((list) => ({
    id: list.id,
    name: list.name,
    position: list.position,
    cards: selectCards.all(list.id).map(toCardJson),
  }));
}

function toCardJson(card) {
  return {
    id: card.id,
    listId: card.list_id,
    text: card.text,
    position: card.position,
    priority: card.priority == null ? null : card.priority,
    dueDate: card.due_date || null,
  };
}

function parsePriority(value) {
  if (value === null || value === "") return null;
  const n = Number(value);
  if (n === 1 || n === 2 || n === 3) return n;
  return undefined;
}

function parseDueDate(value) {
  if (value === null || value === "") return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value;
  }
  return undefined;
}

function getOwnedList(userId, listId) {
  return db
    .prepare(
      `SELECT lists.*
       FROM lists
       JOIN boards ON boards.id = lists.board_id
       WHERE lists.id = ? AND boards.user_id = ?`
    )
    .get(listId, userId);
}

function getOwnedCard(userId, cardId) {
  return db
    .prepare(
      `SELECT cards.*
       FROM cards
       JOIN lists ON lists.id = cards.list_id
       JOIN boards ON boards.id = lists.board_id
       WHERE cards.id = ? AND boards.user_id = ?`
    )
    .get(cardId, userId);
}

// ===== 認証 API =====

app.post("/api/register", (req, res) => {
  const username = parseUsername(req.body.username);
  const password = parsePassword(req.body.password);
  if (!username) {
    return res.status(400).json({
      error: "ユーザー名は半角英数字と _ で 3〜20 文字です。",
    });
  }
  if (!password) {
    return res.status(400).json({ error: "パスワードは 8 文字以上です。" });
  }

  const exists = db.prepare("SELECT id FROM users WHERE username = ?").get(username);
  if (exists) {
    return res.status(409).json({ error: "そのユーザー名は使われています。" });
  }

  const result = db
    .prepare("INSERT INTO users (username, password_hash) VALUES (?, ?)")
    .run(username, hashPassword(password));

  const userId = result.lastInsertRowid;
  getBoardForUser(userId);
  setSessionCookie(res, createSession(userId));
  res.status(201).json({ username });
});

app.post("/api/login", (req, res) => {
  const username = typeof req.body.username === "string" ? req.body.username.trim() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: "ユーザー名またはパスワードが違います。" });
  }
  setSessionCookie(res, createSession(user.id));
  res.json({ username: user.username });
});

app.post("/api/logout", (req, res) => {
  const token = parseCookies(req)[COOKIE_NAME];
  if (token) {
    db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
  }
  clearSessionCookie(res);
  res.status(204).end();
});

app.get("/api/me", (req, res) => {
  const user = getUserFromRequest(req);
  if (!user) {
    return res.status(401).json({ error: "ログインしてください。" });
  }
  res.json({ username: user.username });
});

// ===== GET /api/board =====

app.get("/api/board", requireAuth, (req, res) => {
  const board = getBoardForUser(req.user.id);
  if (!board) {
    return res.status(404).json({ error: "ボードが見つかりません。" });
  }

  res.json({
    id: board.id,
    name: board.name,
    lists: getListsWithCards(board.id),
  });
});

// ===== POST /api/cards =====

app.post("/api/cards", requireAuth, (req, res) => {
  const { listId, text } = req.body;
  const trimmed = typeof text === "string" ? text.trim() : "";

  if (!Number.isInteger(listId)) {
    return res.status(400).json({ error: "listId は必須です。" });
  }
  if (!trimmed) {
    return res.status(400).json({ error: "text は空にできません。" });
  }

  const list = getOwnedList(req.user.id, listId);
  if (!list) {
    return res.status(404).json({ error: "指定した列が見つかりません。" });
  }

  const { n: count } = db
    .prepare("SELECT COUNT(*) AS n FROM cards WHERE list_id = ?")
    .get(listId);

  const result = db
    .prepare(
      "INSERT INTO cards (list_id, text, position, priority, due_date) VALUES (?, ?, ?, NULL, NULL)"
    )
    .run(listId, trimmed, count);

  const created = db
    .prepare("SELECT * FROM cards WHERE id = ?")
    .get(result.lastInsertRowid);

  res.status(201).json(toCardJson(created));
});

// ===== PUT /api/cards/:id =====

app.put("/api/cards/:id", requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const card = getOwnedCard(req.user.id, id);
  if (!card) {
    return res.status(404).json({ error: "指定したカードが見つかりません。" });
  }

  let text = card.text;
  let priority = card.priority;
  let dueDate = card.due_date;

  if (Object.prototype.hasOwnProperty.call(req.body, "text")) {
    const trimmed = typeof req.body.text === "string" ? req.body.text.trim() : "";
    if (!trimmed) {
      return res.status(400).json({ error: "text は空にできません。" });
    }
    text = trimmed;
  }

  if (Object.prototype.hasOwnProperty.call(req.body, "priority")) {
    const parsed = parsePriority(req.body.priority);
    if (parsed === undefined) {
      return res.status(400).json({ error: "priority は 1, 2, 3, または null です。" });
    }
    priority = parsed;
  }

  if (Object.prototype.hasOwnProperty.call(req.body, "dueDate")) {
    const parsed = parseDueDate(req.body.dueDate);
    if (parsed === undefined) {
      return res.status(400).json({ error: "dueDate は YYYY-MM-DD または null です。" });
    }
    dueDate = parsed;
  }

  db.prepare(
    "UPDATE cards SET text = ?, priority = ?, due_date = ? WHERE id = ?"
  ).run(text, priority, dueDate, id);

  const updated = db.prepare("SELECT * FROM cards WHERE id = ?").get(id);
  res.json(toCardJson(updated));
});

// ===== DELETE /api/cards/:id =====

app.delete("/api/cards/:id", requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const card = getOwnedCard(req.user.id, id);
  if (!card) {
    return res.status(404).json({ error: "指定したカードが見つかりません。" });
  }

  const reindexAfterDelete = db.transaction(() => {
    db.prepare("DELETE FROM cards WHERE id = ?").run(id);

    const remaining = db
      .prepare("SELECT id FROM cards WHERE list_id = ? ORDER BY position")
      .all(card.list_id);

    const updatePosition = db.prepare(
      "UPDATE cards SET position = ? WHERE id = ?"
    );
    remaining.forEach((c, index) => updatePosition.run(index, c.id));
  });

  reindexAfterDelete();
  res.status(204).end();
});

// ===== PUT /api/lists/reorder =====

app.put("/api/lists/reorder", requireAuth, (req, res) => {
  const { lists } = req.body;
  if (!Array.isArray(lists)) {
    return res.status(400).json({ error: "lists は配列で指定してください。" });
  }

  const board = getBoardForUser(req.user.id);
  const ownedLists = db
    .prepare("SELECT id FROM lists WHERE board_id = ?")
    .all(board.id);
  const ownedListIds = new Set(ownedLists.map((list) => list.id));
  const ownedCardIds = new Set(
    db
      .prepare(
        `SELECT cards.id AS id
         FROM cards
         JOIN lists ON lists.id = cards.list_id
         WHERE lists.board_id = ?`
      )
      .all(board.id)
      .map((row) => row.id)
  );

  const updateCard = db.prepare(
    "UPDATE cards SET list_id = ?, position = ? WHERE id = ?"
  );

  const applyReorder = db.transaction(() => {
    lists.forEach(({ listId, cardIds }) => {
      if (!Number.isInteger(listId) || !ownedListIds.has(listId)) return;
      if (!Array.isArray(cardIds)) return;
      cardIds.forEach((cardId, index) => {
        if (!ownedCardIds.has(cardId)) return;
        updateCard.run(listId, index, cardId);
      });
    });
  });

  try {
    applyReorder();
  } catch (e) {
    return res.status(400).json({ error: "並び替えに失敗しました。" });
  }

  res.json({ lists: getListsWithCards(board.id) });
});

app.listen(PORT, () => {
  console.log(`サーバーが起動しました: http://localhost:${PORT}`);
});
