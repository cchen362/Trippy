"""Draw a repository's architecture as a metro map, and refuse a map that no longer fits it.

The map is one hand-edited data file. This script checks that file against the files git
tracks, works out what code can know, and writes one self-contained page beside it. It knows
nothing about the repository it runs in: every name, place and word comes from the data file.

ops/map/ is an unchanged copy of the owner's map tool, whose home is the architecture-map skill
(~/.claude/skills/architecture-map/tool/). Never edit the copy: a fix is made there and copied, so
that every repository runs the same tool. VERSION says which one this is.

Usage (from anywhere in the repository):
    python ops/map/build_map.py            check, then write index.html beside the data file
    python ops/map/build_map.py --check    check only: one line per miss, exit 1 on any
    python ops/map/build_map.py --map PATH use another data file (default docs/map/map.json)
    ... --staged                           read what is staged, not what is on disk: with
                                           --check, whether the next commit keeps the map true.
                                           The hooks in ops/map/hooks/ run it this way

The data file, by hand:
  tool      the version of this tool the file was last brought up to; any other is refused, with
            what to change
  title, intro
  crossings how many times one line may cross another before the check refuses the map
  theme     css + block: the stylesheet and the rule the page's colours are read from;
            tokens: each of the page's colours -> a custom property in that rule;
            (the rule may stand anywhere and share its selector; the value is the one that always
            holds, so one set only under a condition such as @media is refused, not guessed)
            fonts: display, body and mono -> family, fallback, weight, file (woff2, in this
            repository), licence (the text it is shared under, beside it). The page draws every font
            at the same apparent size, so no size is set here. fit (body and mono) is how much wider
            than a common font it then runs. A woff2 file cannot be read without a Brotli decoder,
            which Python does not have, so only a browser can measure it: begin with 1.0, open the
            page, and it says above the map when the number is wrong and what it should be
  symbol    name, key, panel: what the diamond beside a stop's name means (when a stop carries it)
  dashed    key: what a dotted line means (when a line is dotted)
  decisions marker: a regular expression for a decision's id in the code;
            history (optional): a line it matches only tells what an id used to be
  check_commands   [{files, run}]: how a check script is run; {path}, {name}, {stem} are filled in
  zones     [{id, name, where, box [x, y, width, height]}]
  lines     [{id, name, color, story, plate [x, y], branches, dashed}]
            the first branch is the main route; each branch is a list of stop ids and [x, y]
            points to pass through; "stop:dh" takes the diagonal first and the straight after,
            "stop:vd" the vertical first and the diagonal after
  stops     {id: {name, zone, at [x, y], label, blurb, files, checks, symbol, place}}
            label is the side of the stop its name sits on; place: true is a part nearly every
            stop uses, drawn on no line
  off_map   [{files, reason}]

A claim is a path, a folder ending in "/", or a pattern holding "*". The narrowest claim on a
file wins: a path, then a pattern, then the deepest folder.

Worked out here, so never written by hand: the decisions found in a stop's files, which stops
are interchanges and of which lines, where each line ends, the way every leg runs, where every
name sits, how large the map is (one unit clear of its outermost zones, because any more is room the
page has to shrink for), and which tracked files nobody claimed.

Nobody places the stops but you, so the layout is checked too: a name on a line, on a stop or on
another name, a stop on a line that does not call there, two lines on top of each other, a stop,
its name or a zone's words not clear inside their zone, two zones that overlap, anything past the
edge of the map, and more crossings than the budget are all refused.

The owner's rulings this script holds a map to (the page's own are in template.html, the hooks' in
hooks/pre-commit). They are settled; a repository does not reopen them by editing its copy:
- A line is a journey through the system, never a code layer. A zone says where a part runs. A part
  nearly every stop uses is a place or a symbol, so a stop on no line is refused unless it is marked
  a place, and a place on a line is refused.
- Every tracked file is on a stop or on the off-map list with a reason. A miss is a refusal (exit 1),
  never a warning.
- A zone is never divided into named neighbourhoods, which only repeat what the lines say. The
  screens where journeys end are a zone of their own at the far edge, so that no line doubles back.
- A line's colour comes from the fixed set below, never from the application's own palette.
"""
import argparse
import base64
import fnmatch
import html
import json
import math
import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

VERSION = 2
# version -> what a data file written for the one before it has to change. A version that needs nothing
# still has its (empty) entry, and every version moves the data file's "tool" on.
NEEDS = {
    2: ['take out "canvas": the size of the map is worked out from its zones',
        'give each of the three fonts a "licence": the path of its licence text, kept beside the font',
        'give the body and mono fonts a "fit" where they have none: 1.0, then open the page, which '
        "says above the map when the number is wrong"],
}

HERE = Path(__file__).resolve().parent
DEFAULT_MAP = "docs/map/map.json"
TEMPLATE = HERE / "template.html"
PAGE = "index.html"

# A line's colour is a name from this fixed set, never a colour of the application's, whose own colours
# already mean something. Eight is also the most lines a map can hold and still be followed by eye.
LINE_COLOURS = {
    "sky": "#6EC1F0", "orange": "#F07A3C", "pink": "#E08BC0", "green": "#5FCB6B",
    "yellow": "#F2E055", "teal": "#35C9C9", "violet": "#B8A1FF", "chalk": "#D9D3C4",
}
PAGE_COLOURS = ("ground", "surface", "raised", "ink", "muted", "rule", "accent")
PAGE_FONTS = ("display", "body", "mono")
LABEL_SIDES = ("n", "s", "e", "w", "ne", "nw", "se", "sw")
LEG_MODES = ("dh", "vd")
LINE_WIDTH = 7
PARALLEL_GAP = 9       # between the middles of two lines that run side by side
CHEVRON_MIN_RUN = 90   # a shorter straight run carries no direction mark
CLEAR = 2              # the least empty space between a name and anything else
HALO = 2.5             # how far the ground is painted around a stop's name, which would bite into a line

# How wide text is, in its own size, without a browser: a common sans, letter by letter, and a common
# mono, whose letters are all as wide. Both as the page draws them, their small letters as tall as
# every other font's; the theme's own fonts say how far they differ ("fit").
SANS = {c: w for letters, w in ((" ", .2), ("iljI.,:;'|!", .255), ("frt()/-J1", .4),
                                ("szcvykaxe", .54), ("LFSZEBTPR", .64), ("ACDHKNOQUVXYG&", .73),
                                ("w", .78), ("mMW@", .93)) for c in letters}
SANS_OTHER = .605
MONO = .6
# how far letters stand up and hang down: a font with small small letters has the longest strokes once
# it is drawn as large as the others, so this is room for that one too
REACH = (.96, .36)
# the page's text: size and letter spacing as in template.html, spacing as a share of the size
NAME, PLATE, ZONE, WHERE = (15, 0), (11, .1), (12, .14), (11, .02)
# how far inside its zone's edge a stop, its name and the zone's own words stay: half a name's size,
# below which a name reads as sitting on the edge
INSIDE = NAME[0] / 2

# key -> (required, type) for every object in the data file; an unknown key is a miss.
SHAPES = {
    "map": {"tool": (1, int), "title": (1, str), "intro": (1, str),
            "crossings": (1, int), "theme": (1, dict), "symbol": (0, dict), "dashed": (0, dict),
            "decisions": (1, dict), "check_commands": (0, list), "zones": (1, list),
            "lines": (1, list), "stops": (1, dict), "off_map": (1, list)},
    "theme": {"css": (1, str), "block": (1, str), "tokens": (1, dict), "fonts": (1, dict)},
    "font": {"family": (1, str), "fallback": (1, str), "weight": (1, str), "file": (1, str),
             "licence": (1, str), "fit": (0, float)},
    "symbol": {"name": (1, str), "key": (1, str), "panel": (1, str)},
    "dashed": {"key": (1, str)},
    "decisions": {"marker": (1, str), "history": (0, str)},
    "check command": {"files": (1, str), "run": (1, str)},
    "zone": {"id": (1, str), "name": (1, str), "where": (1, str), "box": (1, list)},
    "line": {"id": (1, str), "name": (1, str), "color": (1, str), "story": (1, str),
             "plate": (1, list), "branches": (1, list), "dashed": (0, bool)},
    "stop": {"name": (1, str), "zone": (1, str), "at": (1, list), "label": (1, str),
             "blurb": (1, str), "files": (0, list), "checks": (0, list),
             "symbol": (0, bool), "place": (0, bool)},
    "off_map entry": {"files": (1, list), "reason": (1, str)},
}


class Refused(Exception):
    """The data file cannot be read far enough to check the rest of it."""


# ---------------------------------------------------------------- reading

class Repo:
    """The tracked files and their contents: as they are on disk, or as they are staged."""

    def __init__(self, staged):
        self.staged, self.blobs = staged, {}
        # For a hook git sets GIT_DIR, and "the top of the worktree" is then whatever folder it is
        # asked from; it also runs the hook at the top. So a staged run asks from where it stands,
        # never from this script's folder, which for a hook is a copy outside the repository.
        self.at = Path.cwd() if staged else HERE
        self.at = self.root = Path(self.git("rev-parse", "--show-toplevel").decode("utf-8").strip())
        files = set(self.names("ls-files", "-z"))
        if staged:  # "git add -N" lists a file without staging it: no commit will hold it
            files -= set(self.names("diff", "--name-only", "--diff-filter=A", "-z"))
        self.files = sorted(files)

    def git(self, *args, ask=None):
        # "git diff" may otherwise rewrite the index, which a hook must never touch, and it warns
        # about the line endings of every edited file
        return subprocess.run(["git", "--no-optional-locks", "-c", "core.safecrlf=false",
                               "-C", str(self.at), *args],
                              input=ask, stdout=subprocess.PIPE, check=True).stdout

    def names(self, *args):
        return [n for n in self.git(*args).decode("utf-8").split("\0") if n]

    def holds(self, path):
        return path in self.files if self.staged else (self.root / path).is_file()

    def fetch(self, paths):
        """Read many staged files in one call to git; from disk there is nothing to gain."""
        if not self.staged:
            return
        out = self.git("cat-file", "--batch", ask="".join(":%s\n" % p for p in paths).encode("utf-8"))
        at = 0
        for p in paths:  # each answer is "<id> blob <size>", the bytes, and a line end
            start = out.index(b"\n", at) + 1
            size = int(out[at:start].split()[-1])
            self.blobs[p] = out[start:start + size]
            at = start + size + 1

    def read(self, path):
        if not self.staged:
            return (self.root / path).read_bytes()
        if path not in self.blobs:
            self.fetch([path])
        return self.blobs[path]


def load(text, name):
    """The data file. JSON keeps the last of two equal keys in silence, which would drop a stop."""
    def once(pairs):
        out = {}
        for k, v in pairs:
            if k in out:
                raise Refused('"%s" is written twice in one object' % k)
            out[k] = v
        return out
    try:
        return json.loads(text.decode("utf-8"), object_pairs_hook=once)
    except ValueError as e:  # not JSON, or not UTF-8
        raise Refused("%s is not JSON: %s" % (name, e))


# ---------------------------------------------------------------- the shape of the data file

def version_misses(m):
    """What stands between this data file and this version of the tool. A newer tool can read old data
    and draw it wrongly without a word, so the two are held together by a number."""
    written = m.get("tool", 1) if isinstance(m, dict) else VERSION  # version 1 did not ask for it
    if type(written) is not int or written == VERSION:
        return []
    if written > VERSION:
        return ["the data file is written for version %d of the map tool, but ops/map/ holds version %d: "
                "take the newer tool from its home" % (written, VERSION)]
    changes = [change for v in range(written + 1, VERSION + 1) for change in NEEDS[v]]
    return ["the data file is written for version %d of the map tool, and ops/map/ holds version %d"
            % (written, VERSION),
            *["  %s" % change for change in changes],
            '  %s "tool": %d' % ("then set" if changes else "nothing else changes: set", VERSION)]


def shape_misses(m):
    misses = []

    def check(kind, obj, where):
        if not isinstance(obj, dict):
            misses.append("%s is not an object" % where)
            return False
        ok = True
        for key, (required, typ) in SHAPES[kind].items():
            if key not in obj:
                if required:
                    misses.append('%s has no "%s"' % (where, key))
                    ok = False
            elif not isinstance(obj[key], typ) or (required and typ is str and not obj[key].strip()):
                misses.append('%s: "%s" is not a %s' % (where, key, {
                    str: "text with something in it", list: "list", dict: "object",
                    bool: "true or false", int: "whole number",
                    float: "number with a decimal point"}[typ]))
                ok = False
        for key in obj:
            if key not in SHAPES[kind]:
                misses.append('%s has an unknown key "%s"' % (where, key))
        return ok

    def numbers(value, count, where):
        if len(value) != count or not all(type(v) in (int, float) for v in value):
            misses.append("%s is not a list of %d numbers" % (where, count))

    def texts(value, where):
        if not value or not all(isinstance(v, str) and v for v in value):
            misses.append("%s is not a list of paths" % where)

    if not check("map", m, "the map"):
        return misses
    for part in ("zones", "lines", "stops"):
        if not m[part]:
            misses.append('the map has no "%s"' % part)
    if check("theme", m["theme"], "theme"):
        for c in PAGE_COLOURS:
            if not isinstance(m["theme"]["tokens"].get(c), str):
                misses.append('theme has no token for "%s"' % c)
        for f in PAGE_FONTS:
            if f not in m["theme"]["fonts"]:
                misses.append('theme has no "%s" font' % f)
            else:
                font = m["theme"]["fonts"][f]
                if check("font", font, "font %s" % f) and f != "display" and "fit" not in font:
                    misses.append('font %s has no "fit": set 1.0, then open the page, which says above '
                                  "the map when the number is wrong" % f)
    for part in ("symbol", "dashed"):
        if part in m:
            check(part, m[part], part)
    if check("decisions", m["decisions"], "decisions"):
        for k, v in m["decisions"].items():
            try:
                re.compile(v)
            except re.error as e:
                misses.append('decisions: "%s" is not a regular expression: %s' % (k, e))
    for i, c in enumerate(m.get("check_commands", []), 1):
        check("check command", c, "check command %d" % i)
    for i, z in enumerate(m["zones"], 1):
        if check("zone", z, "zone %d" % i):
            numbers(z["box"], 4, "zone %s: box" % z["id"])
    for i, line in enumerate(m["lines"], 1):
        if not check("line", line, "line %d" % i):
            continue
        numbers(line["plate"], 2, "line %s: plate" % line["id"])
        if not line["branches"]:
            misses.append("line %s has no branches" % line["id"])
        for br in line["branches"]:
            if not isinstance(br, list):
                misses.append("line %s: a branch is not a list" % line["id"])
                continue
            for item in br:
                if isinstance(item, list):
                    numbers(item, 2, "line %s: a point" % line["id"])
                elif not isinstance(item, str):
                    misses.append("line %s: a branch holds %r" % (line["id"], item))
            if len(br) < 2 or not isinstance(br[0], str) or not isinstance(br[-1], str):
                misses.append("line %s: a branch must start and finish at a stop" % line["id"])
    for sid, s in m["stops"].items():
        if check("stop", s, "stop %s" % sid):
            numbers(s["at"], 2, "stop %s: at" % sid)
            for k in ("files", "checks"):
                if k in s:
                    texts(s[k], "stop %s: %s" % (sid, k))
    for i, o in enumerate(m["off_map"], 1):
        if check("off_map entry", o, "off_map entry %d" % i):
            texts(o["files"], "off_map entry %d: files" % i)
    return misses


# ---------------------------------------------------------------- what the parts say about each other

def split_ref(item):
    """'stop:dh' -> ('stop', 'dh'); 'stop' -> ('stop', '')."""
    sid, _, mode = item.partition(":")
    return sid, mode


def stops_of(branch):
    return [split_ref(it)[0] for it in branch if isinstance(it, str)]


def link_misses(m):
    misses = []
    zones, stops = [z["id"] for z in m["zones"]], m["stops"]
    for kind, ids in (("zone", zones), ("line", [line["id"] for line in m["lines"]])):
        for i in sorted({i for i in ids if ids.count(i) > 1}):
            misses.append("%s %s is listed twice" % (kind, i))
    colours = defaultdict(list)
    on_line = set()
    for line in m["lines"]:
        if line["color"] in LINE_COLOURS:
            colours[line["color"]].append(line["id"])
        else:
            misses.append('line %s: "%s" is not one of the map\'s line colours (%s)'
                          % (line["id"], line["color"], ", ".join(LINE_COLOURS)))
        if line.get("dashed") and "dashed" not in m:
            misses.append('line %s is dotted, but the map has no "dashed" saying what that means'
                          % line["id"])
        for br in line["branches"]:
            for item in br:
                if isinstance(item, list):
                    continue
                sid, mode = split_ref(item)
                if br.count(item) > 1:
                    misses.append("line %s calls at %s twice on one branch" % (line["id"], sid))
                if sid not in stops:
                    misses.append("line %s names a stop that does not exist: %s" % (line["id"], sid))
                if mode and mode not in LEG_MODES:
                    misses.append('line %s: "%s" is not a way to run a leg (%s)'
                                  % (line["id"], item, ", ".join(LEG_MODES)))
                on_line.add(sid)
    spots = defaultdict(list)
    for sid, s in stops.items():
        spots[tuple(s["at"])].append(sid)
    for ids in spots.values():
        if len(ids) > 1:
            misses.append("stops %s are in the same place" % " and ".join(ids))
    for c, ids in colours.items():
        if len(ids) > 1:
            misses.append("lines %s share the colour %s" % (" and ".join(ids), c))
    for sid, s in stops.items():
        if s["zone"] not in zones:
            misses.append("stop %s is in a zone that does not exist: %s" % (sid, s["zone"]))
        if s["label"] not in LABEL_SIDES:
            misses.append('stop %s: label "%s" is not one of %s'
                          % (sid, s["label"], ", ".join(LABEL_SIDES)))
        if s.get("symbol") and "symbol" not in m:
            misses.append('stop %s carries the symbol, but the map has no "symbol" saying what '
                          "it means" % sid)
        if sid in on_line and s.get("place"):
            misses.append("stop %s is marked as a place, but a line runs through it" % sid)
        elif sid not in on_line and not s.get("place"):
            misses.append("stop %s is on no line: put it on one, or mark it as a place" % sid)
    return misses


# ---------------------------------------------------------------- who claims which file

def covers(claim, path):
    if "*" in claim:
        return fnmatch.fnmatchcase(path, claim)
    return path.startswith(claim) if claim.endswith("/") else path == claim


def width(claim):
    """Sorts claims from narrow to wide: a path, then a pattern, then the deepest folder."""
    kind = 1 if "*" in claim else 2 if claim.endswith("/") else 0
    return kind, -len(claim)


def claim_files(m, repo):
    """({path: (stop id or None, "files" | "checks" | "off_map")}, misses)."""
    tracked, claims, misses = repo.files, [], []
    for sid, s in m["stops"].items():
        for part in ("files", "checks"):
            claims += [(c, sid, part, "stop %s" % sid) for c in s.get(part, [])]
    for o in m["off_map"]:
        claims += [(c, None, "off_map", "off_map") for c in o["files"]]

    by_claim = defaultdict(list)
    for c, _, _, who in claims:
        by_claim[c].append(who)
    for c, who in by_claim.items():
        if len(who) > 1:
            misses.append("%s is claimed twice: by %s" % (c, " and by ".join(who)))

    names = set(tracked)
    for c, _, _, who in claims:
        if c in names or (("*" in c or c.endswith("/")) and any(covers(c, f) for f in tracked)):
            continue
        if "*" in c or c.endswith("/"):
            misses.append("%s names %s, which holds no tracked file" % (who, c))
        elif (repo.root / c).exists():
            misses.append("%s names %s, which %s" % (who, c, "is on disk but not staged"
                                                     if repo.staged else "git does not track"))
        else:
            misses.append("%s names a file that does not exist: %s" % (who, c))

    page = "%s/%s" % (DEFAULT_MAP.rsplit("/", 1)[0], PAGE)
    if page in names:
        misses.append("%s is generated and must not be committed: add it to .gitignore and run "
                      '"git rm --cached %s"' % (page, page))

    owner = {}
    for f in tracked:
        if f == page:
            continue
        found = sorted((c for c in claims if covers(c[0], f)), key=lambda c: width(c[0]))
        if not found:
            misses.append("%s is on no stop: add it to a stop's files, or to off_map with a reason" % f)
            continue
        first = found[0]
        # two different patterns of one length: neither is narrower, so neither may win in silence
        for other in found[1:]:
            if width(other[0]) == width(first[0]) and other[0] != first[0]:
                misses.append("%s is claimed twice: by %s (%s) and by %s (%s)"
                              % (f, first[3], first[0], other[3], other[0]))
        owner[f] = (first[1], first[2])
        if first[1] and not repo.holds(f):
            misses.append("%s names a file that does not exist: %s (git still tracks it)"
                          % (first[3], f))

    commands = m.get("check_commands", [])
    for f, (sid, part) in owner.items():
        if part == "checks" and not any(covers(c["files"], f) for c in commands):
            misses.append("stop %s is checked by %s, but no check_commands entry says how to run it"
                          % (sid, f))
    return owner, misses


# ---------------------------------------------------------------- the page's paper

CSS_TOKEN = re.compile(r"""
    /\*.*?\*/ | "(?:\\.|[^"\\\n])*" | '(?:\\.|[^'\\\n])*'    # a comment, a string
    | url\(\s*[^"'\s)](?:\\.|[^)\\])*\)                      # an address without quotes
    | \\. | /\* | [^/"'\\{}()\[\];u]+ | .""", re.S | re.X)


def declarations(css):
    """[(the blocks it stands in, outermost first; its text)] for every declaration in a stylesheet.

    A string, a comment, an address and anything in brackets are passed over whole, so a brace or a
    semicolon inside one ends nothing. ValueError when the braces or quotes do not close.
    """
    found, path, text, brackets, line = [], [], "", [], 1
    for token in CSS_TOKEN.findall(css):
        if token in ("/*", '"', "'"):
            raise ValueError("line %d opens a %s that never closes"
                             % (line, "comment" if token == "/*" else "quote"))
        line += token.count("\n")
        if token.startswith("/*"):
            continue
        in_value = brackets or re.match(r"\s*--[\w-]+\s*:", text)  # there a brace is only text
        if token in ("(", "[") or token == "{" and in_value:
            brackets.append({"(": ")", "[": "]", "{": "}"}[token])
        elif brackets and token in (")", "]", "}"):
            if token != brackets.pop():
                raise ValueError("line %d has a %s that closes nothing" % (line, token))
        elif not brackets and token in ("{", "}", ";"):
            text = " ".join(text.split())
            if token == "{":
                path.append(text)
            elif text:
                found.append((tuple(path), text))
            if token == "}":
                if not path:
                    raise ValueError("line %d has a } that closes nothing" % line)
                path.pop()
            text = ""
            continue
        text += token
    if path or brackets:
        raise ValueError("a block or bracket is still open at the end")
    return found


def tokens_of(css, block):
    """{custom property: [(value, its @layer blocks, the conditions it stands under)]} for a block.

    The block may share its rule with other selectors. A rule nested in or under another rule is a
    different selector, and so no part of the block.
    """
    tokens, block = {}, " ".join(block.split())
    for path, text in declarations(css):
        ours = [k for k, head in enumerate(path) if head == block or block in
                [part.strip() for part in re.split(r",(?![^()\[\]]*[)\]])", head)]]
        declared = re.match(r"(--[\w-]+)\s*:\s*(.*)", text, re.S)
        if not ours or not declared:
            continue
        around = path[:ours[0]] + path[ours[0] + 1:]
        if all(head.startswith("@") for head in around):
            layers = tuple(head for head in around if re.match(r"@layer\b", head))
            tokens.setdefault(declared.group(1), []).append(
                (declared.group(2), layers, [head for head in around if head not in layers]))
    return tokens


def token_value(found):
    """(the value a custom property always has, None), or (None, why that cannot be told)."""
    always = [(value, layers) for value, layers, conditions in found if not conditions]
    if not always:
        return None, "is set only under %s, which may or may not hold" % " and ".join(
            dict.fromkeys(" ".join(conditions) for _, _, conditions in found))
    if any(re.search(r"!\s*important$", value, re.I) for value, _ in always):
        return None, "is marked !important, which this reader does not weigh"
    # a rule outside every layer wins; in one place the last wins; between layers the order may be
    # set in a file this one imports
    last = {layers: value for value, layers in always}
    if () in last:
        last = {(): last[()]}
    if len(set(last.values())) > 1:
        return None, "differs between %s, and their order cannot be told from this file" % " and ".join(
            " ".join(layers) for layers in last)
    value = next(iter(last.values()))
    if not value or re.search(r"\b(var|theme)\(", value):
        return None, 'is "%s", which is no colour by itself' % value
    return value, None


def read_theme(m, repo):
    """(css custom properties, misses). Colours are read from the repository's own stylesheet."""
    theme, misses, props = m["theme"], [], {}
    if not repo.holds(theme["css"]):
        return props, ["theme: %s does not exist" % theme["css"]]
    try:
        tokens = tokens_of(repo.read(theme["css"]).decode("utf-8-sig"), theme["block"])
    except ValueError as e:
        return props, ["theme: %s cannot be read: %s" % (theme["css"], e)]
    if not tokens:
        return props, ["theme: %s has no %s rule that sets a custom property"
                       % (theme["css"], theme["block"])]
    for name in PAGE_COLOURS:
        token = theme["tokens"][name]
        value, why = token_value(tokens[token]) if token in tokens else (None, "is not there")
        if why:
            misses.append("theme: %s, in the %s rule of %s, %s"
                          % (token, theme["block"], theme["css"], why))
        else:
            props["--" + name] = value
    for name in PAGE_FONTS:
        font = theme["fonts"][name]
        for part in ("file", "licence"):
            if not repo.holds(font[part]):
                misses.append("theme: %s does not exist" % font[part])
        if repo.holds(font["file"]) and repo.read(font["file"])[:4] != b"wOF2":
            misses.append("theme: %s is not a woff2 font" % font["file"])
    return props, misses


def theme_css(m, props, repo):
    faces = {}  # one font may serve two roles, and is then sent once
    for name in PAGE_FONTS:
        font = m["theme"]["fonts"][name]
        data = base64.b64encode(repo.read(font["file"])).decode("ascii")
        faces['@font-face { font-family: "%s"; font-weight: %s; '
              'src: url(data:font/woff2;base64,%s) format("woff2"); }'
              % (font["family"], font["weight"], data)] = True
        props["--" + name] = '"%s", %s' % (font["family"], font["fallback"])
    return "%s\n:root { %s }" % ("\n".join(faces), " ".join("%s: %s;" % p for p in props.items()))


# ---------------------------------------------------------------- what code can work out

def canvas_of(m):
    """[x, y, width, height] of the map: one unit clear of its outermost zones."""
    left, top = (min(z["box"][i] for z in m["zones"]) - 1 for i in (0, 1))
    right, bottom = (max(z["box"][i] + z["box"][i + 2] for z in m["zones"]) + 1 for i in (0, 1))
    return [left, top, right - left, bottom - top]


def line_ends(line):
    """The stops no branch of this line goes on from."""
    branches = [stops_of(br) for br in line["branches"]]
    onward = {sid for br in branches for sid in br[:-1]}
    return [sid for sid in dict.fromkeys(br[-1] for br in branches) if sid not in onward]


def journey(line, ends):
    """The main route, then each branch told by how it meets what was already told."""
    branches = [stops_of(br) for br in line["branches"]]
    told = set(branches[0])
    parts = [{"kind": "main", "at": None, "stops": branches[0],
              "end": branches[0][-1] if branches[0][-1] in ends else None}]
    for br in branches[1:]:
        if br[0] in told:
            parts.append({"kind": "off", "at": br[0], "stops": br[1:],
                          "end": br[-1] if br[-1] in ends else None})
        elif br[-1] in told:
            parts.append({"kind": "joins", "at": br[-1], "stops": br[:-1], "end": None})
        else:
            parts.append({"kind": "apart", "at": None, "stops": br,
                          "end": br[-1] if br[-1] in ends else None})
        told |= set(br)
    return parts


def leg(a, b, mode):
    """The points after a on the way to b: horizontal, vertical and 45 degree runs only."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    ax, ay = abs(dx), abs(dy)
    sx, sy = (dx > 0) - (dx < 0), (dy > 0) - (dy < 0)
    if not dx or not dy or ax == ay:
        return [b]
    if ax > ay:
        return [(a[0] + sx * ay, b[1]), b] if mode == "dh" else [(b[0] - sx * ay, a[1]), b]
    return [(a[0], b[1] - sy * ax), b] if mode == "vd" else [(b[0], a[1] + sy * ax), b]


def beside(points, off):
    """The same path moved sideways by off, the gap kept through every turn."""
    # sideways is judged on the leg read left to right, so two lines that run opposite ways
    # between the same stops still keep to their own sides
    (x0, y0), (x1, y1) = points[0], points[-1]
    if (x1, y1) < (x0, y0):
        off = -off
    ways = []
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        far = math.hypot(bx - ax, by - ay)
        ways.append(((bx - ax) / far, (by - ay) / far))
    out = []
    for i, (x, y) in enumerate(points):
        (ux, uy), (vx, vy) = ways[max(i - 1, 0)], ways[min(i, len(ways) - 1)]
        share = off / (1 + ux * vx + uy * vy)
        out.append((x - (uy + vy) * share, y + (ux + vx) * share))
    return out


def draw_routes(m):
    """([{line, branch, points}], [{line, x, y, angle}]): every branch's path, and its direction
    marks."""
    at = {sid: tuple(s["at"]) for sid, s in m["stops"].items()}
    together = defaultdict(list)  # two lines between the same two stops run side by side
    for line in m["lines"]:
        for br in line["branches"]:
            for a, b in zip(br, br[1:]):
                if isinstance(a, str) and isinstance(b, str):
                    pair = frozenset((split_ref(a)[0], split_ref(b)[0]))
                    if line["id"] not in together[pair]:
                        together[pair].append(line["id"])
    routes, marks = [], []
    for line in m["lines"]:
        for n, br in enumerate(line["branches"]):
            items = [(None, "", tuple(it)) if isinstance(it, list)
                     else (*split_ref(it), at[split_ref(it)[0]]) for it in br]
            points = [items[0][2]]
            for (aid, _, a), (bid, mode, b) in zip(items, items[1:]):
                run = [a, *leg(a, b, mode)]
                if aid and bid:
                    group = together[frozenset((aid, bid))]
                    off = (group.index(line["id"]) - (len(group) - 1) / 2) * PARALLEL_GAP
                    if off:
                        run = beside(run, off)
                # the step aside happens under the stop's own mark
                for point in run:
                    if point != points[-1]:
                        points.append(point)
            routes.append({"line": line["id"], "branch": n,
                           "points": [(round(x, 2), round(y, 2)) for x, y in points]})
    # a direction mark stands half-way along each long run, or as near to that as nothing is in its
    # way: another line crossing, or a name plate
    plates = [(line["plate"], mono_width(line["name"], PLATE, fit_of(m, "mono")) / 2 + 8) for line in m["lines"]]
    for r in routes:
        others = [run for o in routes if o["line"] != r["line"]
                  for run in zip(o["points"], o["points"][1:])]
        for p, q in zip(r["points"], r["points"][1:]):
            if math.dist(p, q) < CHEVRON_MIN_RUN:
                continue
            taken = [(c, 16) for c in (meet(p, q, a, b) for a, b in others) if c]
            taken += [(at, reach + 10) for at, reach in plates]
            for share in (.5, .42, .58, .34, .66, .26, .74):
                spot = tuple(a + (b - a) * share for a, b in zip(p, q))
                if all(math.dist(spot, at) >= reach for at, reach in taken):
                    marks.append({"line": r["line"], "x": round(spot[0], 2), "y": round(spot[1], 2),
                                  "angle": round(math.degrees(math.atan2(q[1] - p[1], q[0] - p[0])), 2)})
                    break
    return routes, marks


def lines_through(m):
    through = {sid: [] for sid in m["stops"]}
    for line in m["lines"]:
        for sid in dict.fromkeys(sid for br in line["branches"] for sid in stops_of(br)):
            through[sid].append(line["id"])
    return through


# ---------------------------------------------------------------- where every name sits

def sans_width(text, style, fit):
    return sum(SANS.get(c, SANS_OTHER) for c in text) * style[0] * fit


def mono_width(text, style, fit):
    return len(text) * style[0] * (MONO * fit + style[1])


def fit_of(m, font):
    return m["theme"]["fonts"][font].get("fit", 1.0)


def text_box(x, y, wide, size, anchor="start"):
    """(left, top, right, bottom) of one line of text whose baseline is at y."""
    left = x - {"start": 0, "middle": wide / 2, "end": wide}[anchor]
    return left, y - size * REACH[0], left + wide, y + size * REACH[1]


def place_names(m):
    """{stop id: {half, x, y, anchor, wide, box}}: the stop's mark and its name beside it."""
    fit, placed = fit_of(m, "body"), {}
    for sid, through in lines_through(m).items():
        s = m["stops"][sid]
        (x, y), side = s["at"], s["label"]
        hub = len(through) > 1
        half = 6 + len(through) * 5.5 if hub else 8  # a pill grows by one dot for each line
        aside = 18 if hub else 14  # a pill still stands beside a name that is up or down from it
        dx, dy = {"n": (0, -half - 12), "s": (0, half + 24), "e": (20, 5), "w": (-20, 5),
                  "ne": (aside, -18), "nw": (-aside, -18), "se": (aside, 30), "sw": (-aside, 30)}[side]
        anchor = "middle" if side in "ns" else "start" if "e" in side else "end"
        wide = sans_width(s["name"], NAME, fit) * (1.02 if hub else 1)  # an interchange is bolder
        left, top, right, bottom = text_box(x + dx, y + dy, wide, NAME[0], anchor)
        if s.get("symbol"):  # the diamond stands after the name, or before one that ends at the stop
            left, right = (left - 19, right) if anchor == "end" else (left, right + 19)
        placed[sid] = {"half": half, "hub": hub, "x": x + dx, "y": y + dy, "anchor": anchor,
                       "wide": round(wide, 1), "box": (left, top, right, bottom)}
    return placed


# ---------------------------------------------------------------- does it read

def apart(p, q, box):
    """How far the straight run p-q stays from a box; 0 when it touches it."""
    left, top, right, bottom = box
    # the part of the run inside the box, by clipping it at each side in turn
    t0, t1, inside = 0.0, 1.0, True
    for d, low, high in ((q[0] - p[0], left - p[0], right - p[0]),
                         (q[1] - p[1], top - p[1], bottom - p[1])):
        if d:
            a, b = sorted((low / d, high / d))
            t0, t1 = max(t0, a), min(t1, b)
        elif low > 0 or high < 0:
            inside = False
    if inside and t0 <= t1:
        return 0.0
    corners = ((left, top), (right, top), (right, bottom), (left, bottom))
    ends = [math.hypot(max(left - x, 0, x - right), max(top - y, 0, y - bottom)) for x, y in (p, q)]
    return min(ends + [off_run(c, p, q) for c in corners])


def off_run(c, p, q):
    """How far a point is from the straight run p-q."""
    dx, dy = q[0] - p[0], q[1] - p[1]
    t = max(0, min(1, ((c[0] - p[0]) * dx + (c[1] - p[1]) * dy) / (dx * dx + dy * dy)))
    return math.hypot(p[0] + t * dx - c[0], p[1] + t * dy - c[1])


def meet(p, q, r, s):
    """The point where two straight runs cross, or None."""
    dx, dy, ex, ey = q[0] - p[0], q[1] - p[1], s[0] - r[0], s[1] - r[1]
    turn = dx * ey - dy * ex
    if abs(turn) < 1e-9:
        return None
    t = ((r[0] - p[0]) * ey - (r[1] - p[1]) * ex) / turn
    u = ((r[0] - p[0]) * dy - (r[1] - p[1]) * dx) / turn
    return (p[0] + t * dx, p[1] + t * dy) if 0 <= t <= 1 and 0 <= u <= 1 else None


def layout_misses(m):
    """([miss], how many times one line crosses another)."""
    misses, stops, names, mono = [], m["stops"], place_names(m), fit_of(m, "mono")
    line_name = {line["id"]: line["name"] for line in m["lines"]}
    routes, _ = draw_routes(m)
    branches = {line["id"]: line["branches"] for line in m["lines"]}
    calls = [set(stops_of(branches[r["line"]][r["branch"]])) for r in routes]
    runs = [list(zip(r["points"], r["points"][1:])) for r in routes]

    def mark(sid):
        (x, y), n = stops[sid]["at"], names[sid]
        reach = 12.5 if n["hub"] else 9.5
        return x - reach, y - n["half"] - 1.5, x + reach, y + n["half"] + 1.5

    # everything written on the map: (what it is, its box, the line it may ride); and what must stand
    # clear inside a zone: (what it is, its box, the zone it belongs to)
    texts, held = [], []
    zone_of = {z["id"]: z for z in m["zones"]}
    for sid, n in names.items():
        what, zone = 'the name "%s"' % stops[sid]["name"], zone_of[stops[sid]["zone"]]
        texts.append((what, n["box"], None))
        held += [(what, n["box"], zone), ("the stop %s" % sid, mark(sid), zone)]
    for line in m["lines"]:
        (x, y), wide = line["plate"], mono_width(line["name"], PLATE, mono) + 16
        texts.append(("the plate of %s" % line["name"], (x - wide / 2, y - 11, x + wide / 2, y + 9),
                      line["id"]))
    for z in m["zones"]:
        x, y = z["box"][0] + 20, z["box"][1]
        for what, down, said, style in (("the zone name", 30, z["name"], ZONE),
                                        ("the words under", 48, z["where"], WHERE)):
            what = '%s "%s"' % (what, z["name"])
            box = text_box(x, y + down, mono_width(said, style, mono), style[0])
            texts.append((what, box, None))
            held.append((what, box, z))
    for what, box, z in held:
        x, y, wide, high = z["box"]
        room = {"left": box[0] - x, "top": box[1] - y,
                "right": x + wide - box[2], "bottom": y + high - box[3]}
        tight = ["%s the %s edge" % ("%.1f from" % gap if gap >= 0 else "%.1f past" % -gap, side)
                 for side, gap in room.items() if gap < INSIDE]
        if tight:
            misses.append('%s: %s of its zone "%s", where %g inside is the least'
                          % (what, " and ".join(tight), z["name"], INSIDE))
    for i, z in enumerate(m["zones"]):
        for o in m["zones"][i + 1:]:
            (x, y, wide, high), (a, b, across, down) = z["box"], o["box"]
            if x < a + across and a < x + wide and y < b + down and b < y + high:
                misses.append('the zones "%s" and "%s" overlap, so what stands there is in both'
                              % (z["name"], o["name"]))
    left, top, wide, high = canvas_of(m)
    drawn = [(what, box) for what, box, _ in texts]  # a stop is held by its zone, above
    for z in m["zones"]:
        x, y, across, down = z["box"]
        drawn.append(('the zone "%s"' % z["name"], (x, y, x + across, y + down)))
    for r in routes:
        xs, ys = zip(*r["points"])
        drawn.append(("the line %s" % line_name[r["line"]], (min(xs), min(ys), max(xs), max(ys))))
    misses += dict.fromkeys(
        "%s runs off the edge of the map" % what for what, box in drawn
        if box[0] < left or box[1] < top or box[2] > left + wide or box[3] > top + high)
    things = [(what, box) for what, box, _ in texts] + [("the stop %s" % sid, mark(sid)) for sid in stops]
    for i, (what, a) in enumerate(things):
        for other, b in things[i + 1:]:
            if (a[0] < b[2] + CLEAR and b[0] < a[2] + CLEAR
                    and a[1] < b[3] + CLEAR and b[1] < a[3] + CLEAR):
                misses.append("%s sits on %s" % (what, other))
    # a plate may ride its own line; nothing else written may touch any line
    for what, box, whose in texts:
        for lid in dict.fromkeys(r["line"] for r in routes):
            if whose != lid and any(apart(p, q, box) < LINE_WIDTH / 2 + HALO
                                    for r, segs in zip(routes, runs) if r["line"] == lid
                                    for p, q in segs):
                misses.append("%s sits on the line %s" % (what, line_name[lid]))

    for sid, s in stops.items():
        for r, segs, call in zip(routes, runs, calls):
            if sid not in call and any(apart(p, q, mark(sid)) < LINE_WIDTH / 2 for p, q in segs):
                misses.append("the stop %s sits on the line %s, which does not call there%s"
                              % (sid, line_name[r["line"]],
                                 " on that branch" if r["line"] in lines_through(m)[sid] else ""))

    crossings = []
    for i, r in enumerate(routes):
        for j in range(i + 1, len(routes)):
            o = routes[j]
            shared = [(stops[sid]["at"], names[sid]["half"] + 14) for sid in calls[i] & calls[j]]
            near = lambda c: any(math.dist(c, at) < reach for at, reach in shared)
            on_top = 0.0
            for p, q in runs[i]:
                for a, b in runs[j]:
                    c = meet(p, q, a, b)
                    if c and not near(c) and all(math.dist(c, k[2]) > 1 for k in crossings
                                                 if k[:2] == (r["line"], o["line"])):
                        if r["line"] != o["line"]:
                            crossings.append((r["line"], o["line"], c))
                    elif not c and r["line"] != o["line"]:
                        on_top += overlap(p, q, a, b, near)
            if on_top > LINE_WIDTH:
                misses.append("the lines %s and %s run on top of each other for %d"
                              % (line_name[r["line"]], line_name[o["line"]], on_top))
    if len(crossings) > m["crossings"]:
        misses.append("lines cross %d times and the map allows %d: %s" % (
            len(crossings), m["crossings"], "; ".join(
                "%s and %s at %d, %d" % (line_name[a], line_name[b], *c) for a, b, c in crossings)))
    return misses, len(crossings)


def overlap(p, q, a, b, near):
    """The length over which two runs that go the same way are too close to be told apart."""
    far = math.dist(p, q)
    ux, uy = (q[0] - p[0]) / far, (q[1] - p[1]) / far
    if abs(ux * (b[1] - a[1]) - uy * (b[0] - a[0])) > .02 * math.dist(a, b):
        return 0.0  # not the same way
    if abs(ux * (a[1] - p[1]) - uy * (a[0] - p[0])) >= LINE_WIDTH:
        return 0.0  # far enough apart
    along = sorted(ux * (c[0] - p[0]) + uy * (c[1] - p[1]) for c in (a, b))
    t0, t1 = max(0, along[0]), min(far, along[1])
    return sum(1.0 for t in range(int(t0), int(t1)) if not near((p[0] + ux * t, p[1] + uy * t)))


# ---------------------------------------------------------------- the page

def decisions_in(files, m, repo):
    marker = re.compile(m["decisions"]["marker"])
    history = m["decisions"].get("history")
    history = re.compile(history) if history else None
    found = set()
    for f in files:
        for text in repo.read(f).decode("utf-8", errors="replace").splitlines():
            if not (history and history.search(text)):
                found.update(hit.group(0) for hit in marker.finditer(text))
    return sorted(found, key=lambda i: [int(p) if p.isdigit() else p for p in re.split(r"(\d+)", i)])


def page_data(m, owner, repo):
    held = defaultdict(list)
    for f, (sid, part) in owner.items():
        held[sid, part].append(f)
    repo.fetch([f for f, (_, part) in owner.items() if part == "files"])
    ends = {line["id"]: line_ends(line) for line in m["lines"]}
    through, names = lines_through(m), place_names(m)

    def command(f):
        run = next(c["run"] for c in m["check_commands"] if covers(c["files"], f))
        name = f.rsplit("/", 1)[-1]
        return run.format(path=f, name=name, stem=name.rsplit(".", 1)[0])

    def where(claim):
        count = sum(1 for f in repo.files if covers(claim, f)) if claim[-1] == "/" or "*" in claim else 0
        return {"path": claim, "count": count}

    stops = {}
    for sid, s in m["stops"].items():
        stops[sid] = {
            "name": s["name"], "zone": s["zone"], "x": s["at"][0], "y": s["at"][1],
            "half": names[sid]["half"],
            "label": {k: names[sid][k] for k in ("x", "y", "anchor", "wide")}, "blurb": s["blurb"], "symbol": s.get("symbol", False),
            "lines": through[sid], "ends": [i for i, e in ends.items() if sid in e],
            "decisions": decisions_in(held[sid, "files"], m, repo),
            "files": [where(c) for c in s.get("files", [])],
            "checks": [{"path": f, "run": command(f)} for f in held[sid, "checks"]],
        }
    routes, marks = draw_routes(m)
    on_stops = sum(1 for sid, _ in owner.values() if sid)
    return {
        "title": m["title"], "intro": m["intro"], "canvas": canvas_of(m),
        "fit": {font: fit_of(m, font) for font in ("body", "mono")},
        "symbol": m.get("symbol"), "dashed": m.get("dashed"),
        "zones": m["zones"], "stops": stops, "routes": routes, "marks": marks,
        "lines": [{"id": line["id"], "name": line["name"], "story": line["story"],
                   "color": LINE_COLOURS[line["color"]], "plate": line["plate"],
                   "wide": round(mono_width(line["name"], PLATE, fit_of(m, "mono")), 1),
                   "dashed": line.get("dashed", False),
                   "journey": journey(line, ends[line["id"]])} for line in m["lines"]],
        "counts": {"tracked": len(repo.files), "on_stops": on_stops, "off_map": len(owner) - on_stops},
    }


def write_page(m, data, props, repo, out):
    page = TEMPLATE.read_text(encoding="utf-8")
    fills = {
        "{{TITLE}}": html.escape(m["title"]),
        "/*{{THEME}}*/": theme_css(m, props, repo),
        # "<" is escaped so that no text in the data file can close the script it sits in
        "/*{{MAP}}*/null": json.dumps(data, ensure_ascii=False).replace("<", "\\u003c"),
    }
    for slot, value in fills.items():
        if page.count(slot) != 1:
            raise SystemExit("%s must hold %s exactly once" % (TEMPLATE.name, slot))
        page = page.replace(slot, value)
    out.write_text(page, encoding="utf-8", newline="\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true", help="check only; write nothing")
    source = ap.add_mutually_exclusive_group()
    source.add_argument("--map", help="the data file (default: %s)" % DEFAULT_MAP)
    source.add_argument("--staged", action="store_true",
                        help="read the files and the data file as they are staged")
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")

    repo = Repo(args.staged)
    path = Path(args.map).resolve() if args.map else repo.root / DEFAULT_MAP

    try:
        if args.staged:
            if not repo.holds(DEFAULT_MAP):
                raise Refused("%s is not staged" % DEFAULT_MAP)
            m = load(repo.read(DEFAULT_MAP), "the staged %s" % DEFAULT_MAP)
        elif path.is_file():
            m = load(path.read_bytes(), path)
        else:
            raise Refused("%s does not exist" % path)
        misses = version_misses(m) or shape_misses(m)
    except Refused as e:
        m, misses = None, [str(e)]
    if not misses:  # the rest reads the file as if its shape were right
        owner, claim = claim_files(m, repo)
        props, theme = read_theme(m, repo)
        misses = link_misses(m)
        if not misses:  # nothing can be laid out while a line names a stop that is not there
            layout, crossings = layout_misses(m)
            misses += layout
        misses += claim + theme
    if misses:
        misses = list(dict.fromkeys(misses))
        for line in misses:
            print(line)
        print("%d miss%s" % (len(misses), "" if len(misses) == 1 else "es"))
        if args.staged and repo.names("diff", "--name-only", "-z", "--", DEFAULT_MAP):
            print("note: %s has edits that are not staged, and they were not read" % DEFAULT_MAP)
        return 1

    on_stops = sum(1 for sid, _ in owner.values() if sid)
    print("ok: %d %s files, %d on %d stops, %d off the map; %d lines, %d zones; "
          "%d crossings of %d allowed; map tool version %d"
          % (len(repo.files), "staged" if args.staged else "tracked", on_stops, len(m["stops"]),
             len(repo.files) - on_stops, len(m["lines"]), len(m["zones"]),
             crossings, m["crossings"], VERSION))
    if not args.check:
        out = path.parent / PAGE
        write_page(m, page_data(m, owner, repo), props, repo, out)
        print("wrote %s" % out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
