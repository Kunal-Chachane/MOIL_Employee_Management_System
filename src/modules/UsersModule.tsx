import React from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { AppUser, UserRole } from '../types';
import { formatTimestamp } from '../lib/utils';
import { logAuditEvent } from '../lib/audit';
import { useToast } from '../components/Toast';
import { BOOTSTRAP_ADMIN_EMAIL } from '../lib/constants';

export function UsersModule() {
  const { firebaseUser, isAdmin, role } = useAuth();
  const { users } = useData();
  const { notify } = useToast();

  if (!isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-600">
        Admin access is required to manage portal users and role permissions.
      </div>
    );
  }

  const updateUser = async (target: AppUser, patch: Partial<Pick<AppUser, 'role' | 'active'>>) => {
    try {
      await updateDoc(doc(db, 'users', target.uid), {
        ...patch,
        updatedAt: new Date().toISOString(),
      });
      await logAuditEvent({
        action: 'USER_PERMISSION_UPDATED',
        entityType: 'users',
        entityId: target.uid,
        description: `Updated ${target.email}: ${JSON.stringify(patch)}`,
        userRole: role || 'admin',
      });
      notify('success', 'User permissions updated', target.email);
    } catch {
      notify('error', 'Failed to update user permissions');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-xl font-semibold text-slate-900">User Management</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Manage Admin and Viewer roles · Bootstrap admin: {BOOTSTRAP_ADMIN_EMAIL}
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-4 font-medium">User</th>
                <th className="py-2.5 px-4 font-medium">Email</th>
                <th className="py-2.5 px-4 font-medium">Role</th>
                <th className="py-2.5 px-4 font-medium">Access</th>
                <th className="py-2.5 px-4 font-medium">Last Login</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => {
                const isSelf = u.uid === firebaseUser?.uid;
                const isBoot = u.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
                return (
                  <tr key={u.uid} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-medium text-slate-900">{u.displayName}</td>
                    <td className="py-3 px-4 text-slate-600">{u.email}</td>
                    <td className="py-3 px-4">
                      <select
                        disabled={isSelf || isBoot}
                        value={u.role}
                        onChange={(e) => updateUser(u, { role: e.target.value as UserRole })}
                        className="px-2 py-1 text-xs border border-slate-200 rounded bg-white disabled:bg-slate-50"
                      >
                        <option value="admin">Admin</option>
                        <option value="viewer">Viewer</option>
                      </select>
                    </td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        disabled={isSelf || isBoot}
                        onClick={() => updateUser(u, { active: !u.active })}
                        className={`px-2.5 py-1 text-xs font-medium rounded border cursor-pointer disabled:opacity-50 ${
                          u.active
                            ? 'text-[#15803D] border-green-200 bg-green-50'
                            : 'text-[#B91C1C] border-red-200 bg-red-50'
                        }`}
                      >
                        {u.active ? 'Active' : 'Disabled'}
                      </button>
                    </td>
                    <td className="py-3 px-4 tabular-nums text-slate-500">
                      {formatTimestamp(u.lastLoginAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
