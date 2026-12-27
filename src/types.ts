export type WorkspaceView =
  | 'dashboard'
  | 'assistant'
  | 'projects'
  | 'hosting'
  | 'apis'
  | 'multimedia'
  | 'education'
  | 'history'
  | 'editor'
  | 'branding'
  | 'database'
  | 'terminal'
  | 'deploy'
  | 'infrastructure'
  | 'settings';

export type ProjectStatus = 'draft' | 'building' | 'ready' | 'deployed' | 'suspended';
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

export interface ProjectSnapshot {
  id: string;
  ownerId: string;
  projectId: string;
  version: string;
  label: string;
  note: string;
  kind: 'manual' | 'auto-pre-change' | 'deploy' | 'release';
  fileCount: number;
  totalBytes: number;
  createdAt?: unknown;
}

export interface SnapshotFile {
  id: string;
  ownerId: string;
  projectId: string;
  snapshotId: string;
  path: string;
  language: string;
  content: string;
  createdAt?: unknown;
}

export interface HostedSite {
  id: string;
  ownerId: string;
  projectId: string;
  projectName: string;
  slug: string;
  url: string;
  version: string;
  status: 'active' | 'suspended' | 'error' | 'deploying';
  fileCount: number;
  totalBytes: number;
  lastLatencyMs: number;
  lastHttpStatus: number;
  lastCheckedAt?: unknown;
  lastDeployedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface HostingLog {
  id: string;
  ownerId: string;
  siteId: string;
  projectId: string;
  level: 'info' | 'success' | 'warn' | 'error';
  event: 'deploy' | 'redeploy' | 'suspend' | 'reactivate' | 'healthcheck' | 'backup' | 'rollback';
  message: string;
  createdAt?: unknown;
}

export interface ApiConnection {
  id: string;
  ownerId: string;
  name: string;
  category: 'ai' | 'database' | 'hosting' | 'payment' | 'messaging' | 'analytics' | 'custom';
  baseUrl: string;
  envVarName: string;
  authHeaderType: 'bearer' | 'api-key' | 'none';
  description: string;
  enabled: boolean;
  lastStatus: 'unknown' | 'online' | 'error';
  lastHttpCode: number;
  lastLatencyMs: number;
  lastCheckedAt?: unknown;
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

export interface CollaborativeMissionTaskDoc {
  id: string;
  role: string;
  label: string;
  description: string;
  readOnly: boolean;
  dependsOn: string[];
  status: 'pending' | 'running' | 'completed' | 'failed' | 'blocked' | 'cancelled';
  summary?: string;
  error?: string;
  blockedBy?: string[];
  durationMs?: number;
}

export interface CollaborativeMissionDoc {
  missionId: string;
  ownerId: string;
  projectId: string;
  userRequest: string;
  status: 'running' | 'completed' | 'partial' | 'failed' | 'cancelled';
  summary: string;
  detectedStack: string[];
  installedRuntimes: string[];
  missingRuntimes: string[];
  playwrightAvailable: boolean;
  tasks: CollaborativeMissionTaskDoc[];
  failedTasks: string[];
  blockedTasks: string[];
  executedChecks: string[];
  untestedOrBlocked: string[];
  repairAttempts: number;
  totalDurationMs: number;
  resumedFrom?: string;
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
    chromium?: boolean;
  };
  browser?: {
    available: boolean;
    packageInstalled: boolean;
    executablePath: string | null;
    browsersPath: string | null;
    error?: string;
  };
  providers?: Array<{
    id: string;
    label: string;
    requiredEnvVars: string[];
    configured: boolean;
    adapterStatus: 'integrated' | 'extensible_slot';
    defaultModel: string;
    taskStrengths: string[];
    fallbackEligible: boolean;
    verifiedLive: boolean | null;
    lastVerifiedAt: string | null;
    lastError: string | null;
  }>;
  containerLimitations?: string[];
  runtimes?: {
    checkedAt: string;
    tools: Record<string, { name: string; available: boolean; version: string; path: string }>;
    availableList: string[];
    missingList: string[];
  };
}

export type IntegrationSecretKey =
  | 'GITHUB_TOKEN'
  | 'CLOUDFLARE_API_TOKEN'
  | 'CLOUDFLARE_ACCOUNT_ID';

export interface IntegrationFieldStatus {
  key: IntegrationSecretKey;
  configured: boolean;
  source: 'env' | 'saved' | 'none';
  maskedHint: string;
}

export interface IntegrationsStatusPayload {
  github: {
    configured: boolean;
    fields: Record<'GITHUB_TOKEN', IntegrationFieldStatus>;
  };
  cloudflare: {
    configured: boolean;
    fields: Record<'CLOUDFLARE_API_TOKEN' | 'CLOUDFLARE_ACCOUNT_ID', IntegrationFieldStatus>;
  };
  note: string;
}

export interface WorkspaceResourceUsage {
  workspaceFiles: number;
  workspaceBytes: number;
  publishedApps: number;
  publishedBytes: number;
  heapUsedMb: number;
  heapTotalMb: number;
  uptimeSeconds: number;
}
