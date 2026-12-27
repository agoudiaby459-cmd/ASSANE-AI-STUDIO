import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  ArrowLeft,
  Bot,
  Box,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  ExternalLink,
  FolderKanban,
  FolderTree,
  Github,
  Globe,
  History,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Menu,
  PanelLeftClose,
  Pencil,
  Plus,
  Rocket,
  Settings,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { SiteIdentityModal } from './components/SiteIdentityModal.tsx';
import {
  CloudflarePublishModal,
  type CloudflarePublishPayload,
} from './components/CloudflarePublishModal.tsx';
import { applySiteIdentityToHtml, extractSiteIdentity } from './utils/siteIdentity.ts';
import { clearLoopProject } from './lib/autonomousLoop.ts';
import { inferStarterFileLanguage, STARTER_TEMPLATE_FILES } from './lib/starterTemplate.ts';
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
import { EducationHubView } from './components/CapabilitiesHubViews.tsx';
import { ImageStudioView } from './components/ImageStudioView.tsx';
import { AssistantWorkspace } from './components/AssistantWorkspace.tsx';
import { HistoryView } from './components/HistoryView.tsx';
import { CodeEditorStudio } from './components/CodeEditorStudio.tsx';
import { BrandStudio } from './components/BrandStudio.tsx';
import { DatabaseStudio } from './components/DatabaseStudio.tsx';
import { TerminalRunner } from './components/TerminalRunner.tsx';
import { DeployAndInfra } from './components/DeployAndInfra.tsx';
import { SettingsView } from './components/SettingsView.tsx';

const NAV_ITEMS: Array<{ id: WorkspaceView; label: string; icon: typeof Bot }> = [
  { id: 'assistant', label: 'Chat IA', icon: Bot },
  { id: 'editor', label: 'Explorateur IDE', icon: FolderTree },
  { id: 'history', label: 'Historique', icon: History },
  { id: 'settings', label: 'Paramètres', icon: Settings },
];

const ALL_VIEW_LABELS: Record<WorkspaceView, string> = {
  dashboard: 'Tableau de bord',
  assistant: 'Chat IA',
  multimedia: 'Création multimédia',
  education: 'Éducation',
  projects: 'Projets & Versions',
  hosting: 'ASSANE Hosting',
  apis: 'Gestionnaire API',
  history: 'Historique',
  editor: 'Explorateur IDE',
  branding: 'Identité & Icônes',
  database: 'Base de données',
  terminal: 'Exécution avancée',
  deploy: 'Déploiement Web',
  infrastructure: 'ASSANE Cloud',
  settings: 'Paramètres',
};

const PRIMARY_SIDEBAR_VIEWS: WorkspaceView[] = ['assistant', 'editor', 'history', 'settings'];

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

  const [activeView, setActiveView] = useState<WorkspaceView>('assistant');
  const [pendingChatPrompt, setPendingChatPrompt] = useState<string>('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [desktopDrawerOpen, setDesktopDrawerOpen] = useState(false);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [aiGenerating, setAiGenerating] = useState(false);

  const [publishing, setPublishing] = useState(false);
  const [publishResult, setPublishResult] = useState<{ url: string; slug: string; error?: string } | null>(null);
  const [copiedPublishUrl, setCopiedPublishUrl] = useState(false);
  const [editingPublishSlug, setEditingPublishSlug] = useState(false);
  const [publishSlugDraft, setPublishSlugDraft] = useState('');

  const [deployProgress, setDeployProgress] = useState<{
    provider: 'github' | 'cloudflare';
    running: boolean;
    step: string;
    detail: string;
    steps: Array<{ step: string; detail: string }>;
    url?: string;
    message?: string;
    error?: string;
  } | null>(null);

  const [identityModalOpen, setIdentityModalOpen] = useState(false);
  const [cfPublishModalOpen, setCfPublishModalOpen] = useState(false);

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0] || null;
  const activeIndexHtmlFile = files.find((f) => f.path === 'index.html' || f.path === 'preview/index.html');
  const activeSiteIdentity = extractSiteIdentity(
    activeIndexHtmlFile?.content || '',
    activeProject?.name || 'Application Web'
  );

  const refreshInfra = useCallback(async () => {
    try {
      const currentUser = auth.currentUser;
      if (currentUser) {
        const headers = await getAuthHeaders();
        const resp = await fetch('/api/infra/status/me', { headers });
        if (resp.ok) {
          setInfraStatus(await resp.json());
          return;
        }
      }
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
          void refreshInfra();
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
  }, [loadSelectedProject, refreshInfra, refreshResources]);

  const handleSelectProject = async (projectId: string) => {
    if (!firebaseUser) return;
    setActiveProjectId(projectId);
    await loadSelectedProject(firebaseUser.uid, projectId);
  };

  const runDirectDeployStream = useCallback(
    async (
      provider: 'github' | 'cloudflare',
      overrideSlug?: string,
      overrideFiles?: Array<{ path: string; content: string }>,
      siteMeta?: { title?: string; description?: string; faviconDataUrl?: string }
    ): Promise<{ ok: boolean; url?: string; slug?: string; error?: string }> => {
      if (!firebaseUser || !activeProject || deployProgress?.running) {
        return { ok: false, error: 'Déploiement déjà en cours ou projet non chargé.' };
      }
      const filesToSend =
        overrideFiles && overrideFiles.length > 0
          ? overrideFiles
          : files.map((f) => ({ path: f.path, content: f.content }));
      if (filesToSend.length === 0) {
        const msg = "Générez d'abord un site web avec ASSANE AI avant de déployer.";
        setDeployProgress({
          provider,
          running: false,
          step: 'Vérification',
          detail: '',
          steps: [],
          error: msg,
        });
        return { ok: false, error: msg };
      }

      const targetSlug = (overrideSlug ?? activeProject.slug).trim() || activeProject.slug;
      const initialStep =
        provider === 'github' ? 'Préparation GitHub' : 'Préparation';
      setDeployProgress({
        provider,
        running: true,
        step: initialStep,
        detail: 'Connexion au serveur de déploiement...',
        steps: [{ step: initialStep, detail: 'Connexion au serveur de déploiement...' }],
      });

      try {
        const headers = await getAuthHeaders();
        const endpoint =
          provider === 'github' ? '/api/deploy/github' : '/api/deploy/cloudflare';
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            projectId: activeProject.id,
            slug: targetSlug,
            projectName: targetSlug,
            files: filesToSend,
            ...(provider === 'cloudflare' && siteMeta ? { siteMeta } : {}),
          }),
        });

        const contentType = resp.headers.get('content-type') || '';
        if (!contentType.includes('ndjson')) {
          const data = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
          throw new Error(
            resp.status === 405
              ? `Méthode HTTP 405 refusée sur ${endpoint}. Vérifiez que le serveur est à jour.`
              : data.error || data.message || `Échec déploiement (HTTP ${resp.status}).`
          );
        }

        const reader = resp.body?.getReader();
        if (!reader) {
          throw new Error('Flux de progression indisponible.');
        }
        const decoder = new TextDecoder();
        let buffer = '';
        let finalResult: {
          ok?: boolean;
          url?: string;
          repoUrl?: string;
          message?: string;
          error?: string;
        } | null = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;
            try {
              const evt = JSON.parse(line);
              if (evt.type === 'progress') {
                setDeployProgress((prev) => {
                  const baseSteps = prev ? [...prev.steps] : [];
                  const last = baseSteps[baseSteps.length - 1];
                  if (last && last.step === evt.step) {
                    baseSteps[baseSteps.length - 1] = { step: evt.step, detail: evt.detail || '' };
                  } else {
                    baseSteps.push({ step: evt.step, detail: evt.detail || '' });
                  }
                  return {
                    provider,
                    running: true,
                    step: evt.step || '',
                    detail: evt.detail || '',
                    steps: baseSteps,
                  };
                });
              } else if (evt.type === 'result') {
                finalResult = evt;
              }
            } catch {
              // Ignore malformed partial chunk
            }
          }
        }

        if (buffer.trim()) {
          try {
            const evt = JSON.parse(buffer.trim());
            if (evt.type === 'result') finalResult = evt;
          } catch {
            // ignore
          }
        }

        if (!finalResult || !finalResult.ok) {
          throw new Error(
            finalResult?.error ||
              finalResult?.message ||
              `Échec du déploiement ${provider === 'github' ? 'GitHub' : 'Cloudflare Pages'}.`
          );
        }

        const targetUrl = finalResult.url || finalResult.repoUrl || '';
        setDeployProgress((prev) => ({
          provider,
          running: false,
          step: 'Terminé',
          detail: finalResult?.message || 'Opération réussie.',
          steps: prev
            ? [...prev.steps, { step: 'Terminé', detail: finalResult?.message || 'En ligne.' }]
            : [{ step: 'Terminé', detail: finalResult?.message || 'En ligne.' }],
          url: targetUrl,
          message: finalResult?.message,
        }));

        if (provider === 'cloudflare' && targetUrl) {
          await updateProjectStatus(activeProject.id, {
            status: 'deployed',
            webUrl: targetUrl,
          }).catch(() => {});
          if (targetSlug !== activeProject.slug) {
            await updateProjectMeta(activeProject.id, { slug: targetSlug }).catch(() => {});
          }
          setProjects((prev) =>
            prev.map((p) =>
              p.id === activeProject.id
                ? { ...p, slug: targetSlug, status: 'deployed', webUrl: targetUrl }
                : p
            )
          );
        }

        const op = await recordOperationLog(firebaseUser.uid, activeProject.id, {
          kind: 'deploy',
          status: 'success',
          summary:
            provider === 'github'
              ? `Export GitHub (${targetSlug})`
              : `Déploiement Cloudflare Pages (${targetSlug})`,
          logs: `${finalResult.message || ''}\n${targetUrl}`.trim(),
          version: activeProject.apkVersion || '1.0.0',
        }).catch(() => null);
        if (op) setOperations((prev) => [op, ...prev]);
        void refreshInfra();
        return { ok: true, url: targetUrl, slug: targetSlug };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Erreur réseau lors du déploiement.';
        setDeployProgress((prev) => ({
          provider,
          running: false,
          step: 'Erreur',
          detail: message,
          steps: prev ? prev.steps : [],
          error: message,
        }));
        return { ok: false, error: message };
      }
    },
    [activeProject, deployProgress?.running, files, firebaseUser, refreshInfra]
  );

  const handleRenameProjectSite = useCallback(
    async (newName: string, newSlug: string) => {
      if (!activeProject) return;
      const cleanName = newName.trim() || activeProject.name;
      const cleanSlug =
        newSlug
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-+|-+$/g, '') || activeProject.slug;
      await updateProjectMeta(activeProject.id, { name: cleanName, slug: cleanSlug });
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id ? { ...p, name: cleanName, slug: cleanSlug } : p
        )
      );
    },
    [activeProject]
  );

  const handleSaveSiteIdentity = useCallback(
    async (payload: { name: string; slug: string; title: string; faviconHref: string }) => {
      if (!firebaseUser || !activeProject) return;
      await updateProjectMeta(activeProject.id, {
        name: payload.name,
        slug: payload.slug,
      });
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id ? { ...p, name: payload.name, slug: payload.slug } : p
        )
      );

      const targetPath = activeIndexHtmlFile?.path || 'index.html';
      const updatedHtml = applySiteIdentityToHtml(activeIndexHtmlFile?.content || '', {
        title: payload.title,
        faviconHref: payload.faviconHref || undefined,
      });
      const saved = await upsertProjectFile(
        firebaseUser.uid,
        activeProject.id,
        targetPath,
        'html',
        updatedHtml
      );
      setFiles((prev) => {
        const exists = prev.some((f) => f.id === saved.id || f.path === saved.path);
        return exists
          ? prev.map((f) => (f.id === saved.id || f.path === saved.path ? saved : f))
          : [...prev, saved];
      });
    },
    [activeIndexHtmlFile, activeProject, firebaseUser]
  );

  const handlePublishCloudflareFromModal = useCallback(
    async (payload: CloudflarePublishPayload) => {
      if (!firebaseUser || !activeProject) {
        return { ok: false, error: 'Aucun projet actif sélectionné.' };
      }

      await updateProjectMeta(activeProject.id, {
        name: payload.name,
        slug: payload.slug,
      });
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id ? { ...p, name: payload.name, slug: payload.slug } : p
        )
      );

      const targetPath = activeIndexHtmlFile?.path || 'index.html';
      const hasUploadedIcon = Boolean(payload.faviconHref && payload.faviconHref.trim());
      // Always reference physical /favicon.png in index.html (never giant inline Base64 that can trigger Vite eof-in-tag)
      const safeIndexFaviconHref = hasUploadedIcon
        ? payload.faviconHref.startsWith('data:')
          ? '/favicon.png'
          : payload.faviconHref
        : undefined;
      const updatedHtml = applySiteIdentityToHtml(activeIndexHtmlFile?.content || '', {
        title: payload.title,
        description: payload.description || undefined,
        faviconHref: safeIndexFaviconHref,
        ogImageHref:
          hasUploadedIcon && payload.faviconHref.startsWith('data:')
            ? `https://${payload.slug}.pages.dev/favicon.png`
            : payload.faviconHref || undefined,
      });

      const saved = await upsertProjectFile(
        firebaseUser.uid,
        activeProject.id,
        targetPath,
        'html',
        updatedHtml
      );

      const freshFilesMap = new Map<string, string>();
      for (const f of files) {
        freshFilesMap.set(f.path, f.content);
      }
      freshFilesMap.set(saved.path, saved.content);

      setFiles((prev) => {
        const exists = prev.some((f) => f.id === saved.id || f.path === saved.path);
        return exists
          ? prev.map((f) => (f.id === saved.id || f.path === saved.path ? saved : f))
          : [...prev, saved];
      });

      const freshFilesArray = Array.from(freshFilesMap.entries()).map(([path, content]) => ({
        path,
        content,
      }));

      return runDirectDeployStream('cloudflare', payload.slug, freshFilesArray, {
        title: payload.title,
        description: payload.description,
        faviconDataUrl: payload.faviconHref || undefined,
      });
    },
    [activeIndexHtmlFile, activeProject, files, firebaseUser, runDirectDeployStream]
  );

  const handleExportGitHub = useCallback(async () => {
    await runDirectDeployStream('github');
  }, [runDirectDeployStream]);
  const handleDeployCloudflare = useCallback(
    (overrideSlug?: string) => runDirectDeployStream('cloudflare', overrideSlug),
    [runDirectDeployStream]
  );
  const handleDeployCloudflareVoid = useCallback(async () => {
    setCfPublishModalOpen(true);
  }, []);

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
    return saved;
  };



  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] text-slate-600 flex items-center justify-center text-sm">
        Initialisation de votre espace Assane AI Studio...
      </div>
    );
  }

  if (!firebaseUser) {
    return <AuthGate infraStatus={infraStatus} />;
  }

  const handleCreateNewProjectQuick = async () => {
    if (!firebaseUser) return;
    const created = await createStarterProject(firebaseUser.uid, {
      name: `Projet ${projects.length + 1}`,
      description: '',
      packagePrefix: settings?.defaultPackagePrefix || 'com.assaneai',
    });
    setProjects((prev) => [created, ...prev]);
    setActiveProjectId(created.id);
    await loadSelectedProject(firebaseUser.uid, created.id);
    setActiveView('assistant');
    setMobileMenuOpen(false);
  };

  const renderDrawerBody = (closeOnPick: boolean) => (
    <div className="flex flex-col h-full bg-white text-slate-800">
      <div className="h-14 px-4 border-b border-slate-100 flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={() => {
            setActiveView('assistant');
            if (closeOnPick) setMobileMenuOpen(false);
          }}
          className="flex items-center gap-2.5 text-left"
        >
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 flex items-center justify-center text-white shadow-xs">
            <Box className="w-4 h-4" />
          </div>
          <span className="font-display font-semibold text-sm text-slate-900">
            Assane AI Studio
          </span>
        </button>
        <button
          type="button"
          onClick={() => (closeOnPick ? setMobileMenuOpen(false) : setDesktopDrawerOpen(false))}
          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
          aria-label="Fermer le menu"
        >
          {closeOnPick ? <X className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        <div className="space-y-1">
          <div className="px-2.5 pb-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            Explore
          </div>
          {[
            { id: 'assistant' as WorkspaceView, label: 'Chat IA', icon: Sparkles },
            { id: 'multimedia' as WorkspaceView, label: 'Images & Médias', icon: ImageIcon },
            { id: 'history' as WorkspaceView, label: 'Historique', icon: History },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveView(item.id);
                  if (closeOnPick) setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-sm rounded-lg transition-colors ${
                  active
                    ? 'bg-slate-100 text-slate-900 font-medium'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="space-y-1">
          <div className="px-2.5 pb-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            Build
          </div>
          <button
            type="button"
            onClick={() => void handleCreateNewProjectQuick()}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 text-sm font-medium text-slate-900 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>New app</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveView('projects');
              if (closeOnPick) setMobileMenuOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-sm rounded-lg transition-colors ${
              activeView === 'projects'
                ? 'bg-slate-100 text-slate-900 font-medium'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <FolderKanban className="w-4 h-4 shrink-0" />
            <span>Mes projets</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveView('editor');
              if (closeOnPick) setMobileMenuOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-sm rounded-lg transition-colors ${
              activeView === 'editor'
                ? 'bg-slate-100 text-slate-900 font-medium'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <FolderTree className="w-4 h-4 shrink-0" />
            <span>Explorateur IDE</span>
          </button>
        </div>

        {projects.length > 1 && (
          <div className="pt-2 border-t border-slate-100 px-1 space-y-1.5">
            <div className="px-1.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              Projet actif
            </div>
            <select
              value={activeProject?.id || ''}
              onChange={(e) => void handleSelectProject(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-indigo-400"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </nav>

      <div className="border-t border-slate-100 px-3 py-2.5 flex items-center justify-around shrink-0">
        <button
          type="button"
          onClick={() => {
            setActiveView('settings');
            if (closeOnPick) setMobileMenuOpen(false);
          }}
          title="Paramètres & Outils"
          className={`p-2 rounded-lg transition-colors ${
            activeView === 'settings' ? 'bg-slate-100 text-slate-900' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Settings className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveView('apis');
            if (closeOnPick) setMobileMenuOpen(false);
          }}
          title="Gestionnaire API"
          className={`p-2 rounded-lg transition-colors ${
            activeView === 'apis' ? 'bg-slate-100 text-slate-900' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <KeyRound className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveView('history');
            if (closeOnPick) setMobileMenuOpen(false);
          }}
          title="Historique"
          className={`p-2 rounded-lg transition-colors ${
            activeView === 'history' ? 'bg-slate-100 text-slate-900' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <History className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-slate-900 flex">
      {/* Desktop Collapsible White Drawer (Image 1) */}
      {desktopDrawerOpen && (
        <aside className="hidden lg:flex w-64 flex-col border-r border-slate-200 bg-white shrink-0 h-screen sticky top-0 z-30 shadow-xs">
          {renderDrawerBody(false)}
        </aside>
      )}

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white border-r border-slate-200 flex flex-col z-10 shadow-xl">
            {renderDrawerBody(true)}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean Light Top Bar (Images 2 & 3) */}
        <header className="h-12 border-b border-slate-200/90 px-3 lg:px-5 flex items-center justify-between gap-4 bg-white shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
              aria-label="Menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setDesktopDrawerOpen((v) => !v)}
              className="hidden lg:inline-flex p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
              aria-label="Afficher le menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            {activeView !== 'assistant' && (
              <button
                type="button"
                onClick={() => setActiveView('assistant')}
                className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Accueil</span>
              </button>
            )}

            {!PRIMARY_SIDEBAR_VIEWS.includes(activeView) && (
              <button
                type="button"
                onClick={() => setActiveView('settings')}
                className="hidden sm:inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap shrink-0"
              >
                <span>{ALL_VIEW_LABELS[activeView]}</span>
              </button>
            )}
          </div>

          {/* Center Project Title */}
          <div className="hidden md:flex items-center gap-2 min-w-0">
            {projects.length > 1 ? (
              <select
                value={activeProject?.id || ''}
                onChange={(e) => void handleSelectProject(e.target.value)}
                className="px-3 py-1 text-xs font-medium bg-slate-50 border border-slate-200 rounded-full text-slate-700 focus:outline-none focus:border-indigo-400"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-xs font-medium text-slate-700 truncate max-w-[260px]">
                {activeProject ? activeProject.name : 'Assane AI Studio'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {activeProject && (
              <button
                type="button"
                onClick={() => setIdentityModalOpen(true)}
                title="Paramètres du site : nom, slug Cloudflare, titre d’onglet (<title>) et icône (favicon)"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 rounded-full whitespace-nowrap transition-colors"
              >
                {activeSiteIdentity.faviconHref ? (
                  <img
                    src={activeSiteIdentity.faviconHref}
                    alt="Favicon"
                    className="w-3.5 h-3.5 rounded-sm object-cover shrink-0"
                  />
                ) : (
                  <Globe className="w-3.5 h-3.5 text-indigo-600" />
                )}
                <span className="hidden lg:inline">Identité</span>
              </button>
            )}
            {!aiGenerating && files.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => void handleExportGitHub()}
                  disabled={Boolean(deployProgress?.running)}
                  title="Exporter vers GitHub"
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 text-xs font-medium bg-white hover:bg-slate-100 disabled:opacity-60 border border-slate-200 text-slate-800 rounded-full whitespace-nowrap transition-colors"
                >
                  {deployProgress?.running && deployProgress.provider === 'github' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Github className="w-3.5 h-3.5 text-slate-700" />
                  )}
                  <span className="hidden xl:inline">Exporter vers GitHub</span>
                  <span className="xl:hidden">GitHub</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCfPublishModalOpen(true)}
                  disabled={Boolean(deployProgress?.running)}
                  title="Publier le site sur Cloudflare Pages"
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 text-xs font-medium bg-orange-50 hover:bg-orange-100 disabled:opacity-60 border border-orange-200 text-orange-900 rounded-full whitespace-nowrap transition-colors"
                >
                  {deployProgress?.running && deployProgress.provider === 'cloudflare' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Cloud className="w-3.5 h-3.5 text-orange-600" />
                  )}
                  <span className="hidden xl:inline">Déployer sur Cloudflare</span>
                  <span className="xl:hidden">Déployer</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleAutoPublish()}
                  disabled={publishing}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold bg-amber-50 hover:bg-amber-100 disabled:opacity-60 border border-amber-200 text-amber-900 rounded-full whitespace-nowrap transition-colors"
                >
                  {publishing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Rocket className="w-3.5 h-3.5 text-amber-700" />
                  )}
                  <span>{publishing ? 'Publication...' : 'Publier'}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setActiveView('settings')}
              title="Paramètres & Outils"
              aria-label="Paramètres"
              className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors ${
                activeView === 'settings'
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Live GitHub / Cloudflare Step-by-Step Deployment Progress Panel */}
        {deployProgress && (
          <div className="border-b border-slate-200 bg-slate-50 px-4 lg:px-6 py-2.5 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {deployProgress.running ? (
                  <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin shrink-0" />
                ) : deployProgress.error ? (
                  <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                )}
                <span className="font-semibold text-slate-900 shrink-0">
                  {deployProgress.provider === 'github' ? 'Export GitHub' : 'Déploiement Cloudflare Pages'}
                </span>
                <span className="text-slate-500 truncate">
                  {deployProgress.error ? deployProgress.error : `${deployProgress.step}${deployProgress.detail ? ` · ${deployProgress.detail}` : ''}`}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {deployProgress.url && (
                  <a
                    href={deployProgress.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-md"
                  >
                    <span>Ouvrir le site en direct</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {deployProgress.error && (
                  <button
                    type="button"
                    onClick={() => setActiveView('settings')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 rounded-md"
                  >
                    <KeyRound className="w-3 h-3 text-indigo-600" />
                    <span>Paramètres API</span>
                  </button>
                )}
                {!deployProgress.running && (
                  <button
                    type="button"
                    onClick={() => setDeployProgress(null)}
                    aria-label="Fermer"
                    className="p-1 text-slate-400 hover:text-slate-700 rounded"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            {deployProgress.steps.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {deployProgress.steps.map((s, idx) => {
                  const isCurrent = deployProgress.running && idx === deployProgress.steps.length - 1;
                  return (
                    <span
                      key={`${s.step}-${idx}`}
                      title={s.detail}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border ${
                        isCurrent
                          ? 'bg-indigo-50 border-indigo-200 text-indigo-700 font-medium'
                          : 'bg-white border-slate-200 text-slate-600'
                      }`}
                    >
                      <span>{s.step}</span>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Automatic Publication Result Bar with Copier & Modifier */}
        {publishResult && (
          <div className="border-b border-slate-200 bg-amber-50/60 px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            {publishResult.error ? (
              <span className="text-rose-700 font-medium">{publishResult.error}</span>
            ) : (
              <div className="flex flex-wrap items-center gap-2.5 min-w-0 flex-1">
                <span className="text-emerald-700 font-semibold shrink-0">Site publié :</span>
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
                      className="px-2.5 py-1 text-xs font-mono bg-white border border-indigo-300 rounded text-slate-900 focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="submit"
                      disabled={publishing}
                      className="px-2.5 py-1 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded"
                    >
                      {publishing ? '...' : 'Enregistrer & Republier'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingPublishSlug(false)}
                      className="px-2 py-1 text-xs text-slate-500 hover:text-slate-900"
                    >
                      Annuler
                    </button>
                  </form>
                ) : (
                  <a
                    href={publishResult.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-indigo-700 hover:text-indigo-900 truncate"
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-md"
                  >
                    {copiedPublishUrl ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        <span>Copié</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3 text-indigo-600" />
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-md"
                  >
                    <Pencil className="w-3 h-3 text-indigo-600" />
                    <span>Modifier</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setPublishResult(null)}
                title="Fermer"
                className="p-1 text-slate-400 hover:text-slate-900"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Active Viewport */}
        <main className={`flex-1 overflow-y-auto bg-[#F8F9FA] ${activeView === 'assistant' || activeView === 'editor' ? 'p-0' : 'p-4 lg:p-6'}`}>
          {loadingWorkspace ? (
            <div className="py-16 text-center text-sm text-slate-500">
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



              {activeView === 'multimedia' && (
                <ImageStudioView
                  project={activeProject}
                  onOpenWithPrompt={(p) => {
                    setPendingChatPrompt(p);
                    setActiveView('assistant');
                  }}
                  onNavigateView={setActiveView}
                />
              )}

              {activeView === 'education' && (
                <EducationHubView
                  onOpenWithPrompt={(p) => {
                    setPendingChatPrompt(p);
                    setActiveView('assistant');
                  }}
                />
              )}

              {activeView === 'assistant' && activeProject && (
                <AssistantWorkspace
                  userId={firebaseUser.uid}
                  project={activeProject}
                  projects={projects}
                  onSelectProject={handleSelectProject}
                  onOpenProjectsManager={() => setActiveView('projects')}
                  files={files}
                  tables={tables}
                  branding={branding}
                  conversations={conversations}
                  activeConversationId={activeConversationId}
                  messages={messages}
                  preferredEngine={settings?.preferredAiEngine || 'auto'}
                  autoTestOnGenerate={settings?.autoTestOnGenerate ?? true}
                  initialPrompt={pendingChatPrompt}
                  onClearInitialPrompt={() => setPendingChatPrompt('')}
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
                  onQuickPublish={() => handleAutoPublish()}
                  onExportGitHub={handleExportGitHub}
                  onDeployCloudflare={handleDeployCloudflare}
                  onRenameProjectSite={handleRenameProjectSite}
                  deployBusy={Boolean(deployProgress?.running)}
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
                  branding={branding}
                  operations={operations}
                  preferredEngine={settings?.preferredAiEngine || 'auto'}
                  onOpenAssistant={() => setActiveView('assistant')}
                  onRunAgentTool={handleRunAgentToolForActive}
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
                    clearLoopProject(activeProject.id);
                    try {
                      const headers = await getAuthHeaders();
                      await fetch(`/api/workspace/reset/${encodeURIComponent(activeProject.id)}`, {
                        method: 'DELETE',
                        headers,
                      });
                    } catch {
                      // Non-blocking: Firestore & local state still reset cleanly
                    }
                    const seeded = await Promise.all(
                      Object.entries(STARTER_TEMPLATE_FILES).map(([filePath, content]) =>
                        upsertProjectFile(
                          firebaseUser.uid,
                          activeProject.id,
                          filePath,
                          inferStarterFileLanguage(filePath),
                          content
                        )
                      )
                    );
                    setFiles(seeded);
                  }}
                />
              )}

              {activeView === 'branding' && activeProject && (
                <BrandStudio
                  project={activeProject}
                  branding={branding}
                  preferredEngine={settings?.preferredAiEngine || 'auto'}
                  onOpenImageStudio={() => setActiveView('multimedia')}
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
                  onExportGitHub={handleExportGitHub}
                  onDeployCloudflare={handleDeployCloudflareVoid}
                  deployBusy={Boolean(deployProgress?.running)}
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
                  projects={projects}
                  hostedSites={hostedSites}
                  onNavigateView={(view) => setActiveView(view)}
                  onEditProjectInStudio={async (projectId) => {
                    if (projectId !== activeProject?.id) {
                      await handleSelectProject(projectId);
                    }
                    setActiveView('assistant');
                  }}
                  onRedeploySite={async (projectId) => {
                    if (projectId !== activeProject?.id) {
                      await handleSelectProject(projectId);
                    }
                    setCfPublishModalOpen(true);
                  }}
                  onDeleteHostedSite={async (site) => {
                    await deleteHostedSite(firebaseUser.uid, site.id);
                    setHostedSites((prev) => prev.filter((s) => s.id !== site.id));
                  }}
                  onIntegrationsUpdated={refreshInfra}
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
      {activeProject && (
        <SiteIdentityModal
          open={identityModalOpen}
          onClose={() => setIdentityModalOpen(false)}
          projectName={activeProject.name}
          projectSlug={activeProject.slug}
          indexHtmlContent={activeIndexHtmlFile?.content || ''}
          onSave={handleSaveSiteIdentity}
        />
      )}
      {activeProject && (
        <CloudflarePublishModal
          open={cfPublishModalOpen}
          onClose={() => setCfPublishModalOpen(false)}
          projectName={activeProject.name}
          projectSlug={activeProject.slug}
          indexHtmlContent={activeIndexHtmlFile?.content || ''}
          existingLiveUrl={activeProject.webUrl}
          filesCount={files.length}
          progress={
            deployProgress && deployProgress.provider === 'cloudflare'
              ? {
                  running: deployProgress.running,
                  step: deployProgress.step,
                  detail: deployProgress.detail,
                  url: deployProgress.url,
                  message: deployProgress.message,
                  error: deployProgress.error,
                }
              : null
          }
          onPublish={handlePublishCloudflareFromModal}
        />
      )}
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
