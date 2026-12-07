import json
import time
import pytest
from pathlib import Path

from vault.crypto import TamperDetectedError
from vault.storage import create_empty_vault, load_vault, read_vault_file, save_vault
from vault.auth import SessionLockedError, VaultSession, change_master_password
from cli.generator import check_strength, generate_password


def test_create_and_load_empty_vault(tmp_path):
    vpath = tmp_path / "test.vault"
    create_empty_vault(str(vpath), "MasterPass!2026")
    assert vpath.exists()
    entries = load_vault(str(vpath), "MasterPass!2026")
    assert entries == []


def test_create_existing_vault_raises(tmp_path):
    vpath = tmp_path / "dup.vault"
    create_empty_vault(str(vpath), "MasterPass!2026")
    with pytest.raises(FileExistsError):
        create_empty_vault(str(vpath), "MasterPass!2026")


def test_save_preserves_salt_and_rotates_nonce(tmp_path):
    vpath = tmp_path / "rotate.vault"
    pw = "MasterPass!2026"
    create_empty_vault(str(vpath), pw)
    salt1, nonce1, _, _ = read_vault_file(vpath)

    sample = [{"id": "1", "site": "example.com", "username": "u", "password": "p"}]
    save_vault(str(vpath), pw, sample)
    salt2, nonce2, _, _ = read_vault_file(vpath)

    assert salt1 == salt2
    assert nonce1 != nonce2
    assert load_vault(str(vpath), pw) == sample


def test_save_rejects_wrong_password_without_corrupting(tmp_path):
    vpath = tmp_path / "safe.vault"
    pw = "CorrectPass!2026"
    create_empty_vault(str(vpath), pw)
    sample = [{"id": "1", "site": "example.com", "username": "u", "password": "p"}]
    save_vault(str(vpath), pw, sample)

    with pytest.raises(TamperDetectedError):
        save_vault(str(vpath), "WrongPassword", [])

    # Original data must still be intact
    assert load_vault(str(vpath), pw) == sample


def test_tamper_json_header_or_ciphertext_detected(tmp_path):
    vpath = tmp_path / "tamper.vault"
    pw = "CorrectPass!2026"
    create_empty_vault(str(vpath), pw)

    data = json.loads(vpath.read_text(encoding="utf-8"))
    ct = list(data["ciphertext"])
    ct[0] = "A" if ct[0] != "A" else "B"
    data["ciphertext"] = "".join(ct)
    vpath.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(TamperDetectedError):
        load_vault(str(vpath), pw)


def test_change_master_password_rotates_salt_and_keeps_entries(tmp_path):
    vpath = tmp_path / "rekey.vault"
    old_pw = "OldMaster!123"
    new_pw = "NewMaster!456"
    create_empty_vault(str(vpath), old_pw)
    sample = [{"id": "1", "site": "fordham.edu", "username": "student", "password": "pw"}]
    save_vault(str(vpath), old_pw, sample)
    salt_before, _, _, _ = read_vault_file(vpath)

    count = change_master_password(str(vpath), old_pw, new_pw)
    assert count == 1
    salt_after, _, _, _ = read_vault_file(vpath)
    assert salt_after != salt_before

    with pytest.raises(TamperDetectedError):
        load_vault(str(vpath), old_pw)
    assert load_vault(str(vpath), new_pw) == sample


def test_vault_session_crud_and_autolock(tmp_path):
    vpath = tmp_path / "session.vault"
    pw = "SessionPass!2026"
    session = VaultSession(timeout_seconds=1)
    session.create_and_unlock(str(vpath), pw)

    added = session.add_entry("github.com", "rayed", "DummyPass!99", notes="class repo")
    assert len(session.list_entries()) == 1
    assert len(session.list_entries("git")) == 1
    updated = session.update_entry(added["id"], "github.com", "rayed_updated", "NewDummyPass!99", notes="updated")
    assert updated is not None and updated["username"] == "rayed_updated"
    assert session.delete_entry(added["id"]) is True
    assert session.list_entries() == []

    # Simulate timeout
    session._last_activity = time.monotonic() - 5
    with pytest.raises(SessionLockedError):
        session.list_entries()
    assert session.status()["unlocked"] is False


def test_password_generator_and_strength():
    pw = generate_password(20)
    assert len(pw) == 20
    rating, issues = check_strength(pw)
    assert rating == "strong"
    assert issues == []

    weak_rating, weak_issues = check_strength("aaaa")
    assert weak_rating == "weak"
    assert len(weak_issues) >= 2
