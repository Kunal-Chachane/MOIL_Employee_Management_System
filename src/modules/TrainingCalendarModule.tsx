import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  CalendarDays,
  List,
  Download,
  MapPin,
  Clock,
  Users,
  X,
  Edit3,
  Trash2,
  FileText,
  ShieldCheck,
  Search,
  Building2,
  BarChart3,
} from 'lucide-react';
import { deleteDoc, doc, setDoc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { LocationType, TrainingProgramme, TrainingStatus } from '../types';
import { MOIL_LOGO_URL, VERIFIED_MOIL_MINES } from '../lib/constants';
import {
  formatDisplayDate,
  formatTrainingDuration,
  getTrainingDurationDays,
  isInvalidTrainingDateRange,
  safeRandomToken,
  sanitizeDocId,
  sumTrainingDurationDays,
} from '../lib/utils';
import { exportTableToPdf } from '../lib/exports';
import { MineComplianceAnalytics } from '../components/MineComplianceAnalytics';
import { buildProgrammeSummaryPdf } from '../lib/pdfReports';
import { logAuditEvent } from '../lib/audit';
import { useToast } from '../components/Toast';
import { usePdfPreview } from '../components/PdfPreviewModal';
import { ConfirmDialog } from '../components/ConfirmDialog';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const SAFETY_WORKSHOP_PRESETS = [
  {
    name: 'DGMS Statutory Safety Refresher',
    department: 'Safety & Mines',
    organizer: 'MOIL Mine Training Centre',
    locationType: 'Inside' as LocationType,
  },
  {
    name: 'Underground Mine Safety & Ventilation',
    department: 'Underground Operations',
    organizer: 'MOIL L&D / Safety',
    locationType: 'Inside' as LocationType,
  },
  {
    name: 'Blasting & Explosives Handling Certification',
    department: 'Drilling & Blasting',
    organizer: 'Authorized Safety Faculty',
    locationType: 'Inside' as LocationType,
  },
  {
    name: 'First Aid & Mine Rescue Training',
    department: 'Safety & Rescue',
    organizer: 'St. John Ambulance / MOIL',
    locationType: 'Inside' as LocationType,
  },
  {
    name: 'Dust, Silica & Respiratory Protection',
    department: 'Occupational Health',
    organizer: 'MOIL Medical Services',
    locationType: 'Inside' as LocationType,
  },
  {
    name: 'Heavy Machinery & Electrical Safety',
    department: 'Mechanical / Electrical',
    organizer: 'MOIL Technical Training',
    locationType: 'Inside' as LocationType,
  },
  {
    name: 'Fire Fighting & Emergency Mock Drill',
    department: 'Safety & Security',
    organizer: 'MOIL Safety Cell',
    locationType: 'Inside' as LocationType,
  },
  {
    name: 'External Statutory Certification Workshop',
    department: 'Human Resources & L&D',
    organizer: 'External Accredited Institute',
    locationType: 'Outside' as LocationType,
  },
];

// All 11 MOIL mines across Maharashtra & Madhya Pradesh + Corporate HQ
const CALENDAR_MINE_OPTIONS: Array<{ name: string; region: string; isHq?: boolean }> = [
  ...VERIFIED_MOIL_MINES.map((m) => ({
    name: m.name,
    region: `${m.district}, ${m.state === 'Madhya Pradesh' ? 'MP' : 'MH'}`,
    isHq: m.type === 'Corporate HQ',
  })),
  { name: 'Parsoda', region: 'Nagpur, MH' },
];

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseIsoDay(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const dmy = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) return null;
  return toIsoDate(dt);
}

function getStatusStyles(status: TrainingStatus): {
  chip: string;
  dot: string;
  text: string;
  border: string;
} {
  if (status === 'Completed') {
    return {
      chip: 'bg-emerald-50 text-[#15803D] border-emerald-200 hover:bg-emerald-100',
      dot: 'bg-[#15803D]',
      text: 'text-[#15803D]',
      border: 'border-emerald-200',
    };
  }
  if (status === 'Ongoing') {
    return {
      chip: 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100',
      dot: 'bg-[#B45309]',
      text: 'text-amber-800',
      border: 'border-amber-200',
    };
  }
  return {
    chip: 'bg-[#0F2744]/8 text-[#0F2744] border-[#0F2744]/20 hover:bg-[#0F2744]/14',
    dot: 'bg-[#0F2744]',
    text: 'text-[#0F2744]',
    border: 'border-[#0F2744]/20',
  };
}

interface FormState {
  trainingId: string;
  name: string;
  mineName: string;
  venue: string;
  organizer: string;
  department: string;
  dateFrom: string;
  dateTo: string;
  locationType: LocationType;
  status: TrainingStatus;
  participantCount: string;
  description: string;
}

const EMPTY_FORM = (defaultDate: string): FormState => ({
  trainingId: '',
  name: '',
  mineName: 'Balaghat',
  venue: 'Balaghat Mine Training Centre',
  organizer: 'MOIL L&D / Safety',
  department: 'Safety & Mines',
  dateFrom: defaultDate,
  dateTo: defaultDate,
  locationType: 'Inside',
  status: 'Scheduled',
  participantCount: '0',
  description: '',
});

export function TrainingCalendarModule() {
  const { firebaseUser, isAdmin, role } = useAuth();
  const { employees, programmes, trainingRecords, feedbackRequests, feedbackResponses, loadingData } = useData();
  const { notify } = useToast();
  const { openPdfPreview } = usePdfPreview();

  const today = useMemo(() => new Date(), []);
  const todayIso = useMemo(() => toIsoDate(today), [today]);

  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [viewMode, setViewMode] = useState<'calendar' | 'agenda' | 'analytics'>('calendar');

  const [mineFilter, setMineFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | TrainingStatus>('');
  const [modeFilter, setModeFilter] = useState<'' | 'Inside' | 'Outside'>('');
  const [search, setSearch] = useState('');

  const [selectedDayIso, setSelectedDayIso] = useState<string | null>(todayIso);
  const [activeProgramme, setActiveProgramme] = useState<TrainingProgramme | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingProg, setEditingProg] = useState<TrainingProgramme | null>(null);
  const [formState, setFormState] = useState<FormState>(() => EMPTY_FORM(todayIso));
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TrainingProgramme | null>(null);

  const allMineOptions = useMemo(() => {
    const known = new Set(CALENDAR_MINE_OPTIONS.map((m) => m.name.toLowerCase()));
    const extra: Array<{ name: string; region: string; isHq?: boolean }> = [];
    programmes.forEach((p) => {
      if (p.mineName && !known.has(p.mineName.toLowerCase())) {
        known.add(p.mineName.toLowerCase());
        extra.push({ name: p.mineName, region: 'MOIL Unit' });
      }
    });
    return [...CALENDAR_MINE_OPTIONS, ...extra];
  }, [programmes]);

  const normalizedProgrammes = useMemo(() => {
    return programmes.map((p) => {
      const startIso = parseIsoDay(p.dateFrom);
      const endIso = parseIsoDay(p.dateTo) || startIso;
      return {
        prog: p,
        startIso,
        endIso: endIso && startIso && endIso < startIso ? startIso : endIso,
      };
    });
  }, [programmes]);

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return normalizedProgrammes
      .filter(({ prog }) => {
        if (mineFilter) {
          const pMine = (prog.mineName || '').toLowerCase();
          if (!pMine.includes(mineFilter.toLowerCase()) && pMine !== mineFilter.toLowerCase()) {
            return false;
          }
        }
        if (statusFilter && prog.status !== statusFilter) return false;
        if (modeFilter && (prog.locationType || '') !== modeFilter) return false;
        if (q) {
          const hay = [
            prog.name,
            prog.trainingId,
            prog.mineName,
            prog.venue,
            prog.organizer,
            prog.department,
            prog.description,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.startIso || '9999').localeCompare(b.startIso || '9999'));
  }, [normalizedProgrammes, mineFilter, statusFilter, modeFilter, search]);

  // Month grid cells (6 rows × 7 cols or exact weeks)
  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const startWeekday = firstOfMonth.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];

    // Leading days from previous month
    const prevMonthLastDay = new Date(viewYear, viewMonth, 0).getDate();
    for (let i = startWeekday - 1; i >= 0; i--) {
      const d = new Date(viewYear, viewMonth - 1, prevMonthLastDay - i);
      cells.push({ iso: toIsoDate(d), day: d.getDate(), inMonth: false });
    }
    // Current month days
    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(viewYear, viewMonth, day);
      cells.push({ iso: toIsoDate(d), day, inMonth: true });
    }
    // Trailing days to complete last week
    while (cells.length % 7 !== 0) {
      const idx = cells.length - (startWeekday + daysInMonth) + 1;
      const d = new Date(viewYear, viewMonth + 1, idx);
      cells.push({ iso: toIsoDate(d), day: d.getDate(), inMonth: false });
    }
    return cells;
  }, [viewYear, viewMonth]);

  // Map each day ISO to matching programmes
  const eventsByDay = useMemo(() => {
    const map = new Map<string, TrainingProgramme[]>();
    calendarCells.forEach((cell) => {
      const matches: TrainingProgramme[] = [];
      for (const item of filteredEvents) {
        if (!item.startIso || !item.endIso) continue;
        if (cell.iso >= item.startIso && cell.iso <= item.endIso) {
          matches.push(item.prog);
        }
      }
      if (matches.length > 0) map.set(cell.iso, matches);
    });
    return map;
  }, [calendarCells, filteredEvents]);

  const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
  const eventsInActiveMonth = useMemo(() => {
    const firstIso = `${monthPrefix}-01`;
    const lastIso = `${monthPrefix}-${String(new Date(viewYear, viewMonth + 1, 0).getDate()).padStart(2, '0')}`;
    return filteredEvents.filter((item) => {
      if (!item.startIso || !item.endIso) return false;
      return item.startIso <= lastIso && item.endIso >= firstIso;
    });
  }, [filteredEvents, monthPrefix, viewYear, viewMonth]);

  const kpis = useMemo(() => {
    const scope = viewMode === 'calendar' ? eventsInActiveMonth : filteredEvents;
    const scheduled = filteredEvents.filter((e) => e.prog.status === 'Scheduled').length;
    const ongoing = filteredEvents.filter((e) => e.prog.status === 'Ongoing').length;
    const totalDays = sumTrainingDurationDays(
      scope.map((e) => ({ trainingDateFrom: e.prog.dateFrom, trainingDateTo: e.prog.dateTo })),
    );
    const minesCovered = new Set(
      filteredEvents
        .map((e) => (e.prog.mineName || '').trim().toLowerCase())
        .filter((m) => m && !m.includes('bhawan')),
    ).size;
    return {
      inView: scope.length,
      scheduled,
      ongoing,
      totalDays,
      minesCovered: Math.min(11, minesCovered),
    };
  }, [eventsInActiveMonth, filteredEvents, viewMode]);

  const mineCounts = useMemo(() => {
    const map = new Map<string, { total: number; scheduled: number }>();
    normalizedProgrammes.forEach(({ prog }) => {
      const m = (prog.mineName || '').trim().toLowerCase();
      if (!m) return;
      const cur = map.get(m) || { total: 0, scheduled: 0 };
      cur.total += 1;
      if (prog.status === 'Scheduled' || prog.status === 'Ongoing') cur.scheduled += 1;
      map.set(m, cur);
    });
    return map;
  }, [normalizedProgrammes]);

  const selectedDayEvents = useMemo(() => {
    if (!selectedDayIso) return [];
    return filteredEvents
      .filter((item) => item.startIso && item.endIso && selectedDayIso >= item.startIso && selectedDayIso <= item.endIso)
      .map((item) => item.prog);
  }, [filteredEvents, selectedDayIso]);

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const jumpToToday = () => {
    setViewYear(today.getFullYear());
    setViewMonth(today.getMonth());
    setSelectedDayIso(todayIso);
  };

  const openScheduleModal = (dateIso?: string, minePreset?: string) => {
    const d = dateIso || selectedDayIso || todayIso;
    const initial = EMPTY_FORM(d);
    if (minePreset) {
      initial.mineName = minePreset;
      initial.venue = minePreset.includes('Bhawan')
        ? 'MOIL Bhawan Auditorium, Nagpur'
        : `${minePreset} Mine Training Centre`;
    }
    setEditingProg(null);
    setFormState(initial);
    setFormOpen(true);
  };

  const openEditModal = (prog: TrainingProgramme) => {
    setEditingProg(prog);
    setFormState({
      trainingId: prog.trainingId,
      name: prog.name,
      mineName: prog.mineName || 'Balaghat',
      venue: prog.venue || '',
      organizer: prog.organizer || '',
      department: prog.department || '',
      dateFrom: parseIsoDay(prog.dateFrom) || todayIso,
      dateTo: parseIsoDay(prog.dateTo) || parseIsoDay(prog.dateFrom) || todayIso,
      locationType: prog.locationType || 'Inside',
      status: prog.status,
      participantCount: String(prog.participantCount ?? 0),
      description: prog.description || '',
    });
    setActiveProgramme(null);
    setFormOpen(true);
  };

  const handleSaveWorkshop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isAdmin) return;
    const name = formState.name.trim();
    if (!name) {
      notify('error', 'Workshop name required', 'Enter a safety workshop or certification title.');
      return;
    }
    if (isInvalidTrainingDateRange(formState.dateFrom, formState.dateTo)) {
      notify('error', 'Invalid date range', 'End date must be on or after the start date.');
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const docId = editingProg
        ? editingProg.id
        : sanitizeDocId(`cal_${formState.dateFrom}_${safeRandomToken(6)}`);
      const trainingId = (
        formState.trainingId.trim() ||
        `MOIL-${formState.dateFrom.replace(/-/g, '')}-${safeRandomToken(3).toUpperCase()}`
      ).slice(0, 80);

      const participantCount = Math.max(
        0,
        Math.min(100000, Math.floor(Number(formState.participantCount) || 0)),
      );

      const payload: Omit<TrainingProgramme, 'id'> = {
        trainingId,
        name: name.slice(0, 240),
        venue: formState.venue.trim().slice(0, 200),
        organizer: formState.organizer.trim().slice(0, 200),
        dateFrom: formState.dateFrom,
        dateTo: formState.dateTo || formState.dateFrom,
        locationType: formState.locationType,
        mineName: formState.mineName.trim().slice(0, 120),
        department: formState.department.trim().slice(0, 160),
        status: formState.status,
        participantCount,
        description: formState.description.trim().slice(0, 1000),
        createdBy: editingProg ? editingProg.createdBy : firebaseUser.uid,
        createdAt: editingProg ? editingProg.createdAt : now,
        updatedAt: now,
        ...(formState.status === 'Completed'
          ? { completedAt: editingProg?.completedAt || now }
          : {}),
      };

      await setDoc(doc(db, 'training_programmes', docId), payload);
      await logAuditEvent({
        action: editingProg ? 'PROGRAMME_UPDATED' : 'PROGRAMME_SCHEDULED',
        entityType: 'training_programmes',
        entityId: docId,
        description: `${editingProg ? 'Updated' : 'Scheduled'} "${payload.name}" at ${payload.mineName || 'MOIL'} (${payload.dateFrom} to ${payload.dateTo})`,
        userRole: role || 'admin',
      });

      const targetDate = parseIsoDay(formState.dateFrom);
      if (targetDate) {
        const dt = new Date(`${targetDate}T00:00:00`);
        if (!Number.isNaN(dt.getTime())) {
          setViewYear(dt.getFullYear());
          setViewMonth(dt.getMonth());
          setSelectedDayIso(targetDate);
        }
      }

      notify(
        'success',
        editingProg ? 'Workshop updated' : 'Workshop scheduled',
        `${payload.name} saved for ${payload.mineName || 'MOIL'}.`,
      );
      setFormOpen(false);
    } catch (err) {
      notify('error', 'Save failed', err instanceof Error ? err.message : 'Unable to save workshop.');
      try {
        handleFirestoreError(err, OperationType.WRITE, 'training_programmes');
      } catch {
        // surfaced via toast
      }
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatus = async (prog: TrainingProgramme, nextStatus: TrainingStatus) => {
    if (!isAdmin) return;
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'training_programmes', prog.id), {
        status: nextStatus,
        updatedAt: now,
        ...(nextStatus === 'Completed' ? { completedAt: now } : {}),
      });
      setActiveProgramme((prev) => (prev && prev.id === prog.id ? { ...prev, status: nextStatus } : prev));
      await logAuditEvent({
        action: 'PROGRAMME_STATUS_UPDATED',
        entityType: 'training_programmes',
        entityId: prog.id,
        description: `Updated status of "${prog.name}" to ${nextStatus}`,
        userRole: role || 'admin',
      });
      notify('success', 'Status updated', `Marked as ${nextStatus}.`);
    } catch (err) {
      notify('error', 'Update failed', err instanceof Error ? err.message : 'Could not change status.');
    }
  };

  const handleDeleteProgramme = async () => {
    if (!deleteTarget || !isAdmin) return;
    try {
      await deleteDoc(doc(db, 'training_programmes', deleteTarget.id));
      await logAuditEvent({
        action: 'PROGRAMME_DELETED',
        entityType: 'training_programmes',
        entityId: deleteTarget.id,
        description: `Removed workshop "${deleteTarget.name}" (${deleteTarget.mineName || 'MOIL'}) from calendar`,
        userRole: role || 'admin',
      });
      notify('success', 'Workshop removed', `"${deleteTarget.name}" deleted from calendar.`);
      setDeleteTarget(null);
      setActiveProgramme(null);
    } catch (err) {
      notify('error', 'Delete failed', err instanceof Error ? err.message : 'Could not delete workshop.');
    }
  };

  const handleExportCalendarPdf = () => {
    const scope = viewMode === 'calendar' ? eventsInActiveMonth : filteredEvents;
    const title =
      viewMode === 'calendar'
        ? `MOIL Safety Training Calendar — ${MONTH_NAMES[viewMonth]} ${viewYear}`
        : 'MOIL Safety & Certification Schedule';
    const headers = ['ID', 'Workshop / Certification', 'Mine', 'Start Date', 'End Date', 'Duration', 'Mode', 'Venue', 'Status'];
    const rows = scope.map(({ prog }) => [
      prog.trainingId,
      prog.name,
      prog.mineName || '-',
      formatDisplayDate(prog.dateFrom),
      formatDisplayDate(prog.dateTo || prog.dateFrom),
      formatTrainingDuration(prog.dateFrom, prog.dateTo),
      prog.locationType || '-',
      prog.venue || '-',
      prog.status,
    ]);
    exportTableToPdf(
      title,
      `${scope.length} programme(s) across ${kpis.minesCovered} mine(s)`,
      headers,
      rows,
      `MOIL_Training_Calendar_${viewYear}_${String(viewMonth + 1).padStart(2, '0')}.pdf`,
    );
  };

  const handleOpenProgrammePdf = (prog: TrainingProgramme) => {
    const participants = trainingRecords.filter(
      (r) =>
        r.trainingProgrammeId === prog.id ||
        r.trainingName.toLowerCase() === prog.name.toLowerCase(),
    );
    const fbReqs = feedbackRequests.filter(
      (r) =>
        r.trainingProgrammeId === prog.id ||
        r.trainingName.toLowerCase() === prog.name.toLowerCase(),
    );
    const fbResps = feedbackResponses.filter(
      (r) =>
        r.trainingProgrammeId === prog.id ||
        (r.trainingName || '').toLowerCase() === prog.name.toLowerCase(),
    );
    const payload = buildProgrammeSummaryPdf({
      programme: prog,
      participants,
      feedbackRequests: fbReqs,
      feedbackResponses: fbResps,
      isAdmin,
    });
    openPdfPreview(payload);
  };

  const invalidDateRange = isInvalidTrainingDateRange(formState.dateFrom, formState.dateTo);
  const liveDurationText = formatTrainingDuration(formState.dateFrom, formState.dateTo);

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={MOIL_LOGO_URL}
            alt="MOIL Limited official logo"
            className="w-10 h-10 rounded-full bg-white ring-1 ring-slate-200 p-0.5 object-contain shrink-0"
          />
          <div className="min-w-0">
            <h2 className="font-display text-xl font-semibold text-slate-900 truncate">
              Training Calendar
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Interactive schedule of manganese mining safety workshops &amp; statutory certifications across MOIL&apos;s 11 mines
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded cursor-pointer ${
                viewMode === 'calendar' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              Month
            </button>
            <button
              type="button"
              onClick={() => setViewMode('agenda')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded cursor-pointer ${
                viewMode === 'agenda' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Agenda
            </button>
            <button
              type="button"
              onClick={() => setViewMode('analytics')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded cursor-pointer ${
                viewMode === 'analytics' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              Analytics
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportCalendarPdf}
            disabled={filteredEvents.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export PDF
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => openScheduleModal(selectedDayIso || todayIso, mineFilter || undefined)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Schedule Workshop
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="surface-card p-3.5">
          <p className="text-[11px] font-medium text-slate-500">
            {viewMode === 'calendar' ? `Events (${MONTH_NAMES[viewMonth].slice(0, 3)})` : 'Matching Events'}
          </p>
          <p className="font-display text-2xl font-semibold text-slate-900 tabular-nums mt-0.5">
            {kpis.inView}
          </p>
        </div>
        <div className="surface-card p-3.5">
          <p className="text-[11px] font-medium text-slate-500">Scheduled</p>
          <p className="font-display text-2xl font-semibold text-[#0F2744] tabular-nums mt-0.5">
            {kpis.scheduled}
          </p>
        </div>
        <div className="surface-card p-3.5">
          <p className="text-[11px] font-medium text-slate-500">Ongoing Now</p>
          <p className="font-display text-2xl font-semibold text-[#B45309] tabular-nums mt-0.5">
            {kpis.ongoing}
          </p>
        </div>
        <div className="surface-card p-3.5">
          <p className="text-[11px] font-medium text-slate-500">Training-Days</p>
          <p className="font-display text-2xl font-semibold text-[#15803D] tabular-nums mt-0.5">
            {kpis.totalDays}
          </p>
        </div>
        <div className="surface-card p-3.5 col-span-2 sm:col-span-1">
          <p className="text-[11px] font-medium text-slate-500">Mines Scheduled</p>
          <p className="font-display text-2xl font-semibold text-[#B91C1C] tabular-nums mt-0.5">
            {kpis.minesCovered} <span className="text-sm font-normal text-slate-400">/ 11</span>
          </p>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="surface-card p-3.5 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search workshop, venue, ID..."
              className="w-full pl-9 pr-8 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F2744]/15"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <select
            value={mineFilter}
            onChange={(e) => setMineFilter(e.target.value)}
            className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
          >
            <option value="">All 11 Mines &amp; HQ</option>
            {allMineOptions.map((m) => (
              <option key={m.name} value={m.name}>
                {m.name} ({m.region})
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as '' | TrainingStatus)}
            className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
          >
            <option value="">All Statuses</option>
            <option value="Scheduled">Scheduled (Upcoming)</option>
            <option value="Ongoing">Ongoing</option>
            <option value="Completed">Completed</option>
          </select>

          <select
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value as '' | 'Inside' | 'Outside')}
            className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#0F2744]"
          >
            <option value="">Inside &amp; Outside</option>
            <option value="Inside">Inside MOIL</option>
            <option value="Outside">Outside / External</option>
          </select>
        </div>

        {/* 11-Mine Quick Coverage Strip */}
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setMineFilter('')}
            className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
              !mineFilter
                ? 'bg-[#0F2744] text-white border-[#0F2744]'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
            }`}
          >
            All Units ({programmes.length})
          </button>
          {CALENDAR_MINE_OPTIONS.map((m) => {
            const key = m.name.toLowerCase();
            const counts = mineCounts.get(key) || { total: 0, scheduled: 0 };
            const active = mineFilter.toLowerCase() === key;
            return (
              <button
                key={m.name}
                type="button"
                onClick={() => setMineFilter(active ? '' : m.name)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer tabular-nums ${
                  active
                    ? 'bg-[#B91C1C] text-white border-[#B91C1C]'
                    : counts.scheduled > 0
                      ? 'bg-emerald-50/70 text-[#0F2744] border-emerald-200 hover:bg-emerald-50'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                }`}
                title={`${m.name} (${m.region}) · ${counts.total} total, ${counts.scheduled} upcoming/ongoing`}
              >
                {m.isHq ? 'HQ Nagpur' : m.name} {counts.total > 0 ? `(${counts.total})` : ''}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content */}
      {loadingData ? (
        <div className="surface-card p-6 space-y-3">
          <div className="h-6 w-48 skeleton-pulse" />
          <div className="grid grid-cols-7 gap-2">
            {Array.from({ length: 14 }).map((_, i) => (
              <div key={i} className="h-20 skeleton-pulse" />
            ))}
          </div>
        </div>
      ) : viewMode === 'analytics' ? (
        <MineComplianceAnalytics
          employees={employees}
          trainingRecords={trainingRecords}
          programmes={programmes}
          compact
          onSelectMine={(mine) => {
            setMineFilter(mine);
            setViewMode('agenda');
          }}
        />
      ) : viewMode === 'calendar' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Month Grid */}
          <div className="xl:col-span-9 surface-card overflow-hidden">
            {/* Calendar Toolbar */}
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/60">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  className="p-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 cursor-pointer"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="w-4 h-4 text-slate-700" />
                </button>
                <h3 className="font-display text-base font-semibold text-slate-900 min-w-[155px] text-center">
                  {MONTH_NAMES[viewMonth]} {viewYear}
                </h3>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  className="p-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 cursor-pointer"
                  aria-label="Next month"
                >
                  <ChevronRight className="w-4 h-4 text-slate-700" />
                </button>
                <button
                  type="button"
                  onClick={jumpToToday}
                  className="ml-1 px-2.5 py-1 text-xs font-medium text-[#0F2744] bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Today
                </button>
              </div>

              <div className="flex items-center gap-3 text-[11px] text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#0F2744]" /> Scheduled
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#B45309]" /> Ongoing
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#15803D]" /> Completed
                </span>
              </div>
            </div>

            <p className="sm:hidden px-4 py-1.5 text-[11px] text-slate-500 bg-slate-50 border-b border-slate-100">
              Swipe left/right to view all days of the week
            </p>

            <div className="overflow-x-auto">
              <div className="min-w-[660px]">
                {/* Weekday Header */}
                <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">
                  {WEEKDAYS.map((wd) => (
                    <div
                      key={wd}
                      className="py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-500 border-r last:border-r-0 border-slate-100"
                    >
                      {wd}
                    </div>
                  ))}
                </div>

                {/* Day Cells */}
                <div className="grid grid-cols-7">
                  {calendarCells.map((cell) => {
                    const dayEvents = eventsByDay.get(cell.iso) || [];
                    const isToday = cell.iso === todayIso;
                    const isSelected = cell.iso === selectedDayIso;
                    return (
                      <div
                        key={cell.iso}
                        onClick={() => setSelectedDayIso(cell.iso)}
                        className={`min-h-[96px] sm:min-h-[108px] p-1.5 border-r border-b border-slate-100 transition-colors cursor-pointer flex flex-col ${
                          !cell.inMonth
                            ? 'bg-slate-50/70 text-slate-400'
                            : isSelected
                              ? 'bg-[#0F2744]/[0.03] ring-1 ring-inset ring-[#0F2744]/30'
                              : 'bg-white hover:bg-slate-50/80'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span
                            className={`text-xs font-medium tabular-nums inline-flex items-center justify-center w-6 h-6 rounded-full ${
                              isToday
                                ? 'bg-[#B91C1C] text-white font-semibold'
                                : isSelected
                                  ? 'text-[#0F2744] font-semibold'
                                  : cell.inMonth
                                    ? 'text-slate-700'
                                    : 'text-slate-400'
                            }`}
                          >
                            {cell.day}
                          </span>
                          {isAdmin && cell.inMonth && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openScheduleModal(cell.iso, mineFilter || undefined);
                              }}
                              className="p-0.5 text-slate-300 hover:text-[#B91C1C] rounded cursor-pointer"
                              title={`Schedule workshop on ${cell.iso}`}
                              aria-label={`Schedule on ${cell.iso}`}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="space-y-1 flex-1">
                          {dayEvents.slice(0, 3).map((prog) => {
                            const st = getStatusStyles(prog.status);
                            return (
                              <button
                                key={prog.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveProgramme(prog);
                                }}
                                className={`w-full text-left px-1.5 py-0.5 rounded border text-[10px] leading-tight truncate cursor-pointer transition-colors ${st.chip}`}
                                title={`${prog.name} · ${prog.mineName || 'MOIL'} · ${prog.status}`}
                              >
                                <span className="font-semibold">{prog.name}</span>
                                {prog.mineName && (
                                  <span className="opacity-75 hidden sm:inline"> · {prog.mineName}</span>
                                )}
                              </button>
                            );
                          })}
                          {dayEvents.length > 3 && (
                            <p className="text-[10px] font-medium text-slate-500 px-1">
                              +{dayEvents.length - 3} more
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Selected Day Panel */}
          <div className="xl:col-span-3 surface-card overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-[#0F2744] text-white flex items-center justify-between gap-2">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-slate-300">Selected Date</p>
                <p className="font-display text-sm font-semibold mt-0.5">
                  {selectedDayIso ? formatDisplayDate(selectedDayIso) : 'Select a day'}
                </p>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => openScheduleModal(selectedDayIso || todayIso, mineFilter || undefined)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#B91C1C] hover:bg-[#991B1B] rounded text-white cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add
                </button>
              )}
            </div>

            <div className="p-4 space-y-3">
              {selectedDayEvents.length === 0 ? (
                <div className="py-6 text-center space-y-2">
                  <CalendarDays className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-xs font-medium text-slate-700">No workshops scheduled</p>
                  <p className="text-[11px] text-slate-500">
                    {isAdmin
                      ? 'Click Add to schedule a safety workshop or statutory certification for any of MOIL’s 11 mines.'
                      : 'Select a highlighted day on the calendar to inspect workshop details.'}
                  </p>
                </div>
              ) : (
                selectedDayEvents.map((prog) => {
                  const st = getStatusStyles(prog.status);
                  return (
                    <button
                      key={prog.id}
                      type="button"
                      onClick={() => setActiveProgramme(prog)}
                      className={`w-full text-left p-3 rounded-md border transition-colors hover:bg-slate-50 cursor-pointer space-y-1.5 ${st.border}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-900 leading-snug">
                          {prog.name}
                        </p>
                        <span className={`w-2 h-2 rounded-full shrink-0 mt-1 ${st.dot}`} />
                      </div>
                      <p className="text-[11px] text-slate-600 flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                        <span className="truncate">
                          {prog.mineName || 'MOIL'}{prog.venue ? ` · ${prog.venue}` : ''}
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-500 flex items-center gap-1 tabular-nums">
                        <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                        {formatTrainingDuration(prog.dateFrom, prog.dateTo)} · {prog.status}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Agenda List View */
        <div className="surface-card overflow-hidden">
          {filteredEvents.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <ShieldCheck className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-900">No training events match your filters</p>
              <p className="text-xs text-slate-500">
                Schedule upcoming manganese mining safety workshops or adjust your mine/status filter.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredEvents.map(({ prog }) => {
                const st = getStatusStyles(prog.status);
                return (
                  <div
                    key={prog.id}
                    className="p-4 hover:bg-slate-50/70 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 mt-1.5 ${st.dot}`} />
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setActiveProgramme(prog)}
                          className="text-sm font-semibold text-[#0F2744] hover:underline text-left cursor-pointer"
                        >
                          {prog.name}
                        </button>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-1">
                            <Building2 className="w-3.5 h-3.5 text-slate-400" />
                            {prog.mineName || 'MOIL'}
                          </span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <CalendarDays className="w-3.5 h-3.5 text-slate-400" />
                            {formatDisplayDate(prog.dateFrom)} → {formatDisplayDate(prog.dateTo || prog.dateFrom)}
                          </span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3.5 h-3.5 text-slate-400" />
                            {formatTrainingDuration(prog.dateFrom, prog.dateTo)}
                          </span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Users className="w-3.5 h-3.5 text-slate-400" />
                            {prog.participantCount} participants
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span className={`text-xs font-semibold ${st.text}`}>{prog.status}</span>
                      <button
                        type="button"
                        onClick={() => handleOpenProgrammePdf(prog)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#B91C1C]" />
                        PDF
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => openEditModal(prog)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0F2744] bg-white border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Workshop Details Modal */}
      {activeProgramme && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-[#0F2744] text-white flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <img
                  src={MOIL_LOGO_URL}
                  alt="MOIL Limited official logo"
                  className="w-9 h-9 rounded-full bg-white p-0.5 object-contain shrink-0 mt-0.5"
                />
                <div className="min-w-0">
                  <p className="text-[11px] font-mono text-slate-300">
                    {activeProgramme.trainingId} · {activeProgramme.mineName || 'MOIL'}
                  </p>
                  <h3 className="font-display text-base font-semibold mt-0.5">
                    {activeProgramme.name}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveProgramme(null)}
                className="p-1 text-slate-300 hover:text-white cursor-pointer"
                aria-label="Close workshop details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <dl className="divide-y divide-slate-100 border border-slate-100 rounded-md text-xs">
                {(
                  [
                    ['Mine / Unit', activeProgramme.mineName || '—'],
                    ['Start Date', formatDisplayDate(activeProgramme.dateFrom)],
                    ['End Date', formatDisplayDate(activeProgramme.dateTo || activeProgramme.dateFrom)],
                    ['Duration', formatTrainingDuration(activeProgramme.dateFrom, activeProgramme.dateTo)],
                    ['Mode', activeProgramme.locationType || 'Inside'],
                    ['Venue', activeProgramme.venue || '—'],
                    ['Organized By', activeProgramme.organizer || '—'],
                    ['Department', activeProgramme.department || '—'],
                    ['Participants', String(activeProgramme.participantCount ?? 0)],
                    ['Current Status', activeProgramme.status],
                  ] as Array<[string, string]>
                ).map(([label, val]) => (
                  <div key={label} className="px-3.5 py-2 flex items-center justify-between gap-4">
                    <dt className="text-slate-500">{label}</dt>
                    <dd className="font-medium text-slate-900 text-right tabular-nums">{val}</dd>
                  </div>
                ))}
              </dl>

              {activeProgramme.description && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 leading-relaxed">
                  {activeProgramme.description}
                </div>
              )}

              {isAdmin && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] font-medium text-slate-500 mr-1">Set status:</span>
                  {(['Scheduled', 'Ongoing', 'Completed'] as TrainingStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => handleQuickStatus(activeProgramme, st)}
                      className={`px-2.5 py-1 text-xs font-medium rounded border cursor-pointer ${
                        activeProgramme.status === st
                          ? 'bg-[#0F2744] text-white border-[#0F2744]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenProgrammePdf(activeProgramme)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Programme PDF Report
                </button>
                {isAdmin && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditModal(activeProgramme)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(activeProgramme)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#B91C1C] border border-red-200 rounded-md hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Schedule / Edit Workshop Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveWorkshop}
            className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden"
          >
            <div className="px-6 py-4 bg-[#0F2744] text-white flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3">
                <img
                  src={MOIL_LOGO_URL}
                  alt="MOIL Limited official logo"
                  className="w-9 h-9 rounded-full bg-white p-0.5 object-contain shrink-0"
                />
                <div>
                  <h3 className="font-display text-base font-semibold">
                    {editingProg ? 'Edit Safety Workshop / Certification' : 'Schedule Safety Workshop'}
                  </h3>
                  <p className="text-xs text-slate-300">
                    Saved directly to MOIL&apos;s live training calendar in Firestore
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="p-1 text-slate-300 hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
              {!editingProg && (
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">
                    Quick Safety &amp; Statutory Presets
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {SAFETY_WORKSHOP_PRESETS.map((preset) => (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() =>
                          setFormState((prev) => ({
                            ...prev,
                            name: preset.name,
                            department: preset.department,
                            organizer: preset.organizer,
                            locationType: preset.locationType,
                          }))
                        }
                        className="px-2.5 py-1 text-[11px] bg-slate-50 hover:bg-[#0F2744] hover:text-white border border-slate-200 rounded transition-colors cursor-pointer"
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">
                    Workshop / Certification Title *
                  </label>
                  <input
                    required
                    type="text"
                    value={formState.name}
                    onChange={(e) => setFormState((p) => ({ ...p, name: e.target.value }))}
                    placeholder="e.g., Underground Mine Safety & Gas Detection Refresher"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F2744]/20"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">MOIL Mine / Unit *</label>
                  <select
                    value={formState.mineName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFormState((p) => ({
                        ...p,
                        mineName: val,
                        venue:
                          !editingProg && (!p.venue || p.venue.includes('Mine Training Centre') || p.venue.includes('Auditorium'))
                            ? val.includes('Bhawan')
                              ? 'MOIL Bhawan Auditorium, Nagpur'
                              : `${val} Mine Training Centre`
                            : p.venue,
                      }));
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    {allMineOptions.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name} ({m.region})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={formState.status}
                    onChange={(e) =>
                      setFormState((p) => ({ ...p, status: e.target.value as TrainingStatus }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Scheduled">Scheduled (Upcoming)</option>
                    <option value="Ongoing">Ongoing</option>
                    <option value="Completed">Completed</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Start Date *</label>
                  <input
                    required
                    type="date"
                    value={formState.dateFrom}
                    onChange={(e) =>
                      setFormState((p) => ({
                        ...p,
                        dateFrom: e.target.value,
                        dateTo: p.dateTo < e.target.value ? e.target.value : p.dateTo,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">End Date *</label>
                  <input
                    required
                    type="date"
                    value={formState.dateTo}
                    onChange={(e) => setFormState((p) => ({ ...p, dateTo: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>

                <div className="sm:col-span-2">
                  {invalidDateRange ? (
                    <p className="text-xs font-medium text-[#B91C1C]">
                      End date cannot be earlier than the start date.
                    </p>
                  ) : (
                    <p className="text-xs text-slate-600 tabular-nums">
                      Computed Duration:{' '}
                      <strong className="text-[#0F2744]">
                        {getTrainingDurationDays(formState.dateFrom, formState.dateTo)
                          ? liveDurationText
                          : '—'}
                      </strong>
                    </p>
                  )}
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Venue</label>
                  <input
                    type="text"
                    value={formState.venue}
                    onChange={(e) => setFormState((p) => ({ ...p, venue: e.target.value }))}
                    placeholder="Training hall or mine site"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Organized By</label>
                  <input
                    type="text"
                    value={formState.organizer}
                    onChange={(e) => setFormState((p) => ({ ...p, organizer: e.target.value }))}
                    placeholder="MOIL L&D / Safety / External"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Mode</label>
                  <select
                    value={formState.locationType}
                    onChange={(e) =>
                      setFormState((p) => ({ ...p, locationType: e.target.value as LocationType }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Inside">Inside MOIL</option>
                    <option value="Outside">Outside / External</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Planned / Enrolled Participants
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={formState.participantCount}
                    onChange={(e) =>
                      setFormState((p) => ({ ...p, participantCount: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Department</label>
                  <input
                    type="text"
                    value={formState.department}
                    onChange={(e) => setFormState((p) => ({ ...p, department: e.target.value }))}
                    placeholder="e.g., Safety & Mines"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Programme Code (optional)</label>
                  <input
                    type="text"
                    value={formState.trainingId}
                    onChange={(e) => setFormState((p) => ({ ...p, trainingId: e.target.value }))}
                    placeholder="Auto-generated if blank"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">
                    Safety Topics / Certification Notes
                  </label>
                  <textarea
                    rows={3}
                    value={formState.description}
                    onChange={(e) => setFormState((p) => ({ ...p, description: e.target.value }))}
                    placeholder="Include DGMS circular reference, mandatory PPE requirements, instructor notes, or target workforce group..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0 bg-slate-50/70">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || invalidDateRange}
                className="px-5 py-2 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md disabled:opacity-50 cursor-pointer"
              >
                {saving
                  ? 'Saving...'
                  : editingProg
                    ? 'Save Changes'
                    : 'Schedule Workshop'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Workshop from Calendar"
        description={
          deleteTarget
            ? `Permanently delete "${deleteTarget.name}" (${deleteTarget.mineName || 'MOIL'}) from the training calendar? Existing employee historical training records will not be removed.`
            : ''
        }
        confirmLabel="Delete Workshop"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteProgramme}
      />
    </div>
  );
}
