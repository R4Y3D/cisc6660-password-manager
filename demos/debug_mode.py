import argparse
import base64
import json
import time
from typing import Any

from vault.crypto import (
    KDF_ITERATIONS,
    decrypt_payload,
    derive_key,
    encrypt_payload,
    generate_salt,
)


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def run_debug_pipeline(
    master_password: str = "demo_master_pw_123",
    site: str = "dummy-portal.edu",
    username: str = "demo_student@example.edu",
    password: str = "DummyCred!2026",
) -> dict[str, Any]:
    """
    Execute a full key-derivation, encryption, and decryption pipeline using
    dummy credentials only and return milestone artifacts in hex and base64.
    """
    dummy_entry = {
        "entries": [
            {
                "id": "demo-0001",
                "site": site,
                "username": username,
                "password": password,
            }
        ]
    }
    plaintext_bytes = json.dumps(dummy_entry).encode("utf-8")

    # Milestone 1: Generate 16-byte KDF salt
    salt = generate_salt()

    # Milestone 2: Derive 256-bit key via PBKDF2-HMAC-SHA256
    t0 = time.perf_counter()
    derived_key = derive_key(master_password, salt, iterations=KDF_ITERATIONS)
    kdf_ms = (time.perf_counter() - t0) * 1000.0

    # Milestone 3: Encrypt with AES-256-GCM (fresh 12-byte nonce + 16-byte tag)
    t1 = time.perf_counter()
    nonce, ciphertext_with_tag = encrypt_payload(plaintext_bytes, derived_key)
    enc_ms = (time.perf_counter() - t1) * 1000.0

    ciphertext_body = ciphertext_with_tag[:-16]
    auth_tag = ciphertext_with_tag[-16:]

    # Milestone 4: Verify authentication tag and decrypt
    t2 = time.perf_counter()
    recovered_bytes = decrypt_payload(ciphertext_with_tag, nonce, derived_key)
    dec_ms = (time.perf_counter() - t2) * 1000.0

    return {
        "dummy_warning": "Demonstration uses dummy credentials only. Never expose real passwords or keys.",
        "milestones": [
            {
                "step": 1,
                "title": "Plaintext Preparation (Dummy Data)",
                "details": {
                    "dummy_master_password": master_password,
                    "plaintext_json": plaintext_bytes.decode("utf-8"),
                    "plaintext_hex": plaintext_bytes.hex(),
                    "plaintext_bytes": len(plaintext_bytes),
                },
            },
            {
                "step": 2,
                "title": "Random Salt Generation",
                "details": {
                    "salt_bytes": len(salt),
                    "salt_hex": salt.hex(),
                    "salt_b64": _b64(salt),
                },
            },
            {
                "step": 3,
                "title": f"Key Derivation (PBKDF2-HMAC-SHA256, {KDF_ITERATIONS:,} iterations)",
                "details": {
                    "key_bytes": len(derived_key),
                    "derived_key_hex": derived_key.hex(),
                    "derived_key_b64": _b64(derived_key),
                    "elapsed_ms": round(kdf_ms, 2),
                },
            },
            {
                "step": 4,
                "title": "AES-256-GCM Authenticated Encryption",
                "details": {
                    "nonce_bytes": len(nonce),
                    "nonce_hex": nonce.hex(),
                    "nonce_b64": _b64(nonce),
                    "ciphertext_body_hex": ciphertext_body.hex(),
                    "auth_tag_bytes": len(auth_tag),
                    "auth_tag_hex": auth_tag.hex(),
                    "auth_tag_b64": _b64(auth_tag),
                    "elapsed_ms": round(enc_ms, 3),
                },
            },
            {
                "step": 5,
                "title": "Tag Verification & Decryption",
                "details": {
                    "tag_verified": True,
                    "recovered_matches_original": recovered_bytes == plaintext_bytes,
                    "elapsed_ms": round(dec_ms, 3),
                },
            },
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Interactive cryptography pipeline inspector (dummy data only).")
    parser.add_argument("--pause", action="store_true", help="Pause at each milestone waiting for Enter.")
    args = parser.parse_args()

    result = run_debug_pipeline()
    print(result["dummy_warning"])
    for m in result["milestones"]:
        print(f"\n=== Step {m['step']}: {m['title']} ===")
        for k, v in m["details"].items():
            print(f"  {k}: {v}")
        if args.pause:
            input("Press Enter to continue to next milestone...")


if __name__ == "__main__":
    main()
