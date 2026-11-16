import base64
import json
import os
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


def _b64e(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def _b64d(data_str: str) -> bytes:
    return base64.b64decode(data_str.encode("ascii"))


def create_empty_vault(vault_path: str, master_password: str) -> None:
    """Create a new vault file initialized with an empty entries list."""
    path = Path(vault_path)
    if path.exists():
        raise FileExistsError(f"Vault already exists at: {vault_path}")

    salt = generate_salt()
    key = derive_key(master_password, salt)
    empty_payload = json.dumps({"entries": []}).encode("utf-8")
    nonce, ciphertext = encrypt_payload(empty_payload, key)

    vault_data = {
        "version": 1,
        "kdf": "pbkdf2-hmac-sha256",
        "iterations": KDF_ITERATIONS,
        "salt": _b64e(salt),
        "nonce": _b64e(nonce),
        "ciphertext": _b64e(ciphertext),
    }

    tmp_path = str(path) + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(vault_data, f, indent=2)
    os.replace(tmp_path, path)


def load_vault(vault_path: str, master_password: str) -> list[dict[str, Any]]:
    """
    Read, verify, and decrypt vault file.
    Returns the list of credential entries.
    """
    path = Path(vault_path)
    if not path.exists():
        raise FileNotFoundError(f"Vault file not found at: {vault_path}")

    with open(path, "r", encoding="utf-8") as f:
        vault_data = json.load(f)

    salt = _b64d(vault_data["salt"])
    nonce = _b64d(vault_data["nonce"])
    ciphertext = _b64d(vault_data["ciphertext"])
    iterations = vault_data.get("iterations", KDF_ITERATIONS)

    key = derive_key(master_password, salt, iterations=iterations)
    plaintext_bytes = decrypt_payload(ciphertext, nonce, key)
    payload = json.loads(plaintext_bytes.decode("utf-8"))
    return payload.get("entries", [])


def save_vault(vault_path: str, master_password: str, entries: list[dict[str, Any]]) -> None:
    """
    Encrypt and safely write updated entries to vault file.
    Preserves the existing salt and generates a fresh nonce.
    Uses atomic file replacement to avoid corruption.
    """
    path = Path(vault_path)
    if not path.exists():
        raise FileNotFoundError(f"Vault file not found at: {vault_path}")

    with open(path, "r", encoding="utf-8") as f:
        current_data = json.load(f)

    salt = _b64d(current_data["salt"])
    iterations = current_data.get("iterations", KDF_ITERATIONS)

    key = derive_key(master_password, salt, iterations=iterations)
    serialized_payload = json.dumps({"entries": entries}).encode("utf-8")
    fresh_nonce, ciphertext = encrypt_payload(serialized_payload, key)

    new_vault_data = {
        "version": 1,
        "kdf": "pbkdf2-hmac-sha256",
        "iterations": iterations,
        "salt": _b64e(salt),
        "nonce": _b64e(fresh_nonce),
        "ciphertext": _b64e(ciphertext),
    }

    tmp_path = str(path) + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(new_vault_data, f, indent=2)
    os.replace(tmp_path, path)
