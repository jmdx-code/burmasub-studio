export interface ClipboardInput {
  html?: string;
  plain?: string;
}

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const cp = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : full;
    }
    if (entity.startsWith('#')) {
      const cp = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : full;
    }
    const named = NAMED_HTML_ENTITIES[entity.toLowerCase()];
    return named ?? full;
  });
}

function cleanHtmlCellFragment(cellInnerHtml: string): string {
  let s = cellInnerHtml
    .replace(/\r\n?/g, '\n')
    // Preserve explicit line breaks from <br>, <p>, <div>, <li>
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6])>/gi, '\n')
    .replace(/<(?:p|div|li|h[1-6])(?:\s[^>]*)?>/gi, '');

  // Strip remaining tags (<span>, <b>, <font>, etc.)
  s = s.replace(/<[^>]+>/g, '');
  s = decodeHtmlEntities(s);

  // Trim only leading/trailing newlines introduced by outer <p>/<div> wrappers,
  // while preserving intentional multiline breaks inside the cell.
  s = s.replace(/^\n+|\n+$/g, '');
  return s
    .split('\n')
    .map((line) => line.replace(/^\s+|\s+$/g, ''))
    .join('\n')
    .trim();
}

/**
 * Parse Google Sheets / Excel HTML clipboard payload containing <table><tr><td>...
 * Preserves multiline <br>/<p>/<div>/\n inside a single cell.
 */
function parseHtmlTable(html: string): string[][] {
  const cleanedHtml = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '');

  if (!/<table[\s>]/i.test(cleanedHtml)) {
    return [];
  }

  const rows: string[][] = [];
  const trRe = /<tr(?:\s[^>]*)?>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;

  while ((trMatch = trRe.exec(cleanedHtml)) !== null) {
    const rowBody = trMatch[1] ?? '';
    const cells: string[] = [];
    const tdRe = /<t[dh](?:\s[^>]*)?>([\s\S]*?)<\/t[dh]>/gi;
    let tdMatch: RegExpExecArray | null;

    while ((tdMatch = tdRe.exec(rowBody)) !== null) {
      const cellHtml = tdMatch[1] ?? '';
      cells.push(cleanHtmlCellFragment(cellHtml));
    }

    if (cells.length > 0) {
      rows.push(cells);
    }
  }

  return rows;
}

/**
 * RFC-4180 character state machine parser for TSV/CSV plain clipboard text.
 * Handles multiline quoted cells and "" escaped double quotes accurately.
 */
export function parseDelimitedRfc4180(
  plainText: string,
  delimiter = '\t',
): string[][] {
  const input = String(plainText ?? '').replace(/^\uFEFF/, '');
  if (!input) return [];

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let fieldStarted = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === undefined) break;

    if (inQuotes) {
      if (ch === '"') {
        const next = input[i + 1];
        if (next === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else if (ch === '\r') {
        if (input[i + 1] === '\n') {
          i++;
        }
        currentField += '\n';
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
      continue;
    }

    if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = '';
      fieldStarted = false;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') {
        i++;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      fieldStarted = false;
      continue;
    }

    currentField += ch;
    fieldStarted = true;
  }

  // Push trailing field/row unless we ended right after a trailing newline
  if (fieldStarted || currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

/**
 * Unwrap a strict single RFC-4180 outer quote envelope only if the opening quote at
 * index 0 stays open all the way to the final character.
 */
function unwrapSingleRfc4180Envelope(text: string): string | null {
  if (text.length < 2 || !text.startsWith('"') || !text.endsWith('"')) {
    return null;
  }
  let inner = '';
  for (let i = 1; i < text.length; i++) {
    const ch = text[i];
    if (ch === undefined) break;
    if (ch === '"') {
      if (i === text.length - 1) {
        return inner;
      }
      if (text[i + 1] === '"') {
        inner += '"';
        i++;
        continue;
      }
      return null;
    }
    inner += ch;
  }
  return null;
}

/**
 * Unwrap repeated spreadsheet cell quote envelopes (e.g. Google Sheets double/triple-copy
 * artifacts like `"...\n..."` or `"""..."""`) while preserving intentional short quotes,
 * then collapse remaining consecutive repeated `""`/`"""` down to a single `"`.
 */
export function normalizeSpreadsheetCellQuotes(rawText: string): string {
  let current = String(rawText ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');

  for (let pass = 0; pass < 4; pass++) {
    const trimmed = current.trim();
    const decoded = unwrapSingleRfc4180Envelope(trimmed);
    if (decoded === null) break;

    const sentencePunctMatches = decoded.match(/[။.!?]/g);
    const hasMultiSentence = (sentencePunctMatches?.length ?? 0) >= 2;
    const isOuterRepeated =
      /^"{2,}/.test(trimmed) && /"{2,}$/.test(trimmed);
    const shouldUnwrap =
      decoded.includes('\n') ||
      decoded.includes('""') ||
      hasMultiSentence ||
      isOuterRepeated;

    if (!shouldUnwrap) break;
    current = decoded.trim();
  }

  return current.replace(/"{2,}/g, '"');
}

/**
 * Parse Google Sheets clipboard data into a 2D matrix of cell strings.
 * Prefers HTML <table><tr><td> cells (preserving multiline <br>/<p>/<div>/\n inside a single cell)
 * and falls back to the RFC-4180 character state machine on plain TSV text.
 */
export function parseGoogleSheetsClipboard(input: ClipboardInput): string[][] {
  const html = input.html?.trim() ?? '';
  if (html) {
    const htmlRows = parseHtmlTable(html);
    if (htmlRows.length > 0) {
      return htmlRows.map((row) =>
        row.map((cell) => normalizeSpreadsheetCellQuotes(cell)),
      );
    }
  }

  const plain = input.plain ?? '';
  if (!plain.trim()) {
    return [];
  }

  return parseDelimitedRfc4180(plain, '\t').map((row) =>
    row.map((cell) => normalizeSpreadsheetCellQuotes(cell)),
  );
}

/**
 * Convenience helper to extract non-empty script cell strings from parsed clipboard table.
 */
export function extractClipboardLines(
  input: ClipboardInput,
  columnIndex = 0,
): string[] {
  const rows = parseGoogleSheetsClipboard(input);
  const out: string[] = [];
  for (const row of rows) {
    const cell = row[columnIndex];
    if (cell === undefined) continue;
    const trimmed = cell.trim();
    if (trimmed) {
      out.push(trimmed);
    }
  }
  return out;
}
