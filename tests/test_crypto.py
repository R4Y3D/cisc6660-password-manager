import pytest
from vault.crypto import (
    TamperDetectedError,
    decrypt_payload,
    derive_key,
    encrypt_payload,
    generate_nonce,
    generate_salt,
)


def test_derive_key_determinism():
    password = "CorrectHorseBatteryStaple123"
    salt = generate_salt()
    # Using low iterations for fast unit test execution
    key1 = derive_key(password, salt, iterations=10_000)
    key2 = derive_key(password, salt, iterations=10_000)
    assert key1 == key2
    assert len(key1) == 32


def test_different_salts_produce_different_keys():
    password = "IdenticalMasterPassword!99"
    salt1 = generate_salt()
    salt2 = generate_salt()
    assert salt1 != salt2

    key1 = derive_key(password, salt1, iterations=10_000)
    key2 = derive_key(password, salt2, iterations=10_000)
    assert key1 != key2


def test_encrypt_decrypt_roundtrip():
    salt = generate_salt()
    key = derive_key("test_master_pw", salt, iterations=10_000)
    message = b"Secret payload containing dummy user credentials"

    nonce, ciphertext = encrypt_payload(message, key)
    decrypted = decrypt_payload(ciphertext, nonce, key)
    assert decrypted == message


def test_fresh_nonce_per_encryption():
    salt = generate_salt()
    key = derive_key("test_master_pw", salt, iterations=10_000)
    message = b"Constant message"

    nonce1, ct1 = encrypt_payload(message, key)
    nonce2, ct2 = encrypt_payload(message, key)
    assert nonce1 != nonce2
    assert ct1 != ct2


def test_decrypt_with_wrong_key_raises_error():
    salt = generate_salt()
    key_correct = derive_key("correct_pw", salt, iterations=10_000)
    key_wrong = derive_key("wrong_pw", salt, iterations=10_000)
    message = b"Confidential data"

    nonce, ciphertext = encrypt_payload(message, key_correct)
    with pytest.raises(TamperDetectedError):
        decrypt_payload(ciphertext, nonce, key_wrong)


def test_tamper_single_byte_raises_error():
    salt = generate_salt()
    key = derive_key("master_pw", salt, iterations=10_000)
    message = b"Important records that must not be altered"

    nonce, ciphertext = encrypt_payload(message, key)
    # Tamper with the 5th byte of ciphertext
    corrupted = bytearray(ciphertext)
    corrupted[4] ^= 0x01

    with pytest.raises(TamperDetectedError):
        decrypt_payload(bytes(corrupted), nonce, key)
