import React, { useMemo, useState } from 'react';
import { Download, Search, X, FileText, Award } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { exportDataset } from '../lib/exports';
import {
  formatDisplayDate,
  formatTrainingDuration,
  getTrainingDurationDays,
  maskEmail,
  maskMobileNumber,
  sumTrainingDurationDays,
} from '../lib/utils';
import {
  buildBulkCertificatesPdf,
  buildCompleteExcelDataPdf,
  buildTrainingCertificatePdf,
} from '../lib/pdfReports';
import { logAuditEvent } from '../lib/audit';
import { usePdfPreview } from '../components/PdfPreviewModal';
import { useToast } from '../components/Toast';
import { TrainingRecord } from '../types';

export function TrainingRecordsModule() {
  const { isAdmin, role } = useAuth();
  const { trainingRecords, employees, qrCodes, loadingData } = useData();
  const { openPdfPreview } = usePdfPreview();
  const { notify } = useToast();
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [mineFilter, setMineFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 20;

  const filterOptions = useMemo(() => {
    const mines = new Set<string>();
    const depts = new Set<string>();
    trainingRecords.forEach((r) => {
      if (r.mineName) mines.add(r.mineName);
      const d = r.nameOfDepartment || r.department;
      if (d) depts.add(d);
    });
    return {
      mines: Array.from(mines).sort(),
      depts: Array.from(depts).sort(),
    };
  }, [trainingRecords]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return trainingRecords.filter((r) => {
      if (mineFilter && r.mineName !== mineFilter) return false;
      const d = r.nameOfDepartment || r.department || '';
      if (deptFilter && d !== deptFilter) return false;
      if (typeFilter && !(r.outsideInside || '').toLowerCase().includes(typeFilter.toLowerCase())) {
        return false;
      }
      if (q) {
        const hay = [
          r.empNo,
          r.employeeName,
          r.trainingName,
          r.venue,
          r.organizedBy,
          r.mineName,
          r.designation,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [trainingRecords, search, mineFilter, deptFilter, typeFilter]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const slice = filtered.slice(page * pageSize, (page + 1) * pageSize);

  const handleExport = (format: 'excel' | 'csv') => {
    const rows = filtered.map((r) => {
      const obj: Record<string, string | number> = {
        'Sr. No.': r.srNo || '',
        'Emp No.': r.empNo,
        'Employee Name': r.employeeName,
        Grade: r.grade || '',
        Designation: r.designation || '',
        Batch: r.batch || '',
        'Mine Name': r.mineName || '',
        'M/F': r.gender || '',
        'Executive / Non Executive': r.executiveCategory || '',
        'Training Name': r.trainingName,
        Venue: r.venue || '',
        'Training Date From': r.trainingDateFrom || '',
        'Training Date To': r.trainingDateTo || '',
        Duration: formatTrainingDuration(r.trainingDateFrom, r.trainingDateTo),
        'Duration (Days)': getTrainingDurationDays(r.trainingDateFrom, r.trainingDateTo) ?? '',
        'Organized By': r.organizedBy || '',
        'Outside / Inside': r.outsideInside || '',
        'Employment Status': r.employmentStatus || '',
        'Employee Group': r.employeeGroup || '',
        'Employee Subgroup': r.employeeSubgroup || '',
        'Employee Subgroup Text': r.employeeSubgroupText || '',
        Department: r.department || '',
        'Personnel Subarea Text': r.personnelSubareaText || '',
        'Name of Department': r.nameOfDepartment || '',
        'Date of Retirement': r.dateOfRetirement || '',
      };
      if (isAdmin) {
        obj['Caste'] = r.caste || '';
        obj['Mobile Number'] = r.mobileNumber || '';
        obj['Email ID'] = r.emailId || '';
      }
      return obj;
    });
    exportDataset(
      format,
      'Completed Training Details',
      `Rows: ${rows.length}`,
      'Completed Training Details',
      'MOIL_Completed_Training_Details',
      rows,
    );
  };

  const handleFullExcelPdf = () => {
    if (filtered.length === 0) return;
    setPdfBusy('full-pdf');
    try {
      const payload = buildCompleteExcelDataPdf({
        title: 'Complete Training Records (All Excel Columns)',
        records: filtered,
        isAdmin,
        fileName: 'MOIL_Complete_Excel_Data_Report.pdf',
      });
      openPdfPreview(payload);
      logAuditEvent({
        action: 'EXCEL_DATA_PDF_EXPORTED',
        entityType: 'training_records',
        description: `Exported complete ${filtered.length}-row Excel source ledger as A3 Landscape PDF`,
        userRole: role || 'viewer',
      });
    } catch {
      notify('error', 'PDF export failed');
    } finally {
      setPdfBusy(null);
    }
  };

  const buildCertEntry = (r: TrainingRecord) => {
    const emp = employees.find((e) => e.empNo === r.empNo);
    const qr = emp ? qrCodes.find((q) => q.employeeDocId === emp.id && q.active) : undefined;
    return {
      employee: emp || {
        empNo: r.empNo,
        employeeName: r.employeeName,
        grade: r.grade,
        designation: r.designation,
        mineName: r.mineName || '',
        department: r.department,
        nameOfDepartment: r.nameOfDepartment,
        executiveCategory: r.executiveCategory,
        employeeGroup: r.employeeGroup,
        employeeSubgroup: r.employeeSubgroup,
        employeeSubgroupText: r.employeeSubgroupText,
      },
      training: r,
      qrTokenId: qr?.id,
    };
  };

  const handleRowCertificatePdf = async (r: TrainingRecord) => {
    setPdfBusy(`cert:${r.id}`);
    try {
      const payload = await buildTrainingCertificatePdf(buildCertEntry(r));
      openPdfPreview(payload);
    } catch {
      notify('error', 'Certificate PDF failed');
    } finally {
      setPdfBusy(null);
    }
  };

  const handleBulkCertificatesPdf = async () => {
    if (filtered.length === 0) return;
    const cap = 100;
    const subset = filtered.slice(0, cap);
    if (filtered.length > cap) {
      notify(
        'info',
        `Generating first ${cap} certificates`,
        'Filter by mine, department, or search to export a specific batch.',
      );
    }
    setPdfBusy('bulk-certs');
    try {
      const payload = await buildBulkCertificatesPdf(
        subset.map(buildCertEntry),
        'MOIL Training Completion Certificates',
        'MOIL_Training_Certificates_Pack.pdf',
      );
      openPdfPreview(payload);
      logAuditEvent({
        action: 'CERTIFICATES_BULK_EXPORTED',
        entityType: 'training_records',
        description: `Generated ${subset.length} training completion certificate PDFs`,
        userRole: role || 'viewer',
      });
    } catch {
      notify('error', 'Certificate pack failed');
    } finally {
      setPdfBusy(null);
    }
  };

  const ledgerSummary = useMemo(() => {
    const uniqueEmps = new Set(filtered.map((r) => r.empNo)).size;
    let inside = 0;
    let outside = 0;
    filtered.forEach((r) => {
      if (/out/i.test(r.outsideInside || '')) outside++;
      else if (/in/i.test(r.outsideInside || '')) inside++;
    });
    const totalDays = sumTrainingDurationDays(filtered);
    return { uniqueEmps, inside, outside, totalDays };
  }, [filtered]);

  const hasFilters = Boolean(search || mineFilter || deptFilter || typeFilter);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            Training Records (Completed Training Details)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Showing {filtered.length.toLocaleString()} of {trainingRecords.length.toLocaleString()} preserved source rows
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleFullExcelPdf}
            disabled={filtered.length === 0 || pdfBusy !== null}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            title="Export all 26 Excel columns plus Duration as an A3 Landscape PDF"
          >
            <FileText className="w-3.5 h-3.5" />
            {pdfBusy === 'full-pdf' ? 'Preparing...' : 'Full Data PDF'}
          </button>
          <button
            type="button"
            onClick={handleBulkCertificatesPdf}
            disabled={filtered.length === 0 || pdfBusy !== null}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#0F2744] hover:bg-[#1A3A63] rounded-md disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            title="Generate printable training completion certificates PDF"
          >
            <Award className="w-3.5 h-3.5" />
            {pdfBusy === 'bulk-certs' ? 'Preparing...' : 'Certificates PDF'}
          </button>
          <button
            type="button"
            onClick={() => handleExport('excel')}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            CSV
          </button>
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Records Shown', value: filtered.length.toLocaleString(), tone: 'text-slate-900' },
          { label: 'Unique Employees', value: ledgerSummary.uniqueEmps.toLocaleString(), tone: 'text-[#0F2744]' },
          {
            label: 'Inside / Outside',
            value: `${ledgerSummary.inside.toLocaleString()} / ${ledgerSummary.outside.toLocaleString()}`,
            tone: 'text-slate-900',
          },
          {
            label: 'Total Training-Days',
            value: ledgerSummary.totalDays > 0 ? `${ledgerSummary.totalDays.toLocaleString()} days` : '—',
            tone: 'text-[#0F2744]',
          },
        ].map((item) => (
          <div key={item.label} className="surface-card p-4">
            <p className="text-[11px] font-medium text-slate-500">{item.label}</p>
            <p className={`text-xl font-semibold tabular-nums mt-1 ${item.tone}`}>{item.value}</p>
          </div>
        ))}
      </div>

      <div className="surface-card p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="Emp ID, name, training, venue..."
            className="w-full pl-9 pr-8 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F2744]/15"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setPage(0);
              }}
              className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <select
          value={mineFilter}
          onChange={(e) => {
            setMineFilter(e.target.value);
            setPage(0);
          }}
          className="px-3 py-2 text-sm border border-slate-200 rounded-md bg-white"
        >
          <option value="">All Mines</option>
          {filterOptions.mines.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select
          value={deptFilter}
          onChange={(e) => {
            setDeptFilter(e.target.value);
            setPage(0);
          }}
          className="px-3 py-2 text-sm border border-slate-200 rounded-md bg-white"
        >
          <option value="">All Departments</option>
          {filterOptions.depts.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-2">
          <select
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setPage(0);
            }}
            className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-md bg-white"
          >
            <option value="">Inside &amp; Outside</option>
            <option value="Inside">Inside</option>
            <option value="Outside">Outside</option>
          </select>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setMineFilter('');
                setDeptFilter('');
                setTypeFilter('');
                setPage(0);
              }}
              className="text-xs font-medium text-[#B91C1C] hover:underline whitespace-nowrap cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      <div className="surface-card overflow-hidden">
        {loadingData ? (
          <div className="p-5 space-y-3" aria-busy="true" aria-label="Loading training records">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="grid grid-cols-7 gap-3 items-center">
                <div className="h-4 skeleton-pulse" />
                <div className="h-4 skeleton-pulse col-span-2" />
                <div className="h-4 skeleton-pulse col-span-2" />
                <div className="h-4 skeleton-pulse" />
                <div className="h-4 skeleton-pulse" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No training records available. Import the Excel workbook to populate this ledger.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Sr.</th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">Emp No.</th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">Employee Name</th>
                    <th className="py-2.5 px-3 font-medium">Grade</th>
                    <th className="py-2.5 px-3 font-medium">Mine</th>
                    <th className="py-2.5 px-3 font-medium">Department</th>
                    <th className="py-2.5 px-3 font-medium">Training Name</th>
                    <th className="py-2.5 px-3 font-medium">Venue</th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">Start Date</th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">End Date</th>
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">Duration</th>
                    <th className="py-2.5 px-3 font-medium">Type</th>
                    <th className="py-2.5 px-3 font-medium">Mobile</th>
                    <th className="py-2.5 px-3 font-medium">Email</th>
                    <th className="py-2.5 px-3 font-medium text-right">Cert</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {slice.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-3 tabular-nums text-slate-500">{r.srNo || '—'}</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums font-medium text-slate-900">
                        {r.empNo}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-900 font-medium">
                        {r.employeeName}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">{r.grade || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">{r.mineName || '—'}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                        {r.nameOfDepartment || r.department || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-900 max-w-[260px] truncate" title={r.trainingName}>
                        {r.trainingName}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">{r.venue || '—'}</td>
                      <td className="py-2.5 px-3 tabular-nums whitespace-nowrap text-slate-700">
                        {formatDisplayDate(r.trainingDateFrom)}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums whitespace-nowrap text-slate-700">
                        {formatDisplayDate(r.trainingDateTo || r.trainingDateFrom)}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums whitespace-nowrap font-medium text-[#0F2744]">
                        {formatTrainingDuration(r.trainingDateFrom, r.trainingDateTo)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                        {r.outsideInside || '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600">
                        {isAdmin ? r.mobileNumber || '—' : maskMobileNumber(r.mobileNumber)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {isAdmin ? r.emailId || '—' : maskEmail(r.emailId)}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={pdfBusy !== null}
                          onClick={() => handleRowCertificatePdf(r)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#0F2744] border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                          title="Generate training completion certificate PDF"
                        >
                          <Award className="w-3 h-3 text-[#B91C1C]" />
                          {pdfBusy === `cert:${r.id}` ? '...' : 'PDF'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
              <span className="tabular-nums">
                Page {page + 1} of {pageCount}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                  className="px-2.5 py-1 border border-slate-200 rounded disabled:opacity-40 cursor-pointer"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={page + 1 >= pageCount}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-2.5 py-1 border border-slate-200 rounded disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
