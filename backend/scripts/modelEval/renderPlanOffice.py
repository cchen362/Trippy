"""Plan 47 W0 and W4: make Word and Excel files of invented trip plans.

    python backend/scripts/modelEval/renderPlanOffice.py [id ...]

Without ids it builds all seven plans, and every rebuilt file changes in git (a zip holds its own time).

The three hard ones (W4) are built from fixtures/plan/office/<id>.json, with what a person's file has and the
four easy ones lack: true date and time cells, merged days, a hidden sheet, one column per day, a text box, pictures.

The four easy ones (W0):
reads fixtures/plan/texts/<id>.txt and writes fixtures/plan/files/<id>.docx (headings, bullets, a real
table) and <id>.xlsx (the rows a person would keep, undated ideas on a second sheet). Built from the
text, never retyped; the script fails if a word of the text is missing from either file. Author and
last-modified-by are empty.
"""

import json
import re
import sys
from datetime import date, datetime, time
from io import BytesIO
from pathlib import Path

from docx import Document
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font
from PIL import Image, ImageDraw

PLAN_DIR = Path(__file__).resolve().parent / "fixtures" / "plan"
PLANS = [
    "lisbon-full",
    "kyoto-day-numbers-no-dates",
    "rome-florence-markdown-table",
    "chengdu-chongqing-mainland",
]

HARD = ["andalusia-true-cells", "scotland-word-boxes", "copenhagen-day-columns"]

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


def true_cell(cell, value):
    """A string as it is; {"date"}, {"datetime"} or {"number"} as the cell a person would type into Excel."""
    if isinstance(value, str):
        cell.value = value or None
    elif "date" in value:
        cell.value = date.fromisoformat(value["date"])
        cell.number_format = "ddd d mmm"
    elif "datetime" in value:
        cell.value = datetime.fromisoformat(value["datetime"])
        cell.number_format = "d mmm hh:mm"
    else:
        cell.value = value["number"]
        cell.number_format = "#,##0.00"


def fill_days(ws, days):
    row = 2
    for day in days:
        first = row
        for entry in day["rows"]:
            if entry["time"]:
                cell = ws.cell(row, 2, time.fromisoformat(entry["time"]))
                cell.number_format = "hh:mm"
            for column, key in ((3, "what"), (4, "where"), (5, "notes")):
                ws.cell(row, column).value = entry[key] or None
            row += 1
        true_cell(ws.cell(first, 1), {"date": day["date"]})
        if row - first > 1:
            ws.merge_cells(start_row=first, end_row=row - 1, start_column=1, end_column=1)


def write_hard_xlsx(content, path):
    wb = Workbook()
    wb.remove(wb.active)
    if "grid" in content:
        ws = wb.create_sheet(content["grid"]["name"])
        for r, row in enumerate(content["grid"]["rows"], 1):
            for c, value in enumerate(row, 1):
                true_cell(ws.cell(r, c), value)
        style_sheet(ws, 1, [12, 34, 34, 34, 34])
    for sheet in content.get("sheets", []):
        ws = wb.create_sheet(sheet["name"])
        ws.append(sheet["columns"])
        if "days" in sheet:
            fill_days(ws, sheet["days"])
        for r, row in enumerate(sheet.get("rows", []), 2):
            for c, value in enumerate(row, 1):
                true_cell(ws.cell(r, c), value)
        style_sheet(ws, 1, [16, 14, 36, 30, 44])
        if sheet.get("hidden"):
            ws.sheet_state = "hidden"
    wb.properties.creator = ""
    wb.properties.lastModifiedBy = ""
    wb.save(path)


def picture(label):
    image = Image.new("RGB", (420, 180), "#e8e2d4")
    ImageDraw.Draw(image).text((24, 80), label, fill="#26231e")
    data = BytesIO()
    image.save(data, "PNG")
    data.seek(0)
    return data


def text_box(text):
    """A text box as Word writes it: the drawing, and the same words again for older programs."""
    escaped = text.replace("&", "&amp;").replace("<", "&lt;")
    inner = f"<w:txbxContent><w:p><w:r><w:t>{escaped}</w:t></w:r></w:p></w:txbxContent>"
    spaces = nsdecls("w", "wp", "a") + "".join(f' xmlns:{k}="{v}"' for k, v in {
        "mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
        "wps": "http://schemas.microsoft.com/office/word/2010/wordprocessingShape",
        "v": "urn:schemas-microsoft-com:vml",
    }.items())
    return parse_xml(f"""<w:r {spaces}><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>
<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="3600000" cy="720000"/><wp:docPr id="90" name="Text Box 90"/>
<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/>
<wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3600000" cy="720000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
<a:ln w="9525"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln></wps:spPr>
<wps:txbx>{inner}</wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:inline></w:drawing></mc:Choice>
<mc:Fallback><w:pict><v:shape style="width:283pt;height:57pt"><v:textbox>{inner}</v:textbox></v:shape></w:pict></mc:Fallback>
</mc:AlternateContent></w:r>""")


def write_hard_docx(content, path):
    doc = Document()
    for block in content["blocks"]:
        kind = block["type"]
        if kind == "heading":
            doc.add_heading(block["text"], level=block["level"])
        elif kind == "paragraph":
            doc.add_paragraph(block["text"])
        elif kind == "list":
            for item in block["items"]:
                doc.add_paragraph(item, style="List Bullet")
        elif kind == "picture":
            doc.add_picture(picture(block["label"]))
        elif kind == "textbox":
            doc.add_paragraph()._p.append(text_box(block["text"]))
        elif kind == "table":
            table = doc.add_table(rows=0, cols=len(block["columns"]))
            table.style = "Table Grid"
            for row in [block["columns"], *block["rows"]]:
                for cell, value in zip(table.add_row().cells, row):
                    cell.text = value
        else:
            raise SystemExit(f"unknown block {kind}")
    props = doc.core_properties
    props.author = props.last_modified_by = props.comments = ""
    doc.save(path)


def main():
    files = PLAN_DIR / "files"
    files.mkdir(parents=True, exist_ok=True)
    wanted = sys.argv[1:] or [*PLANS, *HARD]
    if unknown := set(wanted) - {*PLANS, *HARD}:
        raise SystemExit(f"no such plan: {unknown}")
    for plan in [p for p in HARD if p in wanted]:
        content = json.loads((PLAN_DIR / "office" / f"{plan}.json").read_text(encoding="utf-8"))
        path = files / f"{plan}.{content['kind']}"
        (write_hard_xlsx if content["kind"] == "xlsx" else write_hard_docx)(content, path)
        print(f"{path.name}  {path.stat().st_size} bytes")
    for plan in [p for p in PLANS if p in wanted]:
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
