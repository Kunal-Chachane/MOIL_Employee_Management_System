import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { X } from 'lucide-react';
import { useData } from '../context/DataContext';
import { classifyWorkforceCategory, formatTimestamp, getFeedbackDeadlineState } from '../lib/utils';

export function FeedbackAnalyticsModule() {
  const { employees, feedbackRequests, feedbackResponses } = useData();

  const [mineFilter, setMineFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [execFilter, setExecFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');

  const empMap = useMemo(() => {
    const m = new Map<string, (typeof employees)[number]>();
    employees.forEach((e) => m.set(e.empNo, e));
    return m;
  }, [employees]);

  const filterOpts = useMemo(() => {
    const mines = new Set<string>();
    const depts = new Set<string>();
    feedbackRequests.forEach((r) => {
      if (r.mineName) mines.add(r.mineName);
      if (r.department) depts.add(r.department);
    });
    feedbackResponses.forEach((r) => {
      if (r.mineName) mines.add(r.mineName);
      if (r.department) depts.add(r.department);
    });
    return {
      mines: Array.from(mines).sort(),
      depts: Array.from(depts).sort(),
    };
  }, [feedbackRequests, feedbackResponses]);

  const filteredRequests = useMemo(
    () =>
      feedbackRequests.filter((r) => {
        if (mineFilter && r.mineName !== mineFilter) return false;
        const emp = empMap.get(r.empNo);
        const d = r.department || emp?.nameOfDepartment || emp?.department || '';
        if (deptFilter && d !== deptFilter) return false;
        if (execFilter && classifyWorkforceCategory(emp || { executiveCategory: r.executiveCategory }) !== execFilter) {
          return false;
        }
        if (sourceFilter && r.source !== sourceFilter) return false;
        return true;
      }),
    [feedbackRequests, mineFilter, deptFilter, execFilter, sourceFilter, empMap],
  );

  const filteredResponses = useMemo(
    () =>
      feedbackResponses.filter((r) => {
        if (mineFilter && r.mineName !== mineFilter) return false;
        const emp = empMap.get(r.empNo);
        const d = r.department || emp?.nameOfDepartment || emp?.department || '';
        if (deptFilter && d !== deptFilter) return false;
        if (execFilter && classifyWorkforceCategory(emp) !== execFilter) return false;
        if (sourceFilter && r.source !== sourceFilter) return false;
        return true;
      }),
    [feedbackResponses, mineFilter, deptFilter, execFilter, sourceFilter, empMap],
  );

  const summary = useMemo(() => {
    const totalReq = filteredRequests.length;
    const submitted = filteredResponses.length;
    const overdue = filteredRequests.filter((r) => getFeedbackDeadlineState(r).status === 'Overdue').length;
    const rate = totalReq > 0 ? (submitted / totalReq) * 100 : 0;

    const avgOf = (fn: (r: (typeof filteredResponses)[number]) => number) =>
      submitted > 0
        ? Number((filteredResponses.reduce((s, r) => s + fn(r), 0) / submitted).toFixed(2))
        : 0;

    const metricAverages = [
      { metric: 'Overall', avg: avgOf((r) => r.overallSatisfaction) },
      { metric: 'Trainer', avg: avgOf((r) => r.trainerKnowledge) },
      { metric: 'Content', avg: avgOf((r) => r.contentQuality) },
      { metric: 'Usefulness', avg: avgOf((r) => r.usefulness) },
      { metric: 'Facilities', avg: avgOf((r) => r.facilities) },
      { metric: 'Outcomes', avg: avgOf((r) => r.learningOutcomes) },
    ];

    const byMineMap = new Map<string, { sum: number; count: number }>();
    filteredResponses.forEach((r) => {
      const m = r.mineName || 'Unspecified';
      byMineMap.set(m, {
        sum: (byMineMap.get(m)?.sum || 0) + r.averageRating,
        count: (byMineMap.get(m)?.count || 0) + 1,
      });
    });

    const toArr = (map: Map<string, { sum: number; count: number }>) =>
      Array.from(map.entries())
        .map(([name, v]) => ({
          name,
          avg: Number((v.sum / v.count).toFixed(2)),
          count: v.count,
        }))
        .sort((a, b) => b.avg - a.avg);

    return {
      totalReq,
      submitted,
      overdue,
      rate,
      overallAvg: avgOf((r) => r.averageRating),
      metricAverages,
      byMine: toArr(byMineMap),
    };
  }, [filteredRequests, filteredResponses]);

  const hasFilters = Boolean(mineFilter || deptFilter || execFilter || sourceFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">Feedback Analytics</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {summary.submitted} responses from {summary.totalReq} invitations ({summary.rate.toFixed(1)}%
            submission rate · {summary.overdue} overdue alerts)
          </p>
        </div>
        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setMineFilter('');
              setDeptFilter('');
              setExecFilter('');
              setSourceFilter('');
            }}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-md cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Clear Filters
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <select
          value={mineFilter}
          onChange={(e) => setMineFilter(e.target.value)}
          className="px-3 py-2 text-xs border border-slate-200 rounded-md bg-white"
        >
          <option value="">All Mines</option>
          {filterOpts.mines.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value)}
          className="px-3 py-2 text-xs border border-slate-200 rounded-md bg-white"
        >
          <option value="">All Departments</option>
          {filterOpts.depts.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <select
          value={execFilter}
          onChange={(e) => setExecFilter(e.target.value)}
          className="px-3 py-2 text-xs border border-slate-200 rounded-md bg-white"
        >
          <option value="">All Categories (Exec / Non-Exec / PR)</option>
          <option value="Executive">Executive</option>
          <option value="Non-Executive">Non-Executive</option>
          <option value="PR Worker">PR Workers</option>
        </select>
        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className="px-3 py-2 text-xs border border-slate-200 rounded-md bg-white"
        >
          <option value="">All Sources</option>
          <option value="Internal">Internal QR</option>
          <option value="SurveyMonkey">SurveyMonkey</option>
        </select>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Feedback Invitations</p>
          <p className="text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {summary.totalReq}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Submitted Responses</p>
          <p className="text-2xl font-semibold text-[#15803D] tabular-nums mt-1">
            {summary.submitted}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Overdue Unfilled</p>
          <p className="text-2xl font-semibold text-[#B91C1C] tabular-nums mt-1">
            {summary.overdue}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Completion Rate</p>
          <p className="text-2xl font-semibold text-[#0F2744] tabular-nums mt-1">
            {summary.rate.toFixed(1)}%
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Overall Average Rating</p>
          <p className="text-2xl font-semibold text-slate-900 tabular-nums mt-1">
            {summary.overallAvg > 0 ? `${summary.overallAvg.toFixed(2)} / 5` : '—'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-3">
            Average Ratings Across 6 Metrics
          </h3>
          {summary.submitted === 0 ? (
            <p className="py-16 text-center text-xs text-slate-400">No matching feedback submitted yet</p>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={summary.metricAverages}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="metric" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 5]} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="avg" fill="#0F2744" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-3">
            Mine-wise Average Rating
          </h3>
          {summary.byMine.length === 0 ? (
            <p className="py-16 text-center text-xs text-slate-400">No matching mine ratings yet</p>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={summary.byMine}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 5]} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="avg" fill="#B91C1C" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Responses Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="font-display text-sm font-semibold text-slate-900">
            Submitted Feedback Responses ({filteredResponses.length})
          </h3>
        </div>
        {filteredResponses.length === 0 ? (
          <p className="p-10 text-center text-xs text-slate-500">
            No matching responses found.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Employee</th>
                  <th className="py-2.5 px-3 font-medium">Mine</th>
                  <th className="py-2.5 px-3 font-medium">Training</th>
                  <th className="py-2.5 px-3 font-medium">Avg</th>
                  <th className="py-2.5 px-3 font-medium">Source</th>
                  <th className="py-2.5 px-3 font-medium">Suggestions</th>
                  <th className="py-2.5 px-3 font-medium">Submitted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredResponses.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="font-medium text-slate-900">{r.employeeName || r.empNo}</span>
                      <span className="text-slate-400 ml-1 font-mono">({r.empNo})</span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{r.mineName || '—'}</td>
                    <td className="py-2.5 px-3 text-slate-700 max-w-[220px] truncate">
                      {r.trainingName || r.trainingProgrammeId}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums font-semibold text-[#0F2744]">
                      {r.averageRating.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{r.source}</td>
                    <td className="py-2.5 px-3 text-slate-600 max-w-[260px] truncate">
                      {r.suggestions || '—'}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                      {formatTimestamp(r.submittedAt)}
                    </td>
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
