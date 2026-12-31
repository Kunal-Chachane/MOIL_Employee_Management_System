import React, { useMemo, useState } from 'react';
import {
  Plus,
  Download,
  Upload,
  Search,
  RotateCcw,
  Trash2,
  Eye,
  Edit3,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  Columns,
  X,
  ChevronDown,
  ChevronUp,
  GraduationCap,
  FileText,
  Award,
  Send,
} from 'lucide-react';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { Employee, FeedbackRequest, FeedbackResponse, TrainingRecord } from '../types';
import {
  classifyWorkforceCategory,
  employeeDocIdFromEmpNo,
  formatDisplayDate,
  formatGenderFull,
  formatTrainingDuration,
  getFeedbackDeadlineState,
  isRetiredEmployee,
  normalizeGenderCategory,
} from '../lib/utils';
import { exportDataset } from '../lib/exports';
import {
  buildAllEmployeesDirectoryPdf,
  buildEmployeeDossierPdf,
  buildTrainingCertificatePdf,
} from '../lib/pdfReports';
import { logAuditEvent } from '../lib/audit';
import { useToast } from '../components/Toast';
import { usePdfPreview } from '../components/PdfPreviewModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmployeeProfileDrawer } from '../components/EmployeeProfileDrawer';
import { MOIL_COMPANY_PROFILE, MOIL_LOGO_URL, VERIFIED_MOIL_MINES } from '../lib/constants';
import { createEmployeeFeedbackAndNotify } from '../lib/feedbackAlerts';

interface EmployeesModuleProps {
  mode: 'manage' | 'directory';
  globalSearch: string;
  onOpenExcelImport: () => void;
}

type EmployeeColId =
  | 'empNo'
  | 'employeeName'
  | 'grade'
  | 'designation'
  | 'mineName'
  | 'department'
  | 'executiveCategory'
  | 'mobileNumber'
  | 'emailId'
  | 'dateOfRetirement'
  | 'trainings';

const TABLE_COLUMNS: Array<{ id: EmployeeColId; label: string; sortable: boolean }> = [
  { id: 'empNo', label: 'Emp No.', sortable: true },
  { id: 'employeeName', label: 'Employee Name', sortable: true },
  { id: 'grade', label: 'Grade', sortable: true },
  { id: 'designation', label: 'Designation', sortable: true },
  { id: 'mineName', label: 'Mine', sortable: true },
  { id: 'department', label: 'Department', sortable: true },
  { id: 'executiveCategory', label: 'Category', sortable: true },
  { id: 'mobileNumber', label: 'Mobile', sortable: false },
  { id: 'emailId', label: 'Email', sortable: false },
  { id: 'dateOfRetirement', label: 'Retirement Date', sortable: true },
  { id: 'trainings', label: 'Trainings', sortable: true },
];

const EMPTY_FORM = {
  empNo: '',
  employeeName: '',
  grade: '',
  designation: '',
  batch: '',
  mineName: '',
  gender: '',
  executiveCategory: 'Non-Executive',
  employmentStatus: 'Active',
  employeeGroup: '',
  employeeSubgroup: '',
  employeeSubgroupText: '',
  department: '',
  personnelSubareaText: '',
  nameOfDepartment: '',
  dateOfRetirement: '',
  caste: '',
  mobileNumber: '',
  emailId: '',
};

export function EmployeesModule({
  mode,
  globalSearch,
  onOpenExcelImport,
}: EmployeesModuleProps) {
  const { firebaseUser, isAdmin, role } = useAuth();
  const {
    employees,
    trainingRecords,
    feedbackRequests,
    feedbackResponses,
    feedbackForms,
    qrCodes,
    integrationStatus,
    loadingData,
  } = useData();
  const { notify } = useToast();
  const { openPdfPreview } = usePdfPreview();
  const [pdfBusyKey, setPdfBusyKey] = useState<string | null>(null);
  const [autoSendFeedbackOnAdd, setAutoSendFeedbackOnAdd] = useState(true);
  const [autoFeedbackTrainingName, setAutoFeedbackTrainingName] = useState(
    'MOIL Safety & Induction Training',
  );

  const [search, setSearch] = useState(globalSearch);
  const [mineFilter, setMineFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [gradeFilter, setGradeFilter] = useState('');
  const [genderFilter, setGenderFilter] = useState('');
  const [execFilter, setExecFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);

  const [sortKey, setSortKey] = useState<EmployeeColId>('empNo');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [pageIndex, setPageIndex] = useState(0);
  const pageSize = 15;
  const [columnVisibility, setColumnVisibility] = useState<Record<EmployeeColId, boolean>>({
    empNo: true,
    employeeName: true,
    grade: true,
    designation: true,
    mineName: true,
    department: true,
    executiveCategory: true,
    mobileNumber: true,
    emailId: false,
    dateOfRetirement: false,
    trainings: true,
  });
  const [showColMenu, setShowColMenu] = useState(false);
  const [viewMode, setViewMode] = useState<'vertical' | 'table'>('vertical');
  const [expandedEmpIds, setExpandedEmpIds] = useState<Set<string>>(() => new Set());

  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [focusedEmployeeId, setFocusedEmployeeId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [formState, setFormState] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Employee | null>(null);

  React.useEffect(() => {
    setSearch(globalSearch);
    setFocusedEmployeeId(null);
  }, [globalSearch]);

  const isSearching = search.trim().length > 0;

  const trainingsByEmp = useMemo(() => {
    const map = new Map<string, TrainingRecord[]>();
    trainingRecords.forEach((r) => {
      const list = map.get(r.empNo);
      if (list) list.push(r);
      else map.set(r.empNo, [r]);
    });
    return map;
  }, [trainingRecords]);

  const trainingCounts = useMemo(() => {
    const map = new Map<string, number>();
    trainingsByEmp.forEach((list, empNo) => map.set(empNo, list.length));
    return map;
  }, [trainingsByEmp]);

  const fbReqLookup = useMemo(() => {
    const byKey = new Map<string, FeedbackRequest>();
    feedbackRequests.forEach((r) => {
      if (r.trainingProgrammeId) byKey.set(`${r.empNo}__${r.trainingProgrammeId}`, r);
      byKey.set(`${r.empNo}__${r.trainingName.toLowerCase()}`, r);
    });
    return byKey;
  }, [feedbackRequests]);

  const fbRespByReqId = useMemo(() => {
    const m = new Map<string, FeedbackResponse>();
    feedbackResponses.forEach((resp) => {
      m.set(resp.feedbackRequestId, resp);
    });
    return m;
  }, [feedbackResponses]);

  const toggleExpandEmp = (empId: string) => {
    setExpandedEmpIds((prev) => {
      const next = new Set(prev);
      if (next.has(empId)) next.delete(empId);
      else next.add(empId);
      return next;
    });
  };

  const filterOptions = useMemo(() => {
    const mines = new Set<string>();
    const depts = new Set<string>();
    const grades = new Set<string>();
    employees.forEach((e) => {
      if (e.mineName) mines.add(e.mineName);
      const d = e.nameOfDepartment || e.department;
      if (d) depts.add(d);
      if (e.grade) grades.add(e.grade);
    });
    return {
      mines: Array.from(mines).sort(),
      depts: Array.from(depts).sort(),
      grades: Array.from(grades).sort(),
    };
  }, [employees]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = employees.filter((emp) => {
      if (showDeleted ? !emp.deleted : emp.deleted) return false;
      if (mineFilter && emp.mineName !== mineFilter) return false;
      const d = emp.nameOfDepartment || emp.department || '';
      if (deptFilter && d !== deptFilter) return false;
      if (gradeFilter && emp.grade !== gradeFilter) return false;
      if (genderFilter && normalizeGenderCategory(emp.gender) !== genderFilter) {
        return false;
      }
      if (execFilter && classifyWorkforceCategory(emp) !== execFilter) {
        return false;
      }
      if (statusFilter) {
        const retired = isRetiredEmployee(emp.employmentStatus, emp.dateOfRetirement);
        if (statusFilter === 'Retired' && !retired) return false;
        if (statusFilter === 'Active' && retired) return false;
      }
      if (q) {
        const hay = [
          emp.empNo,
          emp.employeeName,
          emp.mineName,
          emp.department,
          emp.nameOfDepartment,
          emp.grade,
          emp.designation,
          classifyWorkforceCategory(emp),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // If user typed an exact Employee ID, show ONLY that one employee!
    if (q) {
      const exactIdMatches = base.filter((e) => e.empNo.trim().toLowerCase() === q);
      if (exactIdMatches.length === 1) return exactIdMatches;
    }
    return base;
  }, [employees, search, mineFilter, deptFilter, gradeFilter, genderFilter, execFilter, statusFilter, showDeleted]);

  const focusedSingleEmployee = useMemo(() => {
    if (focusedEmployeeId) {
      const match = filteredEmployees.find((e) => e.id === focusedEmployeeId);
      if (match) return match;
    }
    if (isSearching && filteredEmployees.length === 1) {
      return filteredEmployees[0];
    }
    return null;
  }, [focusedEmployeeId, filteredEmployees, isSearching]);

  const sortedEmployees = useMemo(() => {
    const copy = [...filteredEmployees];
    const dir = sortDir === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
      if (sortKey === 'trainings') {
        const av = trainingCounts.get(a.empNo) ?? a.totalTrainings ?? 0;
        const bv = trainingCounts.get(b.empNo) ?? b.totalTrainings ?? 0;
        return (av - bv) * dir;
      }
      if (sortKey === 'department') {
        const av = a.nameOfDepartment || a.department || '';
        const bv = b.nameOfDepartment || b.department || '';
        return av.localeCompare(bv) * dir;
      }
      const av = String(a[sortKey] || '');
      const bv = String(b[sortKey] || '');
      return av.localeCompare(bv) * dir;
    });
    return copy;
  }, [filteredEmployees, sortKey, sortDir, trainingCounts]);

  const pageCount = Math.max(1, Math.ceil(sortedEmployees.length / pageSize));
  const safePageIndex = Math.min(pageIndex, pageCount - 1);
  const pagedEmployees = sortedEmployees.slice(
    safePageIndex * pageSize,
    (safePageIndex + 1) * pageSize,
  );

  const toggleSort = (colId: EmployeeColId) => {
    if (sortKey === colId) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(colId);
      setSortDir('asc');
    }
    setPageIndex(0);
  };

  const visibleColumns = TABLE_COLUMNS.filter((c) => columnVisibility[c.id]);

  const openAdd = () => {
    setEditingEmployee(null);
    setFormState(EMPTY_FORM);
    setAutoSendFeedbackOnAdd(true);
    setAutoFeedbackTrainingName('MOIL Safety & Induction Training');
    setFormOpen(true);
  };

  const openEdit = (emp: Employee) => {
    setEditingEmployee(emp);
    setFormState({
      empNo: emp.empNo || '',
      employeeName: emp.employeeName || '',
      grade: emp.grade || '',
      designation: emp.designation || '',
      batch: emp.batch || '',
      mineName: emp.mineName || '',
      gender: emp.gender || '',
      executiveCategory: emp.executiveCategory || '',
      employmentStatus: emp.employmentStatus || 'Active',
      employeeGroup: emp.employeeGroup || '',
      employeeSubgroup: emp.employeeSubgroup || '',
      employeeSubgroupText: emp.employeeSubgroupText || '',
      department: emp.department || '',
      personnelSubareaText: emp.personnelSubareaText || '',
      nameOfDepartment: emp.nameOfDepartment || '',
      dateOfRetirement: emp.dateOfRetirement || '',
      caste: emp.caste || '',
      mobileNumber: emp.mobileNumber || '',
      emailId: emp.emailId || '',
    });
    setSelectedEmployee(null);
    setFormOpen(true);
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isAdmin) return;
    if (!formState.empNo.trim() || !formState.employeeName.trim() || !formState.mineName.trim()) {
      notify('error', 'Missing required fields', 'Employee ID, Name, and Mine Name are required.');
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const docId = editingEmployee ? editingEmployee.id : employeeDocIdFromEmpNo(formState.empNo);
      const payload = {
        ...formState,
        empNo: formState.empNo.trim(),
        employeeName: formState.employeeName.trim(),
        mineName: formState.mineName.trim(),
        deleted: editingEmployee ? editingEmployee.deleted : false,
        totalTrainings: editingEmployee
          ? editingEmployee.totalTrainings || 0
          : trainingCounts.get(formState.empNo.trim()) || 0,
        createdBy: editingEmployee ? editingEmployee.createdBy : firebaseUser.uid,
        createdAt: editingEmployee ? editingEmployee.createdAt : now,
        updatedAt: now,
      };
      await setDoc(doc(db, 'employees', docId), payload, { merge: true });
      await logAuditEvent({
        action: editingEmployee ? 'EMPLOYEE_UPDATED' : 'EMPLOYEE_CREATED',
        entityType: 'employees',
        entityId: docId,
        description: `${editingEmployee ? 'Updated' : 'Created'} employee ${payload.empNo} (${payload.employeeName})`,
        userRole: role || 'admin',
      });

      if (!editingEmployee && autoSendFeedbackOnAdd && (payload.mobileNumber || payload.emailId)) {
        const defaultForm = feedbackForms.find((f) => f.isDefault);
        const savedEmp: Employee = {
          id: docId,
          ...payload,
        };
        const { dispatch } = await createEmployeeFeedbackAndNotify({
          employee: savedEmp,
          trainingName: autoFeedbackTrainingName.trim() || 'MOIL Safety & Induction Training',
          integrationStatus,
          firebaseUid: firebaseUser.uid,
          userRole: role || 'admin',
          defaultFormId: defaultForm?.id || '',
        });
        notify(
          'success',
          'Employee added & feedback form processed',
          `SMS: ${dispatch.smsOk ? 'Sent' : dispatch.smsError || 'Queued'} · Email: ${dispatch.emailOk ? 'Sent' : dispatch.emailError || 'Pending'}`,
        );
      } else {
        notify('success', editingEmployee ? 'Employee updated' : 'Employee added');
      }
      setFormOpen(false);
    } catch (err) {
      notify('error', 'Save failed', err instanceof Error ? err.message : undefined);
      try {
        handleFirestoreError(err, OperationType.WRITE, 'employees');
      } catch {
        // surfaced via toast
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSoftDelete = async () => {
    if (!deleteTarget || !firebaseUser) return;
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'employees', deleteTarget.id), {
        deleted: true,
        deletedAt: now,
        deletedBy: firebaseUser.uid,
        updatedAt: now,
      });
      await logAuditEvent({
        action: 'EMPLOYEE_DELETED',
        entityType: 'employees',
        entityId: deleteTarget.id,
        description: `Soft-deleted employee ${deleteTarget.empNo} (${deleteTarget.employeeName})`,
        userRole: role || 'admin',
      });
      notify('info', 'Employee moved to deleted archive');
      setDeleteTarget(null);
    } catch (err) {
      notify('error', 'Delete failed');
    }
  };

  const handleRestore = async (emp: Employee) => {
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'employees', emp.id), {
        deleted: false,
        updatedAt: now,
      });
      await logAuditEvent({
        action: 'EMPLOYEE_RESTORED',
        entityType: 'employees',
        entityId: emp.id,
        description: `Restored employee ${emp.empNo} (${emp.employeeName})`,
        userRole: role || 'admin',
      });
      notify('success', 'Employee restored');
    } catch (err) {
      notify('error', 'Restore failed');
    }
  };

  const handleExport = (format: 'excel' | 'csv' | 'pdf') => {
    const rows = filteredEmployees.map((emp) => {
      const base: Record<string, string | number> = {
        'Emp No.': emp.empNo,
        'Employee Name': emp.employeeName,
        Grade: emp.grade || '',
        Designation: emp.designation || '',
        'Mine Name': emp.mineName,
        Department: emp.nameOfDepartment || emp.department || '',
        Gender: formatGenderFull(emp.gender) === '—' ? '' : formatGenderFull(emp.gender),
        'Workforce Category': classifyWorkforceCategory(emp),
        'Executive / Non Executive': emp.executiveCategory || '',
        'Employment Status': emp.employmentStatus || '',
        'Employee Group': emp.employeeGroup || '',
        'Date of Retirement': emp.dateOfRetirement || '',
        'Total Trainings': trainingCounts.get(emp.empNo) ?? emp.totalTrainings ?? 0,
      };
      base['Caste'] = emp.caste || '';
      base['Mobile Number'] = emp.mobileNumber || '';
      base['Email ID'] = emp.emailId || '';
      return base;
    });
    exportDataset(
      format,
      'MOIL Employee Master Report',
      `Filtered records: ${rows.length}`,
      'Employees',
      'MOIL_Employees_Export',
      rows,
    );
    logAuditEvent({
      action: 'DATA_EXPORTED',
      entityType: 'employees',
      description: `Exported ${rows.length} employee rows as ${format.toUpperCase()}`,
      userRole: role || 'viewer',
    });
  };

  const handleEmployeePdf = async (emp: Employee) => {
    setPdfBusyKey(`emp:${emp.id}`);
    try {
      const empTrainings = trainingsByEmp.get(emp.empNo) || [];
      const empFbReqs = feedbackRequests.filter(
        (r) => r.employeeDocId === emp.id || r.empNo === emp.empNo,
      );
      const empFbResps = feedbackResponses.filter(
        (r) => r.employeeDocId === emp.id || r.empNo === emp.empNo,
      );
      const empQr = qrCodes.find((q) => q.employeeDocId === emp.id && q.active);
      const payload = await buildEmployeeDossierPdf({
        employee: emp,
        trainings: empTrainings,
        feedbackRequests: empFbReqs,
        feedbackResponses: empFbResps,
        qrCode: empQr,
        isAdmin,
      });
      openPdfPreview(payload);
      logAuditEvent({
        action: 'EMPLOYEE_PDF_EXPORTED',
        entityType: 'employees',
        entityId: emp.id,
        description: `Generated PDF report for Emp No. ${emp.empNo} (${emp.employeeName})`,
        userRole: role || 'viewer',
      });
    } catch {
      notify('error', 'PDF generation failed');
    } finally {
      setPdfBusyKey(null);
    }
  };

  const handleBulkEmployeesPdf = async () => {
    if (filteredEmployees.length === 0) return;
    setPdfBusyKey('bulk');
    try {
      const scopeLabel = mineFilter ? `${mineFilter} — ` : '';
      const payload = await buildAllEmployeesDirectoryPdf({
        title: `${scopeLabel}All Employee 360 Reports`,
        subtitle: `${filteredEmployees.length} employee dossiers`,
        employees: filteredEmployees,
        trainingRecords,
        feedbackRequests,
        feedbackResponses,
        qrCodes,
        isAdmin,
        fileName: `MOIL_Employee_Reports_${mineFilter ? mineFilter.replace(/[^a-zA-Z0-9_-]/g, '_') : 'All'}.pdf`,
      });
      openPdfPreview(payload);
      logAuditEvent({
        action: 'EMPLOYEES_BULK_PDF_EXPORTED',
        entityType: 'employees',
        description: `Generated bulk PDF dossier pack for ${filteredEmployees.length} employees`,
        userRole: role || 'viewer',
      });
    } catch {
      notify('error', 'Bulk PDF generation failed', 'Try filtering to a smaller subset if dataset is very large.');
    } finally {
      setPdfBusyKey(null);
    }
  };

  const handleCertificatePdf = async (emp: Employee, trg: TrainingRecord) => {
    setPdfBusyKey(`cert:${trg.id}`);
    try {
      const empQr = qrCodes.find((q) => q.employeeDocId === emp.id && q.active);
      const payload = await buildTrainingCertificatePdf({
        employee: emp,
        training: trg,
        qrTokenId: empQr?.id,
      });
      openPdfPreview(payload);
    } catch {
      notify('error', 'Certificate PDF failed');
    } finally {
      setPdfBusyKey(null);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setFocusedEmployeeId(null);
    setMineFilter('');
    setDeptFilter('');
    setGradeFilter('');
    setGenderFilter('');
    setExecFilter('');
    setStatusFilter('');
  };

  const activeEmpsList = employees.filter((e) => !e.deleted);
  const activeCount = activeEmpsList.length;
  const deletedCount = employees.filter((e) => e.deleted).length;
  const execCountAll = filteredEmployees.filter(
    (e) => classifyWorkforceCategory(e) === 'Executive',
  ).length;
  const prCountAll = filteredEmployees.filter(
    (e) => classifyWorkforceCategory(e) === 'PR Worker',
  ).length;
  const nonExecCountAll = filteredEmployees.length - execCountAll - prCountAll;

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            {mode === 'manage' ? 'Employee Management' : 'Employee Directory'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {activeCount} active employees · {deletedCount} archived · Showing{' '}
            {filteredEmployees.length} records (
            <strong className="text-[#0F2744]">{execCountAll}</strong> Executive ·{' '}
            <strong className="text-[#B91C1C]">{nonExecCountAll}</strong> Non-Executive ·{' '}
            <strong className="text-amber-700">{prCountAll}</strong> PR Workers)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setViewMode('vertical')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded cursor-pointer ${
                viewMode === 'vertical' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Vertical Cards
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded cursor-pointer ${
                viewMode === 'table' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Table
            </button>
          </div>
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={openAdd}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F2744] hover:bg-[#1A3A63] rounded-md cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Employee
              </button>
              <button
                type="button"
                onClick={onOpenExcelImport}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                Bulk Import
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleBulkEmployeesPdf}
            disabled={filteredEmployees.length === 0 || pdfBusyKey !== null}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            title="Preview, print, or download complete individual PDF reports for all filtered employees"
          >
            <FileText className="w-3.5 h-3.5" />
            {pdfBusyKey === 'bulk' ? 'Building PDF...' : 'PDF Reports'}
          </button>
          <button
            type="button"
            onClick={() => handleExport('excel')}
            disabled={filteredEmployees.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            disabled={filteredEmployees.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            CSV
          </button>
        </div>
      </div>

      {/* Filters Card */}
      <div className="surface-card p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setFocusedEmployeeId(null);
              }}
              placeholder="Search Emp No., name, designation..."
              className="w-full pl-9 pr-8 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F2744]/15"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setFocusedEmployeeId(null);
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
            onChange={(e) => setMineFilter(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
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
            onChange={(e) => setDeptFilter(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
          >
            <option value="">All Departments</option>
            {filterOptions.depts.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
          >
            <option value="">All Grades</option>
            {filterOptions.grades.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={execFilter}
              onChange={(e) => setExecFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
            >
              <option value="">All Categories</option>
              <option value="Executive">Executive</option>
              <option value="Non-Executive">Non-Executive</option>
              <option value="PR Worker">PR Workers</option>
            </select>
            <select
              value={genderFilter}
              onChange={(e) => setGenderFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
            >
              <option value="">All Genders</option>
              <option value="Male">Male</option>
              <option value="Female">Female</option>
              <option value="Transgender">Transgender</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
            >
              <option value="">All Status</option>
              <option value="Active">Active</option>
              <option value="Retired">Retired</option>
            </select>

            {isAdmin && (
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setShowDeleted(false)}
                  className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                    !showDeleted ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Active
                </button>
                <button
                  type="button"
                  onClick={() => setShowDeleted(true)}
                  className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                    showDeleted ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Deleted ({deletedCount})
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 relative">
            <button
              type="button"
              onClick={clearFilters}
              className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Clear filters
            </button>
            <button
              type="button"
              onClick={() => setShowColMenu((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              <Columns className="w-3.5 h-3.5" />
              Columns
            </button>
            {showColMenu && (
              <div className="absolute right-0 top-9 z-20 w-48 bg-white border border-slate-200 rounded-md shadow-lg p-2 space-y-1">
                {TABLE_COLUMNS.map((col) => (
                  <label
                    key={col.id}
                    className="flex items-center gap-2 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 rounded cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={columnVisibility[col.id]}
                      onChange={(e) =>
                        setColumnVisibility((prev) => ({
                          ...prev,
                          [col.id]: e.target.checked,
                        }))
                      }
                    />
                    <span>{col.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Records Container */}
      <div className="surface-card overflow-hidden">
        {loadingData ? (
          <div className="p-5 space-y-4" aria-busy="true" aria-label="Loading employees">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="space-y-2 pb-4 border-b border-slate-100 last:border-0 last:pb-0">
                <div className="h-4 w-48 skeleton-pulse" />
                <div className="h-3 w-32 skeleton-pulse" />
                <div className="grid grid-cols-3 gap-3 pt-1">
                  <div className="h-3 skeleton-pulse" />
                  <div className="h-3 skeleton-pulse" />
                  <div className="h-3 skeleton-pulse" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredEmployees.length === 0 ? (
          <div className="p-12 text-center">
            <h3 className="text-base font-semibold text-slate-900 mb-1">
              {employees.length === 0
                ? 'No employee records imported yet'
                : 'No matching employees found'}
            </h3>
            <p className="text-sm text-slate-500 mb-5 max-w-md mx-auto">
              {employees.length === 0
                ? 'Upload your MOIL Excel workbook containing the "Completed Training Details" sheet or add an employee manually.'
                : 'Try adjusting or clearing your search and filter selections.'}
            </p>
            {employees.length === 0 && isAdmin && (
              <div className="flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={onOpenExcelImport}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  Import Excel Workbook
                </button>
                <button
                  type="button"
                  onClick={openAdd}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Add Manually
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {focusedSingleEmployee && (
              <div className="px-5 py-3.5 bg-[#0F2744] text-white flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={MOIL_LOGO_URL}
                    alt="MOIL Limited official logo"
                    className="w-9 h-9 rounded-full bg-white p-0.5 object-contain shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-wider text-slate-300">
                      {MOIL_COMPANY_PROFILE.shortName} · Individual Employee Information
                    </p>
                    <p className="text-sm font-semibold truncate">
                      {focusedSingleEmployee.employeeName} · Emp No. {focusedSingleEmployee.empNo}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (focusedEmployeeId && filteredEmployees.length > 1) {
                      setFocusedEmployeeId(null);
                    } else {
                      clearFilters();
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/15 hover:bg-white/25 text-white border border-white/25 rounded-md cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  {focusedEmployeeId && filteredEmployees.length > 1
                    ? 'Show All Matches'
                    : 'Clear Search'}
                </button>
              </div>
            )}

            {focusedSingleEmployee || viewMode === 'vertical' || isSearching ? (
              <div className="divide-y divide-slate-200">
                {(focusedSingleEmployee ? [focusedSingleEmployee] : pagedEmployees).map((emp) => {
                  const empTrainings = trainingsByEmp.get(emp.empNo) || [];
                  const totalTrg = empTrainings.length || emp.totalTrainings || 0;
                  const categoryLabel = classifyWorkforceCategory(emp);
                  const showTrainings = Boolean(focusedSingleEmployee) || isSearching || expandedEmpIds.has(emp.id);
                  const personalFields: Array<[string, string]> = [
                    ['Employee ID', emp.empNo],
                    ['Employee Name', emp.employeeName],
                    ['Gender', formatGenderFull(emp.gender)],
                    ['Caste', emp.caste || '—'],
                    ['Mobile Number', emp.mobileNumber || '—'],
                    ['Email ID', emp.emailId || '—'],
                    ['Date of Retirement', formatDisplayDate(emp.dateOfRetirement)],
                  ];
                  const workFields: Array<[string, string]> = [
                    ['Workforce Category', categoryLabel],
                    ['Grade', emp.grade || '—'],
                    ['Designation', emp.designation || '—'],
                    ['Mine Name', emp.mineName || '—'],
                    ['Department', emp.nameOfDepartment || emp.department || '—'],
                    ['Batch', emp.batch || '—'],
                    ['Employee Group', emp.employeeGroup || '—'],
                    ['Employee Subgroup', emp.employeeSubgroupText || emp.employeeSubgroup || '—'],
                    ['Employment Status', emp.employmentStatus || 'Active'],
                    ['Total Trainings Attended', String(totalTrg)],
                  ];
                  return (
                    <div key={emp.id} className="p-5 hover:bg-slate-50/60 transition-colors">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100 mb-3">
                        <button
                          type="button"
                          onClick={() => setSelectedEmployee(emp)}
                          className="text-left cursor-pointer"
                        >
                          <p className="text-base font-semibold text-[#0F2744] hover:underline">
                            {emp.employeeName}
                          </p>
                          <p className="text-xs font-mono text-slate-500 mt-0.5">
                            Emp No. {emp.empNo} · {categoryLabel}
                          </p>
                        </button>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isSearching && !focusedSingleEmployee && filteredEmployees.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setFocusedEmployeeId(emp.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-[#0F2744] hover:bg-[#1A3A63] rounded cursor-pointer whitespace-nowrap"
                            >
                              Show Only This Employee
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => toggleExpandEmp(emp.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0F2744] border border-slate-200 bg-white rounded hover:bg-slate-50 cursor-pointer"
                          >
                            <GraduationCap className="w-3.5 h-3.5" />
                            Trainings ({totalTrg})
                            {showTrainings ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={pdfBusyKey !== null}
                            onClick={() => handleEmployeePdf(emp)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] border border-red-200 bg-white rounded hover:bg-red-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            title="Download or print this employee's PDF report"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            {pdfBusyKey === `emp:${emp.id}` ? '...' : 'PDF Report'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedEmployee(emp)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F2744] border border-slate-200 bg-white rounded hover:bg-slate-50 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Full Profile &amp; QR
                          </button>
                          {isAdmin && !emp.deleted && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEdit(emp)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 bg-white rounded hover:bg-slate-50 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(emp)}
                                className="p-1.5 text-slate-500 hover:text-[#B91C1C] rounded hover:bg-red-50 cursor-pointer"
                                title="Soft delete"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                          {isAdmin && emp.deleted && (
                            <button
                              type="button"
                              onClick={() => handleRestore(emp)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#15803D] border border-green-200 bg-white hover:bg-green-50 rounded cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Restore
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                        {/* Section 1: Personal Details (Vertical) */}
                        <div className="border border-slate-200 rounded-md overflow-hidden bg-white">
                          <div className="px-3.5 py-2 bg-[#0F2744]/5 border-b border-slate-200">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#0F2744]">
                              1. Personal Details
                            </p>
                          </div>
                          <dl className="flex flex-col divide-y divide-slate-100">
                            {personalFields.map(([label, val]) => (
                              <div key={label} className="px-3.5 py-2 flex flex-col gap-0.5">
                                <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                                  {label}
                                </dt>
                                <dd className="text-xs font-medium text-slate-900 break-words">
                                  {val}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        </div>

                        {/* Section 2: Work & Mine Details (Vertical) */}
                        <div className="border border-slate-200 rounded-md overflow-hidden bg-white">
                          <div className="px-3.5 py-2 bg-[#0F2744]/5 border-b border-slate-200">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#0F2744]">
                              2. Work &amp; Mine Details
                            </p>
                          </div>
                          <dl className="flex flex-col divide-y divide-slate-100">
                            {workFields.map(([label, val]) => (
                              <div key={label} className="px-3.5 py-2 flex flex-col gap-0.5">
                                <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                                  {label}
                                </dt>
                                <dd className="text-xs font-medium text-slate-900 break-words">
                                  {val}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        </div>
                      </div>

                      {/* Training Details & Status Panel (auto-shown when searching!) */}
                      {showTrainings && (
                        <div className="mt-3 border border-slate-200 rounded-md bg-slate-50/70 overflow-hidden">
                          <div className="px-3.5 py-2 bg-[#0F2744]/5 border-b border-slate-200 flex items-center justify-between">
                            <span className="text-xs font-semibold text-[#0F2744] inline-flex items-center gap-1.5">
                              <GraduationCap className="w-3.5 h-3.5" />
                              Training Details &amp; Status ({empTrainings.length})
                            </span>
                            {isSearching && (
                              <span className="text-[10px] font-medium text-slate-500">
                                Auto-expanded for search
                              </span>
                            )}
                          </div>
                          {empTrainings.length === 0 ? (
                            <p className="px-3.5 py-3 text-xs text-slate-500">
                              No completed or assigned training records found for this employee.
                            </p>
                          ) : (
                            <div className="divide-y divide-slate-200">
                              {empTrainings.map((trg) => {
                                const fbReq =
                                  (trg.trainingProgrammeId
                                    ? fbReqLookup.get(`${emp.empNo}__${trg.trainingProgrammeId}`)
                                    : undefined) ||
                                  fbReqLookup.get(`${emp.empNo}__${trg.trainingName.toLowerCase()}`);
                                const fbResp = fbReq ? fbRespByReqId.get(fbReq.id) : undefined;
                                const dl = fbReq ? getFeedbackDeadlineState(fbReq) : null;
                                return (
                                  <div key={trg.id} className="p-4 bg-white text-xs space-y-3">
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                      <p className="text-[13px] font-semibold text-slate-900">
                                        {trg.trainingName}
                                      </p>
                                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                        <span className="font-medium text-[#0F2744]">
                                          Attendance: {trg.attendanceStatus || 'Completed'}
                                        </span>
                                        {dl ? (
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
                                            Feedback: {dl.label}
                                          </span>
                                        ) : (
                                          <span className="text-slate-500">
                                            Feedback: {trg.feedbackStatus || 'Not Requested'}
                                          </span>
                                        )}
                                        <button
                                          type="button"
                                          disabled={pdfBusyKey !== null}
                                          onClick={() => handleCertificatePdf(emp, trg)}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-[#0F2744] border border-slate-200 bg-white rounded hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                          title="Open training completion certificate PDF"
                                        >
                                          <Award className="w-3 h-3 text-[#B91C1C]" />
                                          {pdfBusyKey === `cert:${trg.id}` ? '...' : 'Certificate'}
                                        </button>
                                      </div>
                                    </div>
                                    <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-2.5 pt-2.5 border-t border-slate-100">
                                      <div>
                                        <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                                          Start Date
                                        </dt>
                                        <dd className="mt-0.5 font-medium text-slate-900 tabular-nums">
                                          {formatDisplayDate(trg.trainingDateFrom)}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                                          End Date
                                        </dt>
                                        <dd className="mt-0.5 font-medium text-slate-900 tabular-nums">
                                          {formatDisplayDate(trg.trainingDateTo || trg.trainingDateFrom)}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                                          Duration
                                        </dt>
                                        <dd className="mt-0.5 font-semibold text-[#0F2744] tabular-nums">
                                          {formatTrainingDuration(trg.trainingDateFrom, trg.trainingDateTo)}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                                          Venue
                                        </dt>
                                        <dd className="mt-0.5 text-slate-800">{trg.venue || '—'}</dd>
                                      </div>
                                      <div>
                                        <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                                          Organized By
                                        </dt>
                                        <dd className="mt-0.5 text-slate-800">{trg.organizedBy || '—'}</dd>
                                      </div>
                                      <div>
                                        <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                                          Type
                                        </dt>
                                        <dd className="mt-0.5 text-slate-800">
                                          {trg.outsideInside || '—'}
                                          {fbResp ? (
                                            <span className="block text-[#15803D] font-semibold tabular-nums mt-0.5">
                                              Rating: {fbResp.averageRating.toFixed(1)} / 5
                                            </span>
                                          ) : null}
                                        </dd>
                                      </div>
                                    </dl>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    {visibleColumns.map((col) => (
                      <th
                        key={col.id}
                        onClick={col.sortable ? () => toggleSort(col.id) : undefined}
                        className={`py-2.5 px-3 font-medium whitespace-nowrap ${
                          col.sortable ? 'cursor-pointer select-none hover:text-slate-900' : ''
                        }`}
                      >
                        <div className="inline-flex items-center gap-1">
                          <span>{col.label}</span>
                          {col.sortable && <ArrowUpDown className="w-3 h-3 text-slate-400" />}
                        </div>
                      </th>
                    ))}
                    <th className="py-2.5 px-3 font-medium whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedEmployees.map((emp) => (
                    <tr key={emp.id} className="hover:bg-slate-50/80 transition-colors">
                      {visibleColumns.map((col) => {
                        let content: React.ReactNode = '—';
                        switch (col.id) {
                          case 'empNo':
                            content = (
                              <span className="font-mono tabular-nums text-slate-900 font-medium">
                                {emp.empNo}
                              </span>
                            );
                            break;
                          case 'employeeName':
                            content = (
                              <button
                                type="button"
                                onClick={() => setSelectedEmployee(emp)}
                                className="text-left font-medium text-[#0F2744] hover:underline cursor-pointer"
                              >
                                {emp.employeeName}
                              </button>
                            );
                            break;
                          case 'grade':
                            content = emp.grade || '—';
                            break;
                          case 'designation':
                            content = emp.designation || '—';
                            break;
                          case 'mineName':
                            content = emp.mineName || '—';
                            break;
                          case 'department':
                            content = emp.nameOfDepartment || emp.department || '—';
                            break;
                          case 'executiveCategory':
                            content = classifyWorkforceCategory(emp);
                            break;
                          case 'mobileNumber':
                            content = (
                              <span className="font-mono tabular-nums text-xs">
                                {emp.mobileNumber || '—'}
                              </span>
                            );
                            break;
                          case 'emailId':
                            content = emp.emailId || '—';
                            break;
                          case 'dateOfRetirement':
                            content = formatDisplayDate(emp.dateOfRetirement);
                            break;
                          case 'trainings':
                            content = (
                              <span className="tabular-nums font-medium">
                                {trainingCounts.get(emp.empNo) ?? emp.totalTrainings ?? 0}
                              </span>
                            );
                            break;
                        }
                        return (
                          <td key={col.id} className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                            {content}
                          </td>
                        );
                      })}
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedEmployee(emp)}
                            title="View profile"
                            className="p-1.5 text-slate-500 hover:text-[#0F2744] rounded hover:bg-slate-100 cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={pdfBusyKey !== null}
                            onClick={() => handleEmployeePdf(emp)}
                            title="Download / Print Employee PDF Report"
                            className="p-1.5 text-slate-500 hover:text-[#B91C1C] rounded hover:bg-red-50 disabled:opacity-40 cursor-pointer"
                          >
                            <FileText className="w-4 h-4" />
                          </button>
                          {isAdmin && !emp.deleted && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEdit(emp)}
                                title="Edit employee"
                                className="p-1.5 text-slate-500 hover:text-[#0F2744] rounded hover:bg-slate-100 cursor-pointer"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(emp)}
                                title="Soft delete"
                                className="p-1.5 text-slate-500 hover:text-[#B91C1C] rounded hover:bg-red-50 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                          {isAdmin && emp.deleted && (
                            <button
                              type="button"
                              onClick={() => handleRestore(emp)}
                              title="Restore employee"
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#15803D] hover:bg-green-50 rounded cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Restore
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}

            {/* Pagination */}
            {!focusedSingleEmployee && (
              <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span className="tabular-nums">
                  Page {safePageIndex + 1} of {pageCount}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
                    disabled={safePageIndex === 0}
                    className="p-1.5 border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPageIndex((p) => Math.min(pageCount - 1, p + 1))}
                    disabled={safePageIndex + 1 >= pageCount}
                    className="p-1.5 border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    aria-label="Next page"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Add / Edit Employee Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveEmployee}
            className="bg-white border border-slate-200 rounded-lg max-w-xl w-full max-h-[90vh] flex flex-col shadow-xl"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {editingEmployee ? 'Edit Employee' : 'Add New Employee'}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-sm">
              <datalist id="moil-mines-datalist">
                {VERIFIED_MOIL_MINES.map((m) => (
                  <option key={m.key} value={m.name} />
                ))}
                <option value="Parsoda" />
              </datalist>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
                {/* Section 1: Personal Details */}
                <div className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/40">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-[#0F2744] border-b border-slate-200 pb-2">
                    1. Personal Details
                  </h4>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Emp No. *</span>
                    <input
                      type="text"
                      required
                      disabled={Boolean(editingEmployee)}
                      value={formState.empNo}
                      onChange={(e) => setFormState((prev) => ({ ...prev, empNo: e.target.value }))}
                      placeholder="e.g. 10452"
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744] disabled:bg-slate-100"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Employee Name *</span>
                    <input
                      type="text"
                      required
                      value={formState.employeeName}
                      onChange={(e) => setFormState((prev) => ({ ...prev, employeeName: e.target.value }))}
                      placeholder="Full name"
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Gender</span>
                    <select
                      value={formState.gender}
                      onChange={(e) => setFormState((prev) => ({ ...prev, gender: e.target.value }))}
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    >
                      <option value="">Select Gender</option>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Transgender">Transgender</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Caste</span>
                    <input
                      type="text"
                      value={formState.caste}
                      onChange={(e) => setFormState((prev) => ({ ...prev, caste: e.target.value }))}
                      placeholder="General / OBC / SC / ST"
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Mobile Number</span>
                    <input
                      type="tel"
                      value={formState.mobileNumber}
                      onChange={(e) => setFormState((prev) => ({ ...prev, mobileNumber: e.target.value }))}
                      placeholder="10-digit mobile for SMS"
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Email ID</span>
                    <input
                      type="email"
                      value={formState.emailId}
                      onChange={(e) => setFormState((prev) => ({ ...prev, emailId: e.target.value }))}
                      placeholder="name@example.com for Email"
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Date of Retirement</span>
                    <input
                      type="date"
                      value={formState.dateOfRetirement}
                      onChange={(e) => setFormState((prev) => ({ ...prev, dateOfRetirement: e.target.value }))}
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    />
                  </label>
                </div>

                {/* Section 2: Work & Mine Details */}
                <div className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/40">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-[#0F2744] border-b border-slate-200 pb-2">
                    2. Work &amp; Mine Details
                  </h4>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Mine Name *</span>
                    <input
                      type="text"
                      required
                      list="moil-mines-datalist"
                      value={formState.mineName}
                      onChange={(e) => setFormState((prev) => ({ ...prev, mineName: e.target.value }))}
                      placeholder="Select or type MOIL mine"
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Executive / Non Executive</span>
                    <select
                      value={formState.executiveCategory}
                      onChange={(e) => setFormState((prev) => ({ ...prev, executiveCategory: e.target.value }))}
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    >
                      <option value="Executive">Executive</option>
                      <option value="Non-Executive">Non-Executive</option>
                      <option value="PR Worker">PR Worker</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Grade</span>
                    <input
                      type="text"
                      value={formState.grade}
                      onChange={(e) => setFormState((prev) => ({ ...prev, grade: e.target.value }))}
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Designation</span>
                    <input
                      type="text"
                      value={formState.designation}
                      onChange={(e) => setFormState((prev) => ({ ...prev, designation: e.target.value }))}
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Name of Department</span>
                    <input
                      type="text"
                      value={formState.nameOfDepartment}
                      onChange={(e) => setFormState((prev) => ({ ...prev, nameOfDepartment: e.target.value }))}
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Department Code</span>
                    <input
                      type="text"
                      value={formState.department}
                      onChange={(e) => setFormState((prev) => ({ ...prev, department: e.target.value }))}
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Batch</span>
                    <input
                      type="text"
                      value={formState.batch}
                      onChange={(e) => setFormState((prev) => ({ ...prev, batch: e.target.value }))}
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Employment Status</span>
                    <select
                      value={formState.employmentStatus}
                      onChange={(e) => setFormState((prev) => ({ ...prev, employmentStatus: e.target.value }))}
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    >
                      <option value="Active">Active</option>
                      <option value="Retired">Retired</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Employee Group</span>
                    <input
                      type="text"
                      value={formState.employeeGroup}
                      onChange={(e) => setFormState((prev) => ({ ...prev, employeeGroup: e.target.value }))}
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Employee Subgroup</span>
                    <input
                      type="text"
                      value={formState.employeeSubgroup}
                      onChange={(e) => setFormState((prev) => ({ ...prev, employeeSubgroup: e.target.value }))}
                      className="mt-1 w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
                    />
                  </label>
                </div>
              </div>

              {!editingEmployee && (
                <div className="border border-blue-200 bg-blue-50/60 rounded-lg p-3.5 space-y-2">
                  <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-800">
                    <input
                      type="checkbox"
                      checked={autoSendFeedbackOnAdd}
                      onChange={(e) => setAutoSendFeedbackOnAdd(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-[#0F2744]"
                    />
                    <span>
                      <strong className="inline-flex items-center gap-1 text-[#0F2744]">
                        <Send className="w-3 h-3" />
                        Auto-send Feedback Form via SMS &amp; Email on save
                      </strong>
                      <span className="block text-[11px] text-slate-600 mt-0.5">
                        If left unfilled, automatic warning reminders trigger after 24 hours and 48 hours.
                      </span>
                    </span>
                  </label>
                  {autoSendFeedbackOnAdd && (
                    <input
                      type="text"
                      value={autoFeedbackTrainingName}
                      onChange={(e) => setAutoFeedbackTrainingName(e.target.value)}
                      placeholder="Training / Workshop name for feedback link"
                      className="w-full px-3 py-1.5 text-xs border border-blue-200 rounded-md bg-white"
                    />
                  )}
                </div>
              )}
            </div>
            <div className="px-4 sm:px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-slate-200 flex items-center justify-end gap-2.5 shrink-0 bg-white">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-medium text-white bg-[#0F2744] hover:bg-[#1A3A63] rounded-md disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Employee'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Profile Drawer */}
      <EmployeeProfileDrawer
        employee={selectedEmployee}
        onClose={() => setSelectedEmployee(null)}
        onEdit={isAdmin ? openEdit : undefined}
      />

      {/* Soft Delete Confirm */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Soft-delete employee?"
        description={`Move ${deleteTarget?.employeeName} (${deleteTarget?.empNo}) to the deleted archive? Historical training records remain intact and you can restore the employee later.`}
        confirmLabel="Move to Archive"
        destructive
        onConfirm={handleSoftDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
