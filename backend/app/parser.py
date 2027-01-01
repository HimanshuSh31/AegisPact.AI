import os
import logging
import zipfile
from typing import Dict, Any, List, Tuple, Optional
from defusedxml import ElementTree as ET
import pdfplumber

from app.config import settings

logger = logging.getLogger("contract_auditor.parser")

class ContractParser:
    """
    High-fidelity PDF document layout parser.
    Extracts structured layout blocks (paragraphs, headers, tables) with page maps and bounding boxes.
    """

    @staticmethod
    def _convert_table_to_markdown(table_data: List[List[Optional[str]]]) -> str:
        """
        Converts raw table rows into a clean Markdown table structure for LLM ingestion.
        """
        if not table_data or not table_data[0]:
            return ""
        
        # Clean cell text (replace newlines and strip whitespace)
        clean_rows = []
        for row in table_data:
            clean_row = []
            for cell in row:
                if cell is None:
                    clean_row.append("")
                else:
                    clean_row.append(str(cell).replace("\n", " ").strip())
            clean_rows.append(clean_row)

        cols_count = len(clean_rows[0])
        headers = clean_rows[0]
        rows = clean_rows[1:]

        # Create markdown table header
        md = "| " + " | ".join(headers) + " |\n"
        md += "| " + " | ".join(["---"] * cols_count) + " |\n"

        # Create rows
        for row in rows:
            # Ensure row length matches header length
            row_cells = row + [""] * (cols_count - len(row))
            md += "| " + " | ".join(row_cells[:cols_count]) + " |\n"
        
        return md

    def parse_txt(self, file_path: str) -> Dict[str, Any]:
        """
        Parses a plain text file into structural page layout segments.
        """
        try:
            with open(file_path, "r", encoding="utf-8") as f:
                text = f.read()
        except UnicodeDecodeError:
            with open(file_path, "r", encoding="latin-1") as f:
                text = f.read()

        paragraphs = text.split("\n\n")
        layout_elements = []
        for idx, p in enumerate(paragraphs):
            if p.strip():
                layout_elements.append({
                    "element_index": idx,
                    "type": "paragraph",
                    "text": p.strip(),
                    "bbox": [0.0, 0.0, 0.0, 0.0]
                })

        return {
            "file_name": os.path.basename(file_path),
            "pages": [{
                "page_number": 1,
                "width": 612.0,
                "height": 792.0,
                "text": text,
                "tables": [],
                "layout_elements": layout_elements
            }]
        }

    def parse_docx(self, file_path: str) -> Dict[str, Any]:
        """
        Parses a DOCX file (OOXML word/document.xml) into structural paragraphs and markdown tables.
        """
        if not os.path.exists(file_path):
            raise FileNotFoundError(f"File not found: {file_path}")

        ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
        paragraphs: List[str] = []
        layout_elements: List[Dict[str, Any]] = []
        extracted_tables: List[Dict[str, Any]] = []

        with zipfile.ZipFile(file_path, "r") as zf:
            infos = zf.infolist()
            if len(infos) > settings.MAX_DOCX_ENTRIES:
                raise ValueError(
                    f"DOCX archive exceeds safe entry limit ({len(infos)} > {settings.MAX_DOCX_ENTRIES})."
                )
            try:
                doc_info = zf.getinfo("word/document.xml")
            except KeyError as exc:
                raise ValueError(f"Invalid DOCX archive (missing word/document.xml): {file_path}") from exc

            # Stream decompressed bytes incrementally instead of trusting ZipInfo.file_size headers
            chunks: List[bytes] = []
            decompressed_bytes = 0
            chunk_size = 64 * 1024
            with zf.open(doc_info, "r") as member_stream:
                while True:
                    block = member_stream.read(chunk_size)
                    if not block:
                        break
                    decompressed_bytes += len(block)
                    if decompressed_bytes > settings.MAX_DOCX_UNCOMPRESSED_BYTES:
                        raise ValueError(
                            f"DOCX uncompressed content exceeds safe extraction limit ({settings.MAX_DOCX_UNCOMPRESSED_BYTES} bytes)."
                        )
                    chunks.append(block)
            xml_bytes = b"".join(chunks)

        root = ET.fromstring(xml_bytes)
        body = root.find("w:body", ns)
        if body is None:
            body = root

        elem_idx = 0
        table_idx = 0
        for child in body:
            tag = child.tag.split("}")[-1]
            if tag == "p":
                texts = [t.text for t in child.findall(".//w:t", ns) if t.text]
                p_text = "".join(texts).strip()
                if p_text:
                    paragraphs.append(p_text)
                    p_style = child.find("./w:pPr/w:pStyle", ns)
                    style_val = p_style.attrib.get(f"{{{ns['w']}}}val", "") if p_style is not None else ""
                    block_type = "heading" if ("Heading" in style_val or (len(p_text) < 100 and p_text.isupper())) else "paragraph"
                    layout_elements.append({
                        "element_index": elem_idx,
                        "type": block_type,
                        "text": p_text,
                        "bbox": [0.0, 0.0, 0.0, 0.0],
                    })
                    elem_idx += 1
            elif tag == "tbl":
                raw_rows: List[List[str]] = []
                for tr in child.findall("./w:tr", ns):
                    row_cells: List[str] = []
                    for tc in tr.findall("./w:tc", ns):
                        cell_paras = []
                        for p in tc.findall("./w:p", ns):
                            cell_texts = [t.text for t in p.findall(".//w:t", ns) if t.text]
                            if cell_texts:
                                cell_paras.append("".join(cell_texts).strip())
                        row_cells.append(" ".join(cell_paras))
                    if row_cells:
                        raw_rows.append(row_cells)
                if raw_rows:
                    md_table = self._convert_table_to_markdown(raw_rows)
                    extracted_tables.append({
                        "table_index": table_idx,
                        "bbox": [0.0, 0.0, 0.0, 0.0],
                        "markdown": md_table,
                        "raw": raw_rows,
                    })
                    table_idx += 1

        full_text = "\n\n".join(paragraphs)
        return {
            "file_name": os.path.basename(file_path),
            "pages": [{
                "page_number": 1,
                "width": 612.0,
                "height": 792.0,
                "text": full_text,
                "tables": extracted_tables,
                "layout_elements": layout_elements,
            }],
        }

    def parse_document(self, file_path: str) -> Dict[str, Any]:
        """
        Dispatches parsing based on file extension.
        """
        ext = os.path.splitext(file_path)[1].lower()
        if ext == ".txt":
            return self.parse_txt(file_path)
        elif ext == ".docx":
            return self.parse_docx(file_path)
        else:
            return self.parse_pdf(file_path)

    def parse_pdf(self, file_path: str) -> Dict[str, Any]:
        """
        Parses a PDF contract into structural layout elements, text, and markdown tables.
        Returns a structured manifest dictionary.
        """
        if not os.path.exists(file_path):
            raise FileNotFoundError(f"File not found: {file_path}")

        logger.info(f"Starting parsing of document: {file_path}")
        document_manifest = {
            "file_name": os.path.basename(file_path),
            "pages": []
        }

        try:
            with pdfplumber.open(file_path) as pdf:
                if len(pdf.pages) > settings.MAX_PDF_PAGES:
                    raise ValueError(
                        f"PDF exceeds maximum supported page count ({len(pdf.pages)} > {settings.MAX_PDF_PAGES})."
                    )
                for idx, page in enumerate(pdf.pages):
                    page_num = idx + 1
                    width = float(page.width)
                    height = float(page.height)

                    logger.debug(f"Parsing page {page_num} (Dimensions: {width}x{height})")

                    # 1. Extract tables and their bounding boxes
                    extracted_tables = []
                    table_objs = page.find_tables()
                    for t_idx, table_obj in enumerate(table_objs):
                        # Extract table text representation
                        raw_table_data = table_obj.extract()
                        markdown_table = self._convert_table_to_markdown(raw_table_data)
                        
                        bbox = table_obj.bbox # (x0, y0, x1, y1)
                        extracted_tables.append({
                            "table_index": t_idx,
                            "bbox": [float(val) for val in bbox],
                            "markdown": markdown_table,
                            "raw": raw_table_data
                        })

                    # 2. Extract layout text blocks (avoid duplicate text in tables if possible)
                    # For simplicity, extract full text and also isolate non-table text blocks
                    full_text = page.extract_text() or ""
                    
                    # OCR Fallback for scanned documents (empty page text)
                    if not full_text.strip():
                        logger.info(f"Page {page_num} text is empty. Running OCR scanned document fallback...")
                        try:
                            import pytesseract
                            # Render pdfplumber page to image buffer
                            pil_image = page.to_image(resolution=150).original
                            ocr_text = pytesseract.image_to_string(pil_image, timeout=30)
                            if ocr_text and ocr_text.strip():
                                full_text = ocr_text
                                logger.info(f"OCR successfully extracted {len(ocr_text)} chars from page {page_num}")
                        except Exception as ocr_err:
                            logger.warning(f"OCR fallback failed for page {page_num}: {ocr_err}")

                    # Grouping text blocks with bounding boxes
                    text_blocks = []
                    words = page.extract_words()
                    
                    # If words is empty but we have OCR text, we can construct mock word objects for layout reconstruction
                    if not words and full_text.strip():
                        # Split sentences/lines to populate words list
                        dummy_words = []
                        y_pos = 50.0
                        for line_idx, line_str in enumerate(full_text.split("\n")):
                            if not line_str.strip():
                                continue
                            for word_idx, w_str in enumerate(line_str.split()):
                                dummy_words.append({
                                    "text": w_str,
                                    "x0": 50.0 + (word_idx * 40.0),
                                    "x1": 85.0 + (word_idx * 40.0),
                                    "top": y_pos,
                                    "bottom": y_pos + 12.0
                                })
                            y_pos += 20.0
                        words = dummy_words
                    
                    # Reconstruct lines based on vertical positioning (y-coordinate)
                    if words:
                        # Group words that share a similar top/bottom coordinate
                        lines = []
                        current_line = []
                        last_top = -1
                        threshold = 3.0 # word height tolerance

                        # Sort words top-to-bottom, left-to-right
                        words_sorted = sorted(words, key=lambda w: (w["top"], w["x0"]))

                        for word in words_sorted:
                            if last_top == -1:
                                current_line.append(word)
                                last_top = word["top"]
                            elif abs(word["top"] - last_top) <= threshold:
                                current_line.append(word)
                            else:
                                lines.append(current_line)
                                current_line = [word]
                                last_top = word["top"]
                        if current_line:
                            lines.append(current_line)

                        # Assemble line blocks
                        for l_idx, line in enumerate(lines):
                            line_text = " ".join([w["text"] for w in line])
                            x0 = min([w["x0"] for w in line])
                            top = min([w["top"] for w in line])
                            x1 = max([w["x1"] for w in line])
                            bottom = max([w["bottom"] for w in line])

                            # Determine block type (Heading vs Paragraph based on font size/length)
                            block_type = "paragraph"
                            if len(line_text) < 100 and line_text.isupper():
                                block_type = "heading"
                            
                            text_blocks.append({
                                "element_index": l_idx,
                                "type": block_type,
                                "text": line_text,
                                "bbox": [float(x0), float(top), float(x1), float(bottom)]
                            })

                    document_manifest["pages"].append({
                        "page_number": page_num,
                        "width": width,
                        "height": height,
                        "text": full_text,
                        "tables": extracted_tables,
                        "layout_elements": text_blocks
                    })

            logger.info(f"Completed parsing of document: {file_path}. Total pages: {len(pdf.pages)}")
            return document_manifest

        except Exception as e:
            logger.error(f"Failed parsing PDF file {file_path}: {str(e)}", exc_info=True)
            raise e

# Example usage interface
if __name__ == "__main__":
    parser = ContractParser()
    # Dummy mock run just to ensure it parses imports
    print("ContractParser initialized successfully.")
