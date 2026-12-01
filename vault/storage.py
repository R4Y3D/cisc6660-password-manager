import base64 
import json 
import os 
from pathlib import Path 
from typing import Any 

from .crypto import (
    KDF_ITERATIONS, NONCE_LENGTH, SALT_LENGTH, TamperDetectedError, decrypt_payload, derive_key, encrypt_payload, generate_salt,
)

def b64e(data: bytes) -> str: 
    #encode bytes as base64 and then turn the resultinto a normal string for JSON
    return base64.b64encode(data).decode("ascii")

def b64d(text: str) -> bytes: 
    return base64.b64decode(text.encode("ascii"), validate = True)

def read_vault_file(path: Path) -> tuple[bytes, bytes, bytes, int]: 
    # if the vailt file does not exist 
    if not path.exists(): 
        raise FileNotFoundError(f"Vault file not found at: {path}")
    #any issues reading the file means it was edited 
    try: 
        with open(path, "r", encoding = "utf-8") as f:
            data = json.load(f)
            
        
        salt = b64d(data["salt"])
        nonce = b64d(data["nonce"])
        ciphertext = b64d(data["ciphertext"])
        iterations = data.get("iterations", KDF_ITERATIONS)
        
        # It checks if the values are the right size and types
        if (
            data.get("version") != 1
            or data.get("kdf") != "pbkdf2-hmac-sha256"
            or len(salt) != SALT_LENGTH
            or len(nonce) != NONCE_LENGTH
            or len(ciphertext) < 16
            or type(iterations) is not int
            or iterations <= 0
        ):
            raise ValueError("Vault header has the wrong size")
    # The error jusst means that the field is missing, or the text is broken, or a value is the wrong type
    except (KeyError, ValueError, TypeError, AttributeError) as e: 
        raise TamperDetectedError("Vault file has been modified") from e
    
    return salt, nonce, ciphertext, iterations

def write_vault_file(path: Path, salt:bytes, iterations: int, nonce: bytes, ciphertext: bytes) -> None: 
    vault_data = {
        "version": 1, 
        "kdf": "pbkdf2-hmac-sha256",
        "iterations": iterations, 
        "nonce": b64e(nonce),
        "salt": b64e(salt), 
        "ciphertext": b64e(ciphertext),
        
    }
    tmp_path = path.with_name(path.name+ ".tmp")
    try: 
        with open(tmp_path, "w", encoding="utf-8") as f: 
            json.dump(vault_data, f, indent = 2)
            f.flush()
            os.fsync(f.fileno())
            
        os.chmod(tmp_path, 0o600)
        
        os.replace(tmp_path, path)
        
    except Exception:
        if tmp_path.exists(): 
            tmp_path.unlink()
            
        raise 
# creates a new vault with a new random salt and an empty list of logins and does not overwrite the vault that already is there  
def create_empty_vault(vault_path: str, master_password: str) -> None: 
    path = Path(vault_path)
    
    if path.exists(): 
        raise FileExistsError(f"Vault already exists at: {vault_path}")
    
    salt = generate_salt()
    key = derive_key(master_password, salt)
    empty_payload = json.dumps({"entries": []}).encode("utf-8")
    nonce, ciphertext = encrypt_payload(empty_payload, key)
    write_vault_file(path,salt, KDF_ITERATIONS, nonce, ciphertext)

# It returns the list of the saved logins. Makes the key from the password and the saved salt and then decrypts.
def load_vault(vault_path: str, master_password: str) -> list[dict[str, Any]]: 
    salt,nonce,ciphertext, iterations = read_vault_file(Path(vault_path))
    
    key = derive_key(master_password, salt, iterations=iterations)
    plaintext_bytes = decrypt_payload(ciphertext, nonce, key)
    payload = json.loads(plaintext_bytes.decode("utf-8"))
    return payload.get("entries", [])

#It saves a new list of logins in the vault. It decrypts the old data to check if  the password is right and the file is not changed. Then it encrypts.
def save_vault(vault_path: str, master_password: str, entries: list[dict[str, Any]]) -> None: 
    path = Path(vault_path)
    salt, old_nonce, old_ciphertext, iterations = read_vault_file(path)
    key = derive_key(master_password, salt, iterations = iterations)
    decrypt_payload(old_ciphertext, old_nonce, key)
    serialized_payload = json.dumps({"entries": entries}).encode("utf-8")
    fresh_nonce, ciphertext = encrypt_payload(serialized_payload, key)
    write_vault_file(path, salt, iterations, fresh_nonce, ciphertext)
    