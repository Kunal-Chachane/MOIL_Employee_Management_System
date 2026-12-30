import React, { useMemo, useState } from 'react';
import { FileSpreadsheet, FileText, Printer, MapPin, Award, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { exportDataset } from '../lib/exports';
import {
  classifyWorkforceCategory,
  formatGenderFull,
  formatTrainingDuration,
  getTrainingDurationDays,
  isRetiredEmployee,
} from '../lib/utils';
import {
  buildAllEmployeesDirectoryPdf,
  buildBulkCertificatesPdf,
  buildCompleteExcelDataPdf,
} from '../lib/pdfReports';
import { logAuditEvent } from '../lib/audit';
import { MineReportModal } from '../components/MineReportModal';
import { usePdfPreview } from '../components/PdfPreviewModal';
import { MOIL_LOGO_URL } from '../lib/constants';
import { useToast } from '../components/Toast';

export function ReportsModule() {
  const { isAdmin, role } = useAuth();
  const {
    employees,
    trainingRecords,
    feedbackRequests,
    feedbackResponses,
    qrCodes,
    smsNotifications,
    surveyMonkeySyncLogs,
  } = useData();
  const { openPdfPreview } = usePdfPreview();
  const { notify } = useToast();

  const [selectedMineReport, setSelectedMineReport] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const activeEmps = employees.filter((e) => !e.deleted);

  const mineCards = useMemo(() => {
    const m = new Map<string, { mine: string; total: number; exec: number; nonExec: number; pr: number; trainings: number }>();
    activeEmps.forEach((e) => {
      const k = e.mineName || 'Unspecified';
      const cur = m.get(k) || { mine: k, total: 0, exec: 0, nonExec: 0, pr: 0, trainings: 0 };
      cur.total++;
      const cat = classifyWorkforceCategory(e);
      if (cat === 'Executive') cur.exec++;
      else if (cat === 'PR Worker') cur.pr++;
      else cur.nonExec++;
      m.set(k, cur);
    });
    trainingRecords.forEach((r) => {
      const k = r.mineName || 'Unspecified';
      if (m.has(k)) m.get(k)!.trainings++;
    });
    return Array.from(m.values()).sort((a, b) => b.total - a.total);
  }, [activeEmps, trainingRecords]);

  const reports = [
    {
      id: 'employee-master',
      title: 'Employee Master Report',
      description: 'Complete master roster preserving exact Employee IDs and unit metadata.',
      count: activeEmps.length,
      build: () =>
        activeEmps.map((e) => {
          const row: Record<string, string | number> = {
            'Emp No.': e.empNo,
            'Employee Name': e.employeeName,
            Grade: e.grade || '',
            Designation: e.designation || '',
            'Mine Name': e.mineName,
            Department: e.nameOfDepartment || e.department || '',
            'Workforce Category': classifyWorkforceCategory(e),
            Category: e.executiveCategory || '',
            Gender: formatGenderFull(e.gender) === '—' ? '' : formatGenderFull(e.gender),
            Status: e.employmentStatus || 'Active',
            'Date of Retirement': e.dateOfRetirement || '',
          };
          row['Mobile Number'] = e.mobileNumber || '';
          row['Email ID'] = e.emailId || '';
          row['Caste'] = e.caste || '';
          return row;
        }),
    },
    {
      id: 'mine-wise-emp',
      title: 'Mine-wise Employee Report',
      description: 'Headcount, Exec / Non-Exec / PR Worker split, and training counts grouped by MOIL mine.',
      count: new Set(activeEmps.map((e) => e.mineName)).size,
      build: () => {
        const m = new Map<string, { total: number; exec: number; nonExec: number; pr: number; trgs: number }>();
        activeEmps.forEach((e) => {
          const key = e.mineName || 'Unspecified';
          const c = m.get(key) || { total: 0, exec: 0, nonExec: 0, pr: 0, trgs: 0 };
          c.total++;
          const cat = classifyWorkforceCategory(e);
          if (cat === 'Executive') c.exec++;
          else if (cat === 'PR Worker') c.pr++;
          else c.nonExec++;
          m.set(key, c);
        });
        trainingRecords.forEach((r) => {
          const key = r.mineName || 'Unspecified';
          if (m.has(key)) m.get(key)!.trgs++;
        });
        return Array.from(m.entries()).map(([mine, v]) => ({
          'Mine Name': mine,
          'Total Employees': v.total,
          Executive: v.exec,
          'Non-Executive': v.nonExec,
          'PR Workers': v.pr,
          'Training Records': v.trgs,
        }));
      },
    },
    {
      id: 'dept-wise-emp',
      title: 'Department-wise Employee Report',
      description: 'Department headcounts across all active operational units.',
      count: new Set(activeEmps.map((e) => e.nameOfDepartment || e.department)).size,
      build: () => {
        const m = new Map<string, number>();
        activeEmps.forEach((e) => {
          const k = e.nameOfDepartment || e.department || 'Unspecified';
          m.set(k, (m.get(k) || 0) + 1);
        });
        return Array.from(m.entries()).map(([dept, count]) => ({
          Department: dept,
          'Employee Count': count,
        }));
      },
    },
    {
      id: 'training-participation',
      title: 'Training Participation Report',
      description: 'All completed training participation records from Excel and manual assignments.',
      count: trainingRecords.length,
      build: () =>
        trainingRecords.map((r) => ({
          'Sr. No.': r.srNo || '',
          'Emp No.': r.empNo,
          'Employee Name': r.employeeName,
          Mine: r.mineName || '',
          Department: r.nameOfDepartment || r.department || '',
          'Training Name': r.trainingName,
          Venue: r.venue || '',
          'Start Date': r.trainingDateFrom || '',
          'End Date': r.trainingDateTo || '',
          Duration: formatTrainingDuration(r.trainingDateFrom, r.trainingDateTo),
          'Duration (Days)': getTrainingDurationDays(r.trainingDateFrom, r.trainingDateTo) ?? '',
          'Outside / Inside': r.outsideInside || '',
        })),
    },
    {
      id: 'emp-training-history',
      title: 'Employee Training History',
      description: 'Summary of total trainings attended per employee.',
      count: activeEmps.length,
      build: () => {
        const cMap = new Map<string, number>();
        trainingRecords.forEach((r) => cMap.set(r.empNo, (cMap.get(r.empNo) || 0) + 1));
        return activeEmps.map((e) => ({
          'Emp No.': e.empNo,
          'Employee Name': e.employeeName,
          Mine: e.mineName,
          Designation: e.designation || '',
          'Total Trainings Attended': cMap.get(e.empNo) || 0,
        }));
      },
    },
    {
      id: 'training-feedback',
      title: 'Training-wise Feedback Report',
      description: 'Average rating across all 6 metrics for each training programme.',
      count: feedbackResponses.length,
      build: () =>
        feedbackResponses.map((r) => ({
          'Emp No.': r.empNo,
          Employee: r.employeeName || '',
          Training: r.trainingName || r.trainingProgrammeId,
          Mine: r.mineName || '',
          Overall: r.overallSatisfaction,
          Trainer: r.trainerKnowledge,
          Content: r.contentQuality,
          Usefulness: r.usefulness,
          Facilities: r.facilities,
          Outcomes: r.learningOutcomes,
          Average: r.averageRating,
          Source: r.source,
        })),
    },
    {
      id: 'pending-feedback',
      title: 'Pending Feedback Report',
      description: 'Employees with outstanding or reopened feedback submissions.',
      count: feedbackRequests.filter((r) => r.status !== 'Submitted').length,
      build: () =>
        feedbackRequests
          .filter((r) => r.status !== 'Submitted')
          .map((r) => ({
            'Emp No.': r.empNo,
            Employee: r.employeeName,
            Mine: r.mineName || '',
            Training: r.trainingName,
            Status: r.status,
            'SMS Status': r.smsStatus || '',
            Reminders: r.reminderCount || 0,
          })),
    },
    {
      id: 'feedback-satisfaction',
      title: 'Feedback Satisfaction Report',
      description: 'Overall satisfaction summary grouped by mine.',
      count: new Set(feedbackResponses.map((r) => r.mineName)).size,
      build: () => {
        const m = new Map<string, { sum: number; count: number }>();
        feedbackResponses.forEach((r) => {
          const k = r.mineName || 'Unspecified';
          const c = m.get(k) || { sum: 0, count: 0 };
          c.sum += r.averageRating;
          c.count++;
          m.set(k, c);
        });
        return Array.from(m.entries()).map(([mine, v]) => ({
          Mine: mine,
          Responses: v.count,
          'Average Rating': Number((v.sum / v.count).toFixed(2)),
        }));
      },
    },
    ...(isAdmin
      ? [
          {
            id: 'sms-report',
            title: 'SMS Notification Report',
            description: 'Audit of queued, sent, delivered, failed, and cancelled SMS messages.',
            count: smsNotifications.length,
            build: () =>
              smsNotifications.map((s) => ({
                'Emp No.': s.empNo,
                Employee: s.employeeName || '',
                Mobile: s.mobileNumber,
                Training: s.trainingName || '',
                Type: s.messageType,
                Provider: s.provider,
                Status: s.status,
                Error: s.errorMessage || '',
              })),
          },
          {
            id: 'surveymonkey-sync',
            title: 'SurveyMonkey Synchronization Report',
            description: 'Sync logs covering manual pulls and webhook events.',
            count: surveyMonkeySyncLogs.length,
            build: () =>
              surveyMonkeySyncLogs.map((l) => ({
                Timestamp: l.timestamp,
                Type: l.syncType,
                Status: l.status,
                Imported: l.importedCount,
                Duplicates: l.skippedDuplicates,
                Errors: l.errorCount,
                'Error Message': l.errorMessage || '',
              })),
          },
        ]
      : []),
    {
      id: 'retirement-report',
      title: 'Retirement Report',
      description: 'Active and retired employees ordered by recorded Date of Retirement.',
      count: activeEmps.filter((e) => e.dateOfRetirement).length,
      build: () =>
        activeEmps
          .filter((e) => e.dateOfRetirement)
          .map((e) => ({
            'Emp No.': e.empNo,
            Employee: e.employeeName,
            Mine: e.mineName,
            Designation: e.designation || '',
            'Date of Retirement': e.dateOfRetirement || '',
            Status: isRetiredEmployee(e.employmentStatus, e.dateOfRetirement)
              ? 'Retired'
              : 'Active',
          })),
    },
  ];

  const triggerExport = (report: (typeof reports)[number], format: 'excel' | 'csv' | 'pdf') => {
    const rows = report.build();
    if (rows.length === 0) return;
    exportDataset(
      format,
      report.title,
      `MOIL Employee 360 · ${rows.length} rows`,
      report.title.slice(0, 30),
      `MOIL_${report.id}`,
      rows,
    );
    logAuditEvent({
      action: 'REPORT_EXPORTED',
      entityType: 'reports',
      entityId: report.id,
      description: `Exported ${report.title} (${rows.length} rows) as ${format.toUpperCase()}`,
      userRole: role || 'viewer',
    });
  };

  const handleAllEmployeesPdf = async () => {
    if (activeEmps.length === 0) return;
    setPdfBusy('all-emps');
    try {
      const payload = await buildAllEmployeesDirectoryPdf({
        title: 'Complete Employee 360 Reports Pack',
        subtitle: `${activeEmps.length} active employees + executive summary`,
        employees: activeEmps,
        trainingRecords,
        feedbackRequests,
        feedbackResponses,
        qrCodes,
        isAdmin,
        fileName: 'MOIL_All_Employee_360_Reports.pdf',
      });
      openPdfPreview(payload);
      logAuditEvent({
        action: 'EMPLOYEES_BULK_PDF_EXPORTED',
        entityType: 'reports',
        description: `Generated complete PDF dossier pack for ${activeEmps.length} employees`,
        userRole: role || 'viewer',
      });
    } catch {
      notify('error', 'Bulk employee PDF failed');
    } finally {
      setPdfBusy(null);
    }
  };

  const handleCompleteExcelPdf = () => {
    if (trainingRecords.length === 0) return;
    setPdfBusy('excel-pdf');
    try {
      const payload = buildCompleteExcelDataPdf({
        title: 'Complete MOIL Excel Dataset (All 26 Columns + Duration)',
        records: trainingRecords,
        isAdmin,
        fileName: 'MOIL_Complete_Excel_Data_All_Columns.pdf',
      });
      openPdfPreview(payload);
      logAuditEvent({
        action: 'EXCEL_DATA_PDF_EXPORTED',
        entityType: 'reports',
        description: `Generated A3 Landscape PDF containing all ${trainingRecords.length} Excel source rows`,
        userRole: role || 'viewer',
      });
    } catch {
      notify('error', 'Excel Data PDF failed');
    } finally {
      setPdfBusy(null);
    }
  };

  const handleAllCertificatesPdf = async () => {
    if (trainingRecords.length === 0) return;
    const cap = 100;
    const subset = trainingRecords.slice(0, cap);
    if (trainingRecords.length > cap) {
      notify(
        'info',
        `Generating first ${cap} certificates`,
        'Use Training Management or Mine Reports to export a targeted batch.',
      );
    }
    setPdfBusy('certs');
    try {
      const empByNo = new Map(employees.map((e) => [e.empNo, e]));
      const qrByEmp = new Map(
        qrCodes.filter((q) => q.active).map((q) => [q.employeeDocId, q.id]),
      );
      const payload = await buildBulkCertificatesPdf(
        subset.map((r) => {
          const emp = empByNo.get(r.empNo);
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
            qrTokenId: emp ? qrByEmp.get(emp.id) : undefined,
          };
        }),
        'MOIL Training Completion Certificates Pack',
        'MOIL_Training_Completion_Certificates.pdf',
      );
      openPdfPreview(payload);
      logAuditEvent({
        action: 'CERTIFICATES_BULK_EXPORTED',
        entityType: 'reports',
        description: `Generated ${subset.length} training completion certificates PDF`,
        userRole: role || 'viewer',
      });
    } catch {
      notify('error', 'Certificate pack failed');
    } finally {
      setPdfBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">Reports &amp; Exports</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Live database reports in Excel, CSV, PDF, and print-ready layouts
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer no-print"
        >
          <Printer className="w-3.5 h-3.5" />
          Print View
        </button>
      </div>

      {/* Official PDF Certificates & Master Dossier Suite */}
      <div className="surface-card p-5 space-y-3.5 no-print">
        <div className="flex items-center gap-3">
          <img
            src={MOIL_LOGO_URL}
            alt="MOIL Limited official logo"
            className="w-9 h-9 rounded-full bg-white ring-1 ring-slate-200 p-0.5 object-contain shrink-0"
          />
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Official PDF Print &amp; Certificate Suite
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Preview inside the portal, print directly, or download official MOIL-branded PDFs for every employee and preserved Excel record
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div className="p-4 border border-slate-200 rounded-lg bg-slate-50/50 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-[#0F2744] font-semibold text-sm">
                <Users className="w-4 h-4 shrink-0" />
                <span>Every Employee 360 PDF Pack</span>
              </div>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                Executive summary plus one dedicated printable dossier page per employee with all profile fields, trainings, dates, durations, and feedback ratings.
              </p>
            </div>
            <button
              type="button"
              disabled={activeEmps.length === 0 || pdfBusy !== null}
              onClick={handleAllEmployeesPdf}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#0F2744] hover:bg-[#1A3A63] rounded-md disabled:opacity-40 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              {pdfBusy === 'all-emps'
                ? 'Generating Pack...'
                : `Preview & Print (${activeEmps.length})`}
            </button>
          </div>

          <div className="p-4 border border-slate-200 rounded-lg bg-slate-50/50 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-[#B91C1C] font-semibold text-sm">
                <FileText className="w-4 h-4 shrink-0" />
                <span>Complete Excel Data (All Columns)</span>
              </div>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                Wide-format A3 Landscape PDF preserving every Excel column given before plus computed training Duration and exact workforce summary counts.
              </p>
            </div>
            <button
              type="button"
              disabled={trainingRecords.length === 0 || pdfBusy !== null}
              onClick={handleCompleteExcelPdf}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md disabled:opacity-40 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              {pdfBusy === 'excel-pdf'
                ? 'Generating PDF...'
                : `Export All Rows (${trainingRecords.length})`}
            </button>
          </div>

          <div className="p-4 border border-slate-200 rounded-lg bg-slate-50/50 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-amber-800 font-semibold text-sm">
                <Award className="w-4 h-4 shrink-0" />
                <span>Training Completion Certificates</span>
              </div>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                A4 Landscape official MOIL certificates showing Start Date, End Date, Duration, Venue, Organizer, Reference ID, and optional QR verification.
              </p>
            </div>
            <button
              type="button"
              disabled={trainingRecords.length === 0 || pdfBusy !== null}
              onClick={handleAllCertificatesPdf}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md disabled:opacity-40 cursor-pointer"
            >
              <Award className="w-3.5 h-3.5" />
              {pdfBusy === 'certs'
                ? 'Generating Certs...'
                : `Generate Certificates (${Math.min(100, trainingRecords.length)})`}
            </button>
          </div>
        </div>
      </div>

      {/* Clickable Mine Reports Section */}
      {mineCards.length > 0 && (
        <div className="surface-card p-5 space-y-3 no-print">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Click a Mine to View All Its Reports
            </h3>
            <p className="text-xs text-slate-500">
              Opens complete Executive / Non-Executive breakdown, vertical employee roster, trainings, feedback alerts, and Excel workbook download
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {mineCards.map((mc) => (
              <button
                key={mc.mine}
                type="button"
                onClick={() => setSelectedMineReport(mc.mine)}
                className="text-left p-3.5 border border-slate-200 rounded-lg hover:border-[#0F2744] hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2 text-[#0F2744] font-semibold text-sm">
                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{mc.mine}</span>
                </div>
                <p className="text-xs text-slate-600 mt-1.5 tabular-nums">
                  {mc.total} emp · <strong>{mc.exec}</strong> Exec · <strong>{mc.nonExec}</strong> Non-Exec ·{' '}
                  <strong className="text-amber-700">{mc.pr}</strong> PR · {mc.trainings} trainings
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {reports.map((rep) => (
          <div
            key={rep.id}
            className="surface-card p-5 flex flex-col justify-between gap-4 print-break-inside-avoid"
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-slate-900">{rep.title}</h3>
                <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                  {rep.count} rows
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{rep.description}</p>
            </div>
            <div className="flex items-center gap-2 pt-3 border-t border-slate-100 no-print">
              <button
                type="button"
                disabled={rep.count === 0}
                onClick={() => triggerExport(rep, 'excel')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-[#0F2744] rounded hover:bg-[#1A3A63] disabled:opacity-40 cursor-pointer"
              >
                <FileSpreadsheet className="w-3 h-3" />
                Excel
              </button>
              <button
                type="button"
                disabled={rep.count === 0}
                onClick={() => triggerExport(rep, 'csv')}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                CSV
              </button>
              <button
                type="button"
                disabled={rep.count === 0}
                onClick={() => triggerExport(rep, 'pdf')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <FileText className="w-3 h-3" />
                PDF
              </button>
            </div>
          </div>
        ))}
      </div>

      <MineReportModal
        mineName={selectedMineReport}
        onClose={() => setSelectedMineReport(null)}
      />
    </div>
  );
}
