import { doc, setDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { UserRole } from '../types';
import { clampString } from './utils';

export async function logAuditEvent(params: {
  action: string;
  entityType: string;
  entityId?: string;
  description: string;
  userRole?: UserRole;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;

  const logId = `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      userId: currentUser.uid,
      userEmail: currentUser.email || 'unknown',
      userRole: params.userRole || 'viewer',
      action: clampString(params.action, 100),
      entityType: clampString(params.entityType, 64),
      entityId: params.entityId ? clampString(params.entityId, 128) : '',
      description: clampString(params.description, 500),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    // Log silently if non-fatal, or pass through handler for debugging
    console.warn('Audit log write skipped:', err);
  }
}

export { handleFirestoreError, OperationType };
