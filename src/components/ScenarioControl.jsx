import { useState } from 'react';
import { fetchScenario, setScenario } from '../api.js';

const SCENARIOS = [
  { id: 'normal', label: '正常/晴天', emoji: '☀️' },
  { id: 'rain', label: '下雨', emoji: '🌧️' },
  { id: 'drought', label: '乾旱/高溫', emoji: '🌵' },
  { id: 'watering', label: '澆水', emoji: '💧' },
  { id: 'disconnect', label: '斷線', emoji: '📴' },
];

export default function ScenarioControl() {
  const [currentScenario, setCurrentScenario] = useState('normal');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const loadScenario = async () => {
    try {
      const scenario = await fetchScenario();
      setCurrentScenario(scenario);
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleScenarioChange = async (scenarioId) => {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      await setScenario(scenarioId);
      setCurrentScenario(scenarioId);
    } catch (err) {
      setError(err.message);
      await loadScenario();
    } finally {
      setLoading(false);
    }
  };

  useState(() => {
    loadScenario();
  }, []);

  const currentLabel = SCENARIOS.find((s) => s.id === currentScenario)?.label || currentScenario;

  return (
    <section className="scenario-control" aria-label="情境控制">
      <div className="scenario-header">
        <h2>展示情境控制</h2>
        <div className="scenario-current">
          目前情境：<strong>{currentLabel}</strong>
        </div>
      </div>
      {error && (
        <div className="scenario-error" role="alert">
          {error}
        </div>
      )}
      <div className="scenario-buttons">
        {SCENARIOS.map((scenario) => (
          <button
            key={scenario.id}
            type="button"
            className={`scenario-btn ${currentScenario === scenario.id ? 'active' : ''} ${loading ? 'loading' : ''}`}
            onClick={() => handleScenarioChange(scenario.id)}
            disabled={loading}
            aria-pressed={currentScenario === scenario.id}
          >
            <span className="scenario-emoji" aria-hidden="true">
              {scenario.emoji}
            </span>
            <span className="scenario-label">{scenario.label}</span>
          </button>
        ))}
      </div>
      <div className="scenario-hint">
        切換情境後，感測數據會在數秒內逐漸變化。斷線情境會讓設備離線 10 秒後自動重連。
      </div>
    </section>
  );
}
