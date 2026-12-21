import React, { useEffect, useState } from 'react';
import { doc, getDoc, writeBatch } from 'firebase/firestore';
import { CheckCircle2, AlertCircle, Star, Loader2 } from 'lucide-react';
import { db } from '../lib/firebase';
import { FeedbackForm, FeedbackRequest } from '../types';
import { DEFAULT_FEEDBACK_QUESTIONS, MOIL_COMPANY_PROFILE, MOIL_LOGO_URL } from '../lib/constants';

const CORE_RATINGS = [
  ['overallSatisfaction', 'Overall Satisfaction'],
  ['trainerKnowledge', 'Trainer Knowledge'],
  ['contentQuality', 'Training Content Quality'],
  ['usefulness', 'Training Usefulness'],
  ['facilities', 'Training Facilities'],
  ['learningOutcomes', 'Learning Outcomes'],
] as const;

export function PublicFeedbackView({ requestId }: { requestId: string }) {
  const [loading, setLoading] = useState(true);
  const [request, setRequest] = useState<FeedbackRequest | null>(null);
  const [customForm, setCustomForm] = useState<FeedbackForm | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [ratings, setRatings] = useState<Record<string, number>>({
    overallSatisfaction: 5,
    trainerKnowledge: 5,
    contentQuality: 5,
    usefulness: 5,
    facilities: 5,
    learningOutcomes: 5,
  });
  const [suggestions, setSuggestions] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedDone, setSubmittedDone] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const snap = await getDoc(doc(db, 'feedback_requests', requestId));
        if (!snap.exists()) {
          if (active) setError('This feedback link is invalid or has expired.');
          return;
        }
        const data = { id: snap.id, ...(snap.data() as Omit<FeedbackRequest, 'id'>) };
        if (active) setRequest(data);

        if (data.feedbackFormId) {
          const formSnap = await getDoc(doc(db, 'feedback_forms', data.feedbackFormId));
          if (formSnap.exists() && active) {
            setCustomForm({ id: formSnap.id, ...(formSnap.data() as Omit<FeedbackForm, 'id'>) });
          }
        }
      } catch (err) {
        if (active) setError('Unable to load feedback form. Please verify the link.');
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [requestId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!request) return;
    setSubmitting(true);
    setError(null);

    try {
      const now = new Date().toISOString();
      const values = Object.values(ratings);
      const avg = Number((values.reduce((s, v) => s + v, 0) / values.length).toFixed(2));

      const batch = writeBatch(db);
      batch.set(doc(db, 'feedback_responses', request.id), {
        feedbackRequestId: request.id,
        employeeDocId: request.employeeDocId,
        empNo: request.empNo,
        employeeName: request.employeeName,
        mineName: request.mineName || '',
        department: request.department || '',
        trainingProgrammeId: request.trainingProgrammeId,
        trainingId: request.trainingId || '',
        trainingName: request.trainingName,
        overallSatisfaction: ratings.overallSatisfaction,
        trainerKnowledge: ratings.trainerKnowledge,
        contentQuality: ratings.contentQuality,
        usefulness: ratings.usefulness,
        facilities: ratings.facilities,
        learningOutcomes: ratings.learningOutcomes,
        averageRating: avg,
        suggestions: suggestions.trim().slice(0, 2000),
        source: 'Internal',
        submittedAt: now,
      });

      batch.update(doc(db, 'feedback_requests', request.id), {
        status: 'Submitted',
        submittedAt: now,
        updatedAt: now,
      });

      await batch.commit();
      setSubmittedDone(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not submit feedback. Duplicate submissions are blocked.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] py-8 px-4">
      <div className="max-w-lg mx-auto bg-white border border-slate-200 rounded-lg overflow-hidden shadow-sm">
        <div className="bg-[#0F2744] text-white px-6 py-5 flex items-start gap-3.5">
          <img
            src={MOIL_LOGO_URL}
            alt="MOIL Limited official logo"
            className="w-11 h-11 rounded-full bg-white p-0.5 object-contain shrink-0 mt-0.5 shadow-sm"
          />
          <div className="min-w-0">
            <p className="text-xs text-slate-300">
              {MOIL_COMPANY_PROFILE.shortName} · {MOIL_COMPANY_PROFILE.classification},{' '}
              {MOIL_COMPANY_PROFILE.headquarters}
            </p>
            <h1 className="font-display text-lg font-semibold mt-0.5">
              {request?.trainingName || 'Training Evaluation Form'}
            </h1>
            {request && (
              <p className="text-xs text-slate-200 mt-1">
                {request.employeeName} · Emp No. {request.empNo}
                {request.mineName ? ` · ${request.mineName}` : ''}
              </p>
            )}
          </div>
        </div>

        <div className="p-6">
          {loading ? (
            <div className="py-12 text-center text-slate-500 flex flex-col items-center gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-[#0F2744]" />
              <span className="text-sm">Loading feedback form...</span>
            </div>
          ) : error && !request ? (
            <div className="py-8 text-center">
              <AlertCircle className="w-10 h-10 text-[#B91C1C] mx-auto mb-3" />
              <p className="text-sm text-slate-800 font-medium">{error}</p>
            </div>
          ) : submittedDone || request?.status === 'Submitted' ? (
            <div className="py-8 text-center space-y-2">
              <CheckCircle2 className="w-12 h-12 text-[#15803D] mx-auto" />
              <h2 className="text-lg font-semibold text-slate-900">
                Feedback Already Recorded
              </h2>
              <p className="text-sm text-slate-600">
                Thank you. Your response for this training programme has been saved and duplicate
                submissions are prevented. Any pending SMS reminders are halted.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-[#B91C1C]">
                  {error}
                </div>
              )}

              <p className="text-xs text-slate-500">
                Please rate each aspect from 1 (Poor) to 5 (Excellent).
                {customForm ? ` Template: ${customForm.name}` : ''}
              </p>

              {CORE_RATINGS.map(([key, label]) => (
                <div key={key} className="border-b border-slate-100 pb-4">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-medium text-slate-900">{label}</span>
                    <span className="text-xs font-mono tabular-nums text-slate-600">
                      {ratings[key]} / 5
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {[1, 2, 3, 4, 5].map((num) => {
                      const active = ratings[key] >= num;
                      return (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setRatings((prev) => ({ ...prev, [key]: num }))}
                          className={`flex-1 py-2.5 rounded-md border flex items-center justify-center gap-1 text-xs font-medium transition-colors cursor-pointer ${
                            ratings[key] === num
                              ? 'bg-[#0F2744] text-white border-[#0F2744]'
                              : active
                                ? 'bg-slate-50 text-[#0F2744] border-slate-300'
                                : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Star
                            className={`w-3.5 h-3.5 ${
                              active ? 'fill-current' : ''
                            }`}
                          />
                          <span>{num}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              <label className="block">
                <span className="text-sm font-medium text-slate-900">
                  {DEFAULT_FEEDBACK_QUESTIONS.find((q) => q.coreMetricKey === 'suggestions')?.label ||
                    'Suggestions and Comments'}
                </span>
                <textarea
                  rows={4}
                  value={suggestions}
                  onChange={(e) => setSuggestions(e.target.value)}
                  maxLength={2000}
                  placeholder="Share suggestions to improve future MOIL training programmes..."
                  className="mt-2 w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:border-[#0F2744]"
                />
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 bg-[#B91C1C] hover:bg-[#991B1B] text-white text-sm font-medium rounded-md transition-colors disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Submitting Feedback...' : 'Submit Feedback'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
