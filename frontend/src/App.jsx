import { useState } from "react";

const API = "http://localhost:8000";

// ---------- Crypto helpers (Web Crypto API) ----------

const SALT = new TextEncoder().encode("chat-app-fixed-salt-v1");
const ITERATIONS = 100_000;

// Turn a room password into a 256-bit AES-GCM key using PBKDF2.
async function deriveKey(password) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: SALT, iterations: ITERATIONS, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

// Bytes <-> base64 (so we can store raw bytes in a JSON string field).
function bytesToBase64(bytes) {
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}
function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Encrypt a plaintext string, return {ciphertext, iv} as base64 strings.
async function encryptMessage(key, plaintext) {
  const iv = crypto.getRandomValues(new Uint8Array(12)); // fresh random IV
  const ctBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext)
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(ctBuf)),
    iv: bytesToBase64(iv),
  };
}

// Decrypt; returns plaintext, or null if the key/ciphertext don't match.
async function decryptMessage(key, ciphertextB64, ivB64) {
  try {
    const ptBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(ivB64) },
      key,
      base64ToBytes(ciphertextB64)
    );
    return new TextDecoder().decode(ptBuf);
  } catch {
    return null; // wrong key or tampered data
  }
}

// ---------- Components ----------

export default function App() {
  const [name, setName] = useState("");
  const [roomPassword, setRoomPassword] = useState("");
  const [key, setKey] = useState(null);

  async function join() {
    const k = await deriveKey(roomPassword);
    setKey(k);
  }

  if (!key) {
    return (
      <div style={{ padding: 40, fontFamily: "sans-serif", maxWidth: 400 }}>
        <h1>Enter Chat</h1>
        <div style={{ marginBottom: 12 }}>
          <label>
            Display name:
            <br />
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        </div>
        <div style={{ marginBottom: 12 }}>
          <label>
            Room password:
            <br />
            <input
              type="password"
              value={roomPassword}
              onChange={(e) => setRoomPassword(e.target.value)}
            />
          </label>
        </div>
        <button disabled={!name || !roomPassword} onClick={join}>
          Join
        </button>
      </div>
    );
  }

  return <ChatView name={name} cryptoKey={key} />;
}

function ChatView({ name, cryptoKey }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");

  async function loadMessages() {
    const res = await fetch(`${API}/messages`);
    const data = await res.json();
    const decrypted = await Promise.all(
      data.map(async (m) => {
        const plain = await decryptMessage(cryptoKey, m.ciphertext, m.iv);
        return {
          id: m.id,
          sender: m.sender,
          text: plain === null ? "🔒 [cannot decrypt]" : plain,
          raw: m.ciphertext,
        };
      })
    );
    setMessages(decrypted);
  }

  async function sendMessage() {
    if (!draft) return;
    const { ciphertext, iv } = await encryptMessage(cryptoKey, draft);
    await fetch(`${API}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sender: name, ciphertext, iv }),
    });
    setDraft("");
    loadMessages();
  }

  return (
    <div style={{ padding: 40, fontFamily: "sans-serif", maxWidth: 700 }}>
      <h1>Test Chat App</h1>
      <p style={{ marginTop: -8, color: "#666" }}>Logged in as <b>{name}</b></p>
      <button onClick={loadMessages}>Refresh</button>
      <div
        style={{
          border: "1px solid #ccc",
          padding: 12,
          marginTop: 12,
          minHeight: 200,
        }}
      >
        {messages.length === 0 && (
          <p style={{ color: "#888" }}>No messages yet. Click Refresh.</p>
        )}
        {messages.map((m) => (
          <div key={m.id} style={{ marginBottom: 10 }}>
            <p style={{ margin: 0 }}>
              <b>{m.sender}:</b> {m.text}
            </p>
            <p style={{ margin: 0, fontSize: 11, color: "#999", wordBreak: "break-all" }}>
              ciphertext: {m.raw}
            </p>
          </div>
        ))}
      </div>
      <div style={{ marginTop: 12 }}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendMessage()}
          style={{ width: "80%" }}
          placeholder="Type a message..."
        />
        <button onClick={sendMessage}>Send</button>
      </div>
    </div>
  );
}
