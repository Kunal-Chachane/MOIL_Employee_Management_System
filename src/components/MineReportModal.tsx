import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
  Legend,
  LineChart,
  Line,
} from 'recharts';
import {
  X,
  FileSpreadsheet,
  FileText,
  Printer,
  Filter,
  AlertTriangle,
  Mail,
  MessageSquare,
  Award,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { MOIL_CHART_COLORS, MOIL_LOGO_URL, matchMineCoordinate } from '../lib/constants';
import {
  buildMailtoFeedbackUrl,
  classifyWorkforceCategory,
  formatDisplayDate,
  formatTrainingDuration,
  getFeedbackDeadlineState,
  getTrainingDurationDays,
  isRetiredEmployee,
  maskEmail,
  maskMobileNumber,
  parseFlexibleDate,
} from '../lib/utils';
import { exportDataset, exportMultiSheetWorkbook } from '../lib/exports';
import {
  buildAllEmployeesDirectoryPdf,
  buildCompleteExcelDataPdf,
  buildEmployeeDossierPdf,
  buildTrainingCertificatePdf,
} from '../lib/pdfReports';
import { buildFeedbackQrUrl } from '../lib/qr';
import { logAuditEvent } from '../lib/audit';
import { usePdfPreview } from './PdfPreviewModal';

interface MineReportModalProps {
  mineName: string | null;
  onClose: () => void;
  onApplyAsFilter?: (mineName: string) => void;
}

type MineTab = 'overview' | 'employees' | 'trainings' | 'feedback' | 'exports';

export function MineReportModal({ mineName, onClose, onApplyAsFilter }: MineReportModalProps) {
  const { isAdmin, role } = useAuth();
  const { employees, trainingRecords, feedbackRequests, feedbackResponses, qrCodes } = useData();
  const { openPdfPreview } = usePdfPreview();
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);

  const [tab, setTab] = useState<MineTab>('overview');
  const [execFilter, setExecFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [genderFilter, setGenderFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');

  const matchesMine = (val?: string) => {
    if (!mineName) return false;
    const raw = (val || '').trim().toLowerCase();
    const target = mineName.trim().toLowerCase();
    if (raw === target) return true;
    const c1 = matchMineCoordinate(val);
    const c2 = matchMineCoordinate(mineName);
    return Boolean(c1 && c2 && c1.key === c2.key);
  };

  const mineEmpsAll = useMemo(
    () => (mineName ? employees.filter((e) => !e.deleted && matchesMine(e.mineName)) : []),
    [employees, mineName],
  );
  const mineDepts = useMemo(() => {
    const s = new Set<string>();
    mineEmpsAll.forEach((e) => {
      const d = e.nameOfDepartment || e.department;
      if (d) s.add(d);
    });
    return Array.from(s).sort();
  }, [mineEmpsAll]);

  const filteredEmps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mineEmpsAll.filter((e) => {
      if (execFilter && classifyWorkforceCategory(e) !== execFilter) return false;
      const d = e.nameOfDepartment || e.department || '';
      if (deptFilter && d !== deptFilter) return false;
      if (genderFilter && (e.gender || '').toUpperCase() !== genderFilter.toUpperCase()) return false;
      if (q) {
        const hay = [e.empNo, e.employeeName, e.designation, e.grade, d].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [mineEmpsAll, execFilter, deptFilter, genderFilter, search]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return trainingRecords.filter((r) => {
      if (!matchesMine(r.mineName)) return false;
      if (execFilter && classifyWorkforceCategory(r) !== execFilter) return false;
      const d = r.nameOfDepartment || r.department || '';
      if (deptFilter && d !== deptFilter) return false;
      if (genderFilter && (r.gender || '').toUpperCase() !== genderFilter.toUpperCase()) return false;
      if (typeFilter) {
        const isOut = /out/i.test(r.outsideInside || '');
        if (typeFilter === 'Outside' && !isOut) return false;
        if (typeFilter === 'Inside' && isOut) return false;
      }
      if (q) {
        const hay = [r.empNo, r.employeeName, r.trainingName, r.venue].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [trainingRecords, mineName, execFilter, deptFilter, genderFilter, typeFilter, search]);

  const empMap = useMemo(() => {
    const m = new Map<string, (typeof employees)[number]>();
    employees.forEach((e) => m.set(e.empNo, e));
    return m;
  }, [employees]);

  const filteredFbReqs = useMemo(
    () =>
      feedbackRequests.filter((r) => {
        if (!matchesMine(r.mineName)) return false;
        const emp = empMap.get(r.empNo);
        if (execFilter && classifyWorkforceCategory(emp || { executiveCategory: r.executiveCategory }) !== execFilter) {
          return false;
        }
        if (deptFilter && (r.department || emp?.nameOfDepartment || emp?.department || '') !== deptFilter) {
          return false;
        }
        return true;
      }),
    [feedbackRequests, mineName, execFilter, deptFilter, empMap],
  );

  const filteredFbResps = useMemo(() => {
    const allowedIds = new Set(filteredFbReqs.map((r) => r.id));
    return feedbackResponses.filter((r) => matchesMine(r.mineName) && (allowedIds.size === 0 || allowedIds.has(r.feedbackRequestId)));
  }, [feedbackResponses, mineName, filteredFbReqs]);

  const stats = useMemo(() => {
    let execCount = 0;
    let nonExecCount = 0;
    let prCount = 0;
    filteredEmps.forEach((e) => {
      const cat = classifyWorkforceCategory(e);
      if (cat === 'Executive') execCount++;
      else if (cat === 'PR Worker') prCount++;
      else nonExecCount++;
    });
    const retired = filteredEmps.filter((e) => isRetiredEmployee(e.employmentStatus, e.dateOfRetirement)).length;
    const uniqueParticipants = new Set(filteredRecords.map((r) => r.empNo)).size;
    const uniqueProgrammes = new Set(filteredRecords.map((r) => r.trainingName)).size;
    const submitted = filteredFbReqs.filter((r) => r.status === 'Submitted').length;
    const overdue = filteredFbReqs.filter((r) => getFeedbackDeadlineState(r).status === 'Overdue').length;
    const dueSoon = filteredFbReqs.filter((r) => getFeedbackDeadlineState(r).status === 'DueSoon').length;
    const avgRating =
      filteredFbResps.length > 0
        ? filteredFbResps.reduce((s, r) => s + r.averageRating, 0) / filteredFbResps.length
        : 0;
    return {
      total: filteredEmps.length,
      execCount,
      nonExecCount,
      prCount,
      active: filteredEmps.length - retired,
      retired,
      records: filteredRecords.length,
      uniqueParticipants,
      uniqueProgrammes,
      fbTotal: filteredFbReqs.length,
      fbSubmitted: submitted,
      fbPending: filteredFbReqs.length - submitted,
      overdue,
      dueSoon,
      fbRate: filteredFbReqs.length > 0 ? (submitted / filteredFbReqs.length) * 100 : 0,
      avgRating,
    };
  }, [filteredEmps, filteredRecords, filteredFbReqs, filteredFbResps]);

  const countBy = (arr: string[]) => {
    const m = new Map<string, number>();
    arr.forEach((v) => {
      const k = (v || 'Unspecified').trim() || 'Unspecified';
      m.set(k, (m.get(k) || 0) + 1);
    });
    return Array.from(m.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  };

  const deptChart = useMemo(
    () => countBy(filteredEmps.map((e) => e.nameOfDepartment || e.department || 'Unspecified')).slice(0, 10),
    [filteredEmps],
  );
  const gradeChart = useMemo(
    () => countBy(filteredEmps.map((e) => e.grade || 'Unspecified')).slice(0, 10),
    [filteredEmps],
  );
  const genderChart = useMemo(
    () =>
      countBy(
        filteredEmps.map((e) => {
          const g = (e.gender || '').toUpperCase();
          if (g === 'M' || g === 'MALE') return 'Male';
          if (g === 'F' || g === 'FEMALE') return 'Female';
          return 'Unspecified';
        }),
      ),
    [filteredEmps],
  );
  const execChart = useMemo(
    () =>
      [
        { name: 'Executive', value: stats.execCount, color: '#0F2744' },
        { name: 'Non-Executive', value: stats.nonExecCount, color: '#B91C1C' },
        { name: 'PR Workers', value: stats.prCount, color: '#B45309' },
      ].filter((x) => x.value > 0),
    [stats],
  );
  const locChart = useMemo(
    () =>
      countBy(
        filteredRecords.map((r) => (/out/i.test(r.outsideInside || '') ? 'Outside' : /in/i.test(r.outsideInside || '') ? 'Inside' : 'Unspecified')),
      ),
    [filteredRecords],
  );
  const monthlyTrend = useMemo(() => {
    const m = new Map<string, number>();
    filteredRecords.forEach((r) => {
      const d = parseFlexibleDate(r.trainingDateFrom);
      if (!d) return;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      m.set(key, (m.get(key) || 0) + 1);
    });
    return Array.from(m.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, count]) => ({ month, count }));
  }, [filteredRecords]);

  if (!mineName) return null;

  const coord = matchMineCoordinate(mineName);
  const safeFile = mineName.replace(/[^a-zA-Z0-9_-]/g, '_');

  const trainingCountByEmp = new Map<string, number>();
  filteredRecords.forEach((r) => {
    trainingCountByEmp.set(r.empNo, (trainingCountByEmp.get(r.empNo) || 0) + 1);
  });

  const buildEmployeeRows = () =>
    filteredEmps.map((e) => {
      const row: Record<string, string | number> = {
        'Emp No.': e.empNo,
        'Employee Name': e.employeeName,
        'Workforce Category': classifyWorkforceCategory(e),
        Grade: e.grade || '',
        Designation: e.designation || '',
        Department: e.nameOfDepartment || e.department || '',
        Gender: e.gender || '',
        Status: e.employmentStatus || 'Active',
        'Date of Retirement': e.dateOfRetirement || '',
        'Trainings Attended': trainingCountByEmp.get(e.empNo) || 0,
      };
      if (isAdmin) {
        row['Mobile Number'] = e.mobileNumber || '';
        row['Email ID'] = e.emailId || '';
      }
      return row;
    });

  const buildSummaryRows = () => [
    { Metric: 'Mine / Unit', Value: mineName },
    { Metric: 'Total Employees', Value: stats.total },
    { Metric: 'Executive', Value: stats.execCount },
    { Metric: 'Non-Executive', Value: stats.nonExecCount },
    { Metric: 'PR Workers', Value: stats.prCount },
    { Metric: 'Active Employees', Value: stats.active },
    { Metric: 'Retired Employees', Value: stats.retired },
    { Metric: 'Training Records', Value: stats.records },
    { Metric: 'Unique Participants', Value: stats.uniqueParticipants },
    { Metric: 'Feedback Invitations', Value: stats.fbTotal },
    { Metric: 'Feedback Submitted', Value: stats.fbSubmitted },
    { Metric: 'Feedback Overdue', Value: stats.overdue },
    { Metric: 'Submission Rate %', Value: Number(stats.fbRate.toFixed(1)) },
    { Metric: 'Average Rating / 5', Value: Number(stats.avgRating.toFixed(2)) },
  ];

  const buildTrainingRows = () =>
    filteredRecords.map((r) => ({
      'Emp No.': r.empNo,
      'Employee Name': r.employeeName,
      Category: classifyWorkforceCategory(r),
      Department: r.nameOfDepartment || r.department || '',
      'Training Name': r.trainingName,
      Venue: r.venue || '',
      'Start Date': r.trainingDateFrom || '',
      'End Date': r.trainingDateTo || '',
      Duration: formatTrainingDuration(r.trainingDateFrom, r.trainingDateTo),
      'Duration (Days)': getTrainingDurationDays(r.trainingDateFrom, r.trainingDateTo) ?? '',
      'Inside / Outside': r.outsideInside || '',
    }));

  const buildFeedbackRows = () =>
    filteredFbReqs.map((r) => {
      const resp = filteredFbResps.find((x) => x.feedbackRequestId === r.id);
      const dl = getFeedbackDeadlineState(r);
      return {
        'Emp No.': r.empNo,
        Employee: r.employeeName,
        Training: r.trainingName,
        Status: r.status,
        'Deadline Alert': dl.label,
        Deadline: formatDisplayDate(dl.deadlineIso),
        'SMS Status': r.smsStatus || '—',
        'Email Status': r.emailStatus || '—',
        'Avg Rating': resp ? Number(resp.averageRating.toFixed(2)) : '',
      };
    });

  const buildRetirementRows = () =>
    filteredEmps
      .filter((e) => e.dateOfRetirement)
      .map((e) => ({
        'Emp No.': e.empNo,
        Employee: e.employeeName,
        Category: classifyWorkforceCategory(e),
        Designation: e.designation || '',
        'Date of Retirement': e.dateOfRetirement || '',
        Status: isRetiredEmployee(e.employmentStatus, e.dateOfRetirement) ? 'Retired' : 'Active',
      }));

  const handleDownloadCompleteWorkbook = () => {
    exportMultiSheetWorkbook(`MOIL_${safeFile}_Complete_Reports.xlsx`, [
      { name: 'Summary', rows: buildSummaryRows() },
      { name: 'Employees', rows: buildEmployeeRows() },
      { name: 'Trainings', rows: buildTrainingRows() },
      { name: 'Feedback & Alerts', rows: buildFeedbackRows() },
      { name: 'Retirement', rows: buildRetirementRows() },
    ]);
    logAuditEvent({
      action: 'MINE_REPORT_EXPORTED',
      entityType: 'reports',
      description: `Downloaded complete multi-sheet report workbook for ${mineName}`,
      userRole: role || 'viewer',
    });
  };

  const execPct = stats.total > 0 ? Math.round((stats.execCount / stats.total) * 100) : 0;
  const prPct = stats.total > 0 ? Math.round((stats.prCount / stats.total) * 100) : 0;
  const nonExecPct = stats.total > 0 ? Math.max(0, 100 - execPct - prPct) : 0;

  const handleMinePdfPack = async () => {
    if (filteredEmps.length === 0) return;
    setPdfBusy('pack');
    try {
      const payload = await buildAllEmployeesDirectoryPdf({
        title: `${mineName} — Complete Employee Reports`,
        subtitle: `${filteredEmps.length} employee dossiers`,
        employees: filteredEmps,
        trainingRecords: filteredRecords,
        feedbackRequests: filteredFbReqs,
        feedbackResponses: filteredFbResps,
        qrCodes,
        isAdmin,
        fileName: `MOIL_${safeFile}_Employee_Reports.pdf`,
      });
      openPdfPreview(payload);
    } finally {
      setPdfBusy(null);
    }
  };

  const handleMineFullExcelPdf = () => {
    if (filteredRecords.length === 0) return;
    setPdfBusy('wide');
    try {
      const payload = buildCompleteExcelDataPdf({
        title: `${mineName} — Complete Excel Training Data`,
        records: filteredRecords,
        isAdmin,
        fileName: `MOIL_${safeFile}_Full_Excel_Data.pdf`,
      });
      openPdfPreview(payload);
    } finally {
      setPdfBusy(null);
    }
  };

  const handleMineEmployeePdf = async (emp: (typeof filteredEmps)[number]) => {
    setPdfBusy(`emp:${emp.id}`);
    try {
      const payload = await buildEmployeeDossierPdf({
        employee: emp,
        trainings: filteredRecords.filter((r) => r.empNo === emp.empNo),
        feedbackRequests: filteredFbReqs.filter((r) => r.empNo === emp.empNo),
        feedbackResponses: filteredFbResps.filter((r) => r.empNo === emp.empNo),
        qrCode: qrCodes.find((q) => q.employeeDocId === emp.id && q.active),
        isAdmin,
      });
      openPdfPreview(payload);
    } finally {
      setPdfBusy(null);
    }
  };

  const handleMineCertPdf = async (rec: (typeof filteredRecords)[number]) => {
    setPdfBusy(`cert:${rec.id}`);
    try {
      const emp = empMap.get(rec.empNo);
      const qr = emp ? qrCodes.find((q) => q.employeeDocId === emp.id && q.active) : undefined;
      const payload = await buildTrainingCertificatePdf({
        employee: emp || {
          empNo: rec.empNo,
          employeeName: rec.employeeName,
          grade: rec.grade,
          designation: rec.designation,
          mineName: rec.mineName || mineName,
          department: rec.department,
          nameOfDepartment: rec.nameOfDepartment,
          executiveCategory: rec.executiveCategory,
          employeeGroup: rec.employeeGroup,
          employeeSubgroup: rec.employeeSubgroup,
          employeeSubgroupText: rec.employeeSubgroupText,
        },
        training: rec,
        qrTokenId: qr?.id,
      });
      openPdfPreview(payload);
    } finally {
      setPdfBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-5 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl max-w-6xl w-full max-h-[94vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-[#0F2744] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={MOIL_LOGO_URL}
              alt="MOIL Limited official logo"
              className="w-10 h-10 rounded-full bg-white p-0.5 object-contain shrink-0"
            />
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wider text-slate-300">
                Complete Mine Report {coord ? `· ${coord.district}, ${coord.state}` : ''}
              </p>
              <h2 className="font-display text-xl font-semibold mt-0.5 truncate">{mineName}</h2>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 no-print">
            {onApplyAsFilter && (
              <button
                type="button"
                onClick={() => {
                  onApplyAsFilter(mineName);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white text-[#0F2744] rounded-md hover:bg-slate-100 cursor-pointer"
              >
                <Filter className="w-3.5 h-3.5" />
                Filter Dashboard
              </button>
            )}
            <button
              type="button"
              disabled={filteredEmps.length === 0 || pdfBusy !== null}
              onClick={handleMinePdfPack}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/15 border border-white/25 text-white rounded-md hover:bg-white/25 disabled:opacity-40 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              {pdfBusy === 'pack' ? 'Building...' : 'All PDF Reports'}
            </button>
            <button
              type="button"
              onClick={handleDownloadCompleteWorkbook}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#B91C1C] text-white rounded-md hover:bg-[#991B1B] cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              All Reports (.xlsx)
            </button>
            <button
              type="button"
              disabled={filteredRecords.length === 0 || pdfBusy !== null}
              onClick={handleMineFullExcelPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-white/30 text-white rounded-md hover:bg-white/10 disabled:opacity-40 cursor-pointer"
              title="Export all Excel columns for this mine as A3 Landscape PDF"
            >
              <FileText className="w-3.5 h-3.5" />
              Full PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
              aria-label="Close mine report"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Mine-Level Filters & Tabs */}
        <div className="px-6 py-3 border-b border-slate-200 bg-slate-50 space-y-3 shrink-0 no-print">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee or training..."
              className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md flex-1 min-w-[180px]"
            />
            <select
              value={execFilter}
              onChange={(e) => setExecFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
            >
              <option value="">All Categories</option>
              <option value="Executive">Executive</option>
              <option value="Non-Executive">Non-Executive</option>
              <option value="PR Worker">PR Workers</option>
            </select>
            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
            >
              <option value="">All Departments</option>
              {mineDepts.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              value={genderFilter}
              onChange={(e) => setGenderFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
            >
              <option value="">All Genders</option>
              <option value="M">Male</option>
              <option value="F">Female</option>
            </select>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
            >
              <option value="">Inside &amp; Outside</option>
              <option value="Inside">Inside</option>
              <option value="Outside">Outside</option>
            </select>
            {(execFilter || deptFilter || genderFilter || typeFilter || search) && (
              <button
                type="button"
                onClick={() => {
                  setExecFilter('');
                  setDeptFilter('');
                  setGenderFilter('');
                  setTypeFilter('');
                  setSearch('');
                }}
                className="text-xs text-[#B91C1C] hover:underline cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {(
              [
                ['overview', 'Overview & Charts'],
                ['employees', `Employees (${stats.total})`],
                ['trainings', `Trainings (${stats.records})`],
                ['feedback', `Feedback & Alerts (${stats.fbTotal})`],
                ['exports', 'Export Suite'],
              ] as Array<[MineTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tab === id ? 'bg-[#0F2744] text-white' : 'text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 bg-[#F8FAFC]">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
            {[
              ['Total Employees', stats.total],
              ['Executive', stats.execCount],
              ['Non-Executive', stats.nonExecCount],
              ['PR Workers', stats.prCount],
              ['Training Records', stats.records],
              ['Feedback Rate', `${stats.fbRate.toFixed(0)}%`],
              ['Overdue Alerts', stats.overdue],
              ['Avg Rating', stats.avgRating > 0 ? `${stats.avgRating.toFixed(2)}/5` : '—'],
            ].map(([label, val]) => (
              <div key={String(label)} className="bg-white border border-slate-200 rounded-lg p-3">
                <p className="text-[11px] text-slate-500">{label}</p>
                <p
                  className={`text-xl font-semibold tabular-nums mt-1 ${
                    label === 'Overdue Alerts' && Number(val) > 0
                      ? 'text-[#B91C1C]'
                      : label === 'PR Workers'
                        ? 'text-amber-700'
                        : 'text-slate-900'
                  }`}
                >
                  {val}
                </p>
              </div>
            ))}
          </div>

          {/* Exec / Non-Exec / PR Workers Visual Bar */}
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-2">
              <span className="font-semibold text-slate-900">
                Executives, Non-Executives &amp; PR Workers ({mineName})
              </span>
              <span className="tabular-nums text-slate-600">
                Executive: <strong>{stats.execCount}</strong> ({execPct}%) · Non-Executive:{' '}
                <strong>{stats.nonExecCount}</strong> ({nonExecPct}%) · PR Workers:{' '}
                <strong className="text-amber-700">{stats.prCount}</strong> ({prPct}%)
              </span>
            </div>
            <div className="h-3 w-full bg-slate-100 rounded-full overflow-hidden flex">
              <div className="h-full bg-[#0F2744]" style={{ width: `${execPct}%` }} />
              <div className="h-full bg-[#B91C1C]" style={{ width: `${nonExecPct}%` }} />
              <div className="h-full bg-amber-600" style={{ width: `${prPct}%` }} />
            </div>
          </div>

          {tab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <ChartCard title="Exec / Non-Exec / PR Workers">
                {execChart.length === 0 ? (
                  <EmptyMsg />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={execChart} dataKey="value" nameKey="name" outerRadius={72} label>
                        {execChart.map((slice) => (
                          <Cell key={slice.name} fill={slice.color} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </ChartCard>

              <ChartCard title="Department Distribution">
                {deptChart.length === 0 ? (
                  <EmptyMsg />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={deptChart} layout="vertical" margin={{ left: 10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                      <YAxis dataKey="name" type="category" width={100} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Bar dataKey="value" fill="#0F2744" radius={[0, 3, 3, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </ChartCard>

              <ChartCard title="Grade Distribution">
                {gradeChart.length === 0 ? (
                  <EmptyMsg />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={gradeChart}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="value" fill="#0D9488" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </ChartCard>

              <ChartCard title="Gender Distribution">
                {genderChart.length === 0 ? (
                  <EmptyMsg />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={genderChart} dataKey="value" nameKey="name" outerRadius={72} label>
                        {genderChart.map((_, i) => (
                          <Cell key={i} fill={MOIL_CHART_COLORS[(i + 2) % MOIL_CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </ChartCard>

              <ChartCard title="Inside vs Outside Trainings">
                {locChart.length === 0 ? (
                  <EmptyMsg />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={locChart} dataKey="value" nameKey="name" outerRadius={72} label>
                        {locChart.map((_, i) => (
                          <Cell key={i} fill={MOIL_CHART_COLORS[(i + 4) % MOIL_CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </ChartCard>

              <ChartCard title="Monthly Training Trend">
                {monthlyTrend.length === 0 ? (
                  <EmptyMsg />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={monthlyTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Line type="monotone" dataKey="count" stroke="#B91C1C" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </ChartCard>
            </div>
          )}

          {tab === 'employees' && (
            <div className="space-y-4">
              {filteredEmps.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
                  No matching employees recorded for {mineName}.
                </div>
              ) : (
                filteredEmps.map((emp) => (
                  <div key={emp.id} className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <h4 className="text-sm font-semibold text-[#0F2744]">
                        {emp.employeeName} <span className="font-mono text-xs text-slate-500">({emp.empNo})</span>
                      </h4>
                      <button
                        type="button"
                        disabled={pdfBusy !== null}
                        onClick={() => handleMineEmployeePdf(emp)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#B91C1C] border border-red-200 rounded hover:bg-red-50 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                      >
                        <FileText className="w-3 h-3" />
                        {pdfBusy === `emp:${emp.id}` ? '...' : 'PDF Report'}
                      </button>
                    </div>
                    <dl className="flex flex-col divide-y divide-slate-100 text-xs">
                      {[
                        ['Category', classifyWorkforceCategory(emp)],
                        ['Grade', emp.grade || '—'],
                        ['Designation', emp.designation || '—'],
                        ['Department', emp.nameOfDepartment || emp.department || '—'],
                        ['Gender', emp.gender || '—'],
                        ['Status', emp.employmentStatus || 'Active'],
                        ['Mobile', isAdmin ? emp.mobileNumber || '—' : maskMobileNumber(emp.mobileNumber)],
                        ['Email', isAdmin ? emp.emailId || '—' : maskEmail(emp.emailId)],
                        ['Date of Retirement', formatDisplayDate(emp.dateOfRetirement)],
                        ['Trainings Attended', String(trainingCountByEmp.get(emp.empNo) || 0)],
                      ].map(([k, v]) => (
                        <div key={k} className="py-1.5 flex flex-col gap-0.5">
                          <dt className="text-[10px] uppercase tracking-wide text-slate-500">{k}</dt>
                          <dd className="font-medium text-slate-900 break-words">{v}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'trainings' && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              {filteredRecords.length === 0 ? (
                <p className="p-10 text-center text-sm text-slate-500">
                  No training participation records found for {mineName}.
                </p>
              ) : (
                <div className="divide-y divide-slate-200">
                  {filteredRecords.map((r) => (
                    <div key={r.id} className="p-4 flex flex-col gap-2.5 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">{r.trainingName}</p>
                          <p className="text-slate-600 mt-0.5">
                            Participant: <strong>{r.employeeName}</strong> ({r.empNo}) ·{' '}
                            {classifyWorkforceCategory(r)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[#0F2744] tabular-nums whitespace-nowrap">
                            {formatTrainingDuration(r.trainingDateFrom, r.trainingDateTo)}
                          </span>
                          <button
                            type="button"
                            disabled={pdfBusy !== null}
                            onClick={() => handleMineCertPdf(r)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-[#0F2744] border border-slate-200 bg-white rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                          >
                            <Award className="w-3 h-3 text-[#B91C1C]" />
                            {pdfBusy === `cert:${r.id}` ? '...' : 'Certificate'}
                          </button>
                        </div>
                      </div>
                      <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-2 pt-2 border-t border-slate-100">
                        <div>
                          <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                            Start Date
                          </dt>
                          <dd className="mt-0.5 font-medium text-slate-900 tabular-nums">
                            {formatDisplayDate(r.trainingDateFrom)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                            End Date
                          </dt>
                          <dd className="mt-0.5 font-medium text-slate-900 tabular-nums">
                            {formatDisplayDate(r.trainingDateTo || r.trainingDateFrom)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                            Duration
                          </dt>
                          <dd className="mt-0.5 font-semibold text-[#0F2744] tabular-nums">
                            {formatTrainingDuration(r.trainingDateFrom, r.trainingDateTo)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                            Venue
                          </dt>
                          <dd className="mt-0.5 text-slate-800">{r.venue || '—'}</dd>
                        </div>
                        <div>
                          <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                            Organized By
                          </dt>
                          <dd className="mt-0.5 text-slate-800">{r.organizedBy || '—'}</dd>
                        </div>
                        <div>
                          <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                            Type
                          </dt>
                          <dd className="mt-0.5 text-slate-800">{r.outsideInside || '—'}</dd>
                        </div>
                      </dl>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'feedback' && (
            <div className="space-y-4">
              {stats.overdue > 0 && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2 text-xs text-[#B91C1C]">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    <strong>{stats.overdue}</strong> feedback form(s) at {mineName} are past their deadline.
                  </span>
                </div>
              )}
              {filteredFbReqs.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
                  No feedback requests recorded for {mineName}.
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredFbReqs.map((req) => {
                    const dl = getFeedbackDeadlineState(req);
                    const emp = empMap.get(req.empNo);
                    const resp = filteredFbResps.find((x) => x.feedbackRequestId === req.id);
                    const fbUrl = buildFeedbackQrUrl(req.id);
                    const mailHref = emp?.emailId
                      ? buildMailtoFeedbackUrl(
                          emp.emailId,
                          `MOIL Training Feedback Reminder: ${req.trainingName}`,
                          `Dear ${req.employeeName},\n\nPlease complete your training feedback for "${req.trainingName}" before ${formatDisplayDate(dl.deadlineIso)}:\n${fbUrl}\n\nRegards,\nMOIL Training Cell`,
                        )
                      : null;
                    return (
                      <div key={req.id} className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col gap-1.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-slate-900">
                            {req.employeeName} <span className="font-mono text-xs text-slate-500">({req.empNo})</span>
                          </p>
                          <span
                            className={`font-semibold ${
                              dl.status === 'Submitted'
                                ? 'text-[#15803D]'
                                : dl.status === 'Overdue'
                                  ? 'text-[#B91C1C]'
                                  : dl.status === 'DueSoon'
                                    ? 'text-amber-700'
                                    : 'text-slate-600'
                            }`}
                          >
                            {dl.label}
                          </span>
                        </div>
                        <p className="text-slate-700">{req.trainingName}</p>
                        <p className="text-slate-500">
                          Deadline: {formatDisplayDate(dl.deadlineIso)} · SMS: {req.smsStatus || '—'} · Email:{' '}
                          {req.emailStatus || '—'} · Rating: {resp ? `${resp.averageRating.toFixed(1)}/5` : 'Pending'}
                        </p>
                        {req.status !== 'Submitted' && isAdmin && (
                          <div className="flex flex-wrap items-center gap-2 pt-2">
                            {mailHref && (
                              <a
                                href={mailHref}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0F2744] border border-slate-200 rounded hover:bg-slate-50"
                              >
                                <Mail className="w-3 h-3" />
                                Email Employee
                              </a>
                            )}
                            {emp?.mobileNumber && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                                <MessageSquare className="w-3 h-3" />
                                Use Feedback module for SMS gateway alert
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'exports' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {[
                { id: 'summary', title: 'Mine Summary (Exec / Non-Exec)', rows: buildSummaryRows() },
                { id: 'employees', title: 'Mine Employee Roster', rows: buildEmployeeRows() },
                { id: 'trainings', title: 'Mine Training Participation', rows: buildTrainingRows() },
                { id: 'feedback', title: 'Mine Feedback & Deadline Alerts', rows: buildFeedbackRows() },
                { id: 'retirement', title: 'Mine Retirement Report', rows: buildRetirementRows() },
              ].map((rep) => (
                <div key={rep.id} className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">{rep.title}</h4>
                    <p className="text-xs text-slate-500 tabular-nums mt-0.5">{rep.rows.length} rows</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={rep.rows.length === 0}
                      onClick={() =>
                        exportDataset('excel', `${mineName} — ${rep.title}`, `MOIL Mine Report`, rep.id, `MOIL_${safeFile}_${rep.id}`, rep.rows)
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-[#0F2744] rounded disabled:opacity-40 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3 h-3" />
                      Excel
                    </button>
                    <button
                      type="button"
                      disabled={rep.rows.length === 0}
                      onClick={() =>
                        exportDataset('csv', `${mineName} — ${rep.title}`, `MOIL Mine Report`, rep.id, `MOIL_${safeFile}_${rep.id}`, rep.rows)
                      }
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded disabled:opacity-40 cursor-pointer"
                    >
                      CSV
                    </button>
                    <button
                      type="button"
                      disabled={rep.rows.length === 0}
                      onClick={() =>
                        exportDataset('pdf', `${mineName} — ${rep.title}`, `MOIL Mine Report`, rep.id, `MOIL_${safeFile}_${rep.id}`, rep.rows)
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded disabled:opacity-40 cursor-pointer"
                    >
                      <FileText className="w-3 h-3" />
                      PDF
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4">
      <h4 className="font-display text-sm font-semibold text-slate-900 mb-3">{title}</h4>
      <div className="h-56">{children}</div>
    </div>
  );
}

function EmptyMsg() {
  return (
    <div className="h-full flex items-center justify-center border border-dashed border-slate-200 rounded-md text-xs text-slate-400">
      No records for current filter
    </div>
  );
}
