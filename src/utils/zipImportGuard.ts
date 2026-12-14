import JSZip from 'jszip';

export interface SafeZipFileEntry {
  path: string;
  size: number;
  isBinary: boolean;
  contentPreview?: string;
}

export interface SafeZipInspectionResult {
  archiveName: string;
  totalFiles: number;
  acceptedFiles: SafeZipFileEntry[];
  rejectedPaths: Array<{ path: string; reason: string }>;
  detectedStack: string[];
  manifestFiles: string[];
}

const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_FILES_COUNT = 500;
const MAX_SINGLE_FILE_BYTES = 512 * 1024; // 512 KB per inspected file
const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.txt',
  '.html', '.css', '.scss', '.yml', '.yaml', '.toml', '.env', '.example',
  '.rules', '.sql', '.py', '.go', '.rs', '.java', '.xml', '.svg',
]);
const BLOCKED_EXECUTABLE_EXTENSIONS = new Set([
  '.exe', '.dll', '.so', '.dylib', '.bin', '.bat', '.cmd', '.ps1', '.vbs', '.msi', '.app',
]);

function getExtension(filePath: string): string {
  const base = filePath.split('/').pop() || '';
  const idx = base.lastIndexOf('.');
  if (idx <= 0) return '';
  return base.slice(idx).toLowerCase();
}

export function validateArchiveEntryPath(rawPath: string): { valid: true; normalized: string } | { valid: false; reason: string } {
  if (!rawPath || typeof rawPath !== 'string') {
    return { valid: false, reason: 'Chemin vide' };
  }
  if (rawPath.includes('\0')) {
    return { valid: false, reason: 'Caractère nul interdit' };
  }
  const normalized = rawPath.replace(/\\/g, '/').trim();
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    return { valid: false, reason: 'Chemin absolu interdit' };
  }
  const segments = normalized.split('/').filter(Boolean);
  if (segments.some((s) => s === '..' || s === '.')) {
    return { valid: false, reason: 'Traversée de répertoire (..) interdite' };
  }
  if (normalized.length > 240) {
    return { valid: false, reason: 'Chemin trop long (>240 caractères)' };
  }
  const ext = getExtension(normalized);
  if (BLOCKED_EXECUTABLE_EXTENSIONS.has(ext)) {
    return { valid: false, reason: `Extension binaire/exécutable bloquée (${ext})` };
  }
  return { valid: true, normalized };
}

export async function inspectZipArchiveSafely(file: File): Promise<SafeZipInspectionResult> {
  if (file.size > MAX_ARCHIVE_BYTES) {
    throw new Error(`Archive trop volumineuse (${Math.round(file.size / 1024 / 1024)} Mo, max 25 Mo).`);
  }

  const buffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buffer);
  const entryNames = Object.keys(zip.files);

  if (entryNames.length > MAX_FILES_COUNT) {
    throw new Error(`L’archive contient ${entryNames.length} entrées (limite sécurisée : ${MAX_FILES_COUNT}).`);
  }

  const acceptedFiles: SafeZipFileEntry[] = [];
  const rejectedPaths: Array<{ path: string; reason: string }> = [];
  const detectedStack = new Set<string>();
  const manifestFiles: string[] = [];

  for (const rawName of entryNames) {
    const entry = zip.files[rawName];
    if (entry.dir) continue;

    const pathCheck = validateArchiveEntryPath(rawName);
    if (!pathCheck.valid) {
      rejectedPaths.push({ path: rawName, reason: pathCheck.reason });
      continue;
    }

    const safePath = pathCheck.normalized;
    if (safePath.startsWith('node_modules/') || safePath.startsWith('.git/') || safePath.startsWith('dist/')) {
      continue;
    }

    const ext = getExtension(safePath);
    if (BLOCKED_EXECUTABLE_EXTENSIONS.has(ext)) {
      rejectedPaths.push({ path: safePath, reason: `Extension binaire/exécutable bloquée (${ext})` });
      continue;
    }

    manifestFiles.push(safePath);

    const isText =
      TEXT_EXTENSIONS.has(ext) ||
      safePath.endsWith('Dockerfile') ||
      safePath.endsWith('.env.example') ||
      safePath.endsWith('.gitignore');

    let contentPreview: string | undefined;
    let fileSize = 0;

    if (isText) {
      const content = await entry.async('string');
      fileSize = content.length;
      if (fileSize <= MAX_SINGLE_FILE_BYTES) {
        contentPreview = content.slice(0, 18000);
      } else {
        contentPreview = content.slice(0, 6000);
      }

      if (safePath === 'package.json' || safePath.endsWith('/package.json')) {
        try {
          const pkg = JSON.parse(content) as {
            dependencies?: Record<string, string>;
            devDependencies?: Record<string, string>;
          };
          const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
          if (deps.react) detectedStack.add('React');
          if (deps.next) detectedStack.add('Next.js');
          if (deps.vite) detectedStack.add('Vite');
          if (deps.express) detectedStack.add('Express');
          if (deps.firebase) detectedStack.add('Firebase');
          if (deps.tailwindcss || deps['@tailwindcss/vite']) detectedStack.add('Tailwind CSS');
        } catch {
          // package.json invalide
        }
      }
    } else {
      const bytes = await entry.async('uint8array');
      fileSize = bytes.byteLength;
    }

    acceptedFiles.push({
      path: safePath,
      size: fileSize,
      isBinary: !isText,
      contentPreview,
    });
  }

  return {
    archiveName: file.name,
    totalFiles: entryNames.length,
    acceptedFiles: acceptedFiles.slice(0, 120),
    rejectedPaths,
    detectedStack: Array.from(detectedStack),
    manifestFiles: manifestFiles.slice(0, 120),
  };
}
