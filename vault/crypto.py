import os
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes
from cryptography.exceptions import InvalidTag

KDF_ITERATIONS = 600_000
KEY_LENGTH = 32
NONCE_LENGTH = 12
SALT_LENGTH = 16


class TamperDetectedError(Exception):
    """Raised when authentication tag verification fails during decryption."""
    pass


def generate_salt(length: int = SALT_LENGTH) -> bytes:
    """Generate a cryptographically secure random salt for KDF key derivation."""
    return os.urandom(length)


def generate_nonce(length: int = NONCE_LENGTH) -> bytes:
    """Generate a fresh random nonce (IV) for AES-GCM encryption."""
    return os.urandom(length)


def derive_key(master_password: str, salt: bytes, iterations: int = KDF_ITERATIONS) -> bytes:
    """
    Derive a 256-bit symmetric key from master password and salt using PBKDF2-HMAC-SHA256.
    """
    if not isinstance(master_password, str) or len(master_password) == 0:
        raise ValueError("Master password must be a non-empty string.")
    if not isinstance(salt, bytes) or len(salt) < 16:
        raise ValueError("Salt must be at least 16 bytes.")

    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=KEY_LENGTH,
        salt=salt,
        iterations=iterations,
    )
    return kdf.derive(master_password.encode("utf-8"))


def encrypt_payload(plaintext: bytes, key: bytes) -> tuple[bytes, bytes]:
    """
    Encrypt plaintext using AES-256-GCM with a fresh random 12-byte nonce.
    Returns (nonce, ciphertext_with_tag).
    The last 16 bytes of the returned ciphertext contain the authentication tag.
    """
    if not isinstance(key, bytes) or len(key) != KEY_LENGTH:
        raise ValueError("AES-256 key must be exactly 32 bytes.")

    nonce = generate_nonce()
    aesgcm = AESGCM(key)
    ciphertext_with_tag = aesgcm.encrypt(nonce, plaintext, None)
    return nonce, ciphertext_with_tag


def decrypt_payload(ciphertext_with_tag: bytes, nonce: bytes, key: bytes) -> bytes:
    """
    Decrypt ciphertext and verify the authentication tag using AES-256-GCM.
    Raises TamperDetectedError if the tag check fails or data is corrupted.
    """
    if not isinstance(key, bytes) or len(key) != KEY_LENGTH:
        raise ValueError("AES-256 key must be exactly 32 bytes.")
    if not isinstance(nonce, bytes) or len(nonce) != NONCE_LENGTH:
        raise ValueError(f"AES-GCM nonce must be exactly {NONCE_LENGTH} bytes.")

    aesgcm = AESGCM(key)
    try:
        return aesgcm.decrypt(nonce, ciphertext_with_tag, None)
    except InvalidTag as e:
        raise TamperDetectedError(
            "Authentication tag verification failed. Vault contents have been modified or master password is invalid."
        ) from e
