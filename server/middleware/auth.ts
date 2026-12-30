import type express from 'express';
import { getAdminAuth } from '../firebaseAdmin.ts';

export type ClaimRole = 'owner' | 'counselor' | 'agent' | 'student';
export type AgentClaimStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export interface AuthedPrincipal {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  role: ClaimRole;
  agentStatus?: AgentClaimStatus;
}

export interface AuthedRequest extends express.Request {
  user?: AuthedPrincipal;
}

function normalizeClaimRole(raw: unknown): ClaimRole {
  if (raw === 'owner' || raw === 'counselor' || raw === 'agent' || raw === 'student') {
    return raw;
  }
  return 'student';
}

function normalizeAgentStatus(raw: unknown): AgentClaimStatus | undefined {
  if (raw === 'pending' || raw === 'approved' || raw === 'rejected' || raw === 'suspended') {
    return raw;
  }
  return undefined;
}

/**
 * Verifies a Firebase Auth ID token using firebase-admin with checkRevoked: true.
 */
export async function verifyAdminIdToken(authHeader?: string): Promise<AuthedPrincipal | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  try {
    const decoded = await getAdminAuth().verifyIdToken(token, true);
    return {
      uid: decoded.uid,
      email: (decoded.email || '').toLowerCase(),
      displayName: (decoded.name as string | undefined) || (decoded.email || '').split('@')[0] || '4U User',
      emailVerified: Boolean(decoded.email_verified),
      role: normalizeClaimRole(decoded.role),
      agentStatus: normalizeAgentStatus(decoded.agentStatus),
    };
  } catch {
    return null;
  }
}

export async function requireAuth(
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction
) {
  const user = await verifyAdminIdToken(req.headers.authorization);
  if (!user) {
    return res.status(401).json({
      ok: false,
      error: 'Authentication required. Please sign in again.',
    });
  }
  req.user = user;
  return next();
}

export function requireRole(...roles: ClaimRole[]) {
  return (req: AuthedRequest, res: express.Response, next: express.NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ ok: false, error: 'Forbidden for your account role.' });
    }
    return next();
  };
}

export function isApprovedAgent(user: AuthedPrincipal): boolean {
  return user.role === 'agent' && user.agentStatus === 'approved';
}
