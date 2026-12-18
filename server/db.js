// =====================================================
// DB接続・初期化
// =====================================================
//
// テーブル構造（ER図）:
//
//   users (1) ── (多) sessions
//   users (1) ── (1)  boards (1) ── (多) lists (1) ── (多) cards
//
//   users    : id, username, password_hash
//   sessions : token, user_id, expires_at
//   boards   : id, name, user_id
//   lists    : id, board_id, name, position
//   cards    : id, list_id, text, position, priority, due_date
//
// position は「その中での並び順」を表す連番整数（0, 1, 2 ...）。
// priority は 1=高, 2=中, 3=低。未設定は NULL。
// due_date は 'YYYY-MM-DD'。未設定は NULL。
// -----------------------------------------------------

const path = require("path");
const Database = require("better-sqlite3");

const DB_PATH = path.join(__dirname, "taskmanager.db");
const db = new Database(DB_PATH);

db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS boards (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    name    TEXT NOT NULL,
    user_id INTEGER UNIQUE REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS lists (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    board_id INTEGER NOT NULL REFERENCES boards(id),
    name     TEXT NOT NULL,
    position INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cards (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    list_id  INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    text     TEXT NOT NULL,
    position INTEGER NOT NULL,
    priority INTEGER,
    due_date TEXT
  );
`);

function addColumnIfMissing(table, column, definition) {
  const cols = db.prepare("PRAGMA table_info(" + table + ")").all();
  if (cols.some((col) => col.name === column)) return;
  db.exec("ALTER TABLE " + table + " ADD COLUMN " + column + " " + definition);
}

addColumnIfMissing("cards", "priority", "INTEGER");
addColumnIfMissing("cards", "due_date", "TEXT");
addColumnIfMissing("boards", "user_id", "INTEGER REFERENCES users(id)");

module.exports = db;
