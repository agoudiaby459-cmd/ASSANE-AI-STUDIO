import fs from 'fs';
import path from 'path';
import type { Request, Response, NextFunction } from 'express';
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

function loadFirebaseProjectId(): string {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      if (parsed?.projectId && parsed.projectId !== 'remixed-project-id') {
        return String(parsed.projectId);
      }
    }
  } catch {
    // Ignore parse error; handled below
  }
  return process.env.FIREBASE_PROJECT_ID || '';
}

const firebaseProjectId = loadFirebaseProjectId();

if (firebaseProjectId) {
  if (!getApps().length) {
    initializeApp({ projectId: firebaseProjectId });
  } else {
    getApp();
  }
}

export function getConfiguredFirebaseProjectId(): string {
  return firebaseProjectId;
}

export async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!firebaseProjectId) {
    res.status(503).json({
      error: 'Service d\'authentification ASSANE non configuré côté serveur.',
    });
    return;
  }

  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Authentification requise. Veuillez vous connecter avec Google.',
    });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Jeton d\'authentification manquant.' });
    return;
  }

  try {
    const decoded = await getAuth().verifyIdToken(token);
    req.user = {
      uid: decoded.uid,
      email: decoded.email || '',
      emailVerified: Boolean(decoded.email_verified),
      name: typeof decoded.name === 'string' ? decoded.name : undefined,
      picture: typeof decoded.picture === 'string' ? decoded.picture : undefined,
    };
    next();
  } catch {
    res.status(401).json({
      error: 'Session expirée ou jeton d\'accès ASSANE invalide.',
    });
  }
}
