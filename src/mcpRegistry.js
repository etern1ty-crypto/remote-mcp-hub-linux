import * as fileTools from './tools/fileTools.js';
import * as cmdTools from './tools/cmdTools.js';

/**
 * Compact, lightweight tool schemas optimized for Notion and LLM context limits (< 4KB total)
 */
export const CORE_MCP_TOOLS = [
  {
    name: 'list_directory',
    description: 'Показать файлы и папки в директории с пагинацией (limit/offset). Если файлов больше лимита, в конце пишется "Осталось: X файлов/папок".',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Путь к директории (например "." или "C:\\Users\\...").'
        },
        limit: {
          type: 'integer',
          description: 'Макс. количество файлов (по умолчанию 50).'
        },
        offset: {
          type: 'integer',
          description: 'Смещение для пагинации (по умолчанию 0).'
        }
      }
    }
  },
  {
    name: 'read_file_lines',
    description: 'Прочитать содержимое файла в виде пронумерованных строк в диапазоне [start_line, end_line].',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Путь к файлу.'
        },
        start_line: {
          type: 'integer',
          description: 'Начальная строка (1-indexed, по умолчанию 1).'
        },
        end_line: {
          type: 'integer',
          description: 'Конечная строка (1-indexed, опционально).'
        }
      },
      required: ['path']
    }
  },
  {
    name: 'insert_text_at_line',
    description: 'Вставить текст в файл начиная с указанной строки (1-indexed) со сдвигом остальных строк.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Путь к файлу.'
        },
        start_line: {
          type: 'integer',
          description: 'Номер строки для вставки (1-indexed).'
        },
        content: {
          type: 'string',
          description: 'Текст для вставки.'
        }
      },
      required: ['path', 'start_line', 'content']
    }
  },
  {
    name: 'delete_lines',
    description: 'Удалить диапазон строк из файла от start_line до end_line (1-indexed).',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Путь к файлу.'
        },
        start_line: {
          type: 'integer',
          description: 'Начальная строка для удаления (1-indexed).'
        },
        end_line: {
          type: 'integer',
          description: 'Конечная строка для удаления (1-indexed).'
        }
      },
      required: ['path', 'start_line']
    }
  },
  {
    name: 'replace_text',
    description: 'Заменить фрагмент текста или строки в файле.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Путь к файлу.'
        },
        target_content: {
          type: 'string',
          description: 'Текст для замены.'
        },
        replacement_content: {
          type: 'string',
          description: 'Новый текст.'
        },
        allow_multiple: {
          type: 'boolean',
          description: 'Заменять все вхождения (по умолчанию false).'
        }
      },
      required: ['path', 'target_content', 'replacement_content']
    }
  },
  {
    name: 'create_file',
    description: 'Создать файл с содержимым (автоматически создает папки).',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Путь к создаваемому файлу.'
        },
        content: {
          type: 'string',
          description: 'Содержимое файла.'
        },
        overwrite: {
          type: 'boolean',
          description: 'Перезаписать при наличии (по умолчанию false).'
        }
      },
      required: ['path']
    }
  },
  {
    name: 'delete_path',
    description: 'Удалить файл или папку.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Путь к удаляемому объекту.'
        },
        recursive: {
          type: 'boolean',
          description: 'Удалять папку рекурсивно.'
        }
      },
      required: ['path']
    }
  },
  {
    name: 'execute_command',
    description: 'Выполнить команду в Windows CMD или PowerShell (возвращает stdout, stderr и код выхода).',
    inputSchema: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: 'Команда для выполнения (например "dir", "python script.py", "git status").'
        },
        cwd: {
          type: 'string',
          description: 'Рабочая директория (опционально).'
        }
      },
      required: ['command']
    }
  }
];

export async function getAllMcpTools() {
  return CORE_MCP_TOOLS;
}

export async function executeMcpTool(name, args = {}, config = null) {
  const toolArgs = { ...args, config };

  switch (name) {
    case 'execute_command': {
      const res = await cmdTools.executeCommand(toolArgs);
      return { content: [{ type: 'text', text: res.formattedText }], structuredData: res };
    }
    case 'list_directory': {
      const res = await fileTools.listDirectory(toolArgs);
      return { content: [{ type: 'text', text: res.formattedText }], structuredData: res };
    }
    case 'read_file_lines': {
      const res = await fileTools.readFileLines(toolArgs);
      return { content: [{ type: 'text', text: res.formattedText }], structuredData: res };
    }
    case 'insert_text_at_line': {
      const res = await fileTools.insertTextAtLine(toolArgs);
      return { content: [{ type: 'text', text: res.message }], structuredData: res };
    }
    case 'delete_lines': {
      const res = await fileTools.deleteLines(toolArgs);
      return { content: [{ type: 'text', text: res.message }], structuredData: res };
    }
    case 'replace_text': {
      const res = await fileTools.replaceText(toolArgs);
      return { content: [{ type: 'text', text: res.message }], structuredData: res };
    }
    case 'create_file': {
      const res = await fileTools.createFile(toolArgs);
      return { content: [{ type: 'text', text: res.message }], structuredData: res };
    }
    case 'delete_path': {
      const res = await fileTools.deletePath(toolArgs);
      return { content: [{ type: 'text', text: res.message }], structuredData: res };
    }
    default:
      throw new Error(`Unknown tool: "${name}"`);
  }
}
