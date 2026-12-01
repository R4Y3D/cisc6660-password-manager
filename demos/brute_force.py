import json
import time
from typing import Any

from vault.crypto import KDF_ITERATIONS, TamperDetectedError, decrypt_payload, derive_key, encrypt_payload, generate_salt

DEFAULT_WORDLIST = [
    "123456",
    "password",
    "12345678",
    "qwerty",
    "abc123",
    "monkey",
    "letmein",
    "dragon",
    "baseball",
    "football",
    "iloveyou",
    "trustno1",
    "sunshine",
    "princess",
    "admin123",
    "welcome",
    "shadow",
    "master",
    "passw0rd",
    "fordham1",
]


def _attempt_dictionary(
    ciphertext: bytes,
    nonce: bytes,
    salt: bytes,
    iterations: int,
    candidates: list[str],
) -> dict[str, Any]:
    t0 = time.perf_counter()
    guesses = 0
    matched_password = None

    for candidate in candidates:
        guesses += 1
        key = derive_key(candidate, salt, iterations=iterations)
        try:
            decrypt_payload(ciphertext, nonce, key)
            matched_password = candidate
            break
        except TamperDetectedError:
            continue

    elapsed = max(time.perf_counter() - t0, 1e-9)
    guesses_per_sec = guesses / elapsed
    return {
        "guesses_tried": guesses,
        "elapsed_seconds": round(elapsed, 4),
        "guesses_per_second": round(guesses_per_sec, 2),
        "cracked": matched_password is not None,
        "matched_password": matched_password,
    }


def run_brute_force_demo(iterations: int = 50_000, max_guesses: int = 20) -> dict[str, Any]:
    """
    Run a bounded dictionary guessing experiment against two dummy vaults:
      - Weak vault (master password 'letmein', present in the small dictionary)
      - Strong vault (random 20-char passphrase, absent from dictionary)
    Reports measured guesses/second at the test iteration count and projects
    the equivalent guesses/second at the production 600,000-iteration setting.
    """
    candidates = DEFAULT_WORDLIST[: max(1, min(max_guesses, len(DEFAULT_WORDLIST)))]
    payload = json.dumps({"entries": [{"site": "dummy.test", "username": "u", "password": "p"}]}).encode("utf-8")

    # Vault A: Weak dummy password
    salt_weak = generate_salt()
    weak_pw = "letmein"
    key_weak = derive_key(weak_pw, salt_weak, iterations=iterations)
    nonce_weak, ct_weak = encrypt_payload(payload, key_weak)
    weak_res = _attempt_dictionary(ct_weak, nonce_weak, salt_weak, iterations, candidates)

    # Vault B: Strong dummy password
    salt_strong = generate_salt()
    strong_pw = "K9#mP2!vQ8@xL4$zR7&w"
    key_strong = derive_key(strong_pw, salt_strong, iterations=iterations)
    nonce_strong, ct_strong = encrypt_payload(payload, key_strong)
    strong_res = _attempt_dictionary(ct_strong, nonce_strong, salt_strong, iterations, candidates)

    # Scale throughput linearly to estimate production 600,000-iteration cost
    scale_factor = KDF_ITERATIONS / iterations
    projected_prod_gps = round(strong_res["guesses_per_second"] / scale_factor, 2)

    return {
        "test_iterations": iterations,
        "production_iterations": KDF_ITERATIONS,
        "wordlist_size": len(candidates),
        "weak_vault": weak_res,
        "strong_vault": strong_res,
        "projected_production_guesses_per_second": projected_prod_gps,
    }


if __name__ == "__main__":
    res = run_brute_force_demo()
    print("=== Bounded Brute-Force Experiment ===")
    print(f"Test KDF Iterations: {res['test_iterations']:,} (Production: {res['production_iterations']:,})")
    print("Weak Vault Result:", res["weak_vault"])
    print("Strong Vault Result:", res["strong_vault"])
    print("Projected guesses/sec at 600,000 iterations:", res["projected_production_guesses_per_second"])
