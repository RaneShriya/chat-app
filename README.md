# Test Chat App — Client-Side Encryption Demo

A small full-stack chat application that demonstrates **client-side (end-to-end) encryption** using the browser's Web Crypto API. Users join a room with a shared password, and all messages are encrypted in the browser before being sent to the server. The server stores and serves only ciphertext — it is cryptographically unable to read any message.

---

## What it does

1. A user opens the app, enters a display name and a **room password**.
2. The browser derives a 256-bit AES-GCM key from the room password using **PBKDF2** (100,000 iterations, SHA-256).
3. When the user sends a message:
   - A fresh random 12-byte IV (initialization vector) is generated.
   - The plaintext is encrypted with AES-GCM using the derived key and IV.
   - The ciphertext and IV are base64-encoded and sent to the backend.
4. The backend stores `{sender, ciphertext, iv}` in SQLite, without ever seeing plaintext.
5. Any other client with the **same room password** can fetch the messages, derive the same key, and decrypt them.
6. A client with a **different room password** derives a different key, and AES-GCM decryption fails (GCM's authentication tag is rejected). Undecryptable messages are shown as `🔒 [cannot decrypt]`.

Under each message, the raw ciphertext is displayed so you can visually confirm that the server is storing opaque base64 blobs.

---

## Architecture

```
┌────────────────────┐                      ┌───────────────────┐
│  React (frontend)  │  HTTP (JSON)         │ FastAPI (backend) │
│  Vite · port 5173  │ ───────────────────> │    port 8000      │
│                    │                      │                   │
│  - Entry form      │                      │  - GET  /messages │
│  - Chat view       │                      │  - POST /messages │
│  - Web Crypto API  │                      │  - SQLite (file)  │
│  - PBKDF2 / AES-GCM│                      │                   │
└────────────────────┘                      └───────────────────┘
         ▲                                            │
         │                                            ▼
  plaintext stays here                          chat.db (ciphertext only)
```

---

## Stack components

### Backend (`backend/`)
- **Language:** Python 3.12
- **Framework:** [FastAPI](https://fastapi.tiangolo.com/) — modern async web framework with automatic request validation and OpenAPI docs
- **Server:** [uvicorn](https://www.uvicorn.org/) — ASGI server that runs FastAPI
- **Database:** SQLite (`chat.db`, single file on disk, no server process required)
- **Validation:** Pydantic `BaseModel` for incoming request schemas
- **CORS:** `fastapi.middleware.cors.CORSMiddleware` to allow the frontend (port 5173) to call the backend (port 8000)

**Key file:** `backend/main.py` — ~70 lines. Defines:
- `init_db()` — creates the `messages` table if it doesn't exist
- `MessageIn` — Pydantic schema for `{sender, ciphertext, iv}`
- `GET /messages` — returns all messages ordered by id
- `POST /messages` — stores a new message, returns it with its assigned id

**Schema:**
```sql
CREATE TABLE messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  sender     TEXT NOT NULL,
  ciphertext TEXT NOT NULL,   -- base64-encoded AES-GCM ciphertext
  iv         TEXT NOT NULL,   -- base64-encoded 12-byte IV
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

### Frontend (`frontend/`)
- **Language:** JavaScript (JSX)
- **Framework:** [React 19](https://react.dev/)
- **Build tool:** [Vite](https://vitejs.dev/) — fast dev server with hot module reload
- **Crypto:** [Web Crypto API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Crypto_API) (`window.crypto.subtle`) — built-in browser cryptography, no third-party dependency
- **HTTP:** native `fetch` API
- **State:** React `useState` hooks (no external state library)
- **Styling:** inline styles plus `src/index.css` for the colorful themed background

**Key file:** `frontend/src/App.jsx` — ~170 lines. Contains:
- `deriveKey(password)` — PBKDF2 key derivation (SHA-256, 100k iterations, fixed salt)
- `encryptMessage(key, plaintext)` — generates random IV, runs AES-GCM encrypt, returns base64 strings
- `decryptMessage(key, ciphertextB64, ivB64)` — base64-decodes, AES-GCM decrypt; returns `null` on failure
- `App` component — entry form (name + room password); derives key on "Join"
- `ChatView` component — shows messages with plaintext + raw ciphertext, input box, Send and Refresh buttons

### Crypto details
| Parameter | Value | Why |
|---|---|---|
| Cipher | AES-GCM | Authenticated encryption — hides data and detects tampering |
| Key size | 256 bits | Maximum AES strength |
| IV size | 96 bits (12 bytes) | GCM-recommended; generated with `crypto.getRandomValues` for every message |
| KDF | PBKDF2 | Industry-standard password-based key derivation |
| KDF hash | SHA-256 | Modern secure hash |
| Iterations | 100,000 | OWASP recommended minimum (slows brute-force) |
| Salt | Fixed string (`chat-app-fixed-salt-v1`) | Simplification for demo; a production system would generate a random per-room salt and store it server-side |

---

## Running locally

**Terminal 1 — backend:**
```bash
cd backend
python3 -m venv venv       # first time only
source venv/bin/activate
pip install fastapi uvicorn  # first time only
uvicorn main:app --reload --port 8000
```

**Terminal 2 — frontend:**
```bash
cd frontend
npm install                # first time only
npm run dev
```

Then open **http://localhost:5173** in your browser.

---

## Test methodology

The goal of testing is to **prove** the three main properties of the system: confidentiality from the server, correct key-agreement between clients, and correct rejection of wrong keys.

### Test 1 — Basic round trip
1. Open `http://localhost:5173`.
2. Enter a display name and any room password (e.g. `secret123`). Click Join.
3. Send a message like `hello world`.
4. Verify the message appears in the chat log with your sender name.
5. Verify the raw base64 ciphertext is shown under the message (proving the browser did encrypt before sending).

**Expected:** Plaintext is displayed correctly; ciphertext is a different, base64-looking string.

### Test 2 — Confidentiality from the server
1. After sending messages in Test 1, in a separate terminal run:
   ```bash
   curl http://localhost:8000/messages
   ```
2. Inspect the JSON output.

**Expected:** All `ciphertext` and `iv` fields contain only random-looking base64. No plaintext appears anywhere in the server's response. This confirms the server stores only ciphertext and has no access to plaintext.

### Test 3 — Shared password = readable between clients
1. Open a second browser tab to `http://localhost:5173`.
2. Join with a **different display name** but the **same room password** used in Test 1.
3. Click Refresh.
4. Send a message from the second tab; refresh the first tab.

**Expected:** Both tabs can read all messages (sent by either). Both tabs independently derived the same AES key from the shared room password.

### Test 4 — Wrong password cannot read
1. Open a third browser tab.
2. Join with the **same display name** or a new one, but a **different room password** (e.g. `wrong-password`).
3. Click Refresh.

**Expected:** All previously-stored messages are shown as `🔒 [cannot decrypt]`. AES-GCM decryption fails because this client derived a different key and the GCM authentication tag does not verify.

### Test 5 — Tamper detection (optional)
1. Stop the backend.
2. Open `backend/chat.db` with a SQLite client and manually modify a single character in any row's `ciphertext` column.
3. Restart the backend and refresh the chat.

**Expected:** The tampered message is displayed as `🔒 [cannot decrypt]`. AES-GCM's authentication tag detects the modification and refuses to decrypt.

---

## What this protects against

- **Compromised database** — a DB dump reveals only ciphertext
- **Curious server operator** — the server cannot decrypt anything
- **Passive network attackers** — ciphertext on the wire is useless without the room password
- **Message tampering** — AES-GCM authentication tags detect any modification

## What this does NOT protect against

- **Weak room passwords** — an attacker with the ciphertext can brute-force offline; PBKDF2 slows but does not stop this
- **The trusted-delivery problem** — the server also serves the JavaScript. A compromised server can ship modified frontend code that exfiltrates the room password. This is a fundamental limitation of web-delivered E2EE and is why Signal ships as a native app.
- **Compromised endpoints** — malware or malicious browser extensions on the user's device
- **Metadata leakage** — `sender` and timestamps are still visible to the server
- **No forward secrecy** — if the room password is leaked later, all past captured messages become readable. Real E2EE systems rotate keys per message.
- **No authentication / no authorization** — the server does not verify who a "sender" actually is; anyone can claim any display name

---

## Possible next steps

In decreasing order of value:

1. Random per-room salts stored server-side (instead of a fixed salt)
2. Real-time updates via WebSockets instead of manual Refresh
3. User authentication (JWT + bcrypt) so `sender` is trustworthy
4. Per-recipient public-key encryption (true E2EE with asymmetric crypto)
5. Forward secrecy via ratcheted per-message keys

---

## Project layout

```
chat-app/
├── README.md              ← this file
├── backend/
│   ├── venv/              ← Python virtual environment
│   ├── main.py            ← FastAPI app (all backend code)
│   └── chat.db            ← SQLite database (auto-created)
└── frontend/
    ├── package.json       ← npm dependencies
    ├── vite.config.js     ← Vite config
    ├── index.html         ← HTML entry point
    └── src/
        ├── main.jsx       ← React entry point
        ├── App.jsx        ← main app code (UI + crypto)
        └── index.css      ← global styles / themed background
```
