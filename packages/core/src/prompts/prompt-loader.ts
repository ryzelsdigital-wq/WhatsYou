import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const templateCache = new Map<string, string>();

function resolveTemplatePath(fileName: string): string {
  const candidates = [
    path.resolve(__dirname, 'templates', fileName),
    path.resolve(__dirname, '../../src/prompts/templates', fileName),
    path.resolve(process.cwd(), 'packages/core/src/prompts/templates', fileName),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Prompt template "${fileName}" not found.`);
}

export function loadPromptTemplate(name: string, version = 'v1'): string {
  const fileName = `${name}.${version}.md`;
  const cached = templateCache.get(fileName);
  if (cached) return cached;

  const fullPath = resolveTemplatePath(fileName);
  const content = readFileSync(fullPath, 'utf8');
  templateCache.set(fileName, content);
  return content;
}

export function renderPromptTemplate(
  name: string,
  variables: Record<string, string>,
  version = 'v1',
): string {
  let template = loadPromptTemplate(name, version);
  for (const [key, value] of Object.entries(variables)) {
    template = template.replaceAll(`{{${key}}}`, value);
  }
  return template;
}

