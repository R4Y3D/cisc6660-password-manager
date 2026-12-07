import json
import os
import re
import webbrowser
from pathlib import Path
from typing import Any

from flask import Flask, jsonify, render_template, request

from cli.generator import check_strength, generate_password
from demos.benchmark import run_benchmark
from demos.brute_force import run_brute_force_demo
from demos.debug_mode import run_debug_pipeline
from demos.salt_demo import run_salt_isolation_demo
from demos.tamper_demo import run_tamper_demo
from vault.auth import SessionLockedError, VaultSession
from vault.crypto import TamperDetectedError

BASE_DIR = Path(__file__).resolve().parent.parent
VAULTS_DIR = BASE_DIR / "vaults"
VAULTS_DIR.mkdir(exist_ok=True)

VAULT_NAME_RE = re.compile(r"^[A-Za-z0-9_-]{1,48}$")


def create_app(vaults_dir: Path | None = None) -> Flask:
    app = Flask(
        __name__,
        template_folder=str(Path(__file__).resolve().parent / "templates"),
        static_folder=str(Path(__file__).resolve().parent / "static"),
    )
    target_dir = Path(vaults_dir) if vaults_dir is not None else VAULTS_DIR
    target_dir.mkdir(parents=True, exist_ok=True)

    session = VaultSession(timeout_seconds=300)

    def _resolve_vault_path(name: str) -> Path:
        clean = (name or "").strip()
        if clean.endswith(".vault"):
            clean = clean[:-6]
        if not VAULT_NAME_RE.match(clean):
            raise ValueError(
                "Vault name must be 1 to 48 characters using letters, numbers, hyphens, or underscores."
            )
        return target_dir / f"{clean}.vault"

    @app.get("/")
    def index() -> str:
        return render_template("index.html")

    @app.get("/api/status")
    def api_status():
        vault_files = sorted(p.name for p in target_dir.glob("*.vault"))
        return jsonify({
            "session": session.status(),
            "vaults": vault_files,
        })

    @app.post("/api/vault/create")
    def api_vault_create():
        body: dict[str, Any] = request.get_json(silent=True) or {}
        try:
            vpath = _resolve_vault_path(body.get("vault_name", ""))
            master_pw = body.get("master_password", "")
            session.create_and_unlock(str(vpath), master_pw)
            return jsonify({"ok": True, "session": session.status(), "entries": []}), 201
        except FileExistsError as exc:
            return jsonify({"error": str(exc)}), 409
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.post("/api/vault/unlock")
    def api_vault_unlock():
        body: dict[str, Any] = request.get_json(silent=True) or {}
        try:
            vpath = _resolve_vault_path(body.get("vault_name", ""))
            master_pw = body.get("master_password", "")
            entries = session.unlock(str(vpath), master_pw)
            return jsonify({"ok": True, "session": session.status(), "entries": entries})
        except FileNotFoundError as exc:
            return jsonify({"error": str(exc)}), 404
        except TamperDetectedError as exc:
            return jsonify({"error": str(exc), "tamper_or_auth_failed": True}), 403
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.post("/api/vault/lock")
    def api_vault_lock():
        session.lock()
        return jsonify({"ok": True, "session": session.status()})

    @app.post("/api/vault/timeout")
    def api_vault_timeout():
        body: dict[str, Any] = request.get_json(silent=True) or {}
        try:
            seconds = int(body.get("timeout_seconds", 300))
            session.set_timeout(seconds)
            return jsonify({"ok": True, "session": session.status()})
        except (TypeError, ValueError) as exc:
            return jsonify({"error": str(exc)}), 400

    @app.get("/api/vault/raw")
    def api_vault_raw():
        name = request.args.get("vault_name", "")
        if not name:
            st = session.status()
            if not st.get("unlocked"):
                return jsonify({"error": "Provide a vault_name or unlock a vault first."}), 400
            name = st["vault_name"]
        try:
            vpath = _resolve_vault_path(name)
            if not vpath.exists():
                return jsonify({"error": "Vault file not found."}), 404
            raw_text = vpath.read_text(encoding="utf-8")
            return jsonify({"vault_name": vpath.name, "raw": json.loads(raw_text), "raw_text": raw_text})
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.get("/api/entries")
    def api_entries_list():
        query = request.args.get("q", "")
        try:
            entries = session.list_entries(query=query)
            enriched = []
            for entry in entries:
                rating, problems = check_strength(entry.get("password", ""))
                enriched.append({**entry, "strength": rating, "strength_problems": problems})
            return jsonify({"entries": enriched, "session": session.status()})
        except SessionLockedError as exc:
            return jsonify({"error": str(exc), "locked": True}), 401
        except TamperDetectedError as exc:
            return jsonify({"error": str(exc), "tamper_or_auth_failed": True}), 403

    @app.post("/api/entries")
    def api_entries_add():
        body: dict[str, Any] = request.get_json(silent=True) or {}
        try:
            entry = session.add_entry(
                site=body.get("site", ""),
                username=body.get("username", ""),
                password=body.get("password", ""),
                notes=body.get("notes", ""),
            )
            rating, problems = check_strength(entry.get("password", ""))
            return jsonify({
                "entry": {**entry, "strength": rating, "strength_problems": problems},
                "session": session.status(),
            }), 201
        except SessionLockedError as exc:
            return jsonify({"error": str(exc), "locked": True}), 401
        except TamperDetectedError as exc:
            return jsonify({"error": str(exc), "tamper_or_auth_failed": True}), 403
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.put("/api/entries/<entry_id>")
    def api_entries_update(entry_id: str):
        body: dict[str, Any] = request.get_json(silent=True) or {}
        try:
            updated = session.update_entry(
                entry_id=entry_id,
                site=body.get("site", ""),
                username=body.get("username", ""),
                password=body.get("password", ""),
                notes=body.get("notes", ""),
            )
            if updated is None:
                return jsonify({"error": "Entry not found."}), 404
            rating, problems = check_strength(updated.get("password", ""))
            return jsonify({
                "entry": {**updated, "strength": rating, "strength_problems": problems},
                "session": session.status(),
            })
        except SessionLockedError as exc:
            return jsonify({"error": str(exc), "locked": True}), 401
        except TamperDetectedError as exc:
            return jsonify({"error": str(exc), "tamper_or_auth_failed": True}), 403
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.delete("/api/entries/<entry_id>")
    def api_entries_delete(entry_id: str):
        try:
            removed = session.delete_entry(entry_id)
            if not removed:
                return jsonify({"error": "Entry not found."}), 404
            return jsonify({"ok": True, "session": session.status()})
        except SessionLockedError as exc:
            return jsonify({"error": str(exc), "locked": True}), 401
        except TamperDetectedError as exc:
            return jsonify({"error": str(exc), "tamper_or_auth_failed": True}), 403

    @app.post("/api/vault/change-password")
    def api_change_password():
        body: dict[str, Any] = request.get_json(silent=True) or {}
        try:
            count = session.change_password(
                old_password=body.get("old_password", ""),
                new_password=body.get("new_password", ""),
            )
            return jsonify({"ok": True, "reencrypted_entries": count, "session": session.status()})
        except SessionLockedError as exc:
            return jsonify({"error": str(exc), "locked": True}), 401
        except TamperDetectedError as exc:
            return jsonify({"error": str(exc), "tamper_or_auth_failed": True}), 403
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.post("/api/password/generate")
    def api_password_generate():
        body: dict[str, Any] = request.get_json(silent=True) or {}
        try:
            length = int(body.get("length", 20))
            if length > 128:
                raise ValueError("Password length cannot exceed 128.")
            pw = generate_password(length)
            rating, problems = check_strength(pw)
            return jsonify({"password": pw, "rating": rating, "problems": problems})
        except (TypeError, ValueError) as exc:
            return jsonify({"error": str(exc)}), 400

    @app.post("/api/password/strength")
    def api_password_strength():
        body: dict[str, Any] = request.get_json(silent=True) or {}
        pw = body.get("password", "")
        if not isinstance(pw, str):
            return jsonify({"error": "Password must be a string."}), 400
        rating, problems = check_strength(pw)
        return jsonify({"rating": rating, "problems": problems})

    # --- Controlled Cryptographic Demonstrations (Dummy Data Only) ---

    @app.post("/api/demos/debug")
    def api_demo_debug():
        body: dict[str, Any] = request.get_json(silent=True) or {}
        master_pw = str(body.get("master_password") or "demo_master_pw_123")
        site = str(body.get("site") or "dummy-portal.edu")
        username = str(body.get("username") or "demo_student@example.edu")
        pw = str(body.get("password") or "DummyCred!2026")
        return jsonify(run_debug_pipeline(master_pw, site, username, pw))

    @app.post("/api/demos/salt")
    def api_demo_salt():
        body: dict[str, Any] = request.get_json(silent=True) or {}
        master_pw = str(body.get("master_password") or "demo_shared_password_123")
        return jsonify(run_salt_isolation_demo(master_pw))

    @app.post("/api/demos/tamper")
    def api_demo_tamper():
        body: dict[str, Any] = request.get_json(silent=True) or {}
        try:
            byte_index = int(body.get("byte_index", 0))
        except (TypeError, ValueError):
            byte_index = 0
        return jsonify(run_tamper_demo(byte_index=byte_index))

    @app.post("/api/demos/brute-force")
    def api_demo_brute_force():
        body: dict[str, Any] = request.get_json(silent=True) or {}
        try:
            iterations = max(1_000, min(int(body.get("iterations", 50_000)), 200_000))
            max_guesses = max(1, min(int(body.get("max_guesses", 20)), 20))
        except (TypeError, ValueError):
            iterations, max_guesses = 50_000, 20
        return jsonify(run_brute_force_demo(iterations=iterations, max_guesses=max_guesses))

    @app.post("/api/demos/benchmark")
    def api_demo_benchmark():
        body: dict[str, Any] = request.get_json(silent=True) or {}
        try:
            cipher_rounds = max(5, min(int(body.get("cipher_rounds", 50)), 500))
            kdf_rounds = max(1, min(int(body.get("kdf_rounds", 5)), 20))
        except (TypeError, ValueError):
            cipher_rounds, kdf_rounds = 50, 5
        return jsonify(run_benchmark(cipher_rounds=cipher_rounds, kdf_rounds=kdf_rounds))

    return app


def main() -> None:
    app = create_app()
    host = "127.0.0.1"
    port = int(os.environ.get("PORT", "5000"))
    url = f"http://{host}:{port}"
    print(f"Vault Web UI running at {url}")
    if os.environ.get("NO_BROWSER") != "1":
        webbrowser.open(url)
    app.run(host=host, port=port, debug=False)


if __name__ == "__main__":
    main()
