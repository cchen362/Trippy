"""Keep the agents' guide small: refuse a commit that takes it over its size.

Usage (from anywhere in the repository):
    python ops/guide/check_guide.py             check the files on disk
    python ops/guide/check_guide.py --staged    check what is staged (the commit hook)
    python ops/guide/check_guide.py --install   put the commit hook in place, and say whether git runs it

One line per miss, exit 1 when there is any. Besides a file that is too big, it refuses what would silence the list of
things that break the live app: a CLAUDE.md, staged or only on disk, because Claude Code then stops reading AGENTS.md;
and an AGENTS.md that is missing, no longer loads the guide, or has lost that list. When a guide is over, move the rules of one area into a
file of their own and leave a line saying when to read it; move history to the plan that holds it. Never raise a
limit to let a commit through.
Installed by the owner's bootstrap-agent-docs skill. Rules that only this project needs may be added below.
"""
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

# Loaded into every session, whatever it is about. Measured together.
ALWAYS = ("AGENTS.md", "CLAUDE.md", "docs/ENGINEERING.md")
ALWAYS_BYTES = 28_000  # Codex stops reading AGENTS.md files at 32 KiB
# Read only when the work touches their area. Measured one by one.
ON_DEMAND = "docs/guide/"
ON_DEMAND_CHARS = 40_000
# D-48-4: the one file both tools load, and what it has to hold. With any file of INSTEAD there, Claude Code does not read it.
POINTER = "AGENTS.md"
IMPORT = "@docs/ENGINEERING.md"
WARNINGS = "## Things that break the live app"
INSTEAD = ("CLAUDE.md", "CLAUDE.local.md", ".claude/CLAUDE.md")

HERE = "ops/guide/check_guide.py"
MARK = "# guide-size-check "
HOOK = """# Put here by: python ops/guide/check_guide.py --install. It only checks and refuses, and judges what is staged.
check=ops/guide/check_guide.py
[ -n "$(git ls-files -- "$check")" ] || exit 0  # a branch from before the check
py=$(command -v python || command -v python3) || {
  echo "pre-commit: python is not on the PATH, so the size of the guide was not checked." >&2
  exit 1
}
git show ":$check" | "$py" -I - --staged >&2 || exit 1
"""


def git(*args):
    done = subprocess.run(["git", *args], stdin=subprocess.DEVNULL, capture_output=True)
    if done.returncode:
        raise SystemExit("git %s failed: %s" % (args[0], done.stderr.decode("utf-8", "replace").strip()))
    return done.stdout


def check_pointer(root, text):
    """What stops AGENTS.md from reaching a session. text is its content, None when it is not there."""
    # a session reads the disk, so a file that is ignored or not staged counts as much as one in the commit
    there = set(git("-C", root, "ls-files", "-z", "--cached", "--", *INSTEAD).decode("utf-8").split("\0")) - {""}
    there |= {f for f in INSTEAD if (Path(root) / f).is_file()}
    misses = ["%s is there, so Claude Code does not read %s and its warnings. Move what it says into "
              "docs/ENGINEERING.md or %s, and take it away." % (f, POINTER, ON_DEMAND) for f in sorted(there)]
    if text is None:
        return misses + ["%s is missing, and it is the one file every tool loads." % POINTER]
    lines = text.split("\n")
    if IMPORT not in lines:
        misses.append("%s has no line that is only %s, so Claude Code does not load the guide." % (POINTER, IMPORT))
    section = text.partition("\n%s\n" % WARNINGS)[2].partition("\n## ")[0]
    if not any(line.startswith("- ") for line in section.split("\n")):
        misses.append('%s has lost its list under "%s".' % (POINTER, WARNINGS))
    return misses


def check(root, staged):
    """(misses, bytes that every session loads)"""
    which = ["--cached"] if staged else ["--cached", "--others", "--exclude-standard"]
    listed = git("-C", root, "ls-files", "-z", *which, "--", *ALWAYS, ON_DEMAND).decode("utf-8").split("\0")
    texts = {}
    for file in sorted({f for f in listed if f}):
        if staged or (Path(root) / file).is_file():
            raw = git("-C", root, "show", ":" + file) if staged else (Path(root) / file).read_bytes()
            texts[file] = raw.decode("utf-8").replace("\r\n", "\n")

    sizes = {f: len(texts[f].encode("utf-8")) for f in ALWAYS if f in texts}
    total, misses = sum(sizes.values()), []
    if not sizes:
        misses.append("None of %s is there. Name this project's guide in ALWAYS, in %s." % (", ".join(ALWAYS), HERE))
    if total > ALWAYS_BYTES:
        misses.append("The guide every session loads is %s bytes, %s over its limit (%s). Move the rules of one area "
                      "to a file in %s and leave a line saying when to read it."
                      % (format(total, ","), format(total - ALWAYS_BYTES, ","),
                         ", ".join("%s %s" % (f, format(n, ",")) for f, n in sizes.items()), ON_DEMAND))
    misses += ["%s is %s characters, %s over its limit. Move its history to the plan that holds it, or split it."
               % (f, format(len(t), ","), format(len(t) - ON_DEMAND_CHARS, ","))
               for f, t in texts.items() if f.startswith(ON_DEMAND) and len(t) > ON_DEMAND_CHARS]
    return misses + check_pointer(root, texts.get(POINTER)), total


def hook_text():
    return "#!/bin/sh\n%s%s\n%s" % (MARK, hashlib.sha256(HOOK.encode()).hexdigest(), HOOK)


def untouched(hook):
    """Whether a hook is one this script wrote, now or in an older version, with nothing changed in it since."""
    first, _, rest = hook.read_bytes().partition(b"\n")
    mark, _, body = rest.partition(b"\n")
    return first == b"#!/bin/sh" and mark == (MARK + hashlib.sha256(body).hexdigest()).encode()


def prove(root, done):
    """Ask git to run its commit hook on a pretended commit with a guide far too big. Nothing real is staged."""
    with tempfile.TemporaryDirectory() as tmp:
        index, big = Path(tmp) / "index", Path(tmp) / "big"
        shutil.copyfile(git("-C", root, "rev-parse", "--path-format=absolute", "--git-path", "index")
                        .decode("utf-8").strip(), index)
        big.write_text("a rule\n" * ALWAYS_BYTES, encoding="utf-8")
        blob = git("-C", root, "hash-object", "-w", "--no-filters", str(big)).decode().strip()
        env = dict(os.environ, GIT_INDEX_FILE=str(index))
        subprocess.run(["git", "-C", root, "update-index", "--add", "--cacheinfo", "100644,%s,%s" % (blob, ALWAYS[0])],
                       env=env, check=True)
        ran = subprocess.run(["git", "-C", root, "hook", "run", "pre-commit"], env=env, stdin=subprocess.DEVNULL,
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", errors="replace")
    if ran.returncode and "over its limit" in ran.stdout:
        print(done + " Git runs the check: a guide over its limit is refused.")
        return 0
    print("%s\nBUT GIT DOES NOT REACH THE CHECK: a guide far over its limit %s. Look at core.hooksPath, and at what "
          "ends before the check is called." % (done, "was refused for another reason: " + ran.stdout.strip()
                                               if ran.returncode else "was let through"))
    return 1


def install(root):
    if not git("-C", root, "ls-files", "--", HERE).strip():
        print("%s is not staged yet, so the hook would find nothing to run. Stage it and run this again." % HERE)
        return 1
    misses, _ = check(root, False)
    if misses:
        print("\n".join(misses))
        print("NOT INSTALLED: every commit would be refused until this is put right.")
        return 1
    # a project that names a hooks folder of its own is read there; the computer's shared folder is never written to
    own = subprocess.run(["git", "-C", root, "config", "--local", "--get", "core.hooksPath"],
                         capture_output=True, encoding="utf-8").stdout.strip()
    shared = git("-C", root, "rev-parse", "--path-format=absolute", "--git-common-dir").decode("utf-8").strip()
    hook = (Path(root) / own if own else Path(shared) / "hooks") / "pre-commit"
    if hook.exists() and not untouched(hook):
        if HERE in hook.read_text(encoding="utf-8", errors="replace"):
            return prove(root, "%s is not this script's own hook and was left alone. It names the check." % hook)
        print("NOT INSTALLED: %s is somebody else's hook and was left alone. To add the check, put this line near "
              "its top, before anything that ends it:\n    python %s --staged >&2 || exit 1" % (hook, HERE))
        return 1
    hook.parent.mkdir(parents=True, exist_ok=True)
    hook.write_bytes(hook_text().encode("utf-8"))
    hook.chmod(0o755)
    return prove(root, "Installed: %s." % hook)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    args = sys.argv[1:]
    if args not in ([], ["--staged"], ["--install"]):
        print(__doc__)
        return 2
    root = git("rev-parse", "--show-toplevel").decode("utf-8").strip()
    if args == ["--install"]:
        return install(root)
    misses, total = check(root, args == ["--staged"])
    if misses:
        print("\n".join(misses))
        return 1
    if not args:
        print("The guide is %s of %s bytes." % (format(total, ","), format(ALWAYS_BYTES, ",")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
