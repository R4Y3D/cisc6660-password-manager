# CISC 6660 Applied Cryptography: Password Manager Project

**Course:** CISC 6660 Applied Cryptography, Fordham University  
**Instructor:** Dr. Mohamed Rahouti  
**Team Members:** Shamia Shanaha ([@ShamiaShanaha](https://github.com/ShamiaShanaha)) and Rayed Jawad ([@R4Y3D](https://github.com/R4Y3D))  

---

## 1. Project Overview

This repository contains the source code, local web interface, evaluation scripts, and test suite for our Applied Cryptography implementation project. The application is a local password manager that lets users create encrypted vaults, unlock them with a master password, store and manage credentials through an interactive web interface, and inspect the underlying cryptographic primitives in real time.

Rather than relying on basic symmetric encryption alone, the system uses Authenticated Encryption with Associated Data (AEAD) to protect both confidentiality and integrity. Unlocking a vault derives a 256-bit symmetric key from the master password using PBKDF2-HMAC-SHA256. Any unauthorized modification to the vault file is detected and rejected before decrypted data is exposed.

---

## 2. Cryptographic Specifications

All cryptographic operations run on the Python backend using the `cryptography` (pyca/cryptography) library.

* **Key Derivation Function (KDF):** PBKDF2 with HMAC-SHA256
  * Iteration count: 600,000 rounds (following OWASP and NIST guidance)
  * Output key length: 32 bytes (256 bits)
* **Encryption Algorithm:** AES-256 in Galois/Counter Mode (AES-GCM)
  * Nonce length: 12 bytes (96 bits), generated randomly via `os.urandom()` on every write
  * Authentication tag: 16 bytes (128 bits), verified during decryption before returning plaintext
* **Write Safety:** Atomic file replacement (`.tmp` write with flush, `os.fsync`, `0o600` permissions, and `os.replace`) to prevent vault corruption during updates or master password rotation.

### Distinguishing Salt vs. Nonce

| Property | Salt | Nonce (Initialization Vector) |
|---|---|---|
| **Primary Purpose** | Defeats precomputed dictionary and rainbow table attacks | Ensures unique ciphertext streams even when encrypting with the same key |
| **Used In** | Key derivation (PBKDF2) | Authenticated encryption (AES-GCM) |
| **Size** | 16 bytes (128 bits) | 12 bytes (96 bits) |
| **Lifecycle** | Generated once when vault is created; persists across normal writes; rotated only on master password change | Generated fresh on every single write operation |
| **Storage** | Plaintext in vault header | Plaintext in vault header |

---

## 3. Vault File Format

Each encrypted vault is persisted as a single JSON file (`.vault`) under `vaults/`:

```json
{
  "version": 1,
  "kdf": "pbkdf2-hmac-sha256",
  "iterations": 600000,
  "nonce": "<base64 encoded 12 bytes>",
  "salt": "<base64 encoded 16 bytes>",
  "ciphertext": "<base64 encoded payload + 16-byte tag>"
}
```

The decrypted payload contains a structured list of credentials:

```json
{
  "entries": [
    {
      "id": "c8a14b62-1b12-4c28-bf3a-97a61d152a55",
      "site": "example.com",
      "username": "user@example.com",
      "password": "sample_dummy_password",
      "notes": "optional label",
      "created_at": "2026-11-30T20:00:00Z"
    }
  ]
}
```

---

## 4. Repository Layout

```
.
├── README.md                  # Project overview, specs, and setup instructions
├── requirements.txt           # Project dependencies
├── vault/                     # Core cryptographic engine, storage, and session auth
│   ├── __init__.py
│   ├── crypto.py              # PBKDF2 derivation, AES-256-GCM encrypt/decrypt
│   ├── storage.py             # Vault JSON serialization and atomic writes
│   └── auth.py                # Session auto-lock and master password re-keying
├── cli/
│   ├── __init__.py
│   └── generator.py           # Random password generator and strength checker
├── web/                       # Interactive local web UI (Flask + HTML/CSS/JS)
│   ├── __init__.py
│   ├── app.py                 # Local HTTP API bound to 127.0.0.1
│   ├── templates/index.html   # Vault Manager and Crypto Inspector workspace
│   └── static/
│       ├── styles.css
│       └── app.js
├── demos/                     # Controlled cryptographic evaluation scripts (dummy data only)
│   ├── __init__.py
│   ├── debug_mode.py          # Step-by-step intermediate hex/base64 pipeline
│   ├── tamper_demo.py         # Single-byte flip and AES-GCM tag rejection
│   ├── salt_demo.py           # Derived key isolation across independent salts
│   ├── brute_force.py         # Bounded wordlist experiment reporting guesses/sec
│   └── benchmark.py           # KDF and AES-GCM latency measurements
└── tests/                     # Automated test suite
    ├── __init__.py
    ├── test_crypto.py         # Core cryptographic primitive tests
    ├── test_storage.py        # Storage, re-keying, and session auto-lock tests
    └── test_web.py            # Web API and demo integration tests
```

---

## 5. Security Demonstrations

Per professor feedback, evaluation focuses on controlled cryptographic proofs using dummy credentials only:

1. **Ciphertext Opacity:** Inspecting any `.vault` file directly (from disk or via the UI's "Inspect Raw File" dialog) shows random-looking base64 ciphertext with no readable credentials.
2. **Tamper Detection (`demos/tamper_demo.py`):** Flips 1 bit inside the ciphertext payload and attempts to open the vault. AES-GCM authentication tag verification fails immediately and rejects the vault before exposing any data.
3. **Salt Isolation Proof (`demos/salt_demo.py`):** Creates two vaults using identical dummy master passwords but independent 16-byte salts, outputting the derived 256-bit keys in hex to prove `Salt_A != Salt_B` yields `Key_A != Key_B`.
4. **Bounded Brute-Force Rate (`demos/brute_force.py`):** Runs a bounded dictionary test against a weak password (`letmein`) and a strong 20-character random password, reporting measured guesses per second and projected throughput at 600,000 PBKDF2 iterations.
5. **Debug Pipeline Inspector (`demos/debug_mode.py`):** Steps through key derivation, nonce generation, ciphertext, and authentication tag verification at each milestone in the web UI or terminal (`python -m demos.debug_mode --pause`).

---

## 6. Project Roadmap and Status

* **Week 1 (Nov 15 to Nov 21): Cryptographic Core** (Completed)
  * `vault/crypto.py`, `vault/storage.py`, `cli/generator.py`, and unit tests.
* **Week 2 (Nov 21 to Nov 28): Auth, Web UI, and Vault Lifecycle** (Completed)
  * `vault/auth.py` (inactivity auto-lock and salt-rotating master password changes).
  * `web/` (clickable local web UI for create, unlock, search, add, copy with 15s auto-clear, delete, re-key, and raw vault inspection).
* **Week 3 (Nov 28 to Dec 05): Demonstrations and Benchmarking** (Completed)
  * Interactive web demos and standalone scripts in `demos/`, plus integration tests in `tests/`.
* **Week 4 (Dec 05 to Dec 12): Final Paper and Presentation** (In Progress)
  * IEEE single-column report (10 to 20 pages, at least 5 cited references).
  * 15-minute live presentation and demonstration on Saturday, Dec 12.

---

## 7. Setup and Usage

### Prerequisites
* Python 3.11 or higher
* Git

### Installation

```bash
git clone https://github.com/R4Y3D/cisc6660-password-manager.git
cd cisc6660-password-manager

python -m venv .venv
# Windows:
.venv\Scripts\activate
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
```

### Launch the Interactive Web UI

```bash
python -m web.app
```

Open `http://127.0.0.1:5000` in your browser (it opens automatically by default).

### Run Standalone Demos and Tests

```bash
# Run full test suite
python -m pytest -v

# Run standalone demos (dummy credentials only)
python -m demos.debug_mode --pause
python -m demos.salt_demo
python -m demos.tamper_demo
python -m demos.brute_force
python -m demos.benchmark
```
