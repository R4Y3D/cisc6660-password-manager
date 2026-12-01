import json
import statistics
import time
from typing import Any

from vault.crypto import KDF_ITERATIONS, decrypt_payload, derive_key, encrypt_payload, generate_salt


def run_benchmark(cipher_rounds: int = 50, kdf_rounds: int = 5) -> dict[str, Any]:
    """
    Benchmark PBKDF2-HMAC-SHA256 key derivation (600,000 iterations) and
    AES-256-GCM encryption/decryption throughput.
    """
    sample_payload = json.dumps(
        {
            "entries": [
                {
                    "id": f"bench-{i}",
                    "site": f"service{i}.example.com",
                    "username": f"user{i}@example.com",
                    "password": "DummyBenchPassword!123",
                }
                for i in range(10)
            ]
        }
    ).encode("utf-8")

    salt = generate_salt()
    kdf_times_ms: list[float] = []
    key = b""

    for _ in range(max(1, kdf_rounds)):
        t0 = time.perf_counter()
        key = derive_key("BenchmarkMasterPassword!2026", salt, iterations=KDF_ITERATIONS)
        kdf_times_ms.append((time.perf_counter() - t0) * 1000.0)

    enc_times_ms: list[float] = []
    dec_times_ms: list[float] = []

    for _ in range(max(1, cipher_rounds)):
        t1 = time.perf_counter()
        nonce, ct = encrypt_payload(sample_payload, key)
        enc_times_ms.append((time.perf_counter() - t1) * 1000.0)

        t2 = time.perf_counter()
        decrypted = decrypt_payload(ct, nonce, key)
        dec_times_ms.append((time.perf_counter() - t2) * 1000.0)
        assert decrypted == sample_payload

    return {
        "payload_bytes": len(sample_payload),
        "kdf_iterations": KDF_ITERATIONS,
        "kdf_rounds": len(kdf_times_ms),
        "cipher_rounds": len(enc_times_ms),
        "kdf_ms": {
            "avg": round(statistics.mean(kdf_times_ms), 2),
            "min": round(min(kdf_times_ms), 2),
            "max": round(max(kdf_times_ms), 2),
        },
        "aes_gcm_encrypt_ms": {
            "avg": round(statistics.mean(enc_times_ms), 4),
            "min": round(min(enc_times_ms), 4),
            "max": round(max(enc_times_ms), 4),
        },
        "aes_gcm_decrypt_ms": {
            "avg": round(statistics.mean(dec_times_ms), 4),
            "min": round(min(dec_times_ms), 4),
            "max": round(max(dec_times_ms), 4),
        },
    }


if __name__ == "__main__":
    res = run_benchmark()
    print("=== Performance Benchmark ===")
    print(f"Payload size: {res['payload_bytes']} bytes | KDF iterations: {res['kdf_iterations']:,}")
    print(f"PBKDF2 ({res['kdf_rounds']} runs): avg={res['kdf_ms']['avg']} ms (min={res['kdf_ms']['min']}, max={res['kdf_ms']['max']})")
    print(f"AES-GCM Encrypt ({res['cipher_rounds']} runs): avg={res['aes_gcm_encrypt_ms']['avg']} ms")
    print(f"AES-GCM Decrypt ({res['cipher_rounds']} runs): avg={res['aes_gcm_decrypt_ms']['avg']} ms")
