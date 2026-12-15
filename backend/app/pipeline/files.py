import io
import shutil
import subprocess
import tempfile
import zipfile
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
from typing import Any

from app.config import settings

ALLOWED_FILE_EXTENSIONS = (".pdf", ".docx", ".doc", ".xlsx", ".xls")
MAX_PDF_PAGES = 100
MAX_SPREADSHEET_SHEETS = 20
MAX_SPREADSHEET_ROWS = 5000
MAX_SPREADSHEET_CELLS = 200_000
MAX_ZIP_ENTRIES = 1000
MAX_ZIP_UNCOMPRESSED_BYTES = 25 * 1024 * 1024
MAX_ZIP_RATIO = 200

PDF_MAGIC = b"%PDF-"
ZIP_MAGIC = b"PK\x03\x04"
OLE_MAGIC = bytes.fromhex("D0CF11E0A1B11AE1")


@dataclass
class FileExtraction:
    text: str
    meta: dict[str, Any] = field(default_factory=dict)


def validate_file_size_bytes(content: bytes, filename: str) -> None:
    limit = settings.MAX_FILE_MB * 1024 * 1024
    if len(content) > limit:
        raise ValueError(
            f"File {filename} exceeds the {settings.MAX_FILE_MB}MB limit."
        )


def _file_type(ext: str) -> str:
    return ext.lstrip(".")


def _check_extension(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_FILE_EXTENSIONS:
        raise ValueError(
            f"Unsupported file type '{ext or '(none)'}'. "
            "Attach only .pdf, .docx, .doc, .xlsx or .xls files."
        )
    return ext


def _check_magic(content: bytes, filename: str, ext: str) -> None:
    if ext == ".pdf":
        if not content.startswith(PDF_MAGIC):
            raise ValueError(
                f"{filename} does not look like a valid PDF (missing %PDF header)."
            )
        return
    if ext in {".docx", ".xlsx"}:
        if not content.startswith(ZIP_MAGIC):
            raise ValueError(
                f"{filename} does not look like a valid {ext} document "
                "(missing ZIP container)."
            )
        return
    if ext in {".doc", ".xls"}:
        if not content.startswith(OLE_MAGIC):
            raise ValueError(
                f"{filename} does not look like a valid legacy {ext} document "
                "(missing OLE header)."
            )
        return


def _validate_zip_container(content: bytes, filename: str, ext: str) -> zipfile.ZipFile:
    try:
        archive = zipfile.ZipFile(io.BytesIO(content))
    except zipfile.BadZipFile as exc:
        raise ValueError(f"{filename} is not a valid ZIP-based Office file.") from exc
    infos = archive.infolist()
    if len(infos) > MAX_ZIP_ENTRIES:
        raise ValueError(
            f"{filename} has too many archive entries ({len(infos)} > {MAX_ZIP_ENTRIES}); "
            "this looks like a zip bomb."
        )
    total_uncompressed = sum(max(info.file_size, 0) for info in infos)
    if total_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES:
        raise ValueError(
            f"{filename} expands to {total_uncompressed / (1024 * 1024):.1f} MB "
            f"(safety cap {MAX_ZIP_UNCOMPRESSED_BYTES // (1024 * 1024)} MB); "
            "this looks like a zip bomb."
        )
    total_compressed = sum(max(info.compress_size, 1) for info in infos)
    if total_uncompressed > 1024 * 1024 and total_uncompressed / total_compressed > MAX_ZIP_RATIO:
        raise ValueError(
            f"{filename} has an unsafe compression ratio (possible zip bomb)."
        )
    names = set(archive.namelist())
    if ext == ".docx":
        if "word/vbaProject.bin" in names:
            raise ValueError("Macro-enabled Word documents are not supported.")
        if "word/document.xml" not in names:
            raise ValueError(f"{filename} is not a valid .docx document.")
    if ext == ".xlsx":
        if "xl/vbaProject.bin" in names:
            raise ValueError(
                "Macro-enabled Excel workbooks are not supported. Save as .xlsx first."
            )
        if "xl/workbook.xml" not in names:
            raise ValueError(f"{filename} is not a valid .xlsx workbook.")
    return archive


def _extract_pdf(content: bytes, filename: str) -> FileExtraction:
    from pypdf import PdfReader

    try:
        reader = PdfReader(io.BytesIO(content))
    except Exception as exc:
        raise ValueError(
            f"Could not read {filename}. It may be corrupted or password-protected."
        ) from exc
    if reader.is_encrypted:
        raise ValueError(
            f"{filename} is encrypted or password-protected. Remove the password and try again."
        )
    total_pages = len(reader.pages)
    pages_to_read = min(total_pages, MAX_PDF_PAGES)
    page_texts: list[str] = []
    try:
        for index in range(pages_to_read):
            text = reader.pages[index].extract_text() or ""
            if text.strip():
                page_texts.append(text.strip())
    except Exception as exc:
        raise ValueError(
            f"Could not extract text from {filename}. It may be corrupted or password-protected."
        ) from exc
    if not page_texts:
        raise ValueError(
            f"{filename} appears to be scanned images with no extractable text. "
            "No OCR was run; please paste the text instead."
        )
    warnings: list[str] = []
    skipped = max(0, total_pages - pages_to_read)
    if skipped:
        warnings.append(
            f"Read first {pages_to_read} of {total_pages} pages; {skipped} page(s) skipped "
            f"(page cap {MAX_PDF_PAGES})."
        )
    text = "\n\n".join(page_texts)
    return FileExtraction(
        text=text,
        meta={
            "file_type": "pdf",
            "filename": filename,
            "pages_read": pages_to_read,
            "pages_skipped": skipped,
            "pages_total": total_pages,
            "warnings": warnings,
        },
    )


def _extract_docx(content: bytes, filename: str) -> FileExtraction:
    _validate_zip_container(content, filename, ".docx")
    from docx import Document
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    try:
        document = Document(io.BytesIO(content))
    except Exception as exc:
        raise ValueError(f"Could not read {filename} as a Word document.") from exc
    lines: list[str] = []
    for child in document.element.body.iterchildren():
        tag = getattr(child, "tag", "")
        if tag.endswith("}p"):
            paragraph = Paragraph(child, document)
            text = paragraph.text.strip()
            if text:
                lines.append(text)
        elif tag.endswith("}tbl"):
            table = Table(child, document)
            for row in table.rows:
                cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
                if cells:
                    lines.append(" | ".join(cells))
    if not lines:
        raise ValueError(f"No readable text found in {filename}.")
    return FileExtraction(
        text="\n\n".join(lines),
        meta={
            "file_type": "docx",
            "filename": filename,
            "pages_read": None,
            "pages_skipped": 0,
            "warnings": [],
            "unit": "document",
        },
    )


def _extract_legacy_doc(content: bytes, filename: str) -> FileExtraction:
    friendly = (
        "Legacy .doc conversion is not available in this environment. "
        "Please save this file as .docx and try again."
    )
    antiword = shutil.which("antiword")
    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if not antiword and not soffice:
        raise ValueError(friendly)
    try:
        with tempfile.TemporaryDirectory(prefix="groundwork_doc_") as temp_dir:
            temp_path = Path(temp_dir) / "input.doc"
            temp_path.write_bytes(content)
            text = ""
            if antiword:
                result = subprocess.run(
                    [antiword, str(temp_path)],
                    capture_output=True,
                    timeout=30,
                    check=False,
                )
                if result.returncode == 0:
                    text = result.stdout.decode("utf-8", errors="replace")
            if not text.strip() and soffice:
                out_dir = Path(temp_dir) / "out"
                out_dir.mkdir()
                subprocess.run(
                    [
                        soffice,
                        "--headless",
                        "--convert-to",
                        "txt:Text",
                        "--outdir",
                        str(out_dir),
                        str(temp_path),
                    ],
                    capture_output=True,
                    timeout=60,
                    check=False,
                )
                txt_files = list(out_dir.glob("*.txt"))
                if txt_files:
                    text = txt_files[0].read_text(encoding="utf-8", errors="replace")
            if not text.strip():
                raise ValueError(friendly)
    except subprocess.TimeoutExpired as exc:
        raise ValueError(friendly) from exc
    return FileExtraction(
        text=text,
        meta={
            "file_type": "doc",
            "filename": filename,
            "pages_read": None,
            "pages_skipped": 0,
            "warnings": [],
            "unit": "document",
        },
    )


def _is_empty(value: object) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _is_numeric(value: object) -> bool:
    if isinstance(value, bool):
        return False
    if isinstance(value, (int, float, Decimal)):
        return True
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return False
        try:
            float(stripped.replace(",", ""))
            return True
        except ValueError:
            return False
    return False


def _normalize_rows(raw_rows: list[list[Any]]) -> tuple[list[Any], list[list[Any]]]:
    non_empty = [row for row in raw_rows if any(not _is_empty(cell) for cell in row)]
    if not non_empty:
        return [], []
    headers_raw = non_empty[0]
    data_rows = non_empty[1:]
    width = max(
        [len(headers_raw)] + [len(row) for row in data_rows] if data_rows else [len(headers_raw)]
    )
    headers: list[Any] = []
    for index in range(width):
        raw = headers_raw[index] if index < len(headers_raw) else None
        if _is_empty(raw):
            headers.append(f"Column {index + 1}")
        else:
            headers.append(str(raw).strip())
    normalized_data: list[list[Any]] = []
    for row in data_rows:
        if any(not _is_empty(cell) for cell in row):
            normalized_data.append([row[i] if i < len(row) else None for i in range(width)])
    return headers, normalized_data


def _text_columns(headers: list[Any], rows: list[list[Any]]) -> list[str]:
    columns: list[str] = []
    for index, header in enumerate(headers):
        values = [row[index] for row in rows if index < len(row) and not _is_empty(row[index])]
        if not values:
            continue
        if all(_is_numeric(value) for value in values):
            continue
        columns.append(str(header))
    return columns


def _rows_to_text(
    sheet_name: str,
    headers: list[Any],
    rows: list[list[Any]],
    selected_columns: list[str],
    include_sheet_title: bool,
) -> str:
    header_index = {str(header): index for index, header in enumerate(headers)}
    selected_indices = [
        (header, header_index[header]) for header in selected_columns if header in header_index
    ]
    blocks: list[str] = []
    if include_sheet_title:
        blocks.append(f"Sheet: {sheet_name}")
    for row in rows:
        parts: list[str] = []
        for header, index in selected_indices:
            value = row[index] if index < len(row) else None
            if _is_empty(value):
                continue
            if isinstance(value, float) and value.is_integer():
                rendered = str(int(value))
            else:
                rendered = str(value).strip()
            parts.append(f"{header}: {rendered}")
        if parts:
            blocks.append("\n".join(parts))
    return "\n\n".join(blocks)


def _extract_xlsx(
    content: bytes,
    filename: str,
    sheet_name: str | None,
    columns: str | None,
) -> FileExtraction:
    _validate_zip_container(content, filename, ".xlsx")
    from openpyxl import load_workbook  # type: ignore[import-untyped]

    try:
        workbook = load_workbook(
            io.BytesIO(content),
            read_only=True,
            data_only=True,
            keep_links=False,
        )
    except Exception as exc:
        raise ValueError(f"Could not read {filename} as an Excel workbook.") from exc

    sheet_names = list(workbook.sheetnames)
    if sheet_name and sheet_name not in sheet_names:
        raise ValueError(
            f"Sheet '{sheet_name}' not found. Available sheets: {', '.join(sheet_names)}."
        )
    warnings: list[str] = []
    sheets_to_read = sheet_names[:MAX_SPREADSHEET_SHEETS]
    skipped_sheets = len(sheet_names) - len(sheets_to_read)
    if skipped_sheets:
        warnings.append(
            f"Read first {len(sheets_to_read)} of {len(sheet_names)} sheets; "
            f"{skipped_sheets} sheet(s) skipped (sheet cap {MAX_SPREADSHEET_SHEETS})."
        )

    sheet_tables: dict[str, tuple[list[Any], list[list[Any]]]] = {}
    total_rows = 0
    total_cells = 0
    skipped_rows = 0
    skipped_cells = 0
    row_cap_hit = False
    cell_cap_hit = False

    for name in sheets_to_read:
        worksheet = workbook[name]
        raw_rows: list[list[Any]] = []
        for row in worksheet.iter_rows(values_only=True):
            if row_cap_hit or cell_cap_hit:
                skipped_rows += 1
                continue
            row_values = list(row)
            cell_count = len(row_values)
            if total_cells + cell_count > MAX_SPREADSHEET_CELLS:
                skipped_cells += max(0, MAX_SPREADSHEET_CELLS - total_cells)
                skipped_rows += 1
                cell_cap_hit = True
                warnings.append(
                    f"Cell cap of {MAX_SPREADSHEET_CELLS} reached; further cells/rows were skipped."
                )
                continue
            if total_rows >= MAX_SPREADSHEET_ROWS:
                skipped_rows += 1
                row_cap_hit = True
                warnings.append(
                    f"Row cap of {MAX_SPREADSHEET_ROWS} reached; further rows were skipped."
                )
                continue
            raw_rows.append(row_values)
            total_cells += cell_count
            total_rows += 1
        if raw_rows:
            headers, data_rows = _normalize_rows(raw_rows)
            if headers:
                sheet_tables[name] = (headers, data_rows)

    workbook.close()
    if not sheet_tables:
        raise ValueError(f"No readable rows found in {filename}.")

    columns_by_sheet = {
        name: _text_columns(headers, rows)
        for name, (headers, rows) in sheet_tables.items()
    }
    selected_sheets = [sheet_name] if sheet_name else list(sheet_tables.keys())
    requested_columns = (
        [item.strip() for item in columns.split(",") if item.strip()]
        if columns and columns.strip()
        else None
    )
    selected_columns_by_sheet: dict[str, list[str]] = {}
    for name in selected_sheets:
        available = columns_by_sheet.get(name, [])
        if not available:
            continue
        if requested_columns is None:
            selected_columns_by_sheet[name] = available
        else:
            chosen = [column for column in requested_columns if column in available]
            if not chosen:
                raise ValueError(
                    f"None of the selected columns exist in sheet '{name}'. "
                    f"Available text columns: {', '.join(available)}."
                )
            selected_columns_by_sheet[name] = chosen

    text_blocks: list[str] = []
    for name in selected_sheets:
        if name not in selected_columns_by_sheet:
            continue
        headers, data_rows = sheet_tables[name]
        block = _rows_to_text(
            name,
            headers,
            data_rows,
            selected_columns_by_sheet[name],
            include_sheet_title=len(selected_sheets) > 1,
        )
        if block.strip():
            text_blocks.append(block)
    text = "\n\n".join(text_blocks)
    if not text.strip():
        raise ValueError(
            f"No text content found in {filename} after skipping numeric-only columns."
        )
    return FileExtraction(
        text=text,
        meta={
            "file_type": "xlsx",
            "filename": filename,
            "pages_read": None,
            "pages_skipped": 0,
            "sheets_read": len(sheet_tables),
            "sheets_skipped": skipped_sheets,
            "rows_read": total_rows,
            "rows_skipped": skipped_rows,
            "cells_read": total_cells,
            "cells_skipped": skipped_cells,
            "available_sheets": sheet_names,
            "selected_sheets": selected_sheets,
            "columns_by_sheet": columns_by_sheet,
            "selected_columns_by_sheet": selected_columns_by_sheet,
            "warnings": warnings,
            "unit": "sheets",
        },
    )


def _extract_xls(
    content: bytes,
    filename: str,
    sheet_name: str | None,
    columns: str | None,
) -> FileExtraction:
    import xlrd  # type: ignore[import-untyped]

    try:
        workbook = xlrd.open_workbook(file_contents=content, on_demand=True)
    except Exception as exc:
        raise ValueError(
            f"Could not read {filename} as an Excel .xls workbook. "
            "If it is password-protected or corrupted, save a clean .xlsx instead."
        ) from exc
    sheet_names = list(workbook.sheet_names())
    if sheet_name and sheet_name not in sheet_names:
        raise ValueError(
            f"Sheet '{sheet_name}' not found. Available sheets: {', '.join(sheet_names)}."
        )
    warnings: list[str] = []
    sheets_to_read = sheet_names[:MAX_SPREADSHEET_SHEETS]
    skipped_sheets = len(sheet_names) - len(sheets_to_read)
    if skipped_sheets:
        warnings.append(
            f"Read first {len(sheets_to_read)} of {len(sheet_names)} sheets; "
            f"{skipped_sheets} sheet(s) skipped (sheet cap {MAX_SPREADSHEET_SHEETS})."
        )

    sheet_tables: dict[str, tuple[list[Any], list[list[Any]]]] = {}
    total_rows = 0
    total_cells = 0
    skipped_rows = 0
    skipped_cells = 0
    row_cap_hit = False
    cell_cap_hit = False

    for name in sheets_to_read:
        sheet = workbook.sheet_by_name(name)
        raw_rows: list[list[Any]] = []
        for row_index in range(sheet.nrows):
            if row_cap_hit or cell_cap_hit:
                skipped_rows += 1
                continue
            row_cells: list[Any] = []
            for col_index in range(sheet.ncols):
                cell = sheet.cell(row_index, col_index)
                if cell.ctype in (xlrd.XL_CELL_EMPTY, xlrd.XL_CELL_BLANK):
                    row_cells.append(None)
                else:
                    row_cells.append(cell.value)
            cell_count = len(row_cells)
            if total_cells + cell_count > MAX_SPREADSHEET_CELLS:
                skipped_cells += max(0, MAX_SPREADSHEET_CELLS - total_cells)
                skipped_rows += 1
                cell_cap_hit = True
                warnings.append(
                    f"Cell cap of {MAX_SPREADSHEET_CELLS} reached; further cells/rows were skipped."
                )
                continue
            if total_rows >= MAX_SPREADSHEET_ROWS:
                skipped_rows += 1
                row_cap_hit = True
                warnings.append(
                    f"Row cap of {MAX_SPREADSHEET_ROWS} reached; further rows were skipped."
                )
                continue
            raw_rows.append(row_cells)
            total_cells += cell_count
            total_rows += 1
        if raw_rows:
            headers, data_rows = _normalize_rows(raw_rows)
            if headers:
                sheet_tables[name] = (headers, data_rows)

    if not sheet_tables:
        raise ValueError(f"No readable rows found in {filename}.")

    columns_by_sheet = {
        name: _text_columns(headers, rows)
        for name, (headers, rows) in sheet_tables.items()
    }
    selected_sheets = [sheet_name] if sheet_name else list(sheet_tables.keys())
    requested_columns = (
        [item.strip() for item in columns.split(",") if item.strip()]
        if columns and columns.strip()
        else None
    )
    selected_columns_by_sheet: dict[str, list[str]] = {}
    for name in selected_sheets:
        available = columns_by_sheet.get(name, [])
        if not available:
            continue
        if requested_columns is None:
            selected_columns_by_sheet[name] = available
        else:
            chosen = [column for column in requested_columns if column in available]
            if not chosen:
                raise ValueError(
                    f"None of the selected columns exist in sheet '{name}'. "
                    f"Available text columns: {', '.join(available)}."
                )
            selected_columns_by_sheet[name] = chosen

    text_blocks: list[str] = []
    for name in selected_sheets:
        if name not in selected_columns_by_sheet:
            continue
        headers, data_rows = sheet_tables[name]
        block = _rows_to_text(
            name,
            headers,
            data_rows,
            selected_columns_by_sheet[name],
            include_sheet_title=len(selected_sheets) > 1,
        )
        if block.strip():
            text_blocks.append(block)
    text = "\n\n".join(text_blocks)
    if not text.strip():
        raise ValueError(
            f"No text content found in {filename} after skipping numeric-only columns."
        )
    return FileExtraction(
        text=text,
        meta={
            "file_type": "xls",
            "filename": filename,
            "pages_read": None,
            "pages_skipped": 0,
            "sheets_read": len(sheet_tables),
            "sheets_skipped": skipped_sheets,
            "rows_read": total_rows,
            "rows_skipped": skipped_rows,
            "cells_read": total_cells,
            "cells_skipped": skipped_cells,
            "available_sheets": sheet_names,
            "selected_sheets": selected_sheets,
            "columns_by_sheet": columns_by_sheet,
            "selected_columns_by_sheet": selected_columns_by_sheet,
            "warnings": warnings,
            "unit": "sheets",
        },
    )


def extract_file_content(
    content: bytes,
    filename: str,
    sheet_name: str | None = None,
    columns: str | None = None,
) -> FileExtraction:
    validate_file_size_bytes(content, filename)
    ext = _check_extension(filename)
    _check_magic(content, filename, ext)
    if ext == ".pdf":
        return _extract_pdf(content, filename)
    if ext == ".docx":
        _validate_zip_container(content, filename, ".docx")
        return _extract_docx(content, filename)
    if ext == ".doc":
        return _extract_legacy_doc(content, filename)
    if ext == ".xlsx":
        _validate_zip_container(content, filename, ".xlsx")
        return _extract_xlsx(content, filename, sheet_name, columns)
    return _extract_xls(content, filename, sheet_name, columns)
