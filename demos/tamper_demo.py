import base64
import json
import tempfile
from pathlib import Path
from typing import Any

from vault.crypto import TamperDetectedError
from vault.storage import create_empty_vault, load_vault, save_vault


def run_tamper_demo(byte_index: int = 0) -> dict[str, Any]:
    """
    Create a temporary dummy vault, flip 1 bit in the decoded ciphertext byte at
    byte_index, and verify that AES-GCM tag verification rejects it cleanly.
    """
    dummy_pw = "demo_tamper_master_pw"
    dummy_entries = [
        {
            "id": "demo-tamper-1",
            "site": "demo-mail.example",
            "username": "demo_user",
            "password": "DummySecretValue!99",
        }
    ]

    with tempfile.TemporaryDirectory() as tmpdir:
        vpath = Path(tmpdir) / "tamper_demo.vault"
        create_empty_vault(str(vpath), dummy_pw)
        save_vault(str(vpath), dummy_pw, dummy_entries)

        # Confirm intact vault opens normally first
        original_loaded = load_vault(str(vpath), dummy_pw)

        raw_json = json.loads(vpath.read_text(encoding="utf-8"))
        ct_bytes = bytearray(base64.b64decode(raw_json["ciphertext"]))
        idx = max(0, min(byte_index, len(ct_bytes) - 1))

        original_byte = ct_bytes[idx]
        ct_bytes[idx] ^= 0x01  # Flip 1 bit
        tampered_byte = ct_bytes[idx]

        raw_json["ciphertext"] = base64.b64encode(bytes(ct_bytes)).decode("ascii")
        vpath.write_text(json.dumps(raw_json, indent=2), encoding="utf-8")

        rejected = False
        error_message = ""
        try:
            load_vault(str(vpath), dummy_pw)
        except TamperDetectedError as exc:
            rejected = True
            error_message = str(exc)

        return {
            "entries_before_tamper": len(original_loaded),
            "ciphertext_total_bytes": len(ct_bytes),
            "tampered_byte_index": idx,
            "original_byte_hex": f"0x{original_byte:02x}",
            "tampered_byte_hex": f"0x{tampered_byte:02x}",
            "tamper_detected": rejected,
            "error_message": error_message,
        }


if __name__ == "__main__":
    res = run_tamper_demo()
    print("=== Single-Byte Tamper Detection Demo ===")
    for k, v in res.items():
        print(f"  {k}: {v}")
