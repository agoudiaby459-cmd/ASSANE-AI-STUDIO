export type WorkspaceView =
  | 'dashboard'
  | 'assistant'
  | 'history'
  | 'editor'
  | 'branding'
  | 'database'
  | 'terminal'
  | 'deploy'
  | 'infrastructure'
  | 'settings';

export type ProjectStatus = 'draft' | 'building' | 'ready' | 'deployed';
export type IconStyle = 'geometric' | 'monogram' | 'emblem' | 'minimal';
export type PreferredAiEngine = 'auto' | 'zai' | 'gemini';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: 'member';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserSettings {
  ownerId: string;
  preferredAiEngine: PreferredAiEngine;
  defaultPackagePrefix: string;
  autoTestOnGenerate: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Project {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  description: string;
  packageId: string;
  status: ProjectStatus;
  webUrl?: string;
  apiUrl?: string;
  apkVersion?: string;
  fileCount: number;
  tableCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProjectFile {
  id: string;
  ownerId: string;
  projectId: string;
  path: string;
  language: string;
  content: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProjectBranding {
  ownerId: string;
  projectId: string;
  appName: string;
  tagline: string;
  primaryColor: string;
  secondaryColor: string;
  backgroundColor: string;
  iconStyle: IconStyle;
  logoSvg: string;
  customLogoDataUrl: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TableColumn {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
}

export interface ProjectTable {
  id: string;
  ownerId: string;
  projectId: string;
  name: string;
  description: string;
  columns: TableColumn[];
  sampleRows: Array<Record<string, string | number | boolean>>;
  sqlMigration: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Conversation {
  id: string;
  ownerId: string;
  projectId: string;
  title: string;
  agentMode: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatMessage {
  id: string;
  ownerId: string;
  projectId: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  agent: string;
  content: string;
  artifactsCount: number;
  createdAt?: unknown;
}

export interface OperationLog {
  id: string;
  ownerId: string;
  projectId: string;
  kind: 'build' | 'test' | 'deploy' | 'apk' | 'terminal' | 'snapshot';
  status: 'running' | 'success' | 'error' | 'blocked';
  summary: string;
  logs: string;
  version: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InfraStatusReport {
  timestamp: string;
  backend: {
    active: boolean;
    nodeVersion: string;
    uptimeSeconds: number;
  };
  firebase: {
    configured: boolean;
    projectId: string;
  };
  ai: {
    zaiConfigured: boolean;
    geminiConfigured: boolean;
    activeEngine: string;
  };
  integrations: {
    supabase: { configured: boolean; missingVars: string[] };
    cloudflare: { configured: boolean; missingVars: string[] };
    googleCloud: { configured: boolean; missingVars: string[] };
    github: { configured: boolean; missingVars: string[] };
  };
  toolchain: {
    docker: boolean;
    java: boolean;
    gradle: boolean;
    playwright: boolean;
  };
}
