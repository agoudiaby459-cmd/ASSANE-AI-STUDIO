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
import type {
  ChatMessage,
  Conversation,
  OperationLog,
  Project,
  ProjectBranding,
  ProjectFile,
  ProjectTable,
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

  const projectDoc: Project = {
    id: projectId,
    ownerId: uid,
    name: input.name.slice(0, 100),
    slug,
    description: input.description.slice(0, 1000),
    packageId,
    status: 'draft',
    apkVersion: '1.0.0',
    fileCount: 0,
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
      tagline: (input.description || 'Application Web & Android').slice(0, 140),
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
  const safePath = (filePath || 'untitled.txt').trim().slice(0, 250) || 'untitled.txt';
  const safeLanguage = (language || 'txt').trim().slice(0, 30) || 'txt';
  const safeContent = typeof content === 'string' ? content.slice(0, 200000) : '';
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
      agent: message.agent.slice(0, 50),
      content: (message.content || 'Réponse ASSANE AI').slice(0, 100000),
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

export async function recordOperationLog(
  uid: string,
  projectId: string,
  op: Omit<OperationLog, 'id' | 'ownerId' | 'projectId' | 'createdAt' | 'updatedAt'>
): Promise<OperationLog> {
  const opId = makeSafeId('op');
  const ref = doc(db, 'projects', projectId, 'operations', opId);
  try {
    await setDoc(ref, {
      ownerId: uid,
      projectId,
      kind: op.kind,
      status: op.status,
      summary: op.summary.slice(0, 300),
      logs: op.logs.slice(0, 100000),
      version: op.version.slice(0, 40),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const snap = await getDoc(ref);
    return { id: snap.id, ...(snap.data() as Omit<OperationLog, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, ref.path);
  }
}
