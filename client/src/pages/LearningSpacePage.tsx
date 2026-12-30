import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../lib/api';

interface Subject {
  id: string;
  name: string;
  status: string;
}

export default function LearningSpacePage() {
  const navigate = useNavigate();
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch('/learning-space/subjects')
      .then((d) => setSubjects(d.subjects || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="min-h-screen bg-neutral-900 text-white flex items-center justify-center">加载中...</div>;
  }

  return (
    <div className="felt-bg min-h-screen text-white">
      <header className="bg-black/30 backdrop-blur sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center gap-3">
          <button onClick={() => navigate('/')} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">← 返回</button>
          <span className="font-bold text-lg">📚 学习空间</span>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6">
        <p className="text-white/60 text-sm mb-6">选择学科开始学习。已开放的学科可直接进入，其余正在开发中。</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          {subjects.map((s) => {
            const active = s.status === 'active';
            return (
              <button
                key={s.id}
                onClick={() => active && navigate(`/learning/${s.id}`)}
                disabled={!active}
                className={`relative p-6 rounded-2xl text-center transition ${
                  active ? 'bg-indigo-500/30 hover:bg-indigo-500/40 cursor-pointer' : 'bg-black/20 cursor-not-allowed opacity-60'
                }`}
              >
                <div className="text-4xl mb-2">{subjectEmoji(s.id)}</div>
                <div className="font-bold text-lg">{s.name}</div>
                {active ? (
                  <div className="text-green-300 text-xs mt-1">已开放</div>
                ) : (
                  <div className="text-amber-300 text-xs mt-1">开发中</div>
                )}
              </button>
            );
          })}
        </div>
      </main>
    </div>
  );
}

function subjectEmoji(id: string): string {
  const map: Record<string, string> = {
    business: '💼', chinese: '📖', math: '📐', english: '🔤', physics: '⚛️', economics: '📈',
  };
  return map[id] || '📚';
}
