import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  Trash2,
} from 'lucide-react';

export interface TreeFileItem {
  id: string;
  path: string;
  language?: string;
}

interface TreeNode {
  name: string;
  fullPath: string;
  type: 'folder' | 'file';
  file?: TreeFileItem;
  children: TreeNode[];
}

interface FileTreeExplorerProps {
  files: TreeFileItem[];
  selectedPath?: string | null;
  fileStatuses?: Record<string, 'created' | 'updated'>;
  onSelectFile: (file: TreeFileItem) => void;
  onDeleteFile?: (file: TreeFileItem) => void;
}

function getFileIconColor(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.tsx') || lower.endsWith('.ts')) return 'text-sky-600';
  if (lower.endsWith('.jsx') || lower.endsWith('.js') || lower.endsWith('.mjs')) return 'text-amber-600';
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return 'text-indigo-600';
  if (lower.endsWith('.html')) return 'text-orange-600';
  if (lower.endsWith('.json')) return 'text-emerald-600';
  if (lower.endsWith('.sql')) return 'text-violet-600';
  if (lower.endsWith('.md')) return 'text-slate-500';
  return 'text-slate-600';
}

function buildTree(files: TreeFileItem[]): TreeNode[] {
  const root: TreeNode = { name: '', fullPath: '', type: 'folder', children: [] };

  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  for (const file of sorted) {
    const cleanPath = file.path.replace(/^\/+/, '');
    const parts = cleanPath.split('/').filter(Boolean);
    let current = root;

    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      const isLast = i === parts.length - 1;
      const fullPath = parts.slice(0, i + 1).join('/');

      let existing = current.children.find(
        (c) => c.name === part && c.type === (isLast ? 'file' : 'folder')
      );
      if (!existing) {
        existing = {
          name: part,
          fullPath,
          type: isLast ? 'file' : 'folder',
          file: isLast ? file : undefined,
          children: [],
        };
        current.children.push(existing);
      }
      current = existing;
    }
  }

  const sortNodes = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .map((n) => (n.type === 'folder' ? { ...n, children: sortNodes(n.children) } : n))
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

  return sortNodes(root.children);
}

export function FileTreeExplorer({
  files,
  selectedPath,
  fileStatuses,
  onSelectFile,
  onDeleteFile,
}: FileTreeExplorerProps) {
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const tree = useMemo(() => buildTree(files), [files]);

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => ({ ...prev, [dirPath]: !prev[dirPath] }));
  };

  const renderFileIcon = (fileName: string) => {
    const color = getFileIconColor(fileName);
    if (fileName.toLowerCase().endsWith('.json')) {
      return <FileJson className={`w-3.5 h-3.5 shrink-0 ${color}`} />;
    }
    if (fileName.toLowerCase().endsWith('.md') || fileName.toLowerCase().endsWith('.txt')) {
      return <FileText className={`w-3.5 h-3.5 shrink-0 ${color}`} />;
    }
    return <FileCode2 className={`w-3.5 h-3.5 shrink-0 ${color}`} />;
  };

  const renderNode = (node: TreeNode, depth: number) => {
    const indentStyle = { paddingLeft: `${depth * 12 + 8}px` };

    if (node.type === 'folder') {
      const collapsed = Boolean(collapsedDirs[node.fullPath]);
      return (
        <div key={`dir-${node.fullPath}`}>
          <button
            type="button"
            onClick={() => toggleDir(node.fullPath)}
            style={indentStyle}
            className="w-full pr-2.5 py-1.5 flex items-center gap-1.5 text-left text-xs text-slate-700 hover:text-slate-900 hover:bg-slate-100 transition-colors"
          >
            {collapsed ? (
              <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
            )}
            {collapsed ? (
              <Folder className="w-3.5 h-3.5 text-indigo-500/80 shrink-0" />
            ) : (
              <FolderOpen className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            )}
            <span className="font-mono text-[12px] truncate">{node.name}/</span>
          </button>
          {!collapsed && node.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    const file = node.file!;
    const isSelected = selectedPath === file.path;
    const status = fileStatuses?.[file.path];

    return (
      <div
        key={`file-${file.id}`}
        onClick={() => onSelectFile(file)}
        style={{ paddingLeft: `${depth * 12 + 22}px` }}
        className={`group pr-2 py-1.5 flex items-center justify-between gap-2 cursor-pointer text-xs transition-colors ${
          isSelected
            ? 'bg-indigo-50 text-indigo-900 font-medium border-r-2 border-indigo-600'
            : 'text-slate-700 hover:text-slate-900 hover:bg-slate-100'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {renderFileIcon(node.name)}
          <span className="font-mono text-[12px] truncate">{node.name}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {status === 'created' && (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-mono text-emerald-700">
              <span>new</span>
              <Check className="w-2.5 h-2.5" />
            </span>
          )}
          {status === 'updated' && (
            <span className="text-[10px] font-mono text-amber-700">mod</span>
          )}
          {onDeleteFile && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteFile(file);
              }}
              title={`Supprimer ${file.path}`}
              className="opacity-0 group-hover:opacity-100 p-0.5 text-slate-400 hover:text-rose-600 transition-opacity"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>
    );
  };

  if (files.length === 0) {
    return (
      <div className="px-4 py-8 text-center text-xs text-slate-500">
        Aucun fichier dans ce projet.
      </div>
    );
  }

  return <div className="py-1.5 select-none">{tree.map((node) => renderNode(node, 0))}</div>;
}
