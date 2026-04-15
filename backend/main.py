import sqlite3
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

DB_PATH = "chat.db"


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_db()
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS messages (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            sender     TEXT NOT NULL,
            ciphertext TEXT NOT NULL,
            iv         TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
        """
    )
    conn.commit()
    conn.close()


init_db()

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class MessageIn(BaseModel):
    sender: str
    ciphertext: str
    iv: str


@app.get("/messages")
def list_messages():
    conn = get_db()
    rows = conn.execute(
        "SELECT id, sender, ciphertext, iv, created_at FROM messages ORDER BY id ASC"
    ).fetchall()
    conn.close()
    return [dict(row) for row in rows]


@app.post("/messages")
def create_message(msg: MessageIn):
    conn = get_db()
    cursor = conn.execute(
        "INSERT INTO messages (sender, ciphertext, iv) VALUES (?, ?, ?)",
        (msg.sender, msg.ciphertext, msg.iv),
    )
    conn.commit()
    new_id = cursor.lastrowid
    conn.close()
    return {"id": new_id, "sender": msg.sender, "ciphertext": msg.ciphertext, "iv": msg.iv}
