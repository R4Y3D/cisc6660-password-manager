from web.app import create_app


def test_web_vault_lifecycle_and_demos(tmp_path):
    app = create_app(vaults_dir=tmp_path)
    client = app.test_client()

    # Home page renders
    home = client.get("/")
    assert home.status_code == 200
    assert b"VaultGuard" in home.data

    # Create & unlock vault
    res = client.post(
        "/api/vault/create",
        json={"vault_name": "demo_web", "master_password": "WebMaster!2026"},
    )
    assert res.status_code == 201
    assert res.get_json()["session"]["unlocked"] is True

    # Add entry
    add_res = client.post(
        "/api/entries",
        json={"site": "fordham.edu", "username": "student", "password": "DummyEntry!99", "notes": "portal"},
    )
    assert add_res.status_code == 201
    entry_id = add_res.get_json()["entry"]["id"]

    # List & filter entries
    list_res = client.get("/api/entries?q=fordham")
    assert list_res.status_code == 200
    assert len(list_res.get_json()["entries"]) == 1
    assert list_res.get_json()["entries"][0]["strength"] in ("weak", "okay", "strong")

    # Update entry
    upd_res = client.put(
        f"/api/entries/{entry_id}",
        json={"site": "fordham.edu", "username": "student_new", "password": "StrongUpdated!2026", "notes": "updated"},
    )
    assert upd_res.status_code == 200
    assert upd_res.get_json()["entry"]["username"] == "student_new"

    # Raw encrypted file view
    raw_res = client.get("/api/vault/raw")
    assert raw_res.status_code == 200
    raw_json = raw_res.get_json()["raw"]
    assert "salt" in raw_json and "nonce" in raw_json and "ciphertext" in raw_json

    # Change master password
    rekey_res = client.post(
        "/api/vault/change-password",
        json={"old_password": "WebMaster!2026", "new_password": "NewWebMaster!2026"},
    )
    assert rekey_res.status_code == 200
    assert rekey_res.get_json()["reencrypted_entries"] == 1

    # Delete entry
    del_res = client.delete(f"/api/entries/{entry_id}")
    assert del_res.status_code == 200
    assert client.get("/api/entries").get_json()["entries"] == []

    # Lock & verify 401 on protected endpoint
    assert client.post("/api/vault/lock").status_code == 200
    assert client.get("/api/entries").status_code == 401

    # Wrong password rejected on unlock
    bad_unlock = client.post(
        "/api/vault/unlock",
        json={"vault_name": "demo_web", "master_password": "WebMaster!2026"},
    )
    assert bad_unlock.status_code == 403

    # Correct new password unlocks
    ok_unlock = client.post(
        "/api/vault/unlock",
        json={"vault_name": "demo_web", "master_password": "NewWebMaster!2026"},
    )
    assert ok_unlock.status_code == 200

    # Demo endpoints (dummy data)
    assert client.post("/api/demos/debug", json={}).status_code == 200
    assert client.post("/api/demos/salt", json={}).get_json()["comparisons"]["derived_keys_differ"] is True
    assert client.post("/api/demos/tamper", json={}).get_json()["tamper_detected"] is True
    assert client.post("/api/demos/brute-force", json={"iterations": 5000}).get_json()["weak_vault"]["cracked"] is True
    assert client.post("/api/demos/benchmark", json={"cipher_rounds": 10, "kdf_rounds": 1}).status_code == 200
