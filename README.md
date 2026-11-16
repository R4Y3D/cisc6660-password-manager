# CISC 6660 Applied Cryptography: Password Manager Project

**Course:** CISC 6660 Applied Cryptography, Fordham University  
**Instructor:** Dr. Mohamed Rahouti  
**Team Members:** Shamia Shanaha ([@ShamiaShanaha](https://github.com/ShamiaShanaha)) and Rayed Jawad ([@R4Y3D](https://github.com/R4Y3D))  

---

## 1. Project Overview

This repository contains the source code, test suite, and evaluation scripts for our Applied Cryptography implementation project. The application is a command-line password manager designed to securely store, retrieve, update, and delete credentials inside an encrypted local vault.

Rather than relying on basic symmetric encryption alone, the system utilizes Authenticated Encryption with Associated Data (AEAD) to protect both the confidentiality and integrity of all stored data. Unlocking the vault derives a 256-bit symmetric key from a master password using a standard key derivation function. Any unauthorized alteration to the vault payload is detected and rejected before decrypted data is exposed.

---

## 2. Cryptographic Specifications

All cryptographic primitives are implemented using the standard Python `cryptography` (pyca/cryptography) library.

* **Key Derivation Function (KDF):** PBKDF2 with HMAC-SHA256
  * Iteration count: 600,000 rounds (following OWASP and NIST recommendations)
  * Output key length: 32 bytes (256 bits)
* **Encryption Algorithm:** AES-256 in Galois/Counter Mode (AES-GCM)
  * Nonce length: 12 bytes (96 bits), generated randomly via `os.urandom()` on every write
  * Authentication tag: 16 bytes (128 bits), verified during decryption
* **Write Safety:** Atomic file replacement (`.tmp` write followed by `os.replace`) to prevent file corruption during password changes or disk write interrupts.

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

The encrypted vault is persisted as a single JSON file (`.vault`):

```json
{
  "version": 1,
  "kdf": "pbkdf2-hmac-sha256",
  "iterations": 600000,
  "salt": "<base64 encoded 16 bytes>",
  "nonce": "<base64 encoded 12 bytes>",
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
      "created_at": "2026-11-15T20:00:00Z"
    }
  ]
}
```

---

## 4. Repository Layout

```
.
├── README.md              # Project overview and roadmap
├── requirements.txt       # Project dependencies
├── vault/                 # Core cryptographic engine and storage
│   ├── __init__.py
│   ├── crypto.py          # KDF, AES-GCM encryption and decryption
│   ├── storage.py         # Vault serialization and atomic writes
│   └── auth.py            # Master password session authentication
├── cli/                   # User interface and command dispatcher
│   ├── __init__.py
│   ├── main.py            # CLI entry point
│   └── commands.py        # Add, get, delete, list, and change-password
├── demos/                 # Evaluation scripts for class presentation
│   ├── __init__.py
│   ├── debug_mode.py      # Step-by-step intermediate crypto visualizer
│   ├── tamper_demo.py     # Single-byte corruption verification test
│   ├── salt_demo.py       # Key derivation isolation demonstration
│   ├── brute_force.py     # Bounded dictionary attack with guesses/sec metric
│   └── benchmark.py       # Encryption and decryption cycle timings
└── tests/                 # Unit tests
    ├── __init__.py
    ├── test_crypto.py     # Cryptographic correctness tests
    └── test_storage.py    # Vault file read/write tests
```

---

## 5. Security Demonstrations

Per professor feedback, the evaluation focuses on controlled cryptographic proofs rather than subjective interface features:

1. **Tamper Detection (`demos/tamper_demo.py`):** Modifies a single byte within the ciphertext payload and attempts to open the vault. The script demonstrates that AES-GCM tag verification fails immediately and prevents any partial or corrupt plaintext from leaking.
2. **Salt Isolation Proof (`demos/salt_demo.py`):** Creates two vaults using identical master passwords but independent salts. Rather than merely showing differing ciphertexts, the script outputs the derived key material in debug mode to prove that `Salt_A != Salt_B` results in `Key_A != Key_B`.
3. **Bounded Brute-Force Rate (`demos/brute_force.py`):** Executes a bounded dictionary test against a weak master password and a complex master password. Reports computational throughput in guesses per second to quantify the workload imposed by 600,000 iterations of PBKDF2.
4. **Intermediate Pipeline Inspection (`demos/debug_mode.py`):** Runs the vault operations with a `--debug` flag to display raw hexadecimal representations of the salt, derived key, nonce, ciphertext, and authentication tag using dummy credentials only.

---

## 6. Project Roadmap and Milestones

### Week 1 (Nov 15 to Nov 21): Cryptographic Core
* **Rayed:** Implement `vault/crypto.py` (PBKDF2 key derivation, AES-GCM encrypt/decrypt, custom exception handling).
* **Shamia:** Implement `vault/storage.py` (JSON vault schema, base64 translation, atomic write with `.tmp` staging).
* **Both:** Configure repository, verify Python environment, draft test cases in `tests/test_crypto.py`.

### Week 2 (Nov 21 to Nov 28): CLI and Vault Lifecycle
* **Rayed:** Implement session management and `change-password` re-keying logic in `vault/auth.py`.
* **Shamia:** Build user commands in `cli/commands.py` (`create`, `add`, `get`, `delete`, `list`).
* **Both:** Integrate clipboard copy with auto-clear timeout and verify error handling on invalid passwords.

### Week 3 (Nov 28 to Dec 05): Demonstrations and Benchmarking
* **Rayed:** Build `demos/debug_mode.py` and `demos/salt_demo.py` for key isolation verification.
* **Shamia:** Build `demos/tamper_demo.py` and `demos/brute_force.py` with performance throughput metrics.
* **Both:** Complete unit test suite (`pytest`) and gather benchmark data for the report.

### Week 4 (Dec 05 to Dec 12): Documentation and Final Presentation
* **Report Writing (10 to 20 pages, IEEE format, single-column):**
  * Introduction, Related Work, and Cryptographic Background: Rayed
  * Architecture, Implementation Details, and File Operations: Shamia
  * Evaluation, Tamper Experiments, and Brute-Force Benchmarks: Rayed and Shamia
  * Conclusion and References: Both
* **Presentation Preparation:** Slides and rehearsed terminal demo (~15 minutes) for Saturday, Dec 12.

---

## 7. Setup and Installation

### Prerequisites
* Python 3.11 or higher
* Git

### Installation Steps

```bash
# Clone the repository
git clone https://github.com/R4Y3D/cisc6660-password-manager.git
cd cisc6660-password-manager

# Create and activate virtual environment
python -m venv .venv

# Windows:
.venv\Scripts\activate

# macOS / Linux:
# source .venv/bin/activate

# Install dependencies
pip install -r requirements.txt
```

### Running Tests

```bash
pytest -v
```
