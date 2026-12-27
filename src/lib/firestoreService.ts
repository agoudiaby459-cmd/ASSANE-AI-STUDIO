import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import {
  inferStarterFileLanguage,
  STARTER_TEMPLATE_FILES,
} from './starterTemplate.ts';
import type {
  ApiConnection,
  ChatMessage,
  CollaborativeMissionDoc,
  CollaborativeMissionTaskDoc,
  Conversation,
  HostedSite,
  HostingLog,
  OperationLog,
  Project,
  ProjectBranding,
  ProjectFile,
  ProjectSnapshot,
  ProjectTable,
  SnapshotFile,
  UserProfile,
  UserSettings,
} from '../types.ts';
import { buildClientDefaultLogoSvg } from './iconExporter.ts';

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function slugifyName(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'mon-projet'
  );
}

export function filePathToId(filePath: string): string {
  return filePath.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

const utf8Encoder = new TextEncoder();

export function truncateUtf8Bytes(raw: string, maxBytes: number): string {
  const input = typeof raw === 'string' ? raw : String(raw || '');
  if (!input || maxBytes <= 0) return '';
  if (utf8Encoder.encode(input).length <= maxBytes) return input;
  let bytes = 0;
  let out = '';
  for (const ch of input) {
    const chBytes = utf8Encoder.encode(ch).length;
    if (bytes + chBytes > maxBytes) break;
    out += ch;
    bytes += chBytes;
  }
  return out;
}

export async function ensureUserProfileAndSettings(user: User): Promise<{
  profile: UserProfile;
  settings: UserSettings;
}> {
  const userPath = `users/${user.uid}`;
  const settingsPath = `userSettings/${user.uid}`;
  try {
    const userRef = doc(db, 'users', user.uid);
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      const profile: UserProfile = {
        uid: user.uid,
        email: (user.email || 'utilisateur@assane.ai').slice(0, 200),
        displayName: (user.displayName || user.email?.split('@')[0] || 'Créateur ASSANE').slice(0, 120),
        ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 500) } : {}),
        role: 'member',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(userRef, profile);
    } else {
      await updateDoc(userRef, {
        displayName: (user.displayName || user.email?.split('@')[0] || 'Créateur ASSANE').slice(0, 120),
        email: (user.email || 'utilisateur@assane.ai').slice(0, 200),
        ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 500) } : {}),
        updatedAt: serverTimestamp(),
      });
    }

    const settingsRef = doc(db, 'userSettings', user.uid);
    const settingsSnap = await getDoc(settingsRef);
    let settings: UserSettings;
    if (!settingsSnap.exists()) {
      settings = {
        ownerId: user.uid,
        preferredAiEngine: 'auto',
        defaultPackagePrefix: 'com.assaneai',
        autoTestOnGenerate: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(settingsRef, settings);
    } else {
      settings = settingsSnap.data() as UserSettings;
    }

    const finalSnap = await getDoc(userRef);
    return {
      profile: finalSnap.data() as UserProfile,
      settings,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${userPath} / ${settingsPath}`);
  }
}

export async function updateUserSettingsDoc(
  uid: string,
  updates: Pick<UserSettings, 'preferredAiEngine' | 'defaultPackagePrefix' | 'autoTestOnGenerate'>
): Promise<void> {
  const path = `userSettings/${uid}`;
  try {
    await updateDoc(doc(db, 'userSettings', uid), {
      preferredAiEngine: updates.preferredAiEngine,
      defaultPackagePrefix: updates.defaultPackagePrefix.slice(0, 80),
      autoTestOnGenerate: Boolean(updates.autoTestOnGenerate),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

function getTimestampMillis(ts: unknown): number {
  if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export async function listUserProjects(uid: string): Promise<Project[]> {
  const path = 'projects';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as Project)
      .sort((a, b) => getTimestampMillis(b.updatedAt) - getTimestampMillis(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createStarterProject(
  uid: string,
  input: { name: string; description: string; packagePrefix: string }
): Promise<Project> {
  const projectId = makeSafeId('proj');
  const slug = slugifyName(input.name);
  const cleanPrefix = input.packagePrefix.replace(/[^a-z0-9.]/gi, '').toLowerCase() || 'com.assaneai';
  const pkgSuffix = slug.replace(/-/g, '') || 'app';
  const packageId = `${cleanPrefix}.${pkgSuffix}`.slice(0, 120);

  const starterSvg = buildClientDefaultLogoSvg(input.name, '#6366F1', '#3B82F6', '#0B0F19', 'geometric');

  const starterEntries = Object.entries(STARTER_TEMPLATE_FILES);
  const projectDoc: Project = {
    id: projectId,
    ownerId: uid,
    name: input.name.slice(0, 100),
    slug,
    description: input.description.slice(0, 1000),
    packageId,
    status: 'draft',
    apkVersion: '1.0.0',
    fileCount: starterEntries.length,
    tableCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'projects', projectId), projectDoc);

    const brandingDoc: ProjectBranding = {
      ownerId: uid,
      projectId,
      appName: input.name.slice(0, 80),
      tagline: (input.description || 'Application Web').slice(0, 140),
      primaryColor: '#6366F1',
      secondaryColor: '#3B82F6',
      backgroundColor: '#0B0F19',
      iconStyle: 'geometric',
      logoSvg: starterSvg,
      customLogoDataUrl: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'projects', projectId, 'branding', 'main'), brandingDoc);

    // Seed all essential Starter Template files (index.html, src/main.tsx, src/App.tsx, src/index.css, package.json, configs)
    await Promise.all(
      starterEntries.map(([filePath, content]) => {
        const fileDocId = makeSafeId('file');
        return setDoc(doc(db, 'projects', projectId, 'files', fileDocId), {
          ownerId: uid,
          projectId,
          path: filePath,
          language: inferStarterFileLanguage(filePath),
          content,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      })
    );

    const convId = makeSafeId('conv');
    await setDoc(doc(db, 'projects', projectId, 'conversations', convId), {
      ownerId: uid,
      projectId,
      title: 'Session initiale',
      agentMode: 'orchestrator',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const snap = await getDoc(doc(db, 'projects', projectId));
    return snap.data() as Project;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `projects/${projectId}`);
  }
}

export async function deleteProjectDoc(projectId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'projects', projectId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `projects/${projectId}`);
  }
}

export async function updateProjectMeta(
  projectId: string,
  updates: Partial<Pick<Project, 'name' | 'slug' | 'description' | 'packageId'>>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'projects', projectId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `projects/${projectId}`);
  }
}

export async function updateProjectStatus(
  projectId: string,
  updates: Partial<Pick<Project, 'status' | 'webUrl' | 'apiUrl' | 'apkVersion' | 'fileCount' | 'tableCount'>>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'projects', projectId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `projects/${projectId}`);
  }
}

export async function loadProjectWorkspace(uid: string, projectId: string): Promise<{
  files: ProjectFile[];
  branding: ProjectBranding | null;
  tables: ProjectTable[];
  conversations: Conversation[];
  operations: OperationLog[];
}> {
  try {
    const [filesSnap, brandSnap, tablesSnap, convsSnap, opsSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'projects', projectId, 'files'),
          where('ownerId', '==', uid),
          limit(1000)
        )
      ),
      getDoc(doc(db, 'projects', projectId, 'branding', 'main')),
      getDocs(
        query(
          collection(db, 'projects', projectId, 'tables'),
          where('ownerId', '==', uid),
          limit(50)
        )
      ),
      getDocs(
        query(
          collection(db, 'projects', projectId, 'conversations'),
          where('ownerId', '==', uid),
          limit(20)
        )
      ),
      getDocs(
        query(
          collection(db, 'projects', projectId, 'operations'),
          where('ownerId', '==', uid),
          limit(25)
        )
      ),
    ]);

    let loadedFiles = filesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectFile, 'id'>) }));
    let loadedTables = tablesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectTable, 'id'>) }));

    // Clean up any leftover pre-programmed starter boilerplate files & starter table
    const starterFileIds = new Set(
      loadedFiles
        .filter(
          (f) =>
            (f.path === 'preview/index.html' &&
              (f.content.includes('prête à être personnalisée avec ASSANE AI') ||
                f.content.includes('Bienvenue dans votre espace ASSANE AI'))) ||
            (f.path === 'src/App.tsx' &&
              (f.content.includes('Application créée avec ASSANE AI') ||
                f.content.includes('Modifiez ce composant ou demandez à ASSANE AI'))) ||
            (f.path === 'sql/schema.sql' &&
              f.content.includes('CREATE TABLE IF NOT EXISTS app_items'))
        )
        .map((f) => f.id)
    );
    const starterTableIds = new Set(
      loadedTables
        .filter((t) => t.name === 'app_items' && t.description === 'Table principale initiale du projet')
        .map((t) => t.id)
    );

    if (starterFileIds.size > 0 || starterTableIds.size > 0) {
      await Promise.all([
        ...[...starterFileIds].map((id) => deleteDoc(doc(db, 'projects', projectId, 'files', id))),
        ...[...starterTableIds].map((id) => deleteDoc(doc(db, 'projects', projectId, 'tables', id))),
      ]);
      loadedFiles = loadedFiles.filter((f) => !starterFileIds.has(f.id));
      loadedTables = loadedTables.filter((t) => !starterTableIds.has(t.id));
      updateDoc(doc(db, 'projects', projectId), {
        fileCount: loadedFiles.length,
        tableCount: loadedTables.length,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    return {
      files: loadedFiles,
      branding: brandSnap.exists() ? (brandSnap.data() as ProjectBranding) : null,
      tables: loadedTables,
      conversations: convsSnap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Conversation, 'id'>),
        }))
        .sort((a, b) => getTimestampMillis(b.updatedAt) - getTimestampMillis(a.updatedAt)),
      operations: opsSnap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<OperationLog, 'id'>),
        }))
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt)),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `projects/${projectId}`);
  }
}

export async function upsertProjectFile(
  uid: string,
  projectId: string,
  filePath: string,
  language: string,
  content: string
): Promise<ProjectFile> {
  const safePath = truncateUtf8Bytes((filePath || 'untitled.txt').trim(), 240) || 'untitled.txt';
  const safeLanguage = truncateUtf8Bytes((language || 'txt').trim(), 30) || 'txt';
  const safeContent = typeof content === 'string' ? truncateUtf8Bytes(content, 195000) : '';
  const fileId = filePathToId(safePath) || makeSafeId('file');
  const ref = doc(db, 'projects', projectId, 'files', fileId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        path: safePath,
        language: safeLanguage,
        content: safeContent,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        projectId,
        path: safePath,
        language: safeLanguage,
        content: safeContent,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const updated = await getDoc(ref);
    return { id: updated.id, ...(updated.data() as Omit<ProjectFile, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `projects/${projectId}/files/${fileId}`);
  }
}

export async function deleteProjectFile(projectId: string, fileId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'projects', projectId, 'files', fileId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `projects/${projectId}/files/${fileId}`);
  }
}

export async function deleteAllProjectFiles(projectId: string, fileIds: string[]): Promise<void> {
  try {
    await Promise.all(fileIds.map((id) => deleteDoc(doc(db, 'projects', projectId, 'files', id))));
    await updateDoc(doc(db, 'projects', projectId), {
      fileCount: 0,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `projects/${projectId}/files`);
  }
}

export async function saveProjectBranding(
  uid: string,
  projectId: string,
  branding: Omit<ProjectBranding, 'ownerId' | 'projectId' | 'createdAt' | 'updatedAt'>
): Promise<ProjectBranding> {
  const ref = doc(db, 'projects', projectId, 'branding', 'main');
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        appName: branding.appName.slice(0, 80),
        tagline: branding.tagline.slice(0, 140),
        primaryColor: branding.primaryColor.slice(0, 20),
        secondaryColor: branding.secondaryColor.slice(0, 20),
        backgroundColor: branding.backgroundColor.slice(0, 20),
        iconStyle: branding.iconStyle,
        logoSvg: branding.logoSvg.slice(0, 50000),
        customLogoDataUrl: branding.customLogoDataUrl.slice(0, 200000),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        projectId,
        ...branding,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const snap = await getDoc(ref);
    return snap.data() as ProjectBranding;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `projects/${projectId}/branding/main`);
  }
}

export async function upsertProjectTable(
  uid: string,
  projectId: string,
  table: Omit<ProjectTable, 'id' | 'ownerId' | 'projectId' | 'createdAt' | 'updatedAt'>
): Promise<ProjectTable> {
  const safeName = (table.name || 'table').trim().slice(0, 80) || 'table';
  const safeDescription = String(table.description || '').slice(0, 300);
  const safeColumns = Array.isArray(table.columns)
    ? table.columns
        .filter((c) => Boolean(c && typeof c === 'object' && !Array.isArray(c)))
        .slice(0, 30)
    : [];
  const safeSampleRows = Array.isArray(table.sampleRows)
    ? table.sampleRows
        .filter((r) => Boolean(r && typeof r === 'object' && !Array.isArray(r)))
        .slice(0, 20)
    : [];
  const safeSql = String(table.sqlMigration || '').slice(0, 20000);

  const tableId = filePathToId(safeName) || makeSafeId('tbl');
  const ref = doc(db, 'projects', projectId, 'tables', tableId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        name: safeName,
        description: safeDescription,
        columns: safeColumns,
        sampleRows: safeSampleRows,
        sqlMigration: safeSql,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        projectId,
        name: safeName,
        description: safeDescription,
        columns: safeColumns,
        sampleRows: safeSampleRows,
        sqlMigration: safeSql,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const snap = await getDoc(ref);
    return { id: snap.id, ...(snap.data() as Omit<ProjectTable, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `projects/${projectId}/tables/${tableId}`);
  }
}

export async function deleteProjectTable(projectId: string, tableId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'projects', projectId, 'tables', tableId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `projects/${projectId}/tables/${tableId}`);
  }
}

export async function createConversation(
  uid: string,
  projectId: string,
  title: string,
  agentMode: string
): Promise<Conversation> {
  const convId = makeSafeId('conv');
  const ref = doc(db, 'projects', projectId, 'conversations', convId);
  try {
    await setDoc(ref, {
      ownerId: uid,
      projectId,
      title: title.slice(0, 140),
      agentMode: agentMode.slice(0, 40),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const snap = await getDoc(ref);
    return { id: snap.id, ...(snap.data() as Omit<Conversation, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `projects/${projectId}/conversations/${convId}`);
  }
}

export async function renameConversation(
  projectId: string,
  conversationId: string,
  title: string
): Promise<void> {
  const ref = doc(db, 'projects', projectId, 'conversations', conversationId);
  try {
    await updateDoc(ref, {
      title: title.trim().slice(0, 140) || 'Discussion ASSANE AI',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, ref.path);
  }
}

export async function deleteConversation(
  uid: string,
  projectId: string,
  conversationId: string
): Promise<void> {
  const convRef = doc(db, 'projects', projectId, 'conversations', conversationId);
  try {
    const msgsSnap = await getDocs(
      query(
        collection(db, 'projects', projectId, 'conversations', conversationId, 'messages'),
        where('ownerId', '==', uid),
        limit(100)
      )
    );
    await Promise.all(msgsSnap.docs.map((d) => deleteDoc(d.ref)));
    await deleteDoc(convRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, convRef.path);
  }
}

export async function loadConversationMessages(
  uid: string,
  projectId: string,
  conversationId: string
): Promise<ChatMessage[]> {
  const path = `projects/${projectId}/conversations/${conversationId}/messages`;
  try {
    const q = query(
      collection(db, 'projects', projectId, 'conversations', conversationId, 'messages'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) }))
      .sort((a, b) => getTimestampMillis(a.createdAt) - getTimestampMillis(b.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function appendConversationMessage(
  uid: string,
  projectId: string,
  conversationId: string,
  message: { role: 'user' | 'assistant' | 'system'; agent: string; content: string; artifactsCount: number }
): Promise<ChatMessage> {
  const msgId = makeSafeId('msg');
  const ref = doc(db, 'projects', projectId, 'conversations', conversationId, 'messages', msgId);
  const convRef = doc(db, 'projects', projectId, 'conversations', conversationId);
  try {
    await setDoc(ref, {
      ownerId: uid,
      projectId,
      conversationId,
      role: message.role,
      agent: truncateUtf8Bytes((message.agent || 'ASSANE AI').trim(), 50) || 'ASSANE AI',
      content: truncateUtf8Bytes(message.content || 'Réponse ASSANE AI', 95000) || 'Réponse ASSANE AI',
      artifactsCount: Math.max(0, Math.min(2000, message.artifactsCount)),
      createdAt: serverTimestamp(),
    });
    updateDoc(convRef, { updatedAt: serverTimestamp() }).catch(() => {
      // Non-blocking activity timestamp refresh
    });
    const snap = await getDoc(ref);
    return { id: snap.id, ...(snap.data() as Omit<ChatMessage, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, ref.path);
  }
}

const VALID_OP_KINDS = new Set(['build', 'test', 'deploy', 'apk', 'terminal', 'snapshot']);
const VALID_OP_STATUSES = new Set(['running', 'success', 'error', 'blocked']);

export async function recordOperationLog(
  uid: string,
  projectId: string,
  op: Omit<OperationLog, 'id' | 'ownerId' | 'projectId' | 'createdAt' | 'updatedAt'>
): Promise<OperationLog> {
  const opId = makeSafeId('op');
  const ref = doc(db, 'projects', projectId, 'operations', opId);
  const safeKind = VALID_OP_KINDS.has(op.kind) ? op.kind : 'terminal';
  const safeStatus = VALID_OP_STATUSES.has(op.status) ? op.status : 'success';
  const safeSummary = truncateUtf8Bytes((op.summary || 'Opération ASSANE AI').trim(), 280) || 'Opération ASSANE AI';
  const safeLogs = truncateUtf8Bytes(typeof op.logs === 'string' ? op.logs : String(op.logs || ''), 95000);
  const safeVersion = truncateUtf8Bytes(String(op.version || '1.0.0').trim(), 40) || '1.0.0';
  try {
    await setDoc(ref, {
      ownerId: uid,
      projectId,
      kind: safeKind,
      status: safeStatus,
      summary: safeSummary,
      logs: safeLogs,
      version: safeVersion,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const snap = await getDoc(ref);
    return { id: snap.id, ...(snap.data() as Omit<OperationLog, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, ref.path);
  }
}

// ---------- Collaborative Multi-Agent Missions ----------

const VALID_MISSION_STATUSES = new Set([
  'running',
  'completed',
  'partial',
  'failed',
  'cancelled',
]);

function sanitizeMissionId(raw: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || makeSafeId('mission');
}

function sanitizeStringArray(items: unknown[], maxLen: number, maxItemChars = 240): string[] {
  const out: string[] = [];
  for (const item of items.slice(0, maxLen)) {
    const s = truncateUtf8Bytes(String(item || '').trim(), maxItemChars);
    if (s) out.push(s);
  }
  return out;
}

export async function saveCollaborativeMissionDoc(
  uid: string,
  projectId: string,
  mission: {
    missionId: string;
    userRequest: string;
    status: CollaborativeMissionDoc['status'];
    summary: string;
    detectedStack?: string[];
    installedRuntimes?: string[];
    missingRuntimes?: string[];
    playwrightAvailable?: boolean;
    tasks?: CollaborativeMissionTaskDoc[];
    failedTasks?: string[];
    blockedTasks?: string[];
    executedChecks?: string[];
    untestedOrBlocked?: string[];
    repairAttempts?: number;
    totalDurationMs?: number;
    resumedFrom?: string;
  }
): Promise<CollaborativeMissionDoc> {
  const safeMissionId = sanitizeMissionId(mission.missionId);
  const ref = doc(db, 'projects', projectId, 'missions', safeMissionId);
  const safeStatus = VALID_MISSION_STATUSES.has(mission.status) ? mission.status : 'failed';
  const safeTasks: CollaborativeMissionTaskDoc[] = (mission.tasks || []).slice(0, 30).map((t) => ({
    id: sanitizeMissionId(t.id || 'task'),
    role: truncateUtf8Bytes(String(t.role || 'agent'), 40),
    label: truncateUtf8Bytes(String(t.label || t.role || 'Tâche'), 120),
    description: truncateUtf8Bytes(String(t.description || ''), 300),
    readOnly: Boolean(t.readOnly),
    dependsOn: sanitizeStringArray(t.dependsOn || [], 12, 80),
    status: (['pending', 'running', 'completed', 'failed', 'blocked', 'cancelled'].includes(t.status)
      ? t.status
      : 'failed') as CollaborativeMissionTaskDoc['status'],
    ...(t.summary ? { summary: truncateUtf8Bytes(String(t.summary), 400) } : {}),
    ...(t.error ? { error: truncateUtf8Bytes(String(t.error), 400) } : {}),
    ...(Array.isArray(t.blockedBy) && t.blockedBy.length > 0
      ? { blockedBy: sanitizeStringArray(t.blockedBy, 12, 80) }
      : {}),
    ...(typeof t.durationMs === 'number' && Number.isFinite(t.durationMs)
      ? { durationMs: Math.max(0, Math.min(600000, Math.round(t.durationMs))) }
      : {}),
  }));

  const payload: Record<string, unknown> = {
    missionId: safeMissionId,
    ownerId: uid,
    projectId,
    userRequest: truncateUtf8Bytes((mission.userRequest || 'Mission collaborative').trim(), 3800) || 'Mission collaborative',
    status: safeStatus,
    summary: truncateUtf8Bytes(String(mission.summary || ''), 1400),
    detectedStack: sanitizeStringArray(mission.detectedStack || [], 20, 80),
    installedRuntimes: sanitizeStringArray(mission.installedRuntimes || [], 30, 60),
    missingRuntimes: sanitizeStringArray(mission.missingRuntimes || [], 30, 60),
    playwrightAvailable: Boolean(mission.playwrightAvailable),
    tasks: safeTasks,
    failedTasks: sanitizeStringArray(mission.failedTasks || [], 30, 100),
    blockedTasks: sanitizeStringArray(mission.blockedTasks || [], 30, 100),
    executedChecks: sanitizeStringArray(mission.executedChecks || [], 40, 220),
    untestedOrBlocked: sanitizeStringArray(mission.untestedOrBlocked || [], 40, 220),
    repairAttempts: Math.max(0, Math.min(10, Math.round(Number(mission.repairAttempts || 0)))),
    totalDurationMs: Math.max(0, Math.min(600000, Math.round(Number(mission.totalDurationMs || 0)))),
    ...(mission.resumedFrom ? { resumedFrom: sanitizeMissionId(mission.resumedFrom) } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
    const snap = await getDoc(ref);
    return snap.data() as CollaborativeMissionDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, ref.path);
  }
}

export async function listCollaborativeMissionDocs(
  uid: string,
  projectId: string,
  maxItems = 15
): Promise<CollaborativeMissionDoc[]> {
  const path = `projects/${projectId}/missions`;
  try {
    const q = query(
      collection(db, 'projects', projectId, 'missions'),
      where('ownerId', '==', uid),
      limit(Math.max(1, Math.min(50, maxItems)))
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as CollaborativeMissionDoc)
      .sort((a, b) => getTimestampMillis(b.updatedAt) - getTimestampMillis(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// ---------- Project Snapshots & Version Backups ----------

export async function listProjectSnapshots(
  uid: string,
  projectId: string
): Promise<ProjectSnapshot[]> {
  const path = `projects/${projectId}/snapshots`;
  try {
    const q = query(
      collection(db, 'projects', projectId, 'snapshots'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectSnapshot, 'id'>) }))
      .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createProjectSnapshot(
  uid: string,
  projectId: string,
  input: {
    version: string;
    label: string;
    note?: string;
    kind: ProjectSnapshot['kind'];
    files: Array<{ path: string; language: string; content: string }>;
  }
): Promise<ProjectSnapshot> {
  const snapshotId = makeSafeId('snap');
  const boundedFiles = input.files.slice(0, 200);
  const totalBytes = boundedFiles.reduce(
    (sum, f) => sum + new TextEncoder().encode(f.content || '').length,
    0
  );
  const ref = doc(db, 'projects', projectId, 'snapshots', snapshotId);
  try {
    await setDoc(ref, {
      ownerId: uid,
      projectId,
      version: (input.version || '1.0.0').slice(0, 40),
      label: (input.label || 'Sauvegarde').slice(0, 120),
      note: (input.note || '').slice(0, 500),
      kind: input.kind,
      fileCount: boundedFiles.length,
      totalBytes: Math.min(totalBytes, 50000000),
      createdAt: serverTimestamp(),
    });

    await Promise.all(
      boundedFiles.map((f, idx) => {
        const fileId = filePathToId(f.path) || `f_${idx}`;
        return setDoc(doc(db, 'projects', projectId, 'snapshots', snapshotId, 'files', fileId), {
          ownerId: uid,
          projectId,
          snapshotId,
          path: f.path.slice(0, 250),
          language: (f.language || 'txt').slice(0, 30),
          content: (f.content || '').slice(0, 200000),
          createdAt: serverTimestamp(),
        });
      })
    );

    const snap = await getDoc(ref);
    return { id: snap.id, ...(snap.data() as Omit<ProjectSnapshot, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, ref.path);
  }
}

export async function loadSnapshotFiles(
  uid: string,
  projectId: string,
  snapshotId: string
): Promise<SnapshotFile[]> {
  const path = `projects/${projectId}/snapshots/${snapshotId}/files`;
  try {
    const q = query(
      collection(db, 'projects', projectId, 'snapshots', snapshotId, 'files'),
      where('ownerId', '==', uid),
      limit(250)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SnapshotFile, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteProjectSnapshot(
  uid: string,
  projectId: string,
  snapshotId: string
): Promise<void> {
  const ref = doc(db, 'projects', projectId, 'snapshots', snapshotId);
  try {
    const filesSnap = await getDocs(
      query(
        collection(db, 'projects', projectId, 'snapshots', snapshotId, 'files'),
        where('ownerId', '==', uid),
        limit(250)
      )
    );
    await Promise.all(filesSnap.docs.map((d) => deleteDoc(d.ref)));
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, ref.path);
  }
}

// ---------- ASSANE AI HOSTING Sites & Logs ----------

export async function listHostedSites(uid: string): Promise<HostedSite[]> {
  const path = 'hostedSites';
  try {
    const q = query(
      collection(db, 'hostedSites'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<HostedSite, 'id'>) }))
      .sort((a, b) => getTimestampMillis(b.updatedAt) - getTimestampMillis(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertHostedSite(
  uid: string,
  input: {
    id?: string;
    projectId: string;
    projectName: string;
    slug: string;
    url: string;
    version: string;
    status: HostedSite['status'];
    fileCount: number;
    totalBytes: number;
    lastLatencyMs?: number;
    lastHttpStatus?: number;
  }
): Promise<HostedSite> {
  const siteId = input.id || `site_${input.projectId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  const safeSlug = slugifyName(input.slug).slice(0, 80);
  const ref = doc(db, 'hostedSites', siteId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        projectName: input.projectName.slice(0, 100),
        slug: safeSlug,
        url: input.url.slice(0, 300),
        version: input.version.slice(0, 40),
        status: input.status,
        fileCount: Math.max(0, Math.min(2000, input.fileCount)),
        totalBytes: Math.max(0, Math.min(50000000, input.totalBytes)),
        lastLatencyMs: Math.max(0, Math.min(120000, input.lastLatencyMs ?? 0)),
        lastHttpStatus: Math.max(0, Math.min(599, input.lastHttpStatus ?? 200)),
        lastCheckedAt: serverTimestamp(),
        lastDeployedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: siteId,
        ownerId: uid,
        projectId: input.projectId,
        projectName: input.projectName.slice(0, 100),
        slug: safeSlug,
        url: input.url.slice(0, 300),
        version: input.version.slice(0, 40),
        status: input.status,
        fileCount: Math.max(0, Math.min(2000, input.fileCount)),
        totalBytes: Math.max(0, Math.min(50000000, input.totalBytes)),
        lastLatencyMs: Math.max(0, Math.min(120000, input.lastLatencyMs ?? 0)),
        lastHttpStatus: Math.max(0, Math.min(599, input.lastHttpStatus ?? 200)),
        lastCheckedAt: serverTimestamp(),
        lastDeployedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const snap = await getDoc(ref);
    return { id: snap.id, ...(snap.data() as Omit<HostedSite, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, ref.path);
  }
}

export async function updateHostedSiteStatus(
  siteId: string,
  status: HostedSite['status']
): Promise<void> {
  const ref = doc(db, 'hostedSites', siteId);
  try {
    await updateDoc(ref, {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, ref.path);
  }
}

export async function updateHostedSiteHealth(
  siteId: string,
  health: { status: HostedSite['status']; lastLatencyMs: number; lastHttpStatus: number }
): Promise<void> {
  const ref = doc(db, 'hostedSites', siteId);
  try {
    await updateDoc(ref, {
      status: health.status,
      lastLatencyMs: Math.max(0, Math.min(120000, Math.round(health.lastLatencyMs))),
      lastHttpStatus: Math.max(0, Math.min(599, Math.round(health.lastHttpStatus))),
      lastCheckedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, ref.path);
  }
}

export async function deleteHostedSite(uid: string, siteId: string): Promise<void> {
  const ref = doc(db, 'hostedSites', siteId);
  try {
    const logsSnap = await getDocs(
      query(
        collection(db, 'hostedSites', siteId, 'logs'),
        where('ownerId', '==', uid),
        limit(100)
      )
    );
    await Promise.all(logsSnap.docs.map((d) => deleteDoc(d.ref)));
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, ref.path);
  }
}

export async function appendHostingLog(
  uid: string,
  siteId: string,
  projectId: string,
  entry: { level: HostingLog['level']; event: HostingLog['event']; message: string }
): Promise<HostingLog> {
  const logId = makeSafeId('hlog');
  const ref = doc(db, 'hostedSites', siteId, 'logs', logId);
  try {
    await setDoc(ref, {
      ownerId: uid,
      siteId,
      projectId,
      level: entry.level,
      event: entry.event,
      message: entry.message.slice(0, 1000),
      createdAt: serverTimestamp(),
    });
    const snap = await getDoc(ref);
    return { id: snap.id, ...(snap.data() as Omit<HostingLog, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, ref.path);
  }
}

export async function loadHostingLogs(uid: string, siteId: string): Promise<HostingLog[]> {
  const path = `hostedSites/${siteId}/logs`;
  try {
    const q = query(
      collection(db, 'hostedSites', siteId, 'logs'),
      where('ownerId', '==', uid),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<HostingLog, 'id'>) }))
      .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// ---------- Centralized API Connections Manager (zero secrets in Firestore) ----------

export async function listApiConnections(uid: string): Promise<ApiConnection[]> {
  const path = 'apiConnections';
  try {
    const q = query(
      collection(db, 'apiConnections'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ApiConnection, 'id'>) }))
      .sort((a, b) => getTimestampMillis(b.updatedAt) - getTimestampMillis(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createApiConnection(
  uid: string,
  input: {
    name: string;
    category: ApiConnection['category'];
    baseUrl: string;
    envVarName: string;
    authHeaderType: ApiConnection['authHeaderType'];
    description: string;
  }
): Promise<ApiConnection> {
  const connId = makeSafeId('api');
  const ref = doc(db, 'apiConnections', connId);
  const cleanEnv = input.envVarName.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 64);
  try {
    await setDoc(ref, {
      id: connId,
      ownerId: uid,
      name: input.name.trim().slice(0, 80),
      category: input.category,
      baseUrl: input.baseUrl.trim().slice(0, 250),
      envVarName: /^[A-Z][A-Z0-9_]{1,63}$/.test(cleanEnv) ? cleanEnv : '',
      authHeaderType: input.authHeaderType,
      description: input.description.trim().slice(0, 400),
      enabled: true,
      lastStatus: 'unknown',
      lastHttpCode: 0,
      lastLatencyMs: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const snap = await getDoc(ref);
    return { id: snap.id, ...(snap.data() as Omit<ApiConnection, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, ref.path);
  }
}

export async function updateApiConnection(
  connId: string,
  updates: Partial<
    Pick<
      ApiConnection,
      'name' | 'category' | 'baseUrl' | 'envVarName' | 'authHeaderType' | 'description' | 'enabled'
    >
  >
): Promise<void> {
  const ref = doc(db, 'apiConnections', connId);
  try {
    const cleanPayload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) cleanPayload.name = updates.name.trim().slice(0, 80);
    if (updates.category !== undefined) cleanPayload.category = updates.category;
    if (updates.baseUrl !== undefined) cleanPayload.baseUrl = updates.baseUrl.trim().slice(0, 250);
    if (updates.envVarName !== undefined) {
      const cleanEnv = updates.envVarName.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 64);
      cleanPayload.envVarName = /^[A-Z][A-Z0-9_]{1,63}$/.test(cleanEnv) ? cleanEnv : '';
    }
    if (updates.authHeaderType !== undefined) cleanPayload.authHeaderType = updates.authHeaderType;
    if (updates.description !== undefined) cleanPayload.description = updates.description.trim().slice(0, 400);
    if (updates.enabled !== undefined) cleanPayload.enabled = Boolean(updates.enabled);
    await updateDoc(ref, cleanPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, ref.path);
  }
}

export async function updateApiConnectionHealth(
  connId: string,
  health: { lastStatus: ApiConnection['lastStatus']; lastHttpCode: number; lastLatencyMs: number }
): Promise<void> {
  const ref = doc(db, 'apiConnections', connId);
  try {
    await updateDoc(ref, {
      lastStatus: health.lastStatus,
      lastHttpCode: Math.max(0, Math.min(599, Math.round(health.lastHttpCode))),
      lastLatencyMs: Math.max(0, Math.min(120000, Math.round(health.lastLatencyMs))),
      lastCheckedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, ref.path);
  }
}

export async function deleteApiConnection(connId: string): Promise<void> {
  const ref = doc(db, 'apiConnections', connId);
  try {
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, ref.path);
  }
}

