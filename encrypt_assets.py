import os
import json
import base64
import hashlib
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ASSET_EXTS = {'.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp4', '.webm', '.ogg', '.mp3', '.wav'}
SKIP_NAMES = {'favicon.ico'}

def derive_key_bytes():
    parts = [
        "MANSION",
        "SILENCE",
        str(2026),
        "404-06",
        "RUNTIME_VAULT_V1"
    ]
    raw = "::".join(parts).encode("utf-8")
    return hashlib.sha256(raw).digest()

def encrypt_file(src_path: Path, dst_path: Path, aesgcm: AESGCM):
    data = src_path.read_bytes()
    nonce = hashlib.blake2b(src_path.name.encode("utf-8"), digest_size=12).digest()
    ct = aesgcm.encrypt(nonce, data, src_path.name.encode("utf-8"))
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    dst_path.write_bytes(nonce + ct)

def build_encrypted_bundle(root_dir=".", out_dir="encrypted_build"):
    root = Path(root_dir).resolve()
    out = Path(out_dir).resolve()
    out.mkdir(parents=True, exist_ok=True)

    key = derive_key_bytes()
    aesgcm = AESGCM(key)
    manifest = {}

    for p in root.rglob("*"):
        if not p.is_file():
            continue
        rel = p.relative_to(root).as_posix()
        if rel.startswith(".git") or rel.startswith(out_dir) or rel.startswith("release_") or rel.endswith(".zip") or rel.endswith(".py"):
            continue
        ext = p.suffix.lower()
        if ext in ASSET_EXTS and p.name not in SKIP_NAMES:
            enc_rel = f"vault/{hashlib.sha1(rel.encode('utf-8')).hexdigest()}.bin"
            encrypt_file(p, out / enc_rel, aesgcm)
            manifest[rel] = enc_rel
            manifest["./" + rel] = enc_rel
        else:
            target = out / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(p.read_bytes())

    manifest_bytes = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    m_nonce = b"MANSION_MNF1"
    m_ct = aesgcm.encrypt(m_nonce, manifest_bytes, b"manifest")
    (out / "vault" / "manifest.dat").parent.mkdir(parents=True, exist_ok=True)
    (out / "vault" / "manifest.dat").write_bytes(m_nonce + m_ct)
    print(f"Encrypted {len(manifest)//2} assets into {out / 'vault'}")

if __name__ == "__main__":
    build_encrypted_bundle(".", "dist_encrypted")
