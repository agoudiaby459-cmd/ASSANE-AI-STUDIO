import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Bot,
  Check,
  Cloud,
  Code2,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  FolderKanban,
  GitBranch,
  Globe,
  History,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Menu,
  Monitor,
  Palette,
  Pencil,
  Rocket,
  Settings,
  Smartphone,
  Terminal,
  X,
} from 'lucide-react';
import { auth, getAuthHeaders, testConnection } from './lib/firebase.ts';
import {
  appendConversationMessage,
  appendHostingLog,
  createApiConnection,
  createConversation,
  createProjectSnapshot,
  createStarterProject,
  deleteAllProjectFiles,
  deleteApiConnection,
  deleteConversation,
  deleteHostedSite,
  deleteProjectDoc,
  deleteProjectFile,
  deleteProjectSnapshot,
  deleteProjectTable,
  ensureUserProfileAndSettings,
  listApiConnections,
  listHostedSites,
  listProjectSnapshots,
  listUserProjects,
  loadConversationMessages,
  loadHostingLogs,
  loadProjectWorkspace,
  loadSnapshotFiles,
  recordOperationLog,
  renameConversation,
  saveProjectBranding,
  updateApiConnection,
  updateApiConnectionHealth,
  updateHostedSiteHealth,
  updateHostedSiteStatus,
  updateProjectMeta,
  updateProjectStatus,
  updateUserSettingsDoc,
  upsertHostedSite,
  upsertProjectFile,
  upsertProjectTable,
} from './lib/firestoreService.ts';
import type {
  ApiConnection,
  ChatMessage,
  Conversation,
  HostedSite,
  InfraStatusReport,
  OperationLog,
  Project,
  ProjectBranding,
  ProjectFile,
  ProjectSnapshot,
  ProjectTable,
  UserProfile,
  UserSettings,
  WorkspaceResourceUsage,
  WorkspaceView,
} from './types.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AuthGate } from './components/AuthGate.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { ProjectManagerView } from './components/ProjectManagerView.tsx';
import { HostingStudioView } from './components/HostingStudioView.tsx';
import { ApiManagerView } from './components/ApiManagerView.tsx';
import { AutonomousEnginePanel } from './components/AutonomousEnginePanel.tsx';
import { GithubSandboxPanel } from './components/GithubSandboxPanel.tsx';
import { AssistantWorkspace } from './components/AssistantWorkspace.tsx';
import { HistoryView } from './components/HistoryView.tsx';
import { CodeEditorStudio } from './components/CodeEditorStudio.tsx';
import { BrandStudio } from './components/BrandStudio.tsx';
import { DatabaseStudio } from './components/DatabaseStudio.tsx';
import { TerminalRunner } from './components/TerminalRunner.tsx';
import { DeployAndInfra } from './components/DeployAndInfra.tsx';
import { SettingsView } from './components/SettingsView.tsx';

const NAV_ITEMS: Array<{ id: WorkspaceView; label: string; icon: typeof Bot }> = [
  { id: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard },
  { id: 'assistant', label: 'Chat IA', icon: Bot },
  { id: 'autonomous', label: 'Agent Autonome', icon: Cpu },
  { id: 'github-sandbox', label: 'GitHub Sandbox', icon: GitBranch },
  { id: 'projects', label: 'Projets & Versions', icon: FolderKanban },
  { id: 'hosting', label: 'ASSANE Hosting', icon: Globe },
  { id: 'apis', label: 'Gestionnaire API', icon: KeyRound },
  { id: 'history', label: 'Historique', icon: History },
  { id: 'editor', label: 'Éditeur de code', icon: Code2 },
  { id: 'branding', label: 'Identité & Icônes', icon: Palette },
  { id: 'database', label: 'Base de données', icon: Database },
  { id: 'terminal', label: 'Terminal', icon: Terminal },
  { id: 'deploy', label: 'Déploiement & APK', icon: Rocket },
  { id: 'infrastructure', label: 'ASSANE Cloud', icon: Cloud },
  { id: 'settings', label: 'Paramètres', icon: Settings },
];

function AssaneWorkspaceApp() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [infraStatus, setInfraStatus] = useState<InfraStatusReport | null>(null);

  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [branding, setBranding] = useState<ProjectBranding | null>(null);
  const [tables, setTables] = useState<ProjectTable[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [operations, setOperations] = useState<OperationLog[]>([]);
  const [snapshots, setSnapshots] = useState<ProjectSnapshot[]>([]);
  const [hostedSites, setHostedSites] = useState<HostedSite[]>([]);
  const [apiConnections, setApiConnections] = useState<ApiConnection[]>([]);
  const [resources, setResources] = useState<WorkspaceResourceUsage | null>(null);

  const [activeView, setActiveView] = useState<WorkspaceView>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [aiGenerating, setAiGenerating] = useState(false);

  const [publishing, setPublishing] = useState(false);
  const [publishResult, setPublishResult] = useState<{ url: string; slug: string; error?: string } | null>(null);
  const [copiedPublishUrl, setCopiedPublishUrl] = useState(false);
  const [editingPublishSlug, setEditingPublishSlug] = useState(false);
  const [publishSlugDraft, setPublishSlugDraft] = useState('');

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0] || null;

  const refreshInfra = useCallback(async () => {
    try {
      const resp = await fetch('/api/infra/status');
      if (resp.ok) {
        setInfraStatus(await resp.json());
      }
    } catch {
      // Ignore network hiccup on initial status poll
    }
  }, []);

  useEffect(() => {
    testConnection();
    refreshInfra();
  }, [refreshInfra]);

  const refreshResources = useCallback(async () => {
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/hosting/resources', { headers });
      if (resp.ok) {
        setResources(await resp.json());
      }
    } catch {
      // Ignore transient telemetry fetch errors
    }
  }, []);

  const loadSelectedProject = useCallback(
    async (uid: string, projectId: string) => {
      setLoadingWorkspace(true);
      try {
        const [ws, snaps] = await Promise.all([
          loadProjectWorkspace(uid, projectId),
          listProjectSnapshots(uid, projectId).catch(() => [] as ProjectSnapshot[]),
        ]);
        setFiles(ws.files);
        setBranding(ws.branding);
        setTables(ws.tables);
        setConversations(ws.conversations);
        setOperations(ws.operations);
        setSnapshots(snaps);
        const firstConv = ws.conversations[0]?.id || '';
        setActiveConversationId(firstConv);
        if (firstConv) {
          const msgs = await loadConversationMessages(uid, projectId, firstConv);
          setMessages(msgs);
        } else {
          setMessages([]);
        }
      } finally {
        setLoadingWorkspace(false);
      }
    },
    []
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        try {
          const { profile: p, settings: s } = await ensureUserProfileAndSettings(user);
          setProfile(p);
          setSettings(s);
          const [list, sites, apis] = await Promise.all([
            listUserProjects(user.uid),
            listHostedSites(user.uid).catch(() => [] as HostedSite[]),
            listApiConnections(user.uid).catch(() => [] as ApiConnection[]),
          ]);
          setHostedSites(sites);
          setApiConnections(apis);
          refreshResources();
          if (list[0]) {
            setProjects(list);
            setActiveProjectId(list[0].id);
            await loadSelectedProject(user.uid, list[0].id);
          } else {
            const defaultProject = await createStarterProject(user.uid, {
              name: 'Mon Espace ASSANE',
              description: '',
              packagePrefix: s.defaultPackagePrefix || 'com.assaneai',
            });
            setProjects([defaultProject]);
            setActiveProjectId(defaultProject.id);
            await loadSelectedProject(user.uid, defaultProject.id);
          }
        } catch (err) {
          console.error('Initialization error:', err);
        }
      } else {
        setProfile(null);
        setSettings(null);
        setProjects([]);
        setActiveProjectId('');
        setHostedSites([]);
        setApiConnections([]);
        setSnapshots([]);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [loadSelectedProject, refreshResources]);

  const handleSelectProject = async (projectId: string) => {
    if (!firebaseUser) return;
    setActiveProjectId(projectId);
    await loadSelectedProject(firebaseUser.uid, projectId);
  };

  const handleAutoPublish = async (customSlug?: string) => {
    if (!firebaseUser || !activeProject || publishing) return;
    if (files.length === 0) {
      setPublishResult({
        url: '',
        slug: activeProject.slug,
        error: 'Générez d’abord une application avec ASSANE AI avant de publier.',
      });
      return;
    }

    setPublishing(true);
    setCopiedPublishUrl(false);
    try {
      const targetSlug = (customSlug ?? activeProject.slug).trim() || activeProject.slug;
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/deploy/publish', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId: activeProject.id,
          slug: targetSlug,
          previousSlug: activeProject.slug,
          projectName: activeProject.name,
          files: files.map((f) => ({ path: f.path, content: f.content })),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Erreur lors de la publication automatique.');
      }

      if (data.slug && data.slug !== activeProject.slug) {
        await updateProjectMeta(activeProject.id, { slug: data.slug });
      }
      await updateProjectStatus(activeProject.id, {
        status: 'deployed',
        webUrl: data.webUrl,
      });
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id
            ? { ...p, slug: data.slug || p.slug, status: 'deployed', webUrl: data.webUrl }
            : p
        )
      );

      // Persist hosted site record + log + automatic deploy backup snapshot
      const site = await upsertHostedSite(firebaseUser.uid, {
        projectId: activeProject.id,
        projectName: activeProject.name,
        slug: data.slug || activeProject.slug,
        url: data.webUrl,
        version: activeProject.apkVersion || '1.0.0',
        status: 'active',
        fileCount: data.fileCount || files.length,
        totalBytes: data.totalBytes || 0,
        lastLatencyMs: data.latencyMs || 0,
        lastHttpStatus: data.httpStatus || 200,
      });
      setHostedSites((prev) => {
        const exists = prev.some((s) => s.id === site.id);
        return exists ? prev.map((s) => (s.id === site.id ? site : s)) : [site, ...prev];
      });
      await appendHostingLog(firebaseUser.uid, site.id, activeProject.id, {
        level: 'success',
        event: 'deploy',
        message: `Publié sur ${data.webUrl} (HTTP ${data.httpStatus || 200}, ${data.latencyMs || 0} ms, ${data.fileCount || files.length} fichier(s)).`,
      }).catch(() => {});

      const snap = await createProjectSnapshot(firebaseUser.uid, activeProject.id, {
        version: activeProject.apkVersion || '1.0.0',
        label: `Déploiement ${data.slug || activeProject.slug}`,
        note: `Publication automatique sur ${data.webUrl}`,
        kind: 'deploy',
        files: files.map((f) => ({ path: f.path, language: f.language, content: f.content })),
      }).catch(() => null);
      if (snap) {
        setSnapshots((prev) => [snap, ...prev]);
      }

      const op = await recordOperationLog(firebaseUser.uid, activeProject.id, {
        kind: 'deploy',
        status: 'success',
        summary: `Publication en ligne (${data.slug || activeProject.slug})`,
        logs: `URL: ${data.webUrl}\nHTTP: ${data.httpStatus || 200}\nLatence: ${data.latencyMs || 0} ms`,
        version: activeProject.apkVersion || '1.0.0',
      }).catch(() => null);
      if (op) setOperations((prev) => [op, ...prev]);

      refreshResources();
      setPublishSlugDraft(data.slug || activeProject.slug);
      setEditingPublishSlug(false);
      setPublishResult({ url: data.webUrl, slug: data.slug || activeProject.slug });
    } catch (err) {
      setPublishResult({
        url: '',
        slug: activeProject.slug,
        error: err instanceof Error ? err.message : 'Erreur lors de la publication.',
      });
    } finally {
      setPublishing(false);
    }
  };

  const handleCreateSnapshot = async (
    label: string,
    note = '',
    version?: string,
    kind: ProjectSnapshot['kind'] = 'manual'
  ) => {
    if (!firebaseUser || !activeProject || files.length === 0) return;
    const snap = await createProjectSnapshot(firebaseUser.uid, activeProject.id, {
      version: version || activeProject.apkVersion || '1.0.0',
      label,
      note,
      kind,
      files: files.map((f) => ({ path: f.path, language: f.language, content: f.content })),
    });
    setSnapshots((prev) => [snap, ...prev]);
    const op = await recordOperationLog(firebaseUser.uid, activeProject.id, {
      kind: 'snapshot',
      status: 'success',
      summary: `Sauvegarde créée : ${label}`,
      logs: `${snap.fileCount} fichier(s) sauvegardé(s) (${snap.totalBytes} octets).`,
      version: snap.version,
    }).catch(() => null);
    if (op) setOperations((prev) => [op, ...prev]);
  };

  const handleRestoreSnapshot = async (snap: ProjectSnapshot) => {
    if (!firebaseUser || !activeProject) return;
    // Automatic pre-change backup before overwriting files
    if (files.length > 0) {
      const backup = await createProjectSnapshot(firebaseUser.uid, activeProject.id, {
        version: activeProject.apkVersion || '1.0.0',
        label: `Auto-backup avant restauration (${snap.label})`,
        note: 'Sauvegarde de sécurité automatique',
        kind: 'auto-pre-change',
        files: files.map((f) => ({ path: f.path, language: f.language, content: f.content })),
      });
      setSnapshots((prev) => [backup, ...prev]);
    }

    const snapFiles = await loadSnapshotFiles(firebaseUser.uid, activeProject.id, snap.id);
    if (snapFiles.length === 0) return;
    const restored = await Promise.all(
      snapFiles.map((sf) =>
        upsertProjectFile(firebaseUser.uid, activeProject.id, sf.path, sf.language, sf.content)
      )
    );
    setFiles(restored);
    await updateProjectStatus(activeProject.id, { fileCount: restored.length });
    setProjects((prev) =>
      prev.map((p) => (p.id === activeProject.id ? { ...p, fileCount: restored.length } : p))
    );
    const op = await recordOperationLog(firebaseUser.uid, activeProject.id, {
      kind: 'snapshot',
      status: 'success',
      summary: `Restauration : ${snap.label}`,
      logs: `${restored.length} fichier(s) restauré(s) depuis v${snap.version}.`,
      version: snap.version,
    }).catch(() => null);
    if (op) setOperations((prev) => [op, ...prev]);
  };

  const handleToggleSiteStatus = async (site: HostedSite) => {
    if (!firebaseUser) return;
    const nextStatus = site.status === 'suspended' ? 'active' : 'suspended';
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/hosting/status', {
      method: 'POST',
      headers,
      body: JSON.stringify({ slug: site.slug, status: nextStatus }),
    });
    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || 'Impossible de modifier le statut du site.');
    }
    await updateHostedSiteStatus(site.id, nextStatus);
    await updateProjectStatus(site.projectId, {
      status: nextStatus === 'suspended' ? 'suspended' : 'deployed',
    }).catch(() => {});
    setHostedSites((prev) =>
      prev.map((s) => (s.id === site.id ? { ...s, status: nextStatus } : s))
    );
    setProjects((prev) =>
      prev.map((p) =>
        p.id === site.projectId
          ? { ...p, status: nextStatus === 'suspended' ? 'suspended' : 'deployed' }
          : p
      )
    );
    await appendHostingLog(firebaseUser.uid, site.id, site.projectId, {
      level: nextStatus === 'suspended' ? 'warn' : 'success',
      event: nextStatus === 'suspended' ? 'suspend' : 'reactivate',
      message:
        nextStatus === 'suspended'
          ? `Site ${site.slug} suspendu (page maintenance HTTP 503 activée).`
          : `Site ${site.slug} réactivé et de nouveau accessible.`,
    }).catch(() => {});
  };

  const handleCheckSiteHealth = async (
    site: HostedSite
  ): Promise<{ message: string; online: boolean }> => {
    if (!firebaseUser) return { message: 'Non authentifié.', online: false };
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/hosting/health', {
      method: 'POST',
      headers,
      body: JSON.stringify({ slug: site.slug, externalUrl: site.url }),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || 'Erreur contrôle de santé.');
    const nextStatus: HostedSite['status'] =
      data.runtimeStatus === 'suspended'
        ? 'suspended'
        : data.online
          ? 'active'
          : 'error';
    await updateHostedSiteHealth(site.id, {
      status: nextStatus,
      lastLatencyMs: data.latencyMs || 0,
      lastHttpStatus: data.httpStatus || 0,
    });
    setHostedSites((prev) =>
      prev.map((s) =>
        s.id === site.id
          ? {
              ...s,
              status: nextStatus,
              lastLatencyMs: data.latencyMs || 0,
              lastHttpStatus: data.httpStatus || 0,
            }
          : s
      )
    );
    await appendHostingLog(firebaseUser.uid, site.id, site.projectId, {
      level: data.online || data.runtimeStatus === 'suspended' ? 'info' : 'error',
      event: 'healthcheck',
      message: data.message || `HTTP ${data.httpStatus}`,
    }).catch(() => {});
    return { message: data.message || `HTTP ${data.httpStatus}`, online: Boolean(data.online) };
  };

  const handleRunAgentToolForActive = async (
    tool: 'analyze' | 'test' | 'build' | 'deploy'
  ): Promise<{ ok: boolean; message: string }> => {
    if (!firebaseUser || !activeProject) return { ok: false, message: 'Aucun projet actif.' };
    if (tool === 'deploy') {
      await handleAutoPublish();
      return { ok: true, message: `Projet « ${activeProject.name} » publié et vérifié.` };
    }
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/agent/tool', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        tool,
        projectId: activeProject.id,
        projectName: activeProject.name,
        slug: activeProject.slug,
        files: files.map((f) => ({ path: f.path, content: f.content })),
      }),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || `Erreur outil ${tool}`);
    if (tool === 'analyze' && data.report) {
      const r = data.report;
      const msg = `${r.fileCount} fichier(s), ${r.totalLines} ligne(s), ${r.warnings.length} alerte(s).`;
      const op = await recordOperationLog(firebaseUser.uid, activeProject.id, {
        kind: 'terminal',
        status: 'success',
        summary: 'Analyse projet',
        logs: `${msg}\n${(r.warnings || []).join('\n')}`.trim(),
        version: activeProject.apkVersion || '1.0.0',
      }).catch(() => null);
      if (op) setOperations((prev) => [op, ...prev]);
      return { ok: true, message: msg };
    }
    const msg = String(data.stdout || data.stderr || (data.ok ? 'Succès.' : 'Échec.')).slice(0, 400);
    const op = await recordOperationLog(firebaseUser.uid, activeProject.id, {
      kind: tool === 'build' ? 'build' : 'test',
      status: data.ok ? 'success' : 'error',
      summary: tool === 'build' ? 'Compilation du projet' : 'Test DOM & syntaxe',
      logs: msg,
      version: activeProject.apkVersion || '1.0.0',
    }).catch(() => null);
    if (op) setOperations((prev) => [op, ...prev]);
    return { ok: Boolean(data.ok), message: msg };
  };

  const handleCopyPublishedUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedPublishUrl(true);
      setTimeout(() => setCopiedPublishUrl(false), 2000);
    } catch {
      // Clipboard fallback ignored if blocked by permissions
    }
  };

  const handleSelectConversation = async (convId: string) => {
    if (!firebaseUser || !activeProject) return;
    setActiveConversationId(convId);
    const msgs = await loadConversationMessages(firebaseUser.uid, activeProject.id, convId);
    setMessages(msgs);
  };

  const handleNewConversation = async (): Promise<string> => {
    if (!firebaseUser || !activeProject) return '';
    const conv = await createConversation(
      firebaseUser.uid,
      activeProject.id,
      `Session ${conversations.length + 1}`,
      'orchestrator'
    );
    setConversations((prev) => [conv, ...prev]);
    setActiveConversationId(conv.id);
    setMessages([]);
    return conv.id;
  };

  const handleRenameConversation = async (convId: string, title: string) => {
    if (!activeProject) return;
    await renameConversation(activeProject.id, convId, title);
    setConversations((prev) =>
      prev.map((c) => (c.id === convId ? { ...c, title } : c))
    );
  };

  const handleDeleteConversation = async (convId: string) => {
    if (!firebaseUser || !activeProject) return;
    await deleteConversation(firebaseUser.uid, activeProject.id, convId);
    const remaining = conversations.filter((c) => c.id !== convId);
    setConversations(remaining);
    if (activeConversationId === convId) {
      const next = remaining[0]?.id || '';
      setActiveConversationId(next);
      if (next) {
        const msgs = await loadConversationMessages(firebaseUser.uid, activeProject.id, next);
        setMessages(msgs);
      } else {
        setMessages([]);
      }
    }
  };

  const handleAppendMessage = async (
    convId: string,
    msg: { role: 'user' | 'assistant' | 'system'; agent: string; content: string; artifactsCount: number }
  ) => {
    if (!firebaseUser || !activeProject) return;
    const saved = await appendConversationMessage(firebaseUser.uid, activeProject.id, convId, msg);
    setMessages((prev) => [...prev, saved]);
  };

  const handleApplyOrchestrationResult = async (result: {
    files: Array<{ path: string; language: string; content: string }>;
    tables: Array<{
      name: string;
      description: string;
      columns: Array<{ name: string; type: string; nullable: boolean; primaryKey: boolean }>;
      sampleRows: Array<Record<string, string | number | boolean>>;
      sqlMigration: string;
    }>;
    brandingSuggestion?: {
      appName: string;
      tagline: string;
      primaryColor: string;
      secondaryColor: string;
      backgroundColor: string;
      iconStyle: 'geometric' | 'monogram' | 'emblem' | 'minimal';
      logoSvg: string;
    };
  }) => {
    if (!firebaseUser || !activeProject) return;

    const savedFilesBatch = await Promise.all(
      result.files.map((f) =>
        upsertProjectFile(firebaseUser.uid, activeProject.id, f.path, f.language, f.content)
      )
    );
    const updatedFiles = [...files];
    for (const saved of savedFilesBatch) {
      const idx = updatedFiles.findIndex((x) => x.id === saved.id);
      if (idx >= 0) updatedFiles[idx] = saved;
      else updatedFiles.push(saved);
    }

    const savedTablesBatch = await Promise.all(
      result.tables.map((t) => upsertProjectTable(firebaseUser.uid, activeProject.id, t))
    );
    const updatedTables = [...tables];
    for (const saved of savedTablesBatch) {
      const idx = updatedTables.findIndex((x) => x.id === saved.id);
      if (idx >= 0) updatedTables[idx] = saved;
      else updatedTables.push(saved);
    }

    if (result.brandingSuggestion && (result.files.length > 0 || result.brandingSuggestion.logoSvg)) {
      const b = result.brandingSuggestion;
      const savedBrand = await saveProjectBranding(firebaseUser.uid, activeProject.id, {
        appName: b.appName || activeProject.name,
        tagline: b.tagline || activeProject.description,
        primaryColor: b.primaryColor || '#6366F1',
        secondaryColor: b.secondaryColor || '#3B82F6',
        backgroundColor: b.backgroundColor || '#0B0F19',
        iconStyle: ['geometric', 'monogram', 'emblem', 'minimal'].includes(b.iconStyle)
          ? b.iconStyle
          : 'geometric',
        logoSvg: b.logoSvg || branding?.logoSvg || '',
        customLogoDataUrl: branding?.customLogoDataUrl || '',
      });
      setBranding(savedBrand);

      const headers = await getAuthHeaders();
      const brandResp = await fetch('/api/brand/build-assets', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          appName: savedBrand.appName,
          tagline: savedBrand.tagline,
          primaryColor: savedBrand.primaryColor,
          secondaryColor: savedBrand.secondaryColor,
          backgroundColor: savedBrand.backgroundColor,
          iconStyle: savedBrand.iconStyle,
          logoSvg: savedBrand.logoSvg,
          packageId: activeProject.packageId,
          slug: activeProject.slug,
        }),
      });
      if (brandResp.ok) {
        const brandAssets = await brandResp.json();
        const savedAssetsBatch = await Promise.all(
          (brandAssets.files || []).map((af: { path: string; language: string; content: string }) =>
            upsertProjectFile(firebaseUser.uid, activeProject.id, af.path, af.language, af.content)
          )
        );
        for (const savedAsset of savedAssetsBatch) {
          const idx = updatedFiles.findIndex((x) => x.id === savedAsset.id);
          if (idx >= 0) updatedFiles[idx] = savedAsset;
          else updatedFiles.push(savedAsset);
        }
      }
    }

    setFiles(updatedFiles);
    setTables(updatedTables);

    await updateProjectStatus(activeProject.id, {
      status: 'ready',
      fileCount: updatedFiles.length,
      tableCount: updatedTables.length,
    });
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProject.id
          ? { ...p, status: 'ready', fileCount: updatedFiles.length, tableCount: updatedTables.length }
          : p
      )
    );
  };

  const handleRunAutoCheck = async () => {
    if (!firebaseUser || !activeProject) return;
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/workspace/exec', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId: activeProject.id,
          command: 'run-dom-check',
          files: files.map((f) => ({ path: f.path, content: f.content })),
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const op = await recordOperationLog(firebaseUser.uid, activeProject.id, {
          kind: 'test',
          status: data.exitCode === 0 ? 'success' : 'error',
          summary: 'Audit DOM automatique post-génération',
          logs: `${data.stdout}\n${data.stderr || ''}`.trim(),
          version: activeProject.apkVersion || '1.0.0',
        });
        setOperations((prev) => [op, ...prev]);
      }
    } catch {
      // Non-fatal auto-check
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B0F19] text-slate-300 flex items-center justify-center text-sm">
        Initialisation de votre espace ASSANE AI...
      </div>
    );
  }

  if (!firebaseUser) {
    return <AuthGate infraStatus={infraStatus} />;
  }

  return (
    <div className="min-h-screen bg-[#0B0F19] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 flex-col border-r border-slate-800/80 bg-[#0E1422] shrink-0">
        <div className="h-14 px-5 border-b border-slate-800/80 flex items-center gap-2.5">
          <svg className="w-6 h-6 shrink-0" viewBox="0 0 128 128" fill="none" aria-hidden="true">
            <rect width="128" height="128" rx="28" fill="#182032" />
            <path d="M64 24L100 96H79L64 64L49 96H28L64 24Z" fill="#6366F1" />
            <path d="M51 82H77" stroke="#F8FAFC" strokeWidth="6" strokeLinecap="round" />
          </svg>
          <span className="font-display text-base font-bold tracking-tight text-white">
            ASSANE AI
          </span>
        </div>

        {projects.length > 1 && (
          <div className="p-3 border-b border-slate-800/80 space-y-1.5">
            <div className="text-xs text-slate-400 px-1">Espace actif</div>
            <select
              value={activeProject?.id || ''}
              onChange={(e) => handleSelectProject(e.target.value)}
              className="w-full px-3 py-2 text-xs font-medium bg-[#0B0F19] border border-slate-800 rounded-lg text-white"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/50'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800/80 space-y-3">
          <button
            type="button"
            onClick={() => setActiveView('infrastructure')}
            className="w-full text-left p-3 rounded-xl bg-[#101626] hover:bg-[#141C30] border border-slate-800/90 space-y-1.5 transition-colors"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-white">ASSANE Cloud</span>
              <span className="text-emerald-400 font-medium">
                {infraStatus?.backend.active ? 'En ligne' : 'Vérification'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {infraStatus?.ai.activeEngine || 'ASSANE AI Core'}
            </p>
          </button>

          <div className="px-1 text-xs text-slate-400 space-y-0.5">
            <div className="truncate font-medium text-slate-200">{profile?.displayName}</div>
            <div className="truncate text-[11px]">{profile?.email}</div>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#0E1422] border-r border-slate-800 flex flex-col z-10">
            <div className="h-14 px-4 border-b border-slate-800 flex items-center justify-between">
              <span className="font-display font-bold text-white">ASSANE AI</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {projects.length > 1 && (
              <div className="p-3 border-b border-slate-800">
                <select
                  value={activeProject?.id || ''}
                  onChange={(e) => handleSelectProject(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#0B0F19] border border-slate-800 rounded-lg text-white"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveView(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg ${
                      activeView === item.id
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-300 hover:bg-slate-800/50'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-14 border-b border-slate-800/80 px-4 lg:px-6 flex items-center justify-between gap-4 bg-[#0B0F19]">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 text-slate-300 hover:text-white"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-400 truncate">
              <span className="text-slate-200 font-medium truncate">
                {activeProject ? activeProject.name : 'Espace personnel'}
              </span>
              <span aria-hidden="true">/</span>
              <span className="truncate">
                {NAV_ITEMS.find((n) => n.id === activeView)?.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!aiGenerating && files.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setActiveView('assistant')}
                  className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#121827] hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg whitespace-nowrap"
                >
                  <Monitor className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Web Preview</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveView('deploy')}
                  className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#121827] hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg whitespace-nowrap"
                >
                  <Smartphone className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Android APK</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => handleAutoPublish()}
              disabled={publishing || aiGenerating}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-lg whitespace-nowrap"
            >
              {publishing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Rocket className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">{publishing ? 'Publication...' : 'Publier en ligne'}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveView('settings')}
              className="flex items-center gap-2 ml-1"
              title="Paramètres du compte"
            >
              {profile?.photoURL ? (
                <img
                  src={profile.photoURL}
                  alt={profile.displayName}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-full border border-slate-700 object-cover"
                />
              ) : (
                <div className="w-7 h-7 rounded-full bg-indigo-600 text-xs font-bold flex items-center justify-center text-white">
                  {(profile?.displayName?.[0] || 'A').toUpperCase()}
                </div>
              )}
            </button>
          </div>
        </header>

        {/* Automatic Publication Result Bar with Copier & Modifier */}
        {publishResult && (
          <div className="border-b border-slate-800 bg-[#101626] px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            {publishResult.error ? (
              <span className="text-rose-300">{publishResult.error}</span>
            ) : (
              <div className="flex flex-wrap items-center gap-2.5 min-w-0 flex-1">
                <span className="text-emerald-400 font-semibold shrink-0">Site publié :</span>
                {editingPublishSlug ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleAutoPublish(publishSlugDraft);
                    }}
                    className="flex items-center gap-2 flex-wrap"
                  >
                    <input
                      type="text"
                      value={publishSlugDraft}
                      onChange={(e) => setPublishSlugDraft(e.target.value)}
                      placeholder="mon-application"
                      className="px-2.5 py-1 text-xs font-mono bg-[#0B0F19] border border-indigo-500/60 rounded text-white focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={publishing}
                      className="px-2.5 py-1 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white rounded"
                    >
                      {publishing ? '...' : 'Enregistrer & Republier'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingPublishSlug(false)}
                      className="px-2 py-1 text-xs text-slate-400 hover:text-white"
                    >
                      Annuler
                    </button>
                  </form>
                ) : (
                  <a
                    href={publishResult.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-indigo-300 hover:text-indigo-200 truncate"
                  >
                    <span className="truncate">{publishResult.url}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                )}
              </div>
            )}

            <div className="flex items-center gap-2 shrink-0">
              {publishResult.url && !editingPublishSlug && (
                <>
                  <button
                    type="button"
                    onClick={() => handleCopyPublishedUrl(publishResult.url)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-[#0B0F19] hover:bg-slate-900 border border-slate-700 text-slate-200 rounded-md"
                  >
                    {copiedPublishUrl ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        <span>Copié</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3 text-indigo-400" />
                        <span>Copier le lien public</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPublishSlugDraft(publishResult.slug);
                      setEditingPublishSlug(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-[#0B0F19] hover:bg-slate-900 border border-slate-700 text-slate-200 rounded-md"
                  >
                    <Pencil className="w-3 h-3 text-indigo-400" />
                    <span>Modifier</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setPublishResult(null)}
                title="Fermer"
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Active Viewport */}
        <main className="flex-1 p-4 lg:p-5 overflow-y-auto">
          {loadingWorkspace ? (
            <div className="py-16 text-center text-sm text-slate-400">
              Chargement du workspace depuis ASSANE Cloud...
            </div>
          ) : (
            <>

              {activeView === 'dashboard' && (
                <DashboardView
                  projects={projects}
                  activeProjectId={activeProject?.id || ''}
                  hostedSites={hostedSites}
                  operations={operations}
                  apiConnections={apiConnections}
                  resources={resources}
                  onRefreshResources={refreshResources}
                  onOpenProjectChat={async (pid) => {
                    if (pid && pid !== activeProject?.id) await handleSelectProject(pid);
                    setActiveView('assistant');
                  }}
                  onOpenProjectManager={async (pid) => {
                    if (pid && pid !== activeProject?.id) await handleSelectProject(pid);
                    setActiveView('projects');
                  }}
                  onOpenHosting={() => setActiveView('hosting')}
                  onOpenApis={() => setActiveView('apis')}
                  onRunQuickTool={async (pid, tool) => {
                    if (pid !== activeProject?.id) await handleSelectProject(pid);
                    await handleRunAgentToolForActive(tool);
                  }}
                  onPublishProject={async (pid) => {
                    if (pid !== activeProject?.id) await handleSelectProject(pid);
                    await handleAutoPublish();
                  }}
                  onToggleSiteStatus={handleToggleSiteStatus}
                />
              )}

              {activeView === 'projects' && activeProject && (
                <ProjectManagerView
                  projects={projects}
                  activeProject={activeProject}
                  files={files}
                  snapshots={snapshots}
                  operations={operations}
                  onSelectProject={handleSelectProject}
                  onCreateProject={async ({ name, description }) => {
                    const created = await createStarterProject(firebaseUser.uid, {
                      name,
                      description,
                      packagePrefix: settings?.defaultPackagePrefix || 'com.assaneai',
                    });
                    setProjects((prev) => [created, ...prev]);
                    setActiveProjectId(created.id);
                    await loadSelectedProject(firebaseUser.uid, created.id);
                  }}
                  onUpdateProjectMeta={async (pid, updates) => {
                    await updateProjectMeta(pid, updates);
                    setProjects((prev) =>
                      prev.map((p) => (p.id === pid ? { ...p, ...updates } : p))
                    );
                  }}
                  onDeleteProject={async (pid) => {
                    await deleteProjectDoc(pid);
                    const remaining = projects.filter((p) => p.id !== pid);
                    setProjects(remaining);
                    if (activeProject.id === pid && remaining[0]) {
                      setActiveProjectId(remaining[0].id);
                      await loadSelectedProject(firebaseUser.uid, remaining[0].id);
                    }
                  }}
                  onOpenEditorFile={() => setActiveView('editor')}
                  onCreateSnapshot={(label, note, version) =>
                    handleCreateSnapshot(label, note, version, 'manual')
                  }
                  onRestoreSnapshot={handleRestoreSnapshot}
                  onDeleteSnapshot={async (snapId) => {
                    await deleteProjectSnapshot(firebaseUser.uid, activeProject.id, snapId);
                    setSnapshots((prev) => prev.filter((s) => s.id !== snapId));
                  }}
                  onRunAgentTool={handleRunAgentToolForActive}
                />
              )}

              {activeView === 'hosting' && activeProject && (
                <HostingStudioView
                  activeProject={activeProject}
                  filesCount={files.length}
                  hostedSites={hostedSites}
                  snapshots={snapshots}
                  resources={resources}
                  onLoadLogs={(siteId) => loadHostingLogs(firebaseUser.uid, siteId)}
                  onPublishActive={() => handleAutoPublish()}
                  onRedeploySite={async (site) => {
                    if (site.projectId !== activeProject.id) {
                      await handleSelectProject(site.projectId);
                    }
                    await handleAutoPublish(site.slug);
                  }}
                  onToggleSiteStatus={handleToggleSiteStatus}
                  onCheckSiteHealth={handleCheckSiteHealth}
                  onBackupActiveProject={(label) =>
                    handleCreateSnapshot(label, 'Sauvegarde Hosting', activeProject.apkVersion, 'manual')
                  }
                  onRollbackSnapshot={handleRestoreSnapshot}
                  onDeleteHostedSite={async (site) => {
                    await deleteHostedSite(firebaseUser.uid, site.id);
                    setHostedSites((prev) => prev.filter((s) => s.id !== site.id));
                  }}
                />
              )}

              {activeView === 'apis' && (
                <ApiManagerView
                  infraStatus={infraStatus}
                  connections={apiConnections}
                  onCreateConnection={async (input) => {
                    const created = await createApiConnection(firebaseUser.uid, input);
                    setApiConnections((prev) => [created, ...prev]);
                  }}
                  onToggleEnabled={async (conn) => {
                    const next = !conn.enabled;
                    await updateApiConnection(conn.id, { enabled: next });
                    setApiConnections((prev) =>
                      prev.map((c) => (c.id === conn.id ? { ...c, enabled: next } : c))
                    );
                  }}
                  onTestConnection={async (conn) => {
                    const headers = await getAuthHeaders();
                    const resp = await fetch('/api/apis/test', {
                      method: 'POST',
                      headers,
                      body: JSON.stringify({
                        baseUrl: conn.baseUrl,
                        envVarName: conn.envVarName,
                        authHeaderType: conn.authHeaderType,
                      }),
                    });
                    const data = await resp.json();
                    if (!resp.ok) {
                      await updateApiConnectionHealth(conn.id, {
                        lastStatus: 'error',
                        lastHttpCode: 0,
                        lastLatencyMs: 0,
                      }).catch(() => {});
                      setApiConnections((prev) =>
                        prev.map((c) => (c.id === conn.id ? { ...c, lastStatus: 'error' } : c))
                      );
                      throw new Error(data.error || 'Échec test API.');
                    }
                    const nextStatus: ApiConnection['lastStatus'] = data.online ? 'online' : 'error';
                    await updateApiConnectionHealth(conn.id, {
                      lastStatus: nextStatus,
                      lastHttpCode: data.status || 0,
                      lastLatencyMs: data.latencyMs || 0,
                    });
                    setApiConnections((prev) =>
                      prev.map((c) =>
                        c.id === conn.id
                          ? {
                              ...c,
                              lastStatus: nextStatus,
                              lastHttpCode: data.status || 0,
                              lastLatencyMs: data.latencyMs || 0,
                            }
                          : c
                      )
                    );
                    return { ok: Boolean(data.online), message: data.message || 'OK' };
                  }}
                  onDeleteConnection={async (connId) => {
                    await deleteApiConnection(connId);
                    setApiConnections((prev) => prev.filter((c) => c.id !== connId));
                  }}
                />
              )}

              {activeView === 'autonomous' && activeProject && (
                <AutonomousEnginePanel
                  project={activeProject}
                  files={files}
                  preferredEngine={settings?.preferredAiEngine || 'auto'}
                  onChangeEngine={async (nextEngine) => {
                    if (!firebaseUser) return;
                    setSettings((prev) => (prev ? { ...prev, preferredAiEngine: nextEngine } : prev));
                    await updateUserSettingsDoc(firebaseUser.uid, {
                      preferredAiEngine: nextEngine,
                      defaultPackagePrefix: settings?.defaultPackagePrefix || 'com.assaneai',
                      autoTestOnGenerate: settings?.autoTestOnGenerate ?? true,
                    }).catch(() => {});
                  }}
                  onSyncModifiedFiles={async (modified) => {
                    if (!firebaseUser || modified.length === 0) return;
                    const savedBatch = await Promise.all(
                      modified.map((f) =>
                        upsertProjectFile(firebaseUser.uid, activeProject.id, f.path, f.language, f.content)
                      )
                    );
                    setFiles((prev) => {
                      const next = [...prev];
                      for (const saved of savedBatch) {
                        const idx = next.findIndex((x) => x.id === saved.id);
                        if (idx >= 0) next[idx] = saved;
                        else next.push(saved);
                      }
                      return next;
                    });
                    await updateProjectStatus(activeProject.id, {
                      fileCount: Math.max(files.length, savedBatch.length),
                    }).catch(() => {});
                  }}
                  onRecordOperation={async (op) => {
                    const saved = await recordOperationLog(firebaseUser.uid, activeProject.id, {
                      ...op,
                      version: activeProject.apkVersion || '1.0.0',
                    });
                    setOperations((prev) => [saved, ...prev]);
                  }}
                />
              )}

              {activeView === 'github-sandbox' && activeProject && (
                <GithubSandboxPanel
                  project={activeProject}
                  files={files}
                  preferredEngine={settings?.preferredAiEngine || 'auto'}
                  onChangeEngine={async (nextEngine) => {
                    if (!firebaseUser) return;
                    setSettings((prev) => (prev ? { ...prev, preferredAiEngine: nextEngine } : prev));
                    await updateUserSettingsDoc(firebaseUser.uid, {
                      preferredAiEngine: nextEngine,
                      defaultPackagePrefix: settings?.defaultPackagePrefix || 'com.assaneai',
                      autoTestOnGenerate: settings?.autoTestOnGenerate ?? true,
                    }).catch(() => {});
                  }}
                  onSyncModifiedFiles={async (modified) => {
                    if (!firebaseUser || modified.length === 0) return;
                    const savedBatch = await Promise.all(
                      modified.map((f) =>
                        upsertProjectFile(firebaseUser.uid, activeProject.id, f.path, f.language, f.content)
                      )
                    );
                    setFiles((prev) => {
                      const next = [...prev];
                      for (const saved of savedBatch) {
                        const idx = next.findIndex((x) => x.id === saved.id);
                        if (idx >= 0) next[idx] = saved;
                        else next.push(saved);
                      }
                      return next;
                    });
                    await updateProjectStatus(activeProject.id, {
                      fileCount: Math.max(files.length, savedBatch.length),
                    }).catch(() => {});
                  }}
                  onRecordOperation={async (op) => {
                    const saved = await recordOperationLog(firebaseUser.uid, activeProject.id, {
                      ...op,
                      version: activeProject.apkVersion || '1.0.0',
                    });
                    setOperations((prev) => [saved, ...prev]);
                  }}
                />
              )}

              {activeView === 'assistant' && activeProject && (
                <AssistantWorkspace
                  project={activeProject}
                  files={files}
                  tables={tables}
                  branding={branding}
                  conversations={conversations}
                  activeConversationId={activeConversationId}
                  messages={messages}
                  preferredEngine={settings?.preferredAiEngine || 'auto'}
                  autoTestOnGenerate={settings?.autoTestOnGenerate ?? true}
                  onChangeEngine={async (nextEngine) => {
                    if (!firebaseUser) return;
                    setSettings((prev) => (prev ? { ...prev, preferredAiEngine: nextEngine } : prev));
                    await updateUserSettingsDoc(firebaseUser.uid, {
                      preferredAiEngine: nextEngine,
                      defaultPackagePrefix: settings?.defaultPackagePrefix || 'com.assaneai',
                      autoTestOnGenerate: settings?.autoTestOnGenerate ?? true,
                    }).catch(() => {});
                  }}
                  onGeneratingChange={setAiGenerating}
                  onSelectConversation={handleSelectConversation}
                  onNewConversation={handleNewConversation}
                  onRenameConversation={handleRenameConversation}
                  onDeleteConversation={handleDeleteConversation}
                  onOpenFullHistory={() => setActiveView('history')}
                  onOpenFullDeploy={() => setActiveView('deploy')}
                  onSaveFileInline={async (path, language, content) => {
                    const saved = await upsertProjectFile(
                      firebaseUser.uid,
                      activeProject.id,
                      path,
                      language,
                      content
                    );
                    setFiles((prev) => {
                      const exists = prev.some((f) => f.id === saved.id);
                      return exists
                        ? prev.map((f) => (f.id === saved.id ? saved : f))
                        : [...prev, saved];
                    });
                  }}
                  onAppendMessage={handleAppendMessage}
                  onApplyOrchestrationResult={handleApplyOrchestrationResult}
                  onRunAutoCheck={handleRunAutoCheck}
                  onQuickPublish={() => handleAutoPublish()}
                  onQuickBackup={(label) =>
                    handleCreateSnapshot(label, 'Sauvegarde manuelle depuis Chat IA', activeProject.apkVersion, 'manual')
                  }
                  onRecordToolOperation={async (op) => {
                    const saved = await recordOperationLog(firebaseUser.uid, activeProject.id, {
                      ...op,
                      version: activeProject.apkVersion || '1.0.0',
                    });
                    setOperations((prev) => [saved, ...prev]);
                  }}
                />
              )}

              {activeView === 'history' && activeProject && (
                <HistoryView
                  project={activeProject}
                  conversations={conversations}
                  activeConversationId={activeConversationId}
                  onLoadMessages={(convId) =>
                    loadConversationMessages(firebaseUser.uid, activeProject.id, convId)
                  }
                  onResumeConversation={async (convId) => {
                    await handleSelectConversation(convId);
                    setActiveView('assistant');
                  }}
                  onNewConversation={handleNewConversation}
                  onRenameConversation={handleRenameConversation}
                  onDeleteConversation={handleDeleteConversation}
                />
              )}

              {activeView === 'editor' && activeProject && (
                <CodeEditorStudio
                  project={activeProject}
                  files={files}
                  preferredEngine={settings?.preferredAiEngine || 'auto'}
                  onSaveFile={async (path, language, content) => {
                    const saved = await upsertProjectFile(
                      firebaseUser.uid,
                      activeProject.id,
                      path,
                      language,
                      content
                    );
                    setFiles((prev) => {
                      const exists = prev.some((f) => f.id === saved.id);
                      return exists
                        ? prev.map((f) => (f.id === saved.id ? saved : f))
                        : [...prev, saved];
                    });
                  }}
                  onDeleteFile={async (fileId) => {
                    await deleteProjectFile(activeProject.id, fileId);
                    setFiles((prev) => prev.filter((f) => f.id !== fileId));
                  }}
                  onDeleteAllFiles={async () => {
                    await deleteAllProjectFiles(
                      activeProject.id,
                      files.map((f) => f.id)
                    );
                    setFiles([]);
                  }}
                />
              )}

              {activeView === 'branding' && activeProject && (
                <BrandStudio
                  project={activeProject}
                  branding={branding}
                  preferredEngine={settings?.preferredAiEngine || 'auto'}
                  onSaveBrandingAndFiles={async (nextBrand, generatedFiles) => {
                    const saved = await saveProjectBranding(
                      firebaseUser.uid,
                      activeProject.id,
                      nextBrand
                    );
                    setBranding(saved);
                    const nextFiles = [...files];
                    for (const gf of generatedFiles) {
                      const savedFile = await upsertProjectFile(
                        firebaseUser.uid,
                        activeProject.id,
                        gf.path,
                        gf.language,
                        gf.content
                      );
                      const idx = nextFiles.findIndex((f) => f.id === savedFile.id);
                      if (idx >= 0) nextFiles[idx] = savedFile;
                      else nextFiles.push(savedFile);
                    }
                    setFiles(nextFiles);
                  }}
                />
              )}

              {activeView === 'database' && activeProject && (
                <DatabaseStudio
                  project={activeProject}
                  tables={tables}
                  onCreateOrUpdateTable={async (table) => {
                    const saved = await upsertProjectTable(
                      firebaseUser.uid,
                      activeProject.id,
                      table
                    );
                    setTables((prev) => {
                      const exists = prev.some((t) => t.id === saved.id);
                      return exists
                        ? prev.map((t) => (t.id === saved.id ? saved : t))
                        : [...prev, saved];
                    });
                  }}
                  onDeleteTable={async (tableId) => {
                    await deleteProjectTable(activeProject.id, tableId);
                    setTables((prev) => prev.filter((t) => t.id !== tableId));
                  }}
                />
              )}

              {activeView === 'terminal' && activeProject && (
                <TerminalRunner
                  project={activeProject}
                  files={files}
                  operations={operations}
                  onRecordOperation={async (op) => {
                    const saved = await recordOperationLog(
                      firebaseUser.uid,
                      activeProject.id,
                      op
                    );
                    setOperations((prev) => [saved, ...prev]);
                  }}
                />
              )}

              {(activeView === 'deploy' || activeView === 'infrastructure') && (
                <DeployAndInfra
                  mode={activeView}
                  project={
                    activeProject || {
                      id: 'system',
                      ownerId: firebaseUser.uid,
                      name: 'ASSANE AI',
                      slug: 'assane-ai',
                      description: '',
                      packageId: 'com.assaneai.app',
                      status: 'draft',
                      fileCount: 0,
                      tableCount: 0,
                    }
                  }
                  files={files}
                  infraStatus={infraStatus}
                  onRefreshInfra={refreshInfra}
                  onUpdateProjectUrls={async (updates) => {
                    if (!activeProject) return;
                    await updateProjectStatus(activeProject.id, updates);
                    setProjects((prev) =>
                      prev.map((p) => (p.id === activeProject.id ? { ...p, ...updates } : p))
                    );
                  }}
                />
              )}

              {activeView === 'settings' && (
                <SettingsView
                  profile={profile}
                  settings={settings}
                  infraStatus={infraStatus}
                  onSaveSettings={async (updates) => {
                    await updateUserSettingsDoc(firebaseUser.uid, updates);
                    setSettings((prev) => (prev ? { ...prev, ...updates } : prev));
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AssaneWorkspaceApp />
    </ErrorBoundary>
  );
}
