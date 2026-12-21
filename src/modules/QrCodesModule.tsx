import React, { useMemo, useState } from 'react';
import {
  QrCode,
  Download,
  RefreshCw,
  ShieldOff,
  Search,
  Printer,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import { doc, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { Employee, EmployeeQrCode } from '../types';
import {
  buildEmployeeQrUrl,
  downloadBulkQrCardsPdf,
  downloadQrPng,
  downloadSingleQrPdf,
  generateSecureQrTokenPayload,
} from '../lib/qr';
import { logAuditEvent } from '../lib/audit';
import { useToast } from '../components/Toast';
import { EmployeeProfileDrawer } from '../components/EmployeeProfileDrawer';

export function QrCodesModule() {
  const { firebaseUser, isAdmin, role } = useAuth();
  const { employees, qrCodes } = useData();
  const { notify } = useToast();

  const [search, setSearch] = useState('');
  const [mineFilter, setMineFilter] = useState('');
  const [verifyTokenInput, setVerifyTokenInput] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);

  const activeEmployees = useMemo(() => employees.filter((e) => !e.deleted), [employees]);

  const activeQrByEmp = useMemo(() => {
    const map = new Map<string, EmployeeQrCode>();
    qrCodes.forEach((qr) => {
      if (qr.active) map.set(qr.employeeDocId, qr);
    });
    return map;
  }, [qrCodes]);

  const mines = useMemo(() => {
    const s = new Set<string>();
    activeEmployees.forEach((e) => e.mineName && s.add(e.mineName));
    return Array.from(s).sort();
  }, [activeEmployees]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeEmployees.filter((e) => {
      if (mineFilter && e.mineName !== mineFilter) return false;
      if (q) {
        return (
          e.empNo.toLowerCase().includes(q) ||
          e.employeeName.toLowerCase().includes(q) ||
          e.mineName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [activeEmployees, search, mineFilter]);

  const handleBulkGenerateMissing = async () => {
    if (!firebaseUser || !isAdmin) return;
    const missing = activeEmployees.filter((e) => !activeQrByEmp.has(e.id));
    if (missing.length === 0) {
      notify('info', 'All active employees already have permanent QR codes');
      return;
    }

    setBulkBusy(true);
    try {
      const now = new Date().toISOString();
      const target = missing.slice(0, 150);
      const batch = writeBatch(db);

      for (const emp of target) {
        const { rawToken, tokenHash, tokenPreview } = await generateSecureQrTokenPayload();
        batch.set(doc(db, 'employee_qr_codes', rawToken), {
          employeeDocId: emp.id,
          empNo: emp.empNo,
          employeeName: emp.employeeName,
          mineName: emp.mineName,
          tokenHash,
          tokenPreview,
          active: true,
          regeneratedCount: 0,
          generatedBy: firebaseUser.uid,
          generatedAt: now,
          updatedAt: now,
        });
        batch.update(doc(db, 'employees', emp.id), {
          qrTokenId: rawToken,
          updatedAt: now,
        });
      }

      await batch.commit();
      await logAuditEvent({
        action: 'QR_BULK_GENERATED',
        entityType: 'employee_qr_codes',
        description: `Bulk generated permanent QR tokens for ${target.length} employees`,
        userRole: role || 'admin',
      });
      notify(
        'success',
        `Generated ${target.length} QR codes`,
        missing.length > target.length
          ? 'Run again to generate remaining employees.'
          : 'All employee QR codes are now active.',
      );
    } catch (err) {
      notify('error', 'Bulk generation failed', err instanceof Error ? err.message : undefined);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkDownloadPdf = async () => {
    const entries = filtered
      .map((emp) => {
        const qr = activeQrByEmp.get(emp.id);
        if (!qr) return null;
        return { employee: emp, qr, qrUrl: buildEmployeeQrUrl(qr.id) };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (entries.length === 0) {
      notify('info', 'No active QR codes in current view to print');
      return;
    }

    setPdfBusy(true);
    try {
      await downloadBulkQrCardsPdf(entries.slice(0, 80));
      notify('success', `Exported ${Math.min(80, entries.length)} printable QR ID cards`);
    } catch (err) {
      notify('error', 'Failed to generate bulk PDF');
    } finally {
      setPdfBusy(false);
    }
  };

  const handleSingleGenerate = async (emp: Employee) => {
    if (!firebaseUser || !isAdmin) return;
    try {
      const now = new Date().toISOString();
      const prev = activeQrByEmp.get(emp.id);
      const { rawToken, tokenHash, tokenPreview } = await generateSecureQrTokenPayload();
      if (prev) {
        await updateDoc(doc(db, 'employee_qr_codes', prev.id), {
          active: false,
          revokedAt: now,
          updatedAt: now,
        });
      }
      await setDoc(doc(db, 'employee_qr_codes', rawToken), {
        employeeDocId: emp.id,
        empNo: emp.empNo,
        employeeName: emp.employeeName,
        mineName: emp.mineName,
        tokenHash,
        tokenPreview,
        active: true,
        regeneratedCount: (prev?.regeneratedCount || 0) + (prev ? 1 : 0),
        generatedBy: firebaseUser.uid,
        generatedAt: now,
        updatedAt: now,
      });
      await updateDoc(doc(db, 'employees', emp.id), { qrTokenId: rawToken, updatedAt: now });
      await logAuditEvent({
        action: prev ? 'QR_REGENERATED' : 'QR_GENERATED',
        entityType: 'employee_qr_codes',
        entityId: emp.id,
        description: `${prev ? 'Regenerated' : 'Issued'} permanent QR for Emp No. ${emp.empNo}`,
        userRole: role || 'admin',
      });
      notify('success', prev ? 'QR code regenerated' : 'QR code issued');
    } catch {
      notify('error', 'Failed to update QR token');
    }
  };

  const handleRevoke = async (qr: EmployeeQrCode) => {
    if (!isAdmin) return;
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'employee_qr_codes', qr.id), {
        active: false,
        revokedAt: now,
        updatedAt: now,
      });
      await logAuditEvent({
        action: 'QR_REVOKED',
        entityType: 'employee_qr_codes',
        entityId: qr.id,
        description: `Revoked QR token for Emp No. ${qr.empNo}`,
        userRole: role || 'admin',
      });
      notify('info', 'QR token revoked');
    } catch {
      notify('error', 'Failed to revoke QR token');
    }
  };

  const handleVerifyToken = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = verifyTokenInput.trim();
    const token = raw.includes('scan=') ? decodeURIComponent(raw.split('scan=')[1].split('&')[0]) : raw;
    const match = qrCodes.find((q) => q.id === token);
    if (!match) {
      notify('error', 'Token not found', 'No matching employee QR token exists in Firestore.');
      return;
    }
    if (!match.active) {
      notify('error', 'Token revoked', `This QR code for Emp No. ${match.empNo} has been revoked.`);
      return;
    }
    const emp = employees.find((x) => x.id === match.employeeDocId);
    if (!emp) {
      notify('error', 'Employee record unavailable');
      return;
    }
    notify('success', 'QR verified', `Authorized profile loaded for ${emp.employeeName}.`);
    setSelectedEmployee(emp);
  };

  const missingCount = activeEmployees.filter((e) => !activeQrByEmp.has(e.id)).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            Employee QR Codes
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {activeQrByEmp.size} active permanent QR codes · {missingCount} employees pending
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={handleBulkGenerateMissing}
              disabled={bulkBusy || missingCount === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F2744] hover:bg-[#1A3A63] rounded-md disabled:opacity-50 cursor-pointer"
            >
              {bulkBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <QrCode className="w-3.5 h-3.5" />}
              Generate Missing ({missingCount})
            </button>
          )}
          <button
            type="button"
            onClick={handleBulkDownloadPdf}
            disabled={pdfBusy || activeQrByEmp.size === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            {pdfBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
            Print Bulk PDF Cards
          </button>
        </div>
      </div>

      {/* Token Verification & Filters */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <form
          onSubmit={handleVerifyToken}
          className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-4 flex items-center gap-2"
        >
          <input
            type="text"
            value={verifyTokenInput}
            onChange={(e) => setVerifyTokenInput(e.target.value)}
            placeholder="Paste scanned QR link or token to verify..."
            className="flex-1 px-3 py-2 text-xs font-mono border border-slate-200 rounded-md"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md cursor-pointer whitespace-nowrap"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            Verify
          </button>
        </form>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee ID or name..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-md"
            />
          </div>
          <select
            value={mineFilter}
            onChange={(e) => setMineFilter(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-200 rounded-md bg-white"
          >
            <option value="">All Mines</option>
            {mines.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* QR Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No employees found. Import employee records first to issue permanent QR codes.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Emp No.</th>
                  <th className="py-2.5 px-3 font-medium">Employee Name</th>
                  <th className="py-2.5 px-3 font-medium">Mine</th>
                  <th className="py-2.5 px-3 font-medium">QR Status</th>
                  <th className="py-2.5 px-3 font-medium">Token Preview</th>
                  <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.slice(0, 60).map((emp) => {
                  const qr = activeQrByEmp.get(emp.id);
                  const url = qr ? buildEmployeeQrUrl(qr.id) : '';
                  return (
                    <tr key={emp.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-mono tabular-nums font-medium text-slate-900">
                        {emp.empNo}
                      </td>
                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => setSelectedEmployee(emp)}
                          className="font-medium text-[#0F2744] hover:underline cursor-pointer"
                        >
                          {emp.employeeName}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{emp.mineName}</td>
                      <td className="py-2.5 px-3 font-medium">
                        {qr ? (
                          <span className="text-[#15803D]">Active</span>
                        ) : (
                          <span className="text-slate-400">Not Issued</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-500">
                        {qr ? qr.tokenPreview : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {qr && (
                            <>
                              <button
                                type="button"
                                onClick={() => downloadQrPng(url, `MOIL_QR_${emp.empNo}.png`)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-700 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                PNG
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  downloadSingleQrPdf(
                                    emp.employeeName,
                                    `Emp No. ${emp.empNo} · ${emp.mineName}`,
                                    `Token: ${qr.tokenPreview}`,
                                    url,
                                    `MOIL_QR_${emp.empNo}.pdf`,
                                  )
                                }
                                className="px-2 py-1 text-xs text-slate-700 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                              >
                                PDF
                              </button>
                            </>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => handleSingleGenerate(emp)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-white bg-[#0F2744] rounded hover:bg-[#1A3A63] cursor-pointer"
                            >
                              <RefreshCw className="w-3 h-3" />
                              {qr ? 'Regen' : 'Issue'}
                            </button>
                          )}
                          {isAdmin && qr && (
                            <button
                              type="button"
                              onClick={() => handleRevoke(qr)}
                              className="p-1 text-[#B91C1C] hover:bg-red-50 rounded cursor-pointer"
                              title="Revoke QR token"
                            >
                              <ShieldOff className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <EmployeeProfileDrawer
        employee={selectedEmployee}
        onClose={() => setSelectedEmployee(null)}
      />
    </div>
  );
}
