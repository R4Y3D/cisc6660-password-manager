import base64
import json
from typing import Any

from vault.crypto import KDF_ITERATIONS, derive_key, encrypt_payload, generate_salt


def run_salt_isolation_demo(master_password: str = "demo_shared_password_123") -> dict[str, Any]:
    """
    Demonstrate that identical master passwords paired with independent 16-byte
    random salts yield distinct derived keys (and therefore distinct ciphertexts).
    """
    payload = json.dumps(
        {
            "entries": [
                {
                    "id": "demo-salt-1",
                    "site": "dummy-bank.example",
                    "username": "alice_demo",
                    "password": "DummyValue!111",
                }
            ]
        }
    ).encode("utf-8")

    salt_a = generate_salt()
    salt_b = generate_salt()

    key_a = derive_key(master_password, salt_a, iterations=KDF_ITERATIONS)
    key_b = derive_key(master_password, salt_b, iterations=KDF_ITERATIONS)

    nonce_a, ct_a = encrypt_payload(payload, key_a)
    nonce_b, ct_b = encrypt_payload(payload, key_b)

    return {
        "dummy_master_password": master_password,
        "iterations": KDF_ITERATIONS,
        "vault_a": {
            "salt_hex": salt_a.hex(),
            "derived_key_hex": key_a.hex(),
            "nonce_hex": nonce_a.hex(),
            "ciphertext_b64": base64.b64encode(ct_a).decode("ascii"),
        },
        "vault_b": {
            "salt_hex": salt_b.hex(),
            "derived_key_hex": key_b.hex(),
            "nonce_hex": nonce_b.hex(),
            "ciphertext_b64": base64.b64encode(ct_b).decode("ascii"),
        },
        "comparisons": {
            "salts_differ": salt_a != salt_b,
            "derived_keys_differ": key_a != key_b,
            "ciphertexts_differ": ct_a != ct_b,
        },
    }


if __name__ == "__main__":
    out = run_salt_isolation_demo()
    print("=== Salt Isolation Demonstration (Dummy Password) ===")
    print("Master Password:", out["dummy_master_password"])
    print("\nVault A:")
    for k, v in out["vault_a"].items():
        print(f"  {k}: {v}")
    print("\nVault B:")
    for k, v in out["vault_b"].items():
        print(f"  {k}: {v}")
    print("\nVerification:")
    print("  salts_differ:", out["comparisons"]["salts_differ"])
    print("  derived_keys_differ:", out["comparisons"]["derived_keys_differ"])
    print("  ciphertexts_differ:", out["comparisons"]["ciphertexts_differ"])
