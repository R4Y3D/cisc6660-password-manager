import json
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .crypto import (
    KDF_ITERATIONS,
    TamperDetectedError,
    decrypt_payload,
    derive_key,
    encrypt_payload,
    generate_salt,
)
from .storage import create_empty_vault, load_vault, read_vault_file, write_vault_file


class SessionLockedError(Exception):
    """Raised when an operation is attempted on a locked or expired vault session."""


def change_master_password(vault_path: str, old_password: str, new_password: str) -> int:
    """
    Decrypt the vault with old_password, rotate the 16-byte salt, derive a new key
    from new_password, and atomically rewrite the vault with a fresh nonce.
    Returns the number of preserved entries.
    """
    if not isinstance(new_password, str) or len(new_password) == 0:
        raise ValueError("New master password must be a non-empty string.")

    entries = load_vault(vault_path, old_password)
    new_salt = generate_salt()
    new_key = derive_key(new_password, new_salt, iterations=KDF_ITERATIONS)
    payload = json.dumps({"entries": entries}).encode("utf-8")
    fresh_nonce, ciphertext = encrypt_payload(payload, new_key)
    write_vault_file(Path(vault_path), new_salt, KDF_ITERATIONS, fresh_nonce, ciphertext)
    return len(entries)


class VaultSession:
    """
    Thread-safe in-memory session manager for an unlocked password vault.
    Tracks inactivity and automatically locks and clears derived key material.
    """

    def __init__(self, timeout_seconds: int = 300) -> None:
        self.timeout_seconds = timeout_seconds
        self._lock = threading.RLock()
        self._vault_path: Path | None = None
        self._key_buf: bytearray | None = None
        self._salt: bytes | None = None
        self._iterations: int = KDF_ITERATIONS
        self._last_activity: float = 0.0

    def _clear_key(self) -> None:
        if self._key_buf is not None:
            for i in range(len(self._key_buf)):
                self._key_buf[i] = 0
            self._key_buf = None
        self._salt = None
        self._vault_path = None
        self._last_activity = 0.0

    def _check_unlocked(self) -> tuple[Path, bytes]:
        if self._key_buf is None or self._vault_path is None:
            raise SessionLockedError("Vault is locked. Please unlock with your master password.")
        elapsed = time.monotonic() - self._last_activity
        if elapsed >= self.timeout_seconds:
            self._clear_key()
            raise SessionLockedError("Session timed out due to inactivity. Vault has been locked.")
        self._last_activity = time.monotonic()
        return self._vault_path, bytes(self._key_buf)

    def status(self) -> dict[str, Any]:
        with self._lock:
            if self._key_buf is None or self._vault_path is None:
                return {"unlocked": False, "vault_path": None, "seconds_remaining": 0}
            elapsed = time.monotonic() - self._last_activity
            remaining = max(0, int(self.timeout_seconds - elapsed))
            if remaining == 0:
                self._clear_key()
                return {"unlocked": False, "vault_path": None, "seconds_remaining": 0}
            return {
                "unlocked": True,
                "vault_name": self._vault_path.name,
                "vault_path": str(self._vault_path),
                "seconds_remaining": remaining,
                "timeout_seconds": self.timeout_seconds,
            }

    def create_and_unlock(self, vault_path: str, master_password: str) -> None:
        with self._lock:
            create_empty_vault(vault_path, master_password)
            self.unlock(vault_path, master_password)

    def unlock(self, vault_path: str, master_password: str) -> list[dict[str, Any]]:
        with self._lock:
            path = Path(vault_path)
            salt, nonce, ciphertext, iterations = read_vault_file(path)
            key = derive_key(master_password, salt, iterations=iterations)
            plaintext = decrypt_payload(ciphertext, nonce, key)
            payload = json.loads(plaintext.decode("utf-8"))

            self._clear_key()
            self._vault_path = path
            self._key_buf = bytearray(key)
            self._salt = salt
            self._iterations = iterations
            self._last_activity = time.monotonic()
            return payload.get("entries", [])

    def lock(self) -> None:
        with self._lock:
            self._clear_key()

    def set_timeout(self, timeout_seconds: int) -> None:
        if timeout_seconds < 10:
            raise ValueError("Auto-lock timeout must be at least 10 seconds.")
        with self._lock:
            self.timeout_seconds = timeout_seconds
            if self._key_buf is not None:
                self._last_activity = time.monotonic()

    def list_entries(self, query: str = "") -> list[dict[str, Any]]:
        with self._lock:
            path, key = self._check_unlocked()
            salt, nonce, ciphertext, _ = read_vault_file(path)
            if salt != self._salt:
                self._clear_key()
                raise TamperDetectedError("Vault salt changed unexpectedly on disk.")
            plaintext = decrypt_payload(ciphertext, nonce, key)
            entries = json.loads(plaintext.decode("utf-8")).get("entries", [])
            q = query.strip().lower()
            if not q:
                return entries
            return [
                e for e in entries
                if q in e.get("site", "").lower() or q in e.get("username", "").lower()
            ]

    def add_entry(self, site: str, username: str, password: str, notes: str = "") -> dict[str, Any]:
        site = site.strip()
        username = username.strip()
        if not site or not username or not password:
            raise ValueError("Site, username, and password are required.")

        with self._lock:
            path, key = self._check_unlocked()
            salt, old_nonce, old_ct, iterations = read_vault_file(path)
            if salt != self._salt:
                self._clear_key()
                raise TamperDetectedError("Vault salt changed unexpectedly on disk.")
            plaintext = decrypt_payload(old_ct, old_nonce, key)
            entries = json.loads(plaintext.decode("utf-8")).get("entries", [])

            entry = {
                "id": str(uuid.uuid4()),
                "site": site,
                "username": username,
                "password": password,
                "notes": notes.strip(),
                "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            }
            entries.append(entry)

            serialized = json.dumps({"entries": entries}).encode("utf-8")
            fresh_nonce, new_ct = encrypt_payload(serialized, key)
            write_vault_file(path, salt, iterations, fresh_nonce, new_ct)
            return entry

    def update_entry(
        self, entry_id: str, site: str, username: str, password: str, notes: str = ""
    ) -> dict[str, Any] | None:
        site = site.strip()
        username = username.strip()
        if not site or not username or not password:
            raise ValueError("Site, username, and password are required.")

        with self._lock:
            path, key = self._check_unlocked()
            salt, old_nonce, old_ct, iterations = read_vault_file(path)
            if salt != self._salt:
                self._clear_key()
                raise TamperDetectedError("Vault salt changed unexpectedly on disk.")
            plaintext = decrypt_payload(old_ct, old_nonce, key)
            entries = json.loads(plaintext.decode("utf-8")).get("entries", [])

            updated_entry = None
            for entry in entries:
                if entry.get("id") == entry_id:
                    entry["site"] = site
                    entry["username"] = username
                    entry["password"] = password
                    entry["notes"] = notes.strip()
                    entry["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                    updated_entry = entry
                    break

            if updated_entry is None:
                return None

            serialized = json.dumps({"entries": entries}).encode("utf-8")
            fresh_nonce, new_ct = encrypt_payload(serialized, key)
            write_vault_file(path, salt, iterations, fresh_nonce, new_ct)
            return updated_entry

    def delete_entry(self, entry_id: str) -> bool:
        with self._lock:
            path, key = self._check_unlocked()
            salt, old_nonce, old_ct, iterations = read_vault_file(path)
            if salt != self._salt:
                self._clear_key()
                raise TamperDetectedError("Vault salt changed unexpectedly on disk.")
            plaintext = decrypt_payload(old_ct, old_nonce, key)
            entries = json.loads(plaintext.decode("utf-8")).get("entries", [])
            remaining = [e for e in entries if e.get("id") != entry_id]
            if len(remaining) == len(entries):
                return False

            serialized = json.dumps({"entries": remaining}).encode("utf-8")
            fresh_nonce, new_ct = encrypt_payload(serialized, key)
            write_vault_file(path, salt, iterations, fresh_nonce, new_ct)
            return True

    def change_password(self, old_password: str, new_password: str) -> int:
        with self._lock:
            path, _ = self._check_unlocked()
            count = change_master_password(str(path), old_password, new_password)
            self.unlock(str(path), new_password)
            return count
