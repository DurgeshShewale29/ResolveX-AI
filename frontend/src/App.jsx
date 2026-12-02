import { useState, useEffect, useRef, useCallback } from 'react';

const API_BASE = (import.meta.env.VITE_API_URL ?? 'http://localhost:8000').replace(/\/$/, '');

async function apiRequest(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = data?.detail;
    const message = typeof detail === 'string'
      ? detail
      : Array.isArray(detail) ? detail.map((d) => d.msg).join('; ') : `Request failed (HTTP ${response.status})`;
    throw new Error(message);
  }
  return data;
}

function App() {
  const [incidents, setIncidents] = useState([]);
  const [resolvedIncidents, setResolvedIncidents] = useState([]);
  const [isConnected, setIsConnected] = useState(false);
  const [actionError, setActionError] = useState(null);

  const [selectedIncident, setSelectedIncident] = useState(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aiResult, setAiResult] = useState(null);
  const [analysisError, setAnalysisError] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [isOverrideMode, setIsOverrideMode] = useState(false);
  const [manualResolution, setManualResolution] = useState("");

  const analysisRequestId = useRef(0);

  // 1. LIVE POLLING ENGINE (Checks for new Spark AI errors every 3 seconds)
  const refreshIncidents = useCallback(async () => {
    try {
      const [active, resolved] = await Promise.all([
        apiRequest('/api/incidents'),
        apiRequest('/api/incidents/resolved'),
      ]);
      setIncidents(active);
      setResolvedIncidents(resolved);
      setIsConnected(true);
    } catch (err) {
      console.error("Polling error: Backend unreachable", err);
      setIsConnected(false);
    }
  }, []);

  useEffect(() => {
    refreshIncidents();
    const intervalId = setInterval(refreshIncidents, 3000);
    return () => clearInterval(intervalId);
  }, [refreshIncidents]);

  const handleTriggerAI = async (incident) => {
    const requestId = ++analysisRequestId.current;
    setSelectedIncident(incident);
    setIsAnalyzing(true);
    setAiResult(null);
    setAnalysisError(null);
    setIsOverrideMode(false);

    try {
      const analysisData = await apiRequest('/api/analyze', {
        method: 'POST',
        body: JSON.stringify({ error_log: incident.error_log }),
      });
      if (requestId === analysisRequestId.current) setAiResult(analysisData);
    } catch (err) {
      console.error("AI Analysis failed:", err);
      if (requestId === analysisRequestId.current) setAnalysisError(err.message);
    } finally {
      if (requestId === analysisRequestId.current) setIsAnalyzing(false);
    }
  };

  const closeAnalysis = () => {
    analysisRequestId.current++;
    setSelectedIncident(null);
    setAiResult(null);
    setAnalysisError(null);
    setIsAnalyzing(false);
    setIsOverrideMode(false);
    setManualResolution("");
  };

  const runAction = async (action) => {
    setIsSubmitting(true);
    setActionError(null);
    try {
      await action();
      await refreshIncidents();
      return true;
    } catch (err) {
      console.error(err);
      setActionError(err.message);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  // 2. DYNAMIC EXECUTION PAYLOAD (Sends the actual script to the backend)
  const handleApproveFix = async () => {
    if (!selectedIncident || !aiResult?.recommendedAction) return;
    const ok = await runAction(() => apiRequest(`/api/incidents/${selectedIncident.id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ action: "EXECUTE_SCRIPT", script_payload: aiResult.recommendedAction }),
    }));
    if (ok) closeAnalysis();
  };

  const handleTeachAI = async () => {
    if (!selectedIncident || !manualResolution.trim()) return;
    const ok = await runAction(() => apiRequest(`/api/incidents/${selectedIncident.id}/override`, {
      method: 'POST',
      body: JSON.stringify({ error_log: selectedIncident.error_log, new_resolution: manualResolution.trim() }),
    }));
    if (ok) closeAnalysis();
  };

  const handleRollback = (incidentToRollback) => runAction(
    () => apiRequest(`/api/incidents/${incidentToRollback.id}/rollback`, { method: 'PUT' })
  );

  const formatConfidence = (confString) => {
    if (typeof confString === 'string' && confString.includes('AI Generated')) {
      return "AI Synthesized";
    }
    const num = parseFloat(confString);
    return isNaN(num) ? confString : `${num.toFixed(1)}%`;
  };

  const formatTime = (iso) => (iso ? new Date(iso).toLocaleTimeString() : '');

  return (
    <div className="min-h-screen p-8 bg-slate-950 text-white font-sans">
      <div className="max-w-5xl mx-auto mb-8 flex justify-between items-center">
        <div>
          <h1 className="text-4xl font-extrabold tracking-tight mb-2">ResolveX <span className="text-emerald-500">AI</span></h1>
          <p className="text-slate-400">Enterprise Incident Command Center</p>
        </div>
        {/* 3. REAL-TIME CONNECTION STATUS */}
        <div className="flex items-center gap-3 bg-slate-900 px-4 py-2 rounded-full border border-slate-800">
          <div className={`w-3 h-3 rounded-full ${isConnected ? 'bg-emerald-500 animate-pulse shadow-[0_0_10px_rgba(16,185,129,0.8)]' : 'bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.8)]'}`}></div>
          <span className="text-sm font-medium text-slate-300">
            {isConnected ? 'Telemetry Active' : 'Offline / Reconnecting...'}
          </span>
        </div>
      </div>

      {actionError && (
        <div className="max-w-5xl mx-auto mb-6 p-4 rounded-xl border border-red-900 bg-red-950/40 text-red-300 flex justify-between items-center">
          <span>{actionError}</span>
          <button onClick={() => setActionError(null)} className="text-red-400 hover:text-white cursor-pointer">&times;</button>
        </div>
      )}

      <div className="max-w-5xl mx-auto mb-10 grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-slate-900 border border-slate-800 p-6 rounded-xl shadow-lg border-t-4 border-t-emerald-500">
          <p className="text-slate-400 text-sm font-semibold uppercase tracking-wider mb-1">MTTR Reduction</p>
          <div className="flex items-end gap-2">
            <h3 className="text-3xl font-bold text-white">85<span className="text-xl">%</span></h3>
            <p className="text-emerald-400 text-sm font-medium mb-1">↓ from 4 hrs to 2 mins</p>
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 p-6 rounded-xl shadow-lg border-t-4 border-t-blue-500">
          <p className="text-slate-400 text-sm font-semibold uppercase tracking-wider mb-1">L1 Tickets Deflected</p>
          <div className="flex items-end gap-2">
            <h3 className="text-3xl font-bold text-white">420</h3>
            <p className="text-blue-400 text-sm font-medium mb-1">This Week</p>
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 p-6 rounded-xl shadow-lg border-t-4 border-t-purple-500">
          <p className="text-slate-400 text-sm font-semibold uppercase tracking-wider mb-1">Est. Cost Saved</p>
          <div className="flex items-end gap-2">
            <h3 className="text-3xl font-bold text-white"><span className="text-xl">$</span>12.5<span className="text-xl">k</span></h3>
            <p className="text-purple-400 text-sm font-medium mb-1">Monthly</p>
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto">
        <h2 className="text-xl font-semibold mb-4 border-b border-slate-800 pb-2 flex justify-between items-center">
          <span>Active & Predicted Alerts</span>
          {!isConnected && <span className="text-xs text-red-400 font-normal">Waiting for Python Backend...</span>}
        </h2>

        {incidents.length === 0 && isConnected ? (
          <div className="p-8 mb-10 text-center border border-emerald-900/50 rounded-xl bg-emerald-900/10">
            <p className="text-emerald-500 font-medium">All systems operational. Listening for Spark AI telemetry...</p>
          </div>
        ) : (
          <div className="grid gap-4 mb-10">
            {incidents.map((incident) => (
              <div key={incident.id} className="min-w-0 bg-slate-900 border border-slate-800 p-6 rounded-xl shadow-lg flex items-center justify-between gap-6">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-3 mb-2">
                    <span className="text-xs font-bold px-2 py-1 rounded bg-slate-800">{incident.id}</span>
                    <span className={`text-xs font-bold px-2 py-1 rounded uppercase tracking-wider ${incident.severity === 'Warning' ? 'bg-yellow-500/10 text-yellow-400 border border-yellow-500/20' : 'bg-red-500/10 text-red-400 border border-red-500/20'}`}>
                      {incident.severity}
                    </span>
                  </div>
                  <h3 className="text-lg font-medium text-slate-100">{incident.title}</h3>
                  <p className="text-xs font-mono text-slate-400 mt-1 truncate" title={incident.error_log}>{incident.error_log}</p>
                  <p className="text-sm text-slate-500 mt-1">Status: {incident.status}</p>
                </div>
                <button onClick={() => handleTriggerAI(incident)} className="shrink-0 bg-emerald-600 hover:bg-emerald-500 text-white px-6 py-2 rounded-lg font-medium cursor-pointer">
                  Trigger AI Copilot
                </button>
              </div>
            ))}
          </div>
        )}

        {resolvedIncidents.length > 0 && (
          <>
            <h2 className="text-xl font-semibold mb-4 border-b border-slate-800 pb-2 text-slate-300">Execution Audit Trail</h2>
            <div className="grid gap-4">
              {resolvedIncidents.map((incident) => (
                <div key={incident.id} className="bg-slate-900/50 border border-slate-800 p-4 rounded-xl flex items-center justify-between opacity-80">
                  <div>
                    <span className="text-emerald-400 font-bold text-sm mr-2">✓ Resolved at {formatTime(incident.resolvedAt)}</span>
                    <span className="text-slate-300">{incident.id} - {incident.title} {incident.note && `(${incident.note})`}</span>
                  </div>
                  <button onClick={() => handleRollback(incident)} disabled={isSubmitting} className="bg-red-900/30 hover:bg-red-900/60 text-red-400 border border-red-900 px-4 py-1 rounded-lg text-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
                    Emergency Rollback
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* MODAL */}
      {selectedIncident && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-6 border-b border-slate-800 flex justify-between items-center bg-slate-800/50">
              <h3 className="text-xl font-bold"><span className="text-emerald-400">⚡ AI Copilot</span> | {selectedIncident.id}</h3>
              <button onClick={closeAnalysis} className="text-slate-400 hover:text-white text-2xl cursor-pointer">&times;</button>
            </div>

            <div className="p-8 min-h-[300px] space-y-6 overflow-y-auto">
              <div className="bg-slate-950 p-4 rounded-lg border border-slate-800">
                <p className="text-xs text-slate-500 uppercase font-bold tracking-wider mb-1">Error Log</p>
                <pre className="text-red-300 font-mono text-sm whitespace-pre-wrap break-words">{selectedIncident.error_log}</pre>
              </div>

              {isAnalyzing ? (
                <div className="flex flex-col items-center justify-center py-10">
                  <div className="w-12 h-12 border-4 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin mb-4"></div>
                  <p className="text-slate-300 animate-pulse">Running semantic vector search...</p>
                </div>
              ) : isOverrideMode ? (
                <div className="space-y-4">
                  <p className="text-slate-300">Enter the manual L2 remediation script. The AI will learn this resolution for future identical incidents.</p>
                  <textarea
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-4 text-emerald-400 font-mono text-sm focus:outline-none focus:border-emerald-500"
                    rows="4"
                    placeholder="e.g., Increase disk volume by 50GB and clear /tmp/logs directory..."
                    value={manualResolution}
                    onChange={(e) => setManualResolution(e.target.value)}
                  ></textarea>
                </div>
              ) : analysisError ? (
                <div className="bg-red-950/40 p-4 rounded-lg border border-red-900">
                  <p className="text-xs text-red-400 uppercase font-bold tracking-wider mb-1">Analysis Failed</p>
                  <p className="text-red-300">{analysisError}</p>
                </div>
              ) : aiResult && (
                <div className="space-y-6">
                  {aiResult.warning && (
                    <div className="bg-yellow-500/10 p-3 rounded-lg border border-yellow-500/30 text-yellow-300 text-sm">{aiResult.warning}</div>
                  )}
                  <div className="bg-slate-950 p-4 rounded-lg border border-slate-800">
                    <p className="text-xs text-slate-500 uppercase font-bold tracking-wider mb-1">Root Cause Analysis</p>
                    <p className="text-slate-300">{aiResult.rootCause}</p>
                  </div>

                  <div className="flex gap-4">
                    <div className="bg-slate-950 p-4 rounded-lg border border-slate-800 flex-1">
                      <p className="text-xs text-slate-500 uppercase font-bold tracking-wider mb-1">Confidence</p>
                      <p className="text-emerald-400 font-bold text-2xl">{formatConfidence(aiResult.confidence)}</p>
                    </div>
                    <div className="bg-slate-950 p-4 rounded-lg border border-slate-800 flex-1">
                      <p className="text-xs text-slate-500 uppercase font-bold tracking-wider mb-1">MTTR Saved</p>
                      <p className="text-emerald-400 font-bold text-2xl">{aiResult.estimatedTimeSaved}</p>
                    </div>
                  </div>

                  <div className="bg-emerald-900/20 p-4 rounded-lg border border-emerald-500/30">
                    <p className="text-xs text-emerald-500 uppercase font-bold tracking-wider mb-2">Recommended Fix</p>
                    <code className="text-emerald-300 block font-mono text-sm bg-black/40 p-3 rounded whitespace-pre-wrap break-words">{aiResult.recommendedAction}</code>
                  </div>
                </div>
              )}
            </div>

            {!isAnalyzing && (
              <div className="p-6 border-t border-slate-800 bg-slate-950 flex justify-end gap-4">
                {isOverrideMode ? (
                  <>
                    <button onClick={() => setIsOverrideMode(false)} className="px-6 py-2 rounded-lg font-medium text-slate-400 cursor-pointer">Cancel</button>
                    <button onClick={handleTeachAI} disabled={isSubmitting || !manualResolution.trim()} className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2 rounded-lg font-medium shadow-[0_0_15px_rgba(37,99,235,0.3)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
                      Save, Teach AI & Resolve
                    </button>
                  </>
                ) : (
                  <>
                    <button onClick={() => setIsOverrideMode(true)} className="px-6 py-2 rounded-lg font-medium text-slate-300 hover:bg-slate-800 transition-colors cursor-pointer">
                      Reject & Teach AI
                    </button>
                    <button onClick={handleApproveFix} disabled={isSubmitting || !aiResult?.recommendedAction} className="bg-emerald-600 hover:bg-emerald-500 text-white px-6 py-2 rounded-lg font-medium shadow-[0_0_15px_rgba(5,150,105,0.3)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
                      Approve & Execute Fix
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
