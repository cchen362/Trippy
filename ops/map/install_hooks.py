"""Install the map's git hooks, so that a commit cannot leave the map stale on this PC.

Copies every file of ops/map/hooks/ into the repository's own .git/hooks/, which all of its
worktrees share. A different file already sitting there is never overwritten: nothing is
installed and the exit code is 1. Then it proves git really runs them: the pre-commit hook has
to refuse an empty index, and the page has to be redrawn. setup.ps1 runs this on a new PC, and
running it again changes nothing.

Usage (from anywhere in the repository):
    python ops/map/install_hooks.py

# D-074-3: the hooks are copied, never pointed at: setting core.hooksPath here would replace a global hooks folder, and with it the secrets check that folder runs before every commit.
"""
import os
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE / "hooks"
PAGE = "docs/map/index.html"


def git(*args, at=HERE, env=None):
    done = subprocess.run(["git", "-C", str(at), *args], env=env, encoding="utf-8",
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    return done.returncode, done.stdout.strip()


def ask(*args):
    code, said = git(*args)
    if code:
        raise SystemExit("git %s failed: %s" % (" ".join(args), said))
    return said


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    root = Path(ask("rev-parse", "--show-toplevel"))
    # in a worktree .git is a file; the hooks live with the repository every worktree shares
    target = Path(ask("rev-parse", "--path-format=absolute", "--git-common-dir")) / "hooks"

    hooks = {f.name: f.read_bytes() for f in sorted(SOURCE.iterdir())}
    foreign = [n for n, body in hooks.items()
               if (target / n).exists() and (target / n).read_bytes() != body]
    if foreign:
        for name in foreign:
            print("%s already exists and is not ops/map/hooks/%s" % (target / name, name))
        print("Nothing was installed. An older copy of the map's own hook can be deleted; anything "
              "else has to be joined with it by hand. Then run this again.")
        return 1

    target.mkdir(exist_ok=True)
    for name, body in hooks.items():
        (target / name).write_bytes(body)

    # A global hooks folder that does not pass on to .git/hooks/ would leave these files unused
    # without a word, so ask git to run them. An empty index holds no map: a working hook refuses.
    with tempfile.TemporaryDirectory() as tmp:
        empty = dict(os.environ, GIT_INDEX_FILE=str(Path(tmp) / "index"))
        code, said = git("hook", "run", "pre-commit", at=root, env=empty)
    if not code or "keeps the map true" not in said:
        print("The hooks are in %s, but git did not run the map's pre-commit from there "
              "(core.hooksPath: %s). It said: %s"
              % (target, git("config", "core.hooksPath")[1] or "not set", said or "nothing"))
        return 1
    page = root / PAGE
    before = page.stat().st_mtime_ns if page.exists() else 0
    said = git("hook", "run", "post-checkout", at=root)[1]
    if not page.exists() or page.stat().st_mtime_ns == before:
        print("The hooks are installed, but %s was not redrawn. %s" % (PAGE, said))
        return 1
    print("The map's hooks are in %s, git runs them, and %s is drawn." % (target, PAGE))
    return 0


if __name__ == "__main__":
    sys.exit(main())
