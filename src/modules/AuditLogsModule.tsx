import React, { useMemo, useState } from 'react';
import { Search, Download } from 'lucide-react';
import { useData } from '../context/DataContext';
import { formatTimestamp } from '../lib/utils';
import { exportDataset } from '../lib/exports';

export function AuditLogsModule() {
  const { auditLogs } = useData();
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('');

  const actions = useMemo(() => {
    const s = new Set<string>();
    auditLogs.forEach((l) => l.action && s.add(l.action));
    return Array.from(s).sort();
  }, [auditLogs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return auditLogs.filter((l) => {
      if (actionFilter && l.action !== actionFilter) return false;
      if (q) {
        return (
          l.userEmail.toLowerCase().includes(q) ||
          l.description.toLowerCase().includes(q) ||
          l.action.toLowerCase().includes(q) ||
          (l.entityId || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [auditLogs, search, actionFilter]);

  const handleExport = () => {
    exportDataset(
      'excel',
      'MOIL Audit Logs',
      `Entries: ${filtered.length}`,
      'Audit Logs',
      'MOIL_Audit_Logs',
      filtered.map((l) => ({
        Timestamp: l.timestamp,
        User: l.userEmail,
        Role: l.userRole || '',
        Action: l.action,
        Entity: l.entityType,
        'Entity ID': l.entityId || '',
        Description: l.description,
      })),
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">Audit Logs</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filtered.length} immutable activity entries recorded
          </p>
        </div>
        <button
          type="button"
          onClick={handleExport}
          disabled={filtered.length === 0}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Export Excel
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search user, action, description, record ID..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-md"
          />
        </div>
        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="px-3 py-2 text-xs border border-slate-200 rounded-md bg-white"
        >
          <option value="">All Actions</option>
          {actions.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {filtered.length === 0 ? (
          <p className="p-10 text-center text-xs text-slate-500">No audit entries found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Timestamp</th>
                  <th className="py-2.5 px-3 font-medium">User</th>
                  <th className="py-2.5 px-3 font-medium">Action</th>
                  <th className="py-2.5 px-3 font-medium">Entity</th>
                  <th className="py-2.5 px-3 font-medium">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50">
                    <td className="py-2 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                      {formatTimestamp(l.timestamp)}
                    </td>
                    <td className="py-2 px-3 text-slate-700 whitespace-nowrap">
                      {l.userEmail}
                      {l.userRole ? <span className="text-slate-400"> · {l.userRole}</span> : ''}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] font-medium text-[#0F2744] whitespace-nowrap">
                      {l.action}
                    </td>
                    <td className="py-2 px-3 text-slate-600 whitespace-nowrap">{l.entityType}</td>
                    <td className="py-2 px-3 text-slate-700">{l.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
