import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { apiFetch } from '../lib/api';

interface Material {
  name: string;
  path: string;
  size: number;
  type: string;
}

export default function BusinessStudyPage() {
  const navigate = useNavigate();
  const { subjectId } = useParams();
  const [materials, setMaterials] = useState<Material[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'knowledge' | 'quiz' | 'teaching'>('quiz');

  useEffect(() => {
    apiFetch(`/learning-space/${subjectId}/materials`)
      .then((d) => setMaterials(d.materials || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [subjectId]);

  const sections = [
    { key: 'knowledge' as const, label: '1️⃣ 知识总结', desc: '核心知识点与框架' },
    { key: 'quiz' as const, label: '2️⃣ 测试网站', desc: '做题练习 · 错题本 · 白话解析' },
    { key: 'teaching' as const, label: '3️⃣ 讲解教学', desc: '教材与真题资料' },
  ];

  return (
    <div className="felt-bg min-h-screen text-white">
      <header className="bg-black/30 backdrop-blur sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center gap-3">
          <button onClick={() => navigate('/learning')} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">← 返回</button>
          <span className="font-bold text-lg">💼 商管（Business Management）</span>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6">
        {/* 三部分导航 */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
          {sections.map((s) => (
            <button
              key={s.key}
              onClick={() => setTab(s.key)}
              className={`p-5 rounded-2xl text-left transition ${tab === s.key ? 'bg-indigo-500/40 ring-2 ring-indigo-400' : 'bg-black/20 hover:bg-black/30'}`}
            >
              <div className="font-bold mb-1">{s.label}</div>
              <div className="text-white/60 text-sm">{s.desc}</div>
            </button>
          ))}
        </div>

        {/* 内容区 */}
        {tab === 'knowledge' && (
          <div className="bg-black/20 rounded-2xl p-8 text-center text-white/50">
            <div className="text-5xl mb-3">📝</div>
            <p>知识总结部分正在整理中，敬请期待。</p>
          </div>
        )}

        {tab === 'quiz' && (
          <div className="bg-black/20 rounded-2xl p-8 text-center">
            <div className="text-5xl mb-3">📝</div>
            <p className="mb-4 text-white/70">285 道精选题 + 白话解析 + 中英双语，登录后即可做题。</p>
            <button onClick={() => navigate(`/learning/${subjectId}/quiz`)} className="px-8 py-3 rounded-xl bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300 transition">
              开始做题
            </button>
          </div>
        )}

        {tab === 'teaching' && (
          <div>
            <div className="text-white/60 text-sm mb-3">教材与真题资料（共 {materials.length} 份，点击可查看/下载）</div>
            {loading ? (
              <div className="text-white/40">加载中...</div>
            ) : materials.length === 0 ? (
              <div className="text-white/40">暂无资料</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {materials.map((m, i) => (
                  <a
                    key={i}
                    href={`/learning-space-files/${m.path}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-3 bg-black/20 rounded-xl p-3 hover:bg-black/30 transition"
                  >
                    <span className="text-2xl">📄</span>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm truncate">{m.name}</div>
                      <div className="text-white/50 text-xs">{formatSize(m.size)}</div>
                    </div>
                  </a>
                ))}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(1) + ' GB';
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  if (bytes >= 1024) return (bytes / 1024).toFixed(0) + ' KB';
  return bytes + ' B';
}
