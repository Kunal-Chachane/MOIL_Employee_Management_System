import { collection, getDocs, limit, query, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { logAuditEvent } from './audit';
import { UserRole } from '../types';

export interface ResetCollectionSpec {
  name: string;
  label: string;
}

/**
 * Operational collections populated by Excel imports & feedback/QR automation.
 * Users, app_settings, feedback_forms, and immutable logs (audit_logs,
 * sms_delivery_logs, surveymonkey_sync_logs) are intentionally preserved.
 */
export const RESETTABLE_COLLECTIONS: ResetCollectionSpec[] = [
  { name: 'training_records', label: 'Training Records' },
  { name: 'employees', label: 'Employees' },
  { name: 'training_programmes', label: 'Training Programmes' },
  { name: 'employee_qr_codes', label: 'Employee QR Codes' },
  { name: 'feedback_requests', label: 'Feedback Requests' },
  { name: 'feedback_responses', label: 'Feedback Responses' },
  { name: 'sms_notifications', label: 'SMS / Alert Queue' },
];

export interface DatabaseResetProgress {
  currentCollection: string;
  currentLabel: string;
  completedCollections: number;
  totalCollections: number;
  deletedSoFar: number;
}

export interface DatabaseResetResult {
  totalDeleted: number;
  byCollection: Record<string, number>;
  durationMs: number;
}

const DELETE_CHUNK_SIZE = 450;
const MAX_LOOPS_PER_COLLECTION = 60; // safety guard: up to 27,000 docs/collection

export async function clearImportedDatabaseData(options?: {
  userRole?: UserRole;
  onProgress?: (progress: DatabaseResetProgress) => void;
}): Promise<DatabaseResetResult> {
  const t0 = performance.now();
  const byCollection: Record<string, number> = {};
  let totalDeleted = 0;

  for (let i = 0; i < RESETTABLE_COLLECTIONS.length; i++) {
    const spec = RESETTABLE_COLLECTIONS[i];
    let deletedInCol = 0;
    let loops = 0;

    options?.onProgress?.({
      currentCollection: spec.name,
      currentLabel: spec.label,
      completedCollections: i,
      totalCollections: RESETTABLE_COLLECTIONS.length,
      deletedSoFar: totalDeleted,
    });

    while (loops < MAX_LOOPS_PER_COLLECTION) {
      loops++;
      let snap;
      try {
        snap = await getDocs(query(collection(db, spec.name), limit(DELETE_CHUNK_SIZE)));
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.LIST, spec.name);
        } catch {
          // rethrow original error with readable message below
        }
        throw err;
      }

      if (snap.empty) break;

      const batch = writeBatch(db);
      for (const docSnap of snap.docs) {
        batch.delete(docSnap.ref);
      }

      try {
        await batch.commit();
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.DELETE, spec.name);
        } catch {
          // rethrow original error with readable message below
        }
        throw err;
      }

      deletedInCol += snap.docs.length;
      totalDeleted += snap.docs.length;

      options?.onProgress?.({
        currentCollection: spec.name,
        currentLabel: spec.label,
        completedCollections: i,
        totalCollections: RESETTABLE_COLLECTIONS.length,
        deletedSoFar: totalDeleted,
      });

      if (snap.docs.length < DELETE_CHUNK_SIZE) break;
    }

    byCollection[spec.name] = deletedInCol;
  }

  const durationMs = Math.round(performance.now() - t0);

  await logAuditEvent({
    action: 'DATABASE_CLEARED',
    entityType: 'system',
    description: `Cleared ${totalDeleted} old imported records across ${RESETTABLE_COLLECTIONS.length} collections in ${(durationMs / 1000).toFixed(1)}s before fresh Excel import`,
    userRole: options?.userRole || 'admin',
  });

  return {
    totalDeleted,
    byCollection,
    durationMs,
  };
}
