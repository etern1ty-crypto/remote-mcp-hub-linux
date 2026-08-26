import fs from 'fs';
import path from 'path';
import { resolveSafePath } from '../config.js';

/**
 * Format bytes into human-readable string
 */
function formatBytes(bytes, decimals = 2) {
  if (!+bytes) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

/**
 * List files and directories with pagination and remaining count
 */
export async function listDirectory({ path: targetPath = '.', limit = 50, offset = 0, recursive = false, config = null }) {
  const safePath = resolveSafePath(targetPath, config);

  if (!fs.existsSync(safePath)) {
    throw new Error(`Directory not found: "${targetPath}" (${safePath})`);
  }

  const stat = fs.statSync(safePath);
  if (!stat.isDirectory()) {
    throw new Error(`Path is not a directory: "${targetPath}"`);
  }

  const entries = [];

  function scanDir(currentDir, relativePrefix = '', depth = 0) {
    if (depth > 5 && recursive) return; // Prevent excessive deep recursion
    try {
      const items = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const item of items) {
        const itemPath = path.join(currentDir, item.name);
        const relPath = relativePrefix ? path.join(relativePrefix, item.name) : item.name;
        
        let itemStat = null;
        try {
          itemStat = fs.statSync(itemPath);
        } catch {
          // Inaccessible / broken symlinks
        }

        const isDir = item.isDirectory();
        entries.push({
          name: item.name,
          relativePath: relPath,
          absolutePath: itemPath,
          isDirectory: isDir,
          size: isDir ? null : (itemStat ? itemStat.size : 0),
          sizeFormatted: isDir ? '-' : (itemStat ? formatBytes(itemStat.size) : '?'),
          modified: itemStat ? itemStat.mtime.toISOString() : 'Unknown'
        });

        if (recursive && isDir) {
          scanDir(itemPath, relPath, depth + 1);
        }
      }
    } catch (err) {
      entries.push({
        name: `[Error reading directory: ${err.message}]`,
        isDirectory: false
      });
    }
  }

  scanDir(safePath);

  // Sort: directories first, then alphabetical
  entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) {
      return a.isDirectory ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  const total = entries.length;
  const numLimit = Math.max(1, parseInt(limit, 10) || 50);
  const numOffset = Math.max(0, parseInt(offset, 10) || 0);

  const paginated = entries.slice(numOffset, numOffset + numLimit);
  const remaining = Math.max(0, total - (numOffset + paginated.length));

  // Build formatted text response for LLM
  let output = `Директория: ${safePath}\nВсего объектов: ${total} (показано с ${numOffset + 1} по ${numOffset + paginated.length})\n\n`;
  output += `Тип    | Размер       | Дата изменения        | Имя\n`;
  output += `-------+--------------+-----------------------+-------------------------\n`;

  for (const item of paginated) {
    const typeStr = item.isDirectory ? '[DIR] ' : '[FILE]';
    const sizeStr = (item.sizeFormatted || '-').padEnd(12);
    const dateStr = (item.modified ? item.modified.slice(0, 19).replace('T', ' ') : 'Unknown').padEnd(21);
    output += `${typeStr} | ${sizeStr} | ${dateStr} | ${item.relativePath || item.name}\n`;
  }

  if (remaining > 0) {
    output += `\n... (Осталось: ${remaining} файлов/папок. Используйте offset=${numOffset + paginated.length} для просмотра следующей порции)`;
  } else {
    output += `\n(Показаны все объекты папки)`;
  }

  return {
    directory: safePath,
    total,
    offset: numOffset,
    limit: numLimit,
    shown: paginated.length,
    remaining,
    items: paginated,
    formattedText: output
  };
}

/**
 * Read specific lines of a file with line numbers
 */
export async function readFileLines({ path: targetPath, start_line = 1, end_line = null, max_lines = 200, config = null }) {
  const safePath = resolveSafePath(targetPath, config);

  if (!fs.existsSync(safePath)) {
    throw new Error(`File not found: "${targetPath}" (${safePath})`);
  }

  const stat = fs.statSync(safePath);
  if (stat.isDirectory()) {
    throw new Error(`Target is a directory, not a file: "${targetPath}"`);
  }

  const maxBytes = ((config && config.maxFileSizeReadMb) || 10) * 1024 * 1024;
  if (stat.size > maxBytes) {
    throw new Error(`File is too large (${formatBytes(stat.size)} > ${formatBytes(maxBytes)}).`);
  }

  const rawContent = fs.readFileSync(safePath, 'utf-8');
  // Detect newline style
  const lines = rawContent.split(/\r?\n/);
  const totalLines = lines.length;

  let start = Math.max(1, parseInt(start_line, 10) || 1);
  let end = end_line ? Math.min(totalLines, parseInt(end_line, 10)) : Math.min(totalLines, start + parseInt(max_lines, 10) - 1);

  if (start > totalLines) {
    return {
      filePath: safePath,
      totalLines,
      startLine: start,
      endLine: end,
      content: '',
      formattedText: `[Файл ${safePath} содержит всего ${totalLines} строк. Запрошенная строка ${start} выходит за границы.]`
    };
  }

  const selectedLines = lines.slice(start - 1, end);
  const padLength = String(end).length;

  let formatted = `--- Содержимое файла: ${safePath} (Строки ${start}-${end} из ${totalLines}) ---\n`;
  selectedLines.forEach((line, index) => {
    const lineNum = String(start + index).padStart(padLength, ' ');
    formatted += `[${lineNum}] ${line}\n`;
  });

  const remainingBelow = Math.max(0, totalLines - end);
  if (remainingBelow > 0) {
    formatted += `\n... (Осталось еще ${remainingBelow} строк ниже. Используйте start_line=${end + 1} для продолжения)`;
  }

  return {
    filePath: safePath,
    totalLines,
    startLine: start,
    endLine: end,
    lineCount: selectedLines.length,
    remainingLines: remainingBelow,
    lines: selectedLines,
    formattedText: formatted
  };
}

/**
 * Insert text starting at a specific line number (1-indexed)
 */
export async function insertTextAtLine({ path: targetPath, start_line, content, config = null }) {
  const safePath = resolveSafePath(targetPath, config);

  if (!fs.existsSync(safePath)) {
    throw new Error(`File not found: "${targetPath}" (${safePath})`);
  }

  const rawContent = fs.readFileSync(safePath, 'utf-8');
  const isCrlf = rawContent.includes('\r\n');
  const eol = isCrlf ? '\r\n' : '\n';
  const lines = rawContent.split(/\r?\n/);
  
  let lineNum = Math.max(1, parseInt(start_line, 10) || 1);
  const insertLines = String(content).split(/\r?\n/);

  // If inserting beyond current line count, pad with empty lines
  while (lines.length < lineNum - 1) {
    lines.push('');
  }

  lines.splice(lineNum - 1, 0, ...insertLines);

  const newContent = lines.join(eol);
  fs.writeFileSync(safePath, newContent, 'utf-8');

  return {
    success: true,
    filePath: safePath,
    insertedAtLine: lineNum,
    linesInserted: insertLines.length,
    newTotalLines: lines.length,
    message: `Успешно вставлено ${insertLines.length} строк в файл "${safePath}" начиная со строки ${lineNum}. Всего строк теперь: ${lines.length}.`
  };
}

/**
 * Delete a range of lines starting from start_line to end_line (1-indexed)
 */
export async function deleteLines({ path: targetPath, start_line, end_line = null, count = null, config = null }) {
  const safePath = resolveSafePath(targetPath, config);

  if (!fs.existsSync(safePath)) {
    throw new Error(`File not found: "${targetPath}" (${safePath})`);
  }

  const rawContent = fs.readFileSync(safePath, 'utf-8');
  const isCrlf = rawContent.includes('\r\n');
  const eol = isCrlf ? '\r\n' : '\n';
  const lines = rawContent.split(/\r?\n/);
  const initialTotal = lines.length;

  const start = Math.max(1, parseInt(start_line, 10) || 1);
  let deleteCount = 1;

  if (end_line !== null && end_line !== undefined) {
    const end = Math.min(initialTotal, parseInt(end_line, 10));
    deleteCount = Math.max(1, end - start + 1);
  } else if (count !== null && count !== undefined) {
    deleteCount = Math.max(1, parseInt(count, 10));
  }

  if (start > initialTotal) {
    throw new Error(`Start line ${start} is beyond file length (${initialTotal} lines).`);
  }

  const deleted = lines.splice(start - 1, deleteCount);
  const newContent = lines.join(eol);
  fs.writeFileSync(safePath, newContent, 'utf-8');

  return {
    success: true,
    filePath: safePath,
    deletedStartLine: start,
    deletedCount: deleted.length,
    newTotalLines: lines.length,
    deletedPreview: deleted.slice(0, 5),
    message: `Успешно удалено ${deleted.length} строк (со строки ${start} по ${start + deleted.length - 1}) из файла "${safePath}". Всего строк осталось: ${lines.length}.`
  };
}

/**
 * Replace text or lines in a file
 */
export async function replaceText({ path: targetPath, target_content, replacement_content, start_line = null, end_line = null, allow_multiple = false, config = null }) {
  const safePath = resolveSafePath(targetPath, config);

  if (!fs.existsSync(safePath)) {
    throw new Error(`File not found: "${targetPath}" (${safePath})`);
  }

  const rawContent = fs.readFileSync(safePath, 'utf-8');
  const isCrlf = rawContent.includes('\r\n');
  const eol = isCrlf ? '\r\n' : '\n';

  // If line range is specified, replace within that range
  if (start_line !== null && start_line !== undefined) {
    const lines = rawContent.split(/\r?\n/);
    const start = Math.max(1, parseInt(start_line, 10));
    const end = end_line !== null && end_line !== undefined ? Math.min(lines.length, parseInt(end_line, 10)) : start;

    const slice = lines.slice(start - 1, end).join(eol);
    
    if (target_content) {
      if (!slice.includes(target_content)) {
        throw new Error(`Target content was not found between lines ${start} and ${end}.`);
      }
      const newSlice = allow_multiple ? slice.replaceAll(target_content, replacement_content) : slice.replace(target_content, replacement_content);
      const newSliceLines = newSlice.split(/\r?\n/);
      lines.splice(start - 1, end - start + 1, ...newSliceLines);
    } else {
      // Direct line replacement
      const replacementLines = String(replacement_content).split(/\r?\n/);
      lines.splice(start - 1, end - start + 1, ...replacementLines);
    }

    fs.writeFileSync(safePath, lines.join(eol), 'utf-8');
    return {
      success: true,
      filePath: safePath,
      message: `Успешно заменен текст в строках ${start}-${end} файла "${safePath}".`
    };
  }

  // Full file search & replace
  if (!rawContent.includes(target_content)) {
    throw new Error(`Target content was not found in file "${safePath}".`);
  }

  const occurrences = rawContent.split(target_content).length - 1;
  if (occurrences > 1 && !allow_multiple) {
    throw new Error(`Target content occurs ${occurrences} times. Set allow_multiple=true or specify line numbers to replace.`);
  }

  const newContent = allow_multiple 
    ? rawContent.replaceAll(target_content, replacement_content)
    : rawContent.replace(target_content, replacement_content);

  fs.writeFileSync(safePath, newContent, 'utf-8');

  return {
    success: true,
    filePath: safePath,
    replacementsCount: allow_multiple ? occurrences : 1,
    message: `Успешно заменено ${allow_multiple ? occurrences : 1} совпадений в файле "${safePath}".`
  };
}

/**
 * Write full content or append to file
 */
export async function writeFile({ path: targetPath, content, mode = 'overwrite', config = null }) {
  const safePath = resolveSafePath(targetPath, config);
  const dir = path.dirname(safePath);

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  if (mode === 'append') {
    fs.appendFileSync(safePath, content, 'utf-8');
    return {
      success: true,
      filePath: safePath,
      mode: 'append',
      bytesWritten: Buffer.byteLength(content, 'utf-8'),
      message: `Успешно добавлено в файл "${safePath}".`
    };
  }

  fs.writeFileSync(safePath, content, 'utf-8');
  return {
    success: true,
    filePath: safePath,
    mode: 'overwrite',
    bytesWritten: Buffer.byteLength(content, 'utf-8'),
    message: `Успешно сохранен файл "${safePath}".`
  };
}

/**
 * Create a new file
 */
export async function createFile({ path: targetPath, content = '', overwrite = false, config = null }) {
  const safePath = resolveSafePath(targetPath, config);

  if (fs.existsSync(safePath) && !overwrite) {
    throw new Error(`File already exists: "${safePath}". Pass overwrite=true to replace.`);
  }

  const dir = path.dirname(safePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(safePath, content || '', 'utf-8');

  return {
    success: true,
    filePath: safePath,
    message: `Файл успешно создан: "${safePath}".`
  };
}

/**
 * Create directory recursively
 */
export async function createDirectory({ path: targetPath, config = null }) {
  const safePath = resolveSafePath(targetPath, config);

  if (fs.existsSync(safePath)) {
    return {
      success: true,
      filePath: safePath,
      message: `Директория уже существует: "${safePath}".`
    };
  }

  fs.mkdirSync(safePath, { recursive: true });

  return {
    success: true,
    filePath: safePath,
    message: `Директория успешно создана: "${safePath}".`
  };
}

/**
 * Delete a file or directory
 */
export async function deletePath({ path: targetPath, recursive = false, config = null }) {
  const safePath = resolveSafePath(targetPath, config);

  if (!fs.existsSync(safePath)) {
    throw new Error(`Path does not exist: "${safePath}"`);
  }

  const stat = fs.statSync(safePath);
  if (stat.isDirectory()) {
    fs.rmSync(safePath, { recursive, force: true });
    return {
      success: true,
      filePath: safePath,
      type: 'directory',
      message: `Папка успешно удалена: "${safePath}".`
    };
  } else {
    fs.unlinkSync(safePath);
    return {
      success: true,
      filePath: safePath,
      type: 'file',
      message: `Файл успешно удален: "${safePath}".`
    };
  }
}
