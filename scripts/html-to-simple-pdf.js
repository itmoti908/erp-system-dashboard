const fs = require("fs");
const path = require("path");

const input = process.argv[2];
const output = process.argv[3];

if (!input || !output) {
  console.error("Usage: node scripts/html-to-simple-pdf.js <input.html> <output.pdf>");
  process.exit(1);
}

function decodeEntities(value) {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function htmlToText(html) {
  let text = html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<h1[^>]*>/gi, "\n\n# ")
    .replace(/<h2[^>]*>/gi, "\n\n## ")
    .replace(/<h3[^>]*>/gi, "\n\n### ")
    .replace(/<\/h[123]>/gi, "\n")
    .replace(/<tr[^>]*>/gi, "\n")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<th[^>]*>/gi, " | ")
    .replace(/<td[^>]*>/gi, " | ")
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<\/li>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<\/section>/gi, "\n")
    .replace(/<code[^>]*>/gi, "`")
    .replace(/<\/code>/gi, "`")
    .replace(/<strong[^>]*>/gi, "")
    .replace(/<\/strong>/gi, "")
    .replace(/<[^>]+>/g, " ");

  text = decodeEntities(text)
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return text;
}

function wrapLine(line, maxChars) {
  const raw = line.trimEnd();
  if (!raw) return [""];

  const prefix = raw.startsWith("- ") ? "- " : "";
  const indent = prefix ? "  " : "";
  const words = raw.split(/\s+/);
  const lines = [];
  let current = "";

  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > maxChars && current) {
      lines.push(current);
      current = `${indent}${word}`;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function paginate(text) {
  const lines = [];
  for (const paragraph of text.split("\n")) {
    if (paragraph.startsWith("# ")) {
      lines.push("", paragraph.slice(2).toUpperCase(), "");
    } else if (paragraph.startsWith("## ")) {
      lines.push("", paragraph.slice(3).toUpperCase(), "");
    } else if (paragraph.startsWith("### ")) {
      lines.push("", paragraph.slice(4), "");
    } else {
      lines.push(...wrapLine(paragraph, 92));
    }
  }

  const pages = [];
  const linesPerPage = 54;
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }
  return pages;
}

function escapePdfText(value) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function buildPdf(pages) {
  const objects = [];
  const add = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = add("<< /Type /Catalog /Pages 2 0 R >>");
  const pagesId = add("");
  const fontId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pageIds = [];

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    const contentLines = [
      "BT",
      "/F1 10 Tf",
      "50 790 Td",
      "13 TL",
      ...page.map((line) => `(${escapePdfText(line)}) Tj T*`),
      "ET",
    ];
    const stream = contentLines.join("\n");
    const contentId = add(`<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream`);
    const pageId = add(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return pdf;
}

const html = fs.readFileSync(path.resolve(input), "utf8");
const text = htmlToText(html);
const pages = paginate(text);
const pdf = buildPdf(pages);
fs.writeFileSync(path.resolve(output), pdf, "binary");
console.log(`Created ${output} with ${pages.length} pages.`);
