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
  LineChart,
  Line,
  Legend,
} from 'recharts';
import { Upload, X, FileBarChart2, Filter } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { matchMineCoordinate, MOIL_CHART_COLORS, MOIL_LOGO_URL, VERIFIED_MOIL_MINES } from '../lib/constants';
import {
  classifyWorkforceCategory,
  getFeedbackDeadlineState,
  isRetiredEmployee,
  normalizeGenderCategory,
  parseFlexibleDate,
} from '../lib/utils';
import { MineMapDatum, MinesMap } from '../components/MinesMap';
import { MineReportModal } from '../components/MineReportModal';
import { MineComplianceAnalytics } from '../components/MineComplianceAnalytics';

interface DashboardModuleProps {
  onOpenExcelImport: () => void;
}

export function DashboardModule({ onOpenExcelImport }: DashboardModuleProps) {
  const { isAdmin } = useAuth();
  const {
    employees,
    programmes,
    trainingRecords,
    feedbackRequests,
    feedbackResponses,
    smsNotifications,
  } = useData();

  // Global cross-filtering state — every visual on this page reacts to these filters
  const [mineFilter, setMineFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [execFilter, setExecFilter] = useState('');
  const [genderFilter, setGenderFilter] = useState('');
  const [gradeFilter, setGradeFilter] = useState('');
  const [batchFilter, setBatchFilter] = useState('');
  const [trainingTypeFilter, setTrainingTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [selectedMineDetail, setSelectedMineDetail] = useState<MineMapDatum | null>(null);
  const [reportMineName, setReportMineName] = useState<string | null>(null);
  const [heatmapTab, setHeatmapTab] = useState<
    'mine-dept' | 'mine-grade' | 'mine-training' | 'monthly' | 'grade' | 'satisfaction'
  >('mine-dept');

  const activeEmpsAll = useMemo(() => employees.filter((e) => !e.deleted), [employees]);

  const filterOptions = useMemo(() => {
    const mines = new Set<string>();
    const depts = new Set<string>();
    const grades = new Set<string>();
    const batches = new Set<string>();
    activeEmpsAll.forEach((e) => {
      if (e.mineName) mines.add(e.mineName);
      const d = e.nameOfDepartment || e.department;
      if (d) depts.add(d);
      if (e.grade) grades.add(e.grade);
      if (e.batch) batches.add(e.batch);
    });
    trainingRecords.forEach((r) => {
      if (r.batch) batches.add(r.batch);
    });
    return {
      mines: Array.from(mines).sort(),
      depts: Array.from(depts).sort(),
      grades: Array.from(grades).sort(),
      batches: Array.from(batches).sort(),
    };
  }, [activeEmpsAll, trainingRecords]);

  const matchesGender = (raw?: string) => {
    if (!genderFilter) return true;
    return normalizeGenderCategory(raw) === genderFilter;
  };

  const inDateRange = (rawDate?: string) => {
    if (!dateFrom && !dateTo) return true;
    const d = parseFlexibleDate(rawDate);
    if (!d) return false;
    if (dateFrom) {
      const from = new Date(dateFrom);
      from.setHours(0, 0, 0, 0);
      if (d < from) return false;
    }
    if (dateTo) {
      const to = new Date(dateTo);
      to.setHours(23, 59, 59, 999);
      if (d > to) return false;
    }
    return true;
  };

  // Filtered training records first so training-type/date filters can also constrain employees
  const filteredRecords = useMemo(() => {
    return trainingRecords.filter((r) => {
      if (mineFilter && r.mineName !== mineFilter) return false;
      const d = r.nameOfDepartment || r.department || '';
      if (deptFilter && d !== deptFilter) return false;
      if (execFilter && classifyWorkforceCategory(r) !== execFilter) return false;
      if (!matchesGender(r.gender)) return false;
      if (gradeFilter && r.grade !== gradeFilter) return false;
      if (batchFilter && r.batch !== batchFilter) return false;
      if (trainingTypeFilter) {
        const isOut = /out/i.test(r.outsideInside || '');
        if (trainingTypeFilter === 'Outside' && !isOut) return false;
        if (trainingTypeFilter === 'Inside' && isOut) return false;
      }
      if (statusFilter) {
        const retired = isRetiredEmployee(r.employmentStatus, r.dateOfRetirement);
        if (statusFilter === 'Retired' && !retired) return false;
        if (statusFilter === 'Active' && retired) return false;
      }
      if (!inDateRange(r.trainingDateFrom)) return false;
      return true;
    });
  }, [
    trainingRecords,
    mineFilter,
    deptFilter,
    execFilter,
    genderFilter,
    gradeFilter,
    batchFilter,
    trainingTypeFilter,
    statusFilter,
    dateFrom,
    dateTo,
  ]);

  const trainingEmpNoSet = useMemo(
    () => new Set(filteredRecords.map((r) => r.empNo)),
    [filteredRecords],
  );

  const hasTrainingScopeFilter = Boolean(trainingTypeFilter || dateFrom || dateTo);

  const filteredEmps = useMemo(() => {
    return activeEmpsAll.filter((e) => {
      if (mineFilter && e.mineName !== mineFilter) return false;
      const d = e.nameOfDepartment || e.department || '';
      if (deptFilter && d !== deptFilter) return false;
      if (execFilter && classifyWorkforceCategory(e) !== execFilter) return false;
      if (!matchesGender(e.gender)) return false;
      if (gradeFilter && e.grade !== gradeFilter) return false;
      if (batchFilter && e.batch !== batchFilter) return false;
      if (statusFilter) {
        const retired = isRetiredEmployee(e.employmentStatus, e.dateOfRetirement);
        if (statusFilter === 'Retired' && !retired) return false;
        if (statusFilter === 'Active' && retired) return false;
      }
      if (hasTrainingScopeFilter && !trainingEmpNoSet.has(e.empNo)) return false;
      return true;
    });
  }, [
    activeEmpsAll,
    mineFilter,
    deptFilter,
    execFilter,
    genderFilter,
    gradeFilter,
    batchFilter,
    statusFilter,
    hasTrainingScopeFilter,
    trainingEmpNoSet,
  ]);

  const filteredEmpNoSet = useMemo(() => new Set(filteredEmps.map((e) => e.empNo)), [filteredEmps]);
  const empLookup = useMemo(() => {
    const m = new Map<string, (typeof activeEmpsAll)[number]>();
    activeEmpsAll.forEach((e) => m.set(e.empNo, e));
    return m;
  }, [activeEmpsAll]);

  const filteredFbReqs = useMemo(() => {
    return feedbackRequests.filter((r) => {
      if (mineFilter && r.mineName !== mineFilter) return false;
      const emp = empLookup.get(r.empNo);
      const dept = r.department || emp?.nameOfDepartment || emp?.department || '';
      if (deptFilter && dept !== deptFilter) return false;
      if (execFilter && classifyWorkforceCategory(emp || { executiveCategory: r.executiveCategory }) !== execFilter) {
        return false;
      }
      if ((genderFilter || gradeFilter || batchFilter || statusFilter || hasTrainingScopeFilter) && !filteredEmpNoSet.has(r.empNo)) {
        return false;
      }
      if (!inDateRange(r.createdAt)) return false;
      return true;
    });
  }, [
    feedbackRequests,
    mineFilter,
    deptFilter,
    execFilter,
    genderFilter,
    gradeFilter,
    batchFilter,
    statusFilter,
    hasTrainingScopeFilter,
    filteredEmpNoSet,
    empLookup,
    dateFrom,
    dateTo,
  ]);

  const filteredFbReqIds = useMemo(() => new Set(filteredFbReqs.map((r) => r.id)), [filteredFbReqs]);

  const filteredFbResps = useMemo(() => {
    return feedbackResponses.filter((r) => {
      if (filteredFbReqIds.size > 0 && !filteredFbReqIds.has(r.feedbackRequestId)) return false;
      if (mineFilter && r.mineName !== mineFilter) return false;
      const emp = empLookup.get(r.empNo);
      if (deptFilter && (r.department || emp?.nameOfDepartment || emp?.department || '') !== deptFilter) return false;
      if (execFilter && classifyWorkforceCategory(emp) !== execFilter) return false;
      if ((genderFilter || gradeFilter || batchFilter || statusFilter || hasTrainingScopeFilter) && !filteredEmpNoSet.has(r.empNo)) {
        return false;
      }
      if (!inDateRange(r.submittedAt)) return false;
      return true;
    });
  }, [
    feedbackResponses,
    filteredFbReqIds,
    mineFilter,
    deptFilter,
    execFilter,
    genderFilter,
    gradeFilter,
    batchFilter,
    statusFilter,
    hasTrainingScopeFilter,
    filteredEmpNoSet,
    empLookup,
    dateFrom,
    dateTo,
  ]);

  const activeFilterCount = [
    mineFilter,
    deptFilter,
    execFilter,
    genderFilter,
    gradeFilter,
    batchFilter,
    trainingTypeFilter,
    statusFilter,
    dateFrom,
    dateTo,
  ].filter(Boolean).length;

  const hasActiveFilters = activeFilterCount > 0;

  const filteredSms = useMemo(
    () =>
      smsNotifications.filter(
        (n) =>
          (!mineFilter || n.mineName === mineFilter) &&
          (!hasActiveFilters || filteredEmpNoSet.has(n.empNo)),
      ),
    [smsNotifications, mineFilter, hasActiveFilters, filteredEmpNoSet],
  );

  const clearAllFilters = () => {
    setMineFilter('');
    setDeptFilter('');
    setExecFilter('');
    setGenderFilter('');
    setGradeFilter('');
    setBatchFilter('');
    setTrainingTypeFilter('');
    setStatusFilter('');
    setDateFrom('');
    setDateTo('');
  };

  // KPI calculations strictly from filtered Firestore/Excel data
  const kpis = useMemo(() => {
    let execCount = 0;
    let nonExecCount = 0;
    let prCount = 0;
    filteredEmps.forEach((e) => {
      const cat = classifyWorkforceCategory(e);
      if (cat === 'Executive') execCount++;
      else if (cat === 'PR Worker') prCount++;
      else nonExecCount++;
    });

    let execTrainingCount = 0;
    let nonExecTrainingCount = 0;
    let prTrainingCount = 0;
    filteredRecords.forEach((r) => {
      const cat = classifyWorkforceCategory(r);
      if (cat === 'Executive') execTrainingCount++;
      else if (cat === 'PR Worker') prTrainingCount++;
      else nonExecTrainingCount++;
    });

    const retiredCount = filteredEmps.filter((e) =>
      isRetiredEmployee(e.employmentStatus, e.dateOfRetirement),
    ).length;
    const activeCount = filteredEmps.length - retiredCount;

    const uniqueParticipants = new Set(filteredRecords.map((r) => r.empNo)).size;
    const progIds = new Set(filteredRecords.map((r) => r.trainingProgrammeId || r.trainingName));
    const fbTotal = filteredFbReqs.length;
    const fbSubmitted = filteredFbReqs.filter((r) => r.status === 'Submitted').length;
    const fbPending = fbTotal - fbSubmitted;
    const fbOverdue = filteredFbReqs.filter(
      (r) => getFeedbackDeadlineState(r).status === 'Overdue',
    ).length;
    const fbPct = fbTotal > 0 ? (fbSubmitted / fbTotal) * 100 : 0;
    const avgRating =
      filteredFbResps.length > 0
        ? filteredFbResps.reduce((s, r) => s + r.averageRating, 0) / filteredFbResps.length
        : 0;

    return {
      totalEmployees: filteredEmps.length,
      execCount,
      nonExecCount,
      prCount,
      execTrainingCount,
      nonExecTrainingCount,
      prTrainingCount,
      totalProgrammes: hasActiveFilters ? progIds.size : programmes.length,
      totalRecords: filteredRecords.length,
      uniqueParticipants,
      fbTotal,
      fbSubmitted,
      fbPending,
      fbOverdue,
      fbPct,
      avgRating,
      activeCount,
      retiredCount,
    };
  }, [filteredEmps, filteredRecords, programmes, filteredFbReqs, filteredFbResps, hasActiveFilters]);

  // Mine-wise Executive vs Non-Executive vs PR Workers table (reacts to filters!)
  const mineSummaryRows = useMemo(() => {
    const map = new Map<
      string,
      { mine: string; total: number; exec: number; nonExec: number; pr: number; trainings: number; overdue: number }
    >();
    filteredEmps.forEach((e) => {
      const m = e.mineName || 'Unspecified';
      const cur = map.get(m) || { mine: m, total: 0, exec: 0, nonExec: 0, pr: 0, trainings: 0, overdue: 0 };
      cur.total += 1;
      const cat = classifyWorkforceCategory(e);
      if (cat === 'Executive') cur.exec += 1;
      else if (cat === 'PR Worker') cur.pr += 1;
      else cur.nonExec += 1;
      map.set(m, cur);
    });
    filteredRecords.forEach((r) => {
      const m = r.mineName || 'Unspecified';
      const cur = map.get(m) || { mine: m, total: 0, exec: 0, nonExec: 0, pr: 0, trainings: 0, overdue: 0 };
      cur.trainings += 1;
      map.set(m, cur);
    });
    filteredFbReqs.forEach((r) => {
      if (getFeedbackDeadlineState(r).status !== 'Overdue') return;
      const m = r.mineName || 'Unspecified';
      const cur = map.get(m) || { mine: m, total: 0, exec: 0, nonExec: 0, pr: 0, trainings: 0, overdue: 0 };
      cur.overdue += 1;
      map.set(m, cur);
    });
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filteredEmps, filteredRecords, filteredFbReqs]);

  // Aggregations for Charts — ALL derived from filtered datasets
  const countBy = (items: string[]) => {
    const m = new Map<string, number>();
    items.forEach((v) => {
      const key = (v || 'Unspecified').trim() || 'Unspecified';
      m.set(key, (m.get(key) || 0) + 1);
    });
    return Array.from(m.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  };

  const empByMine = useMemo(
    () => countBy(filteredEmps.map((e) => e.mineName)).slice(0, 12),
    [filteredEmps],
  );
  const empByDept = useMemo(
    () => countBy(filteredEmps.map((e) => e.nameOfDepartment || e.department || 'Unspecified')).slice(0, 10),
    [filteredEmps],
  );
  const empByGrade = useMemo(
    () => countBy(filteredEmps.map((e) => e.grade || 'Unspecified')).slice(0, 12),
    [filteredEmps],
  );
  const execPie = useMemo(
    () =>
      [
        { name: 'Executive', value: kpis.execCount, color: '#0F2744' },
        { name: 'Non-Executive', value: kpis.nonExecCount, color: '#B91C1C' },
        { name: 'PR Workers', value: kpis.prCount, color: '#B45309' },
      ].filter((x) => x.value > 0),
    [kpis],
  );
  const genderPie = useMemo(
    () => countBy(filteredEmps.map((e) => normalizeGenderCategory(e.gender))),
    [filteredEmps],
  );
  const trainingByMine = useMemo(
    () => countBy(filteredRecords.map((r) => r.mineName || 'Unspecified')).slice(0, 12),
    [filteredRecords],
  );
  const insideOutsidePie = useMemo(
    () =>
      countBy(
        filteredRecords.map((r) => {
          const t = r.outsideInside || '';
          if (/out/i.test(t)) return 'Outside';
          if (/in/i.test(t)) return 'Inside';
          return 'Unspecified';
        }),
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
      .slice(-12)
      .map(([month, count]) => ({ month, count }));
  }, [filteredRecords]);

  const smsStatusChart = useMemo(
    () => countBy(filteredSms.map((n) => n.status)),
    [filteredSms],
  );

  // Verified MOIL Mine Map data — REACTS to all filters!
  const mineMapData = useMemo<MineMapDatum[]>(() => {
    const buckets = new Map<
      string,
      {
        coord: (typeof VERIFIED_MOIL_MINES)[number];
        emps: number;
        trgs: number;
        fbTotal: number;
        fbSub: number;
        ratingSum: number;
        ratingCount: number;
      }
    >();

    VERIFIED_MOIL_MINES.forEach((coord) => {
      buckets.set(coord.key, {
        coord,
        emps: 0,
        trgs: 0,
        fbTotal: 0,
        fbSub: 0,
        ratingSum: 0,
        ratingCount: 0,
      });
    });

    filteredEmps.forEach((e) => {
      const coord = matchMineCoordinate(e.mineName);
      if (coord && buckets.has(coord.key)) buckets.get(coord.key)!.emps += 1;
    });
    filteredRecords.forEach((r) => {
      const coord = matchMineCoordinate(r.mineName);
      if (coord && buckets.has(coord.key)) buckets.get(coord.key)!.trgs += 1;
    });
    filteredFbReqs.forEach((r) => {
      const coord = matchMineCoordinate(r.mineName);
      if (coord && buckets.has(coord.key)) {
        buckets.get(coord.key)!.fbTotal += 1;
        if (r.status === 'Submitted') buckets.get(coord.key)!.fbSub += 1;
      }
    });
    filteredFbResps.forEach((r) => {
      const coord = matchMineCoordinate(r.mineName);
      if (coord && buckets.has(coord.key)) {
        buckets.get(coord.key)!.ratingSum += r.averageRating;
        buckets.get(coord.key)!.ratingCount += 1;
      }
    });

    return Array.from(buckets.values()).map((b) => ({
      coord: b.coord,
      mineLabel: b.coord.name,
      employeeCount: b.emps,
      trainingCount: b.trgs,
      feedbackPct: b.fbTotal > 0 ? (b.fbSub / b.fbTotal) * 100 : 0,
      avgRating: b.ratingCount > 0 ? b.ratingSum / b.ratingCount : 0,
    }));
  }, [filteredEmps, filteredRecords, filteredFbReqs, filteredFbResps]);

  // Matrix Heatmap builder — REACTS to all filters!
  const matrixData = useMemo(() => {
    const buildMatrix = (
      rowKeys: string[],
      colKeys: string[],
      getter: (r: string, c: string) => number,
    ) => {
      let max = 0;
      rowKeys.forEach((r) =>
        colKeys.forEach((c) => {
          max = Math.max(max, getter(r, c));
        }),
      );
      return { rowKeys, colKeys, max, getter };
    };

    const topMines = Array.from(new Set(filteredEmps.map((e) => e.mineName))).slice(0, 10);
    const topDepts = countBy(
      filteredEmps.map((e) => e.nameOfDepartment || e.department || 'Unspecified'),
    )
      .slice(0, 6)
      .map((x) => x.name);
    const topGrades = countBy(filteredEmps.map((e) => e.grade || 'Unspecified'))
      .slice(0, 6)
      .map((x) => x.name);

    if (heatmapTab === 'mine-dept') {
      const map = new Map<string, number>();
      filteredEmps.forEach((e) => {
        const key = `${e.mineName}||${e.nameOfDepartment || e.department || 'Unspecified'}`;
        map.set(key, (map.get(key) || 0) + 1);
      });
      return buildMatrix(topMines, topDepts, (r, c) => map.get(`${r}||${c}`) || 0);
    }

    if (heatmapTab === 'mine-grade') {
      const map = new Map<string, number>();
      filteredEmps.forEach((e) => {
        const key = `${e.mineName}||${e.grade || 'Unspecified'}`;
        map.set(key, (map.get(key) || 0) + 1);
      });
      return buildMatrix(topMines, topGrades, (r, c) => map.get(`${r}||${c}`) || 0);
    }

    if (heatmapTab === 'mine-training') {
      const map = new Map<string, number>();
      filteredRecords.forEach((rec) => {
        const type = /out/i.test(rec.outsideInside || '') ? 'Outside' : 'Inside';
        const key = `${rec.mineName || 'Unspecified'}||${type}`;
        map.set(key, (map.get(key) || 0) + 1);
      });
      return buildMatrix(topMines, ['Inside', 'Outside'], (r, c) => map.get(`${r}||${c}`) || 0);
    }

    if (heatmapTab === 'monthly') {
      const months = Array.from(new Set(monthlyTrend.map((m) => m.month))).slice(-6);
      const map = new Map<string, number>();
      filteredRecords.forEach((rec) => {
        const d = parseFlexibleDate(rec.trainingDateFrom);
        if (!d) return;
        const mo = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const key = `${rec.mineName || 'Unspecified'}||${mo}`;
        map.set(key, (map.get(key) || 0) + 1);
      });
      return buildMatrix(topMines, months, (r, c) => map.get(`${r}||${c}`) || 0);
    }

    if (heatmapTab === 'grade') {
      const map = new Map<string, number>();
      filteredEmps.forEach((e) => {
        const cat = classifyWorkforceCategory(e);
        const key = `${e.grade || 'Unspecified'}||${cat}`;
        map.set(key, (map.get(key) || 0) + 1);
      });
      return buildMatrix(topGrades, ['Executive', 'Non-Executive', 'PR Worker'], (r, c) => map.get(`${r}||${c}`) || 0);
    }

    const metrics = [
      ['Overall', 'overallSatisfaction'],
      ['Trainer', 'trainerKnowledge'],
      ['Content', 'contentQuality'],
      ['Usefulness', 'usefulness'],
      ['Facilities', 'facilities'],
      ['Outcomes', 'learningOutcomes'],
    ] as const;
    const sumMap = new Map<string, { sum: number; cnt: number }>();
    filteredFbResps.forEach((resp) => {
      const mine = resp.mineName || 'Unspecified';
      metrics.forEach(([label, key]) => {
        const k = `${mine}||${label}`;
        const cur = sumMap.get(k) || { sum: 0, cnt: 0 };
        cur.sum += resp[key];
        cur.cnt += 1;
        sumMap.set(k, cur);
      });
    });
    return buildMatrix(
      topMines,
      metrics.map((m) => m[0]),
      (r, c) => {
        const item = sumMap.get(`${r}||${c}`);
        return item && item.cnt > 0 ? Number((item.sum / item.cnt).toFixed(1)) : 0;
      },
    );
  }, [heatmapTab, filteredEmps, filteredRecords, monthlyTrend, filteredFbResps]);

  const execPct =
    kpis.totalEmployees > 0 ? ((kpis.execCount / kpis.totalEmployees) * 100).toFixed(1) : '0.0';
  const nonExecPct =
    kpis.totalEmployees > 0 ? ((kpis.nonExecCount / kpis.totalEmployees) * 100).toFixed(1) : '0.0';
  const prPct =
    kpis.totalEmployees > 0 ? ((kpis.prCount / kpis.totalEmployees) * 100).toFixed(1) : '0.0';

  const kpiCards = [
    ['Total Employees', kpis.totalEmployees.toLocaleString()],
    ['Executive', kpis.execCount.toLocaleString()],
    ['Non-Executive', kpis.nonExecCount.toLocaleString()],
    ['PR Workers', kpis.prCount.toLocaleString()],
    ['Active Employees', kpis.activeCount.toLocaleString()],
    ['Retired Employees', kpis.retiredCount.toLocaleString()],
    ['Training Programmes', kpis.totalProgrammes.toLocaleString()],
    ['Training Records', kpis.totalRecords.toLocaleString()],
    ['Unique Participants', kpis.uniqueParticipants.toLocaleString()],
    ['Feedback Invitations', kpis.fbTotal.toLocaleString()],
    ['Feedback Submitted', kpis.fbSubmitted.toLocaleString()],
    ['Feedback Pending', kpis.fbPending.toLocaleString()],
    ['Overdue Alerts', kpis.fbOverdue.toLocaleString()],
    ['Submission Rate', `${kpis.fbPct.toFixed(1)}%`],
    ['Avg Rating', kpis.avgRating > 0 ? `${kpis.avgRating.toFixed(2)} / 5` : '—'],
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={MOIL_LOGO_URL}
            alt="MOIL Limited official logo"
            className="w-10 h-10 rounded-full bg-white ring-1 ring-slate-200 p-0.5 object-contain shrink-0"
          />
          <div className="min-w-0">
            <h2 className="font-display text-xl font-semibold text-slate-900 truncate">
              MOIL Management Dashboard
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Miniratna Government Enterprise · HQ Nagpur · 11 Mines · All visuals update live with filters
            </p>
          </div>
        </div>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearAllFilters}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#B91C1C] bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer self-start sm:self-auto"
          >
            <X className="w-3.5 h-3.5" />
            Clear All Filters
          </button>
        )}
      </div>

      {/* Global Interactive Filter Bar — Updates EVERY Visual */}
      <div className="surface-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-semibold text-slate-700">
            <Filter className="w-3.5 h-3.5 text-[#0F2744]" />
            <span>Interactive Analytics Filters (click any mine below to view all its reports)</span>
          </div>
          {activeFilterCount > 0 && (
            <span className="text-[11px] font-medium text-[#0F2744] tabular-nums">
              {activeFilterCount} active {activeFilterCount === 1 ? 'filter' : 'filters'}
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          <select
            value={mineFilter}
            onChange={(e) => setMineFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
          >
            <option value="">All Mines &amp; Units</option>
            {filterOptions.mines.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
          >
            <option value="">All Departments</option>
            {filterOptions.depts.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={execFilter}
            onChange={(e) => setExecFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
          >
            <option value="">All Categories (Exec / Non-Exec / PR)</option>
            <option value="Executive">Executive Only</option>
            <option value="Non-Executive">Non-Executive Only</option>
            <option value="PR Worker">PR Workers Only</option>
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
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
          >
            <option value="">All Grades</option>
            {filterOptions.grades.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>

          <select
            value={trainingTypeFilter}
            onChange={(e) => setTrainingTypeFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
          >
            <option value="">Inside &amp; Outside</option>
            <option value="Inside">Inside Training</option>
            <option value="Outside">Outside Training</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
          >
            <option value="">All Status</option>
            <option value="Active">Active Only</option>
            <option value="Retired">Retired Only</option>
          </select>

          <select
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
          >
            <option value="">All Batches</option>
            {filterOptions.batches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Training date from"
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
          />

          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Training date to"
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
          />
        </div>
      </div>

      {/* Empty Database Onboarding Banner */}
      {activeEmpsAll.length === 0 && (
        <div className="surface-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Ready for your MOIL workbook
            </h3>
            <p className="text-sm text-slate-600 mt-1 max-w-2xl">
              No synthetic employee data is preloaded. Import your official Excel workbook
              (&ldquo;Completed Training Details&rdquo; sheet) to populate exact Executive vs
              Non-Executive figures, charts, maps, heat maps, QR directories, and mine reports.
            </p>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={onOpenExcelImport}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#B91C1C] hover:bg-[#991B1B] text-white text-sm font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              Import Excel Workbook
            </button>
          )}
        </div>
      )}

      {/* Prominent Executive, Non-Executive & PR Workers Figures Panel (from Excel) */}
      <div className="surface-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Exact Workforce Figures: Executives, Non-Executives &amp; PR Workers
            </h3>
            <p className="text-xs text-slate-500">
              Calculated from your Excel data · Click any card to filter every chart, map, and table live
            </p>
          </div>
          <span className="text-xs tabular-nums text-slate-500">
            Total matched: <strong className="text-slate-800">{kpis.totalEmployees.toLocaleString()}</strong> employees ·{' '}
            <strong className="text-slate-800">{kpis.totalRecords.toLocaleString()}</strong> training records
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() => setExecFilter(execFilter === 'Executive' ? '' : 'Executive')}
            className={`surface-interactive text-left p-4 rounded-lg border cursor-pointer hover:-translate-y-0.5 hover:shadow-sm ${
              execFilter === 'Executive'
                ? 'border-[#0F2744] bg-[#0F2744]/5 ring-1 ring-[#0F2744]'
                : 'border-slate-200 bg-white hover:border-[#0F2744]'
            }`}
          >
            <div className="flex items-baseline justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[#0F2744]">
                Executives
              </span>
              <span className="text-xs font-medium text-slate-500 tabular-nums">{execPct}%</span>
            </div>
            <p className="text-3xl font-semibold text-slate-900 tabular-nums mt-1.5 tracking-tight">
              {kpis.execCount.toLocaleString()}
            </p>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              {kpis.execTrainingCount.toLocaleString()} training record(s)
            </p>
          </button>

          <button
            type="button"
            onClick={() => setExecFilter(execFilter === 'Non-Executive' ? '' : 'Non-Executive')}
            className={`surface-interactive text-left p-4 rounded-lg border cursor-pointer hover:-translate-y-0.5 hover:shadow-sm ${
              execFilter === 'Non-Executive'
                ? 'border-[#B91C1C] bg-red-50/60 ring-1 ring-[#B91C1C]'
                : 'border-slate-200 bg-white hover:border-[#B91C1C]'
            }`}
          >
            <div className="flex items-baseline justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[#B91C1C]">
                Non-Executives
              </span>
              <span className="text-xs font-medium text-slate-500 tabular-nums">{nonExecPct}%</span>
            </div>
            <p className="text-3xl font-semibold text-slate-900 tabular-nums mt-1.5 tracking-tight">
              {kpis.nonExecCount.toLocaleString()}
            </p>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              {kpis.nonExecTrainingCount.toLocaleString()} training record(s)
            </p>
          </button>

          <button
            type="button"
            onClick={() => setExecFilter(execFilter === 'PR Worker' ? '' : 'PR Worker')}
            className={`surface-interactive text-left p-4 rounded-lg border cursor-pointer hover:-translate-y-0.5 hover:shadow-sm ${
              execFilter === 'PR Worker'
                ? 'border-amber-700 bg-amber-50/70 ring-1 ring-amber-700'
                : 'border-slate-200 bg-white hover:border-amber-700'
            }`}
          >
            <div className="flex items-baseline justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">
                PR Workers (Piece-Rated)
              </span>
              <span className="text-xs font-medium text-slate-500 tabular-nums">{prPct}%</span>
            </div>
            <p className="text-3xl font-semibold text-slate-900 tabular-nums mt-1.5 tracking-tight">
              {kpis.prCount.toLocaleString()}
            </p>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              {kpis.prTrainingCount.toLocaleString()} training record(s)
            </p>
          </button>
        </div>

        {/* 3-segment Share Bar + Inline Legend */}
        <div className="space-y-2">
          <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden flex">
            <div className="h-full bg-[#0F2744] transition-all duration-300" style={{ width: `${execPct}%` }} />
            <div className="h-full bg-[#B91C1C] transition-all duration-300" style={{ width: `${nonExecPct}%` }} />
            <div className="h-full bg-amber-600 transition-all duration-300" style={{ width: `${prPct}%` }} />
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-slate-600 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-xs bg-[#0F2744]" />
              Executives: <strong className="text-slate-900">{execPct}%</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-xs bg-[#B91C1C]" />
              Non-Executives: <strong className="text-slate-900">{nonExecPct}%</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-xs bg-amber-600" />
              PR Workers: <strong className="text-slate-900">{prPct}%</strong>
            </span>
          </div>
        </div>
      </div>

      {/* 15 KPI Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-5 gap-3">
        {kpiCards.map(([label, value]) => (
          <div
            key={label}
            className="surface-card surface-interactive p-4 flex flex-col justify-between hover:border-slate-300"
          >
            <p className="text-[11px] font-medium text-slate-500 leading-tight">{label}</p>
            <p
              className={`text-xl font-semibold tabular-nums mt-2 tracking-tight ${
                label === 'Overdue Alerts' && kpis.fbOverdue > 0
                  ? 'text-[#B91C1C]'
                  : label === 'PR Workers'
                    ? 'text-amber-700'
                    : 'text-slate-900'
              }`}
            >
              {value}
            </p>
          </div>
        ))}
      </div>

      {/* Clickable Mine-wise Executive / Non-Executive / PR Breakdown */}
      {mineSummaryRows.length > 0 && (
        <div className="surface-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Mine-wise Executives, Non-Executives &amp; PR Workers
              </h3>
              <p className="text-xs text-slate-500">
                Click any mine row to open all reports for that mine
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Mine / Unit</th>
                  <th className="py-2.5 px-4 font-medium text-right">Total</th>
                  <th className="py-2.5 px-4 font-medium text-right">Executive</th>
                  <th className="py-2.5 px-4 font-medium text-right">Non-Executive</th>
                  <th className="py-2.5 px-4 font-medium text-right">PR Workers</th>
                  <th className="py-2.5 px-4 font-medium text-right">Trainings</th>
                  <th className="py-2.5 px-4 font-medium text-right">Overdue Alerts</th>
                  <th className="py-2.5 px-4 font-medium text-right">Report</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {mineSummaryRows.map((row) => (
                  <tr
                    key={row.mine}
                    onClick={() => setReportMineName(row.mine)}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4 font-semibold text-[#0F2744]">{row.mine}</td>
                    <td className="py-2.5 px-4 text-right tabular-nums font-medium">{row.total}</td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-[#0F2744] font-medium">
                      {row.exec}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-[#B91C1C] font-medium">
                      {row.nonExec}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-amber-700 font-medium">
                      {row.pr}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums">{row.trainings}</td>
                    <td
                      className={`py-2.5 px-4 text-right tabular-nums font-medium ${
                        row.overdue > 0 ? 'text-[#B91C1C]' : 'text-slate-400'
                      }`}
                    >
                      {row.overdue}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <span className="inline-flex items-center gap-1 text-[#0F2744] font-medium">
                        <FileBarChart2 className="w-3.5 h-3.5" />
                        View Reports
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 11-Mine Safety Compliance & Workshop Completion Analytics (Recharts) */}
      <MineComplianceAnalytics
        employees={filteredEmps}
        trainingRecords={filteredRecords}
        programmes={programmes}
        onSelectMine={(mineName) => setReportMineName(mineName)}
      />

      {/* Primary Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="surface-card p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-1">
            Employees by Mine
          </h3>
          <p className="text-xs text-slate-500 mb-4">Click any bar to open all reports for that mine</p>
          {empByMine.length === 0 ? (
            <EmptyChart />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={empByMine}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-20} textAnchor="end" height={52} />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                  <Tooltip />
                  <Bar
                    dataKey="value"
                    fill="#0F2744"
                    radius={[3, 3, 0, 0]}
                    onClick={(d) => {
                      if (d?.name) setReportMineName(String(d.name));
                    }}
                    className="cursor-pointer"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="surface-card p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-1">
            Training Participation by Mine
          </h3>
          <p className="text-xs text-slate-500 mb-4">Click any bar to open all reports for that mine</p>
          {trainingByMine.length === 0 ? (
            <EmptyChart />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trainingByMine}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-20} textAnchor="end" height={52} />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                  <Tooltip />
                  <Bar
                    dataKey="value"
                    fill="#B91C1C"
                    radius={[3, 3, 0, 0]}
                    onClick={(d) => {
                      if (d?.name) setReportMineName(String(d.name));
                    }}
                    className="cursor-pointer"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Secondary Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="surface-card p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-3">
            Exec / Non-Exec / PR Workers
          </h3>
          {execPie.length === 0 ? (
            <EmptyChart height="h-52" />
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={execPie} dataKey="value" nameKey="name" outerRadius={72} label>
                    {execPie.map((slice) => (
                      <Cell key={slice.name} fill={slice.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="surface-card p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-3">
            Gender Distribution
          </h3>
          {genderPie.length === 0 ? (
            <EmptyChart height="h-52" />
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={genderPie} dataKey="value" nameKey="name" outerRadius={72} label>
                    {genderPie.map((_, idx) => (
                      <Cell key={idx} fill={MOIL_CHART_COLORS[(idx + 2) % MOIL_CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="surface-card p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-3">
            Inside vs Outside Training
          </h3>
          {insideOutsidePie.length === 0 ? (
            <EmptyChart height="h-52" />
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={insideOutsidePie} dataKey="value" nameKey="name" outerRadius={72} label>
                    {insideOutsidePie.map((_, idx) => (
                      <Cell key={idx} fill={MOIL_CHART_COLORS[(idx + 4) % MOIL_CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Department, Grade & Monthly Trend */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="surface-card p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-3">
            Employees by Department
          </h3>
          {empByDept.length === 0 ? (
            <EmptyChart height="h-56" />
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={empByDept} layout="vertical" margin={{ left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis type="number" tick={{ fontSize: 11 }} allowDecimals={false} />
                  <YAxis dataKey="name" type="category" width={95} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar
                    dataKey="value"
                    fill="#1D4ED8"
                    radius={[0, 3, 3, 0]}
                    onClick={(d) => {
                      if (d?.name) setDeptFilter(String(d.name));
                    }}
                    className="cursor-pointer"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="surface-card p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-3">
            Employees by Grade
          </h3>
          {empByGrade.length === 0 ? (
            <EmptyChart height="h-56" />
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={empByGrade}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                  <Tooltip />
                  <Bar
                    dataKey="value"
                    fill="#0D9488"
                    radius={[3, 3, 0, 0]}
                    onClick={(d) => {
                      if (d?.name) setGradeFilter(String(d.name));
                    }}
                    className="cursor-pointer"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="surface-card p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-3">
            Monthly Training Trends
          </h3>
          {monthlyTrend.length === 0 ? (
            <EmptyChart height="h-56" />
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={monthlyTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                  <Tooltip />
                  <Line type="monotone" dataKey="count" stroke="#0F2744" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Geographical Map (Verified MOIL Coordinates) */}
      <div className="surface-card p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              MOIL Operational Mines Map
            </h3>
            <p className="text-xs text-slate-500">
              Markers reflect current filters · Click a mine marker to inspect and open all its reports
            </p>
          </div>
          {isAdmin && smsStatusChart.length > 0 && (
            <span className="text-xs text-slate-500 tabular-nums">
              Alerts Queue: {smsStatusChart.map((s) => `${s.name} ${s.value}`).join(' · ')}
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-8">
            <MinesMap
              mines={mineMapData}
              selectedMineKey={selectedMineDetail?.coord.key || null}
              onSelectMine={(m) => setSelectedMineDetail(m)}
            />
          </div>
          <div className="lg:col-span-4 border border-slate-200 rounded-md p-4 bg-slate-50/70 space-y-3">
            {selectedMineDetail ? (
              <>
                <div>
                  <p className="text-xs text-slate-500">{selectedMineDetail.coord.type}</p>
                  <h4 className="font-display text-lg font-semibold text-slate-900">
                    {selectedMineDetail.coord.name}
                  </h4>
                  <p className="text-xs text-slate-600">
                    {selectedMineDetail.coord.district}, {selectedMineDetail.coord.state}
                  </p>
                </div>
                <dl className="flex flex-col divide-y divide-slate-200 pt-2 border-t border-slate-200 text-xs">
                  <div className="py-1.5 flex justify-between">
                    <dt className="text-slate-500">Employees</dt>
                    <dd className="font-semibold text-slate-900 tabular-nums">
                      {selectedMineDetail.employeeCount}
                    </dd>
                  </div>
                  <div className="py-1.5 flex justify-between">
                    <dt className="text-slate-500">Trainings</dt>
                    <dd className="font-semibold text-slate-900 tabular-nums">
                      {selectedMineDetail.trainingCount}
                    </dd>
                  </div>
                  <div className="py-1.5 flex justify-between">
                    <dt className="text-slate-500">Feedback Rate</dt>
                    <dd className="font-semibold text-slate-900 tabular-nums">
                      {selectedMineDetail.feedbackPct.toFixed(0)}%
                    </dd>
                  </div>
                  <div className="py-1.5 flex justify-between">
                    <dt className="text-slate-500">Avg Rating</dt>
                    <dd className="font-semibold text-slate-900 tabular-nums">
                      {selectedMineDetail.avgRating > 0
                        ? `${selectedMineDetail.avgRating.toFixed(2)} / 5`
                        : '—'}
                    </dd>
                  </div>
                </dl>
                <div className="flex flex-col gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setReportMineName(selectedMineDetail.coord.name)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#0F2744] hover:bg-[#1A3A63] rounded-md cursor-pointer"
                  >
                    <FileBarChart2 className="w-3.5 h-3.5" />
                    Show All Reports for {selectedMineDetail.coord.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const match = filterOptions.mines.find((n) => {
                        const c = matchMineCoordinate(n);
                        return c?.key === selectedMineDetail.coord.key;
                      });
                      setMineFilter(match || selectedMineDetail.coord.name);
                    }}
                    className="w-full px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                  >
                    Filter Dashboard to This Mine
                  </button>
                </div>
                <p className="text-[11px] font-mono text-slate-500 pt-2 border-t border-slate-200">
                  {selectedMineDetail.coord.lat.toFixed(4)}° N,{' '}
                  {selectedMineDetail.coord.lng.toFixed(4)}° E
                </p>
              </>
            ) : (
              <div className="space-y-2">
                <h4 className="text-sm font-semibold text-slate-900">Select a mine marker</h4>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Click any mine below or on the map to inspect live filtered stats and open all
                  reports for that mine.
                </p>
                <div className="pt-2 border-t border-slate-200 space-y-1 max-h-56 overflow-y-auto">
                  {mineMapData.map((m) => (
                    <button
                      key={m.coord.key}
                      type="button"
                      onClick={() => {
                        setSelectedMineDetail(m);
                        setReportMineName(m.coord.name);
                      }}
                      className="w-full flex items-center justify-between text-xs px-2 py-1.5 rounded hover:bg-white cursor-pointer"
                    >
                      <span className="text-[#0F2744] font-medium">{m.coord.name}</span>
                      <span className="tabular-nums text-slate-500">{m.employeeCount} emp</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Interactive Heat Maps */}
      <div className="surface-card p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Distribution Heat Maps
            </h3>
            <p className="text-xs text-slate-500">
              Reacts live to all dashboard filters · Click any mine name to view all its reports
            </p>
          </div>
          <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ['mine-dept', 'Mine × Dept'],
                ['mine-grade', 'Mine × Grade'],
                ['mine-training', 'Training Type'],
                ['monthly', 'Monthly'],
                ['grade', 'Grade × Cat'],
                ['satisfaction', 'Satisfaction'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setHeatmapTab(id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  heatmapTab === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {matrixData.rowKeys.length === 0 || matrixData.colKeys.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            No matching data for the active filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th className="py-2 px-3 text-left font-medium text-slate-600 border-b border-slate-200">
                    Unit / Dimension
                  </th>
                  {matrixData.colKeys.map((c) => (
                    <th
                      key={c}
                      className="py-2 px-3 text-center font-medium text-slate-600 border-b border-slate-200 whitespace-nowrap"
                    >
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrixData.rowKeys.map((r) => (
                  <tr key={r} className="border-b border-slate-100">
                    <td className="py-2 px-3 font-medium whitespace-nowrap">
                      {heatmapTab === 'grade' ? (
                        <span className="text-slate-800">{r}</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setReportMineName(r)}
                          className="text-[#0F2744] hover:underline cursor-pointer"
                        >
                          {r}
                        </button>
                      )}
                    </td>
                    {matrixData.colKeys.map((c) => {
                      const val = matrixData.getter(r, c);
                      const intensity =
                        matrixData.max > 0 ? Math.min(1, val / matrixData.max) : 0;
                      const bg =
                        val === 0
                          ? '#F8FAFC'
                          : heatmapTab === 'satisfaction'
                            ? `rgba(21, 128, 61, ${0.15 + intensity * 0.7})`
                            : `rgba(15, 39, 68, ${0.12 + intensity * 0.78})`;
                      const textColor = intensity > 0.55 ? '#FFFFFF' : '#0F172A';
                      return (
                        <td
                          key={c}
                          className="py-2.5 px-3 text-center tabular-nums font-medium border border-white"
                          style={{ backgroundColor: bg, color: textColor }}
                        >
                          {val > 0 ? val : '—'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Complete Mine Report Drill-down Modal */}
      <MineReportModal
        mineName={reportMineName}
        onClose={() => setReportMineName(null)}
        onApplyAsFilter={(m) => {
          const exact = filterOptions.mines.find((opt) => {
            if (opt.toLowerCase() === m.toLowerCase()) return true;
            const c1 = matchMineCoordinate(opt);
            const c2 = matchMineCoordinate(m);
            return Boolean(c1 && c2 && c1.key === c2.key);
          });
          setMineFilter(exact || m);
        }}
      />
    </div>
  );
}

function EmptyChart({ height = 'h-64' }: { height?: string }) {
  return (
    <div
      className={`${height} flex items-center justify-center border border-dashed border-slate-200 rounded-md text-xs text-slate-400`}
    >
      No matching records for current filters
    </div>
  );
}
