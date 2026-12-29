"""The small shell scripts the build and the job workflow lean on, and the notebooks' first cell."""
import http.server, json, os, subprocess, threading
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def git(repo, *args):
    return subprocess.run(["git", "-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@t", *args],
                          check=True, capture_output=True, text=True).stdout.strip()


def commit(repo, files):
    for name, text in files.items():
        p = repo / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text)
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "c")
    return git(repo, "rev-parse", "HEAD")


def changed(repo, before, after):
    out = subprocess.run([str(ROOT / "scripts" / "changed-jobs.sh"), before, after], cwd=repo, check=True,
                         capture_output=True, text=True).stdout
    return json.loads(out)


def test_a_push_of_several_commits_runs_every_commits_job_files(tmp_path):
    git(tmp_path, "init", "-q")
    base = commit(tmp_path, {"README": "x"})
    commit(tmp_path, {"jobs/a.json": "{}"})
    commit(tmp_path, {"jobs/b.json": "{}", "notes.txt": "n"})
    head = commit(tmp_path, {"README": "y"})
    assert changed(tmp_path, base, head) == ["jobs/a.json", "jobs/b.json"]


def test_a_push_with_no_usable_before_falls_back_to_the_last_commit(tmp_path):
    git(tmp_path, "init", "-q")
    commit(tmp_path, {"jobs/a.json": "{}"})
    head = commit(tmp_path, {"jobs/b.json": "{}"})
    assert changed(tmp_path, "0" * 40, head) == ["jobs/b.json"]
    assert changed(tmp_path, "1234567890" * 4, head) == ["jobs/b.json"]


@pytest.fixture
def bucket():
    answers = {}

    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            code, body = answers["manifest"]
            self.send_response(code)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):
            pass
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield answers, f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()


def fetch(base, out, **env):
    return subprocess.run([str(ROOT / "scripts" / "fetch-manifest.sh"), base, str(out)], capture_output=True, text=True,
                          env={"PATH": os.environ["PATH"], "NO_PROXY": "127.0.0.1", "no_proxy": "127.0.0.1", **env})


def test_the_build_takes_the_tile_index_when_the_bucket_answers(bucket, tmp_path):
    answers, base = bucket
    answers["manifest"] = (200, b'{"angles": ["map-v1"]}')
    r = fetch(base + "/", tmp_path / "m.json", VERCEL_ENV="production")
    assert r.returncode == 0 and json.loads((tmp_path / "m.json").read_text()) == {"angles": ["map-v1"]}


def test_the_build_goes_on_without_tiles_only_when_the_bucket_has_no_index(bucket, tmp_path):
    answers, base = bucket
    answers["manifest"] = (404, b"not found")
    r = fetch(base, tmp_path / "m.json")
    assert r.returncode == 0 and not (tmp_path / "m.json").exists()


def test_the_live_site_is_never_built_without_its_tile_index(bucket, tmp_path):
    answers, base = bucket
    answers["manifest"] = (404, b"not found")
    r = fetch(base, tmp_path / "m.json", VERCEL_ENV="production")
    assert r.returncode != 0 and not (tmp_path / "m.json").exists()


@pytest.mark.parametrize("answer", [(403, b"denied"), (200, b"<html>busy</html>"), (200, b"{}"), (200, b"null")])
def test_the_build_fails_when_the_tile_index_cannot_be_read(bucket, tmp_path, answer):
    answers, base = bucket
    answers["manifest"] = answer
    r = fetch(base, tmp_path / "m.json")
    assert r.returncode != 0 and not (tmp_path / "m.json").exists()


def test_the_build_fails_when_the_bucket_cannot_be_reached(tmp_path):
    r = fetch("http://127.0.0.1:9", tmp_path / "m.json")
    assert r.returncode != 0 and not (tmp_path / "m.json").exists()


def test_every_notebook_gets_the_code_from_main():
    books = sorted((ROOT / "notebooks").glob("*.ipynb"))
    assert books
    for nb in books:
        cells = json.loads(nb.read_text())["cells"]
        clones = [line for c in cells for line in "".join(c["source"]).splitlines() if "git clone" in line]
        assert clones, nb.name
        for line in clones:
            assert " -b " not in line and "--branch" not in line, f"{nb.name} clones a branch other than main"


def test_vercel_build_routes_r2_dev_tiles_through_cached_same_origin_proxy():
    """On Vercel, r2.dev is HTTP/1.1-only, uncached, and rate-limited: build_site.sh fetches the manifest from
    TILE_BASE but serves tiles via /tiles so Vercel's HTTP/2 CDN caches them. Local builds and custom domains
    keep TILE_BASE as-is."""
    env_base = {"PATH": os.environ["PATH"]}

    def run_tile_url(tile_base, vercel=""):
        return subprocess.run(
            ["bash", "-c", f'source scripts/tile-url.sh; tile_client_base "{tile_base}"'],
            cwd=ROOT, capture_output=True, text=True,
            env={**env_base, **({"VERCEL": vercel} if vercel else {})},
        )

    r_vercel_r2 = run_tile_url("https://pub-9c551c98dab048f484c2c7e896e92cc0.r2.dev", vercel="1")
    assert r_vercel_r2.returncode == 0 and r_vercel_r2.stdout.strip() == "/tiles"

    r_local_r2 = run_tile_url("https://pub-9c551c98dab048f484c2c7e896e92cc0.r2.dev", vercel="")
    assert r_local_r2.returncode == 0 and r_local_r2.stdout.strip() == "https://pub-9c551c98dab048f484c2c7e896e92cc0.r2.dev"

    r_vercel_custom = run_tile_url("https://tiles.isoburlington.com", vercel="1")
    assert r_vercel_custom.returncode == 0 and r_vercel_custom.stdout.strip() == "https://tiles.isoburlington.com"

    # vercel.json caches immutable versioned tiles at the edge for a year
    vj = json.loads((ROOT / "vercel.json").read_text())
    tile_hdr = next(h for h in vj["headers"] if h["source"] == "/tiles/(.*)")
    cc = next(x["value"] for x in tile_hdr["headers"] if x["key"] == "Cache-Control")
    assert "s-maxage=31536000" in cc and "immutable" in cc

