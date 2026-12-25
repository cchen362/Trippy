"""Join the map's git hooks to whatever hooks this repository already has, and prove git runs them.

Usage (from anywhere in the repository, once the map is committed):
    python ops/map/install_hooks.py

Git runs hooks from one folder only, and which one it is decides what is done here:
- .git/hooks/, or a folder outside the repository (a global core.hooksPath, which is expected to go on
  to .git/hooks/ after its own checks): the map's hooks are copied into .git/hooks/, which every
  worktree of the repository shares.
- a folder inside the repository (a committed hooks folder, or a hook manager's): git never reads
  .git/hooks/, so a hook that is missing there is written as a short file that hands over to
  ops/map/hooks/, for you to commit.

A hook that is already there and is not the map's own is never touched. If it does not lead to the
map's check yet, this says which lines to add to it, by hand, because only a reader can tell where in
it they belong. core.hooksPath is never set or changed: that would switch off, without a word, every
check in the folder it named before.

Nothing is reported as done on the strength of files being in place. Git is asked to run its hooks: a
made-up file that no stop claims has to be refused by the map's check, and the page has to be redrawn
after a commit, a merge and a checkout. Exit 1, saying what is missing, on anything less. Running it
again changes nothing.
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE / "hooks"
PAGE = "docs/map/index.html"
BUILDER = "ops/map/build_map.py"
PROBE = "map-hook-probe"
# each hook -> the file of ops/map/hooks/ that does its work
WORK = {"pre-commit": "pre-commit", "post-commit": "post-commit",
        "post-merge": "post-commit", "post-checkout": "post-commit"}
HAND_OVER = 'exec sh "$(git rev-parse --show-toplevel)/ops/map/hooks/%s"'
# in .git/hooks/ one file serves every branch, also those from before the map
HAND_OVER_IF_THERE = ('map="$(git rev-parse --show-toplevel)/ops/map/hooks/%s"\n'
                      '    [ ! -f "$map" ] || exec sh "$map"')


def git(*args, at=HERE, env=None):
    done = subprocess.run(["git", "-C", str(at), *args], env=env, encoding="utf-8", errors="replace",
                          stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    return done.returncode, done.stdout.strip()


def ask(*args, at=HERE):
    code, said = git(*args, at=at)
    if code:
        raise SystemExit("git %s failed: %s" % (" ".join(args), said))
    return said


def written_by_us(name, file, root):
    """Whether a hook is a copy of the map's own, as it is now or as any commit here ever held it."""
    was = ask("log", "--all", "--format=", "--raw", "--no-abbrev", "--", "ops/map/hooks/" + name, at=root)
    ours = {blob for line in was.splitlines() for blob in line.split()[2:4]}
    ours.add(ask("hash-object", "--no-filters", str(SOURCE / name)))
    return ask("hash-object", "--no-filters", str(file)) in ours


def early_ends(file):
    """The lines of a hook at which it may end well before it hands over to the map's check."""
    found = []
    for n, line in enumerate(file.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
        if line.lstrip().startswith("#"):
            continue
        if "ops/map/hooks/" in line:
            return found, True
        if re.search(r"\bexit\b(?!\s*[1-9])|^\s*exec\b", line):
            found.append("    line %d: %s" % (n, line.strip()))
    return found, False


def prove_check(root):
    """None when a commit with an unclaimed file is refused by the map's check, else what git said.

    The commit is only pretended: the hook is run against a copy of the index that holds one more
    file, empty and of no known kind, so a hook that ends early on files it does not know is found out.
    """
    with tempfile.TemporaryDirectory() as tmp:
        index = Path(tmp) / "index"
        shutil.copyfile(ask("rev-parse", "--path-format=absolute", "--git-path", "index", at=root), index)
        env = dict(os.environ, GIT_INDEX_FILE=str(index))
        blob = ask("hash-object", "--stdin", at=root)
        code, said = git("update-index", "--add", "--cacheinfo", "100644,%s,%s" % (blob, PROBE), at=root, env=env)
        if code:
            raise SystemExit("git update-index failed: %s" % said)
        code, said = git("hook", "run", "pre-commit", at=root, env=env)
    if code and "%s is on no stop" % PROBE in said:
        return None
    return ("it let the commit through" + (", saying: %s" % said if said else "")) if not code else (
        "it refused for another reason than the made-up file, saying: %s" % (said or "nothing"))


def prove_redraw(root, name):
    """None when the hook redraws the page, else what git said."""
    page = root / PAGE
    before = page.stat().st_mtime_ns if page.exists() else 0
    head = ask("rev-parse", "HEAD", at=root)
    given = {"post-merge": ["0"], "post-checkout": [head, head, "1"]}.get(name, [])
    said = git("hook", "run", name, "--", *given, at=root)[1]
    if page.exists() and page.stat().st_mtime_ns != before:
        return None
    return "%s was not redrawn%s" % (PAGE, ". It said: %s" % said if said else "")


def for_other_clones(root, folder):
    """What a committed hook still lacks to work in a clone that is not this one."""
    todo = []
    for name in WORK:
        path = (folder / name).relative_to(root).as_posix()
        if not git("check-ignore", "-q", path, at=root)[0]:
            continue  # a hook manager's own, made afresh in every clone
        listed = ask("ls-files", "-s", "--", path, at=root)
        if not listed:
            todo.append("git add --chmod=+x %s" % path)
        elif not listed.startswith("100755"):
            todo.append("git update-index --chmod=+x %s   (outside Windows git skips a hook without it)" % path)
        if not ask("check-attr", "eol", "--", path, at=root).endswith(": lf"):
            todo.append('add the line "/%s text eol=lf" to .gitattributes' % path)
    return todo


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    root = Path(ask("rev-parse", "--show-toplevel")).resolve()
    if git("cat-file", "-e", "HEAD:" + BUILDER, at=root)[0]:
        print("The page is redrawn from what is committed, and %s is not committed yet. Run "
              '"python %s --check", commit the map, then run this again.' % (BUILDER, BUILDER))
        return 1
    if not ask("check-attr", "eol", "--", "ops/map/hooks/pre-commit", at=root).endswith(": lf") or any(
            b"\r" in (SOURCE / name).read_bytes() for name in WORK):
        print("The files in ops/map/hooks/ are not held to LF line endings, and a shell cannot start a "
              "hook with any other. ops/map/.gitattributes does this: put it back, and check the folder "
              "out again.")
        return 1

    # in a worktree .git is a file; .git/hooks/ lives with the repository every worktree shares
    own = Path(ask("rev-parse", "--path-format=absolute", "--git-common-dir", at=root)).resolve() / "hooks"
    runs = Path(ask("rev-parse", "--path-format=absolute", "--git-path", "hooks", at=root)).resolve()
    inside = runs != own and root in runs.parents and own.parent not in (runs, *runs.parents)
    folder = runs if inside else own

    folder.mkdir(parents=True, exist_ok=True)
    foreign, did = [], []
    for name, work in WORK.items():
        file = folder / name
        body = (("#!/bin/sh\n# The architecture map (ops/map/): the work is in ops/map/hooks/%s.\n%s\n"
                 % (work, HAND_OVER % work)).encode() if inside else (SOURCE / name).read_bytes())
        if file.exists() and file.read_bytes() != body and not written_by_us(name, file, root):
            foreign.append(name)
            continue
        if not file.exists() or file.read_bytes() != body:
            file.write_bytes(body)
            did.append(name)
        file.chmod(0o755)

    failed = {}
    for name in WORK:
        why = prove_check(root) if name == "pre-commit" else prove_redraw(root, name)
        if why:
            failed[name] = why
    lines = HAND_OVER if inside else HAND_OVER_IF_THERE
    for name, why in failed.items():
        print("NOT DONE: git runs %s, but %s" % (runs / name, why))
        ends, handed = early_ends(folder / name) if name in foreign else ([], True)
        if not handed:
            print("  %s was there before the map and was not touched. Add this to it by hand, where it is "
                  "reached whenever everything before it has passed:\n    %s\n  An earlier check has to stop "
                  "with exit 1 when it fails and carry on when it passes. If a hook manager writes this "
                  "file, add the line to the manager's own settings instead."
                  % (folder / name, lines % WORK[name]))
        if ends:
            print("  Here it may end before that:\n%s" % "\n".join(ends))
        if handed and runs != folder:
            print("  The map's hook is in %s, and it may be that the folder git reads (core.hooksPath) does not go on "
                  "to it. Do not change core.hooksPath, which would switch that folder's own checks off: its "
                  "%s has to run the repository's own hook after its own work." % (folder, name))
    if failed:
        return 1

    if "pre-commit" in foreign:
        ends, handed = early_ends(folder / "pre-commit")
        if handed and ends:
            print("Look at %s: the made-up file reached the map's check, but another commit may end at\n%s"
                  % (folder / "pre-commit", "\n".join(ends)))
    todo = for_other_clones(root, folder) if inside else []
    if todo:
        print("Git runs the map's hooks here, but not yet in every clone. Still to do, then commit and run "
              "this again:\n  %s" % "\n  ".join(dict.fromkeys(todo)))
        return 1
    print("Git runs the map's hooks from %s%s: a file on no stop is refused, and %s is redrawn. %s"
          % (runs, "" if runs == folder else ", which goes on to %s" % folder, PAGE,
             "Written now: %s." % ", ".join(did) if did else "Nothing had to be written."))
    return 0


if __name__ == "__main__":
    sys.exit(main())
