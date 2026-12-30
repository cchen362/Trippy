"""Plan 47 W0: make Word and Excel files of four invented trip plans.

    python backend/scripts/modelEval/renderPlanOffice.py

Reads fixtures/plan/texts/<id>.txt and writes fixtures/plan/files/<id>.docx (headings, bullets, a real
table) and <id>.xlsx (the rows a person would keep, undated ideas on a second sheet). Built from the
text, never retyped; the script fails if a word of the text is missing from either file. Author and
last-modified-by are empty.
"""

import re
from pathlib import Path

from docx import Document
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font

PLAN_DIR = Path(__file__).resolve().parent / "fixtures" / "plan"
PLANS = [
    "lisbon-full",
    "kyoto-day-numbers-no-dates",
    "rome-florence-markdown-table",
    "chengdu-chongqing-mainland",
]

IDEAS = re.compile(r"still to fit|ideas", re.I)
TIME = re.compile(r"^(\d{1,2}:\d{2})\s+(.*)$")
DATED = re.compile(r"^((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} [A-Z][a-z]+):\s+(.*)$")
NOTE = re.compile(r"^(.*?)(?:[.,]\s+((?:Check-in|Booking reference|Confirmation|\d{1,2} [A-Z][a-z]+ to ).*)|\s+(\(watch .*\)))$")


def is_row(line):
    return line.strip().startswith("|") and line.strip().endswith("|")


def is_separator(line):
    return bool(re.match(r"^\s*\|[\s|:-]+\|\s*$", line))


def cells(line):
    return [c.strip() for c in line.strip()[1:-1].split("|")]


def blocks(text):
    """('h', level, text) | ('li', text) | ('table', rows) | ('p', text)"""
    lines = text.rstrip("\n").split("\n")
    i = 0
    while i < len(lines):
        line = lines[i]
        heading = re.match(r"^(#{1,3}) (.*)$", line)
        if heading:
            yield ("h", len(heading.group(1)), heading.group(2))
        elif is_row(line):
            rows = []
            while i < len(lines) and is_row(lines[i]):
                if not is_separator(lines[i]):
                    rows.append(cells(lines[i]))
                i += 1
            yield ("table", rows)
            continue
        elif line.startswith("- "):
            yield ("li", line[2:])
        elif line.strip():
            yield ("p", line)
        i += 1


def write_docx(text, path):
    doc = Document()
    for block in blocks(text):
        if block[0] == "h":
            doc.add_heading(block[2], level=block[1] - 1)
        elif block[0] == "li":
            doc.add_paragraph(block[1], style="List Bullet")
        elif block[0] == "p":
            doc.add_paragraph(block[1])
        else:
            rows = block[1]
            table = doc.add_table(rows=len(rows), cols=len(rows[0]))
            table.style = "Table Grid"
            for r, row in enumerate(rows):
                for c, value in enumerate(row):
                    table.cell(r, c).text = value
                    if r == 0:
                        table.cell(r, c).paragraphs[0].runs[0].bold = True
    props = doc.core_properties
    props.author = ""
    props.last_modified_by = ""
    props.comments = ""
    doc.save(path)


def split_item(item, label):
    day = label
    dated = DATED.match(item)
    if dated:
        day, item = dated.group(1), dated.group(2)
    time = ""
    timed = TIME.match(item)
    if timed:
        time, item = timed.group(1), timed.group(2)
    note = ""
    noted = NOTE.match(item)
    if noted:
        item, note = noted.group(1), noted.group(2) or noted.group(3)
    return [day, time, item, note]


def style_sheet(ws, header_row, widths):
    for cell in ws[header_row]:
        cell.font = Font(bold=True)
    for letter, width in zip("ABCDE", widths):
        ws.column_dimensions[letter].width = width
    for row in ws.iter_rows():
        for cell in row:
            cell.alignment = Alignment(vertical="top", wrap_text=cell.row > 1)


def write_xlsx(text, path):
    wb = Workbook()
    ws = wb.active
    ws.title = "Plan"
    ideas = None
    target = ws
    label = ""
    table_header = None
    for block in blocks(text):
        if block[0] == "h" and block[1] == 1:
            ws.append([block[2]])
        elif block[0] == "h" and any(b[0] == "table" for b in blocks(text)):
            ws.append([block[2]])
        elif block[0] == "h" and IDEAS.search(block[2]):
            ideas = wb.create_sheet("Ideas")
            ideas.append([block[2]])
            target = ideas
        elif block[0] == "h":
            label = block[2]
            if not re.search(r"\d", label):  # "Flights", "Hotels": a section, not a day
                if table_header is None:
                    table_header = ws.max_row + 1
                    ws.append(["Day / Date", "Time", "What", "Notes"])
                ws.append([label])
        elif block[0] == "table":
            table_header = ws.max_row + 1
            for row in block[1]:
                ws.append(row)
        else:
            if target is ws:
                if table_header is None:
                    table_header = ws.max_row + 1
                    ws.append(["Day / Date", "Time", "What", "Notes"])
                ws.append(split_item(block[1], label))
            else:
                target.append([block[1]])
    tabular = any(b[0] == "table" for b in blocks(text))
    style_sheet(ws, table_header, [20, 30, 24, 24, 20] if tabular else [30, 8, 62, 46])
    if ideas is not None:
        style_sheet(ideas, 1, [48])
    wb.properties.creator = ""
    wb.properties.lastModifiedBy = ""
    wb.save(path)


def words(value):
    return [w for w in (t.strip(".,;:") for t in value.split()) if w]


def source_words(text):
    for block in blocks(text):
        if block[0] == "table":
            for row in block[1]:
                for cell in row:
                    yield from words(cell)
        else:
            yield from words(block[-1])


def docx_text(path):
    doc = Document(path)
    parts = [p.text for p in doc.paragraphs]
    parts += [c.text for t in doc.tables for r in t.rows for c in r.cells]
    return " ".join(parts)


def xlsx_text(path):
    wb = load_workbook(path)
    return " ".join(str(c.value) for ws in wb for row in ws.iter_rows() for c in row if c.value)


def main():
    files = PLAN_DIR / "files"
    files.mkdir(parents=True, exist_ok=True)
    for plan in PLANS:
        text = (PLAN_DIR / "texts" / f"{plan}.txt").read_text(encoding="utf-8")
        for suffix, write, read in ((".docx", write_docx, docx_text), (".xlsx", write_xlsx, xlsx_text)):
            path = files / f"{plan}{suffix}"
            write(text, path)
            have = "".join(read(path).split())
            missing = [w for w in source_words(text) if w not in have]
            if missing:
                raise SystemExit(f"{path.name}: words of the source missing: {missing}")
            print(f"{path.name}  {path.stat().st_size} bytes")


if __name__ == "__main__":
    main()
