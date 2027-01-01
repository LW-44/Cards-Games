import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { apiFetch } from '../lib/api';

interface Material {
  name: string;
  path: string;
  size: number;
  type: string;
}

interface KeyConcept {
  term: { en: string; zh: string };
  definition: string;
  examTip: string;
}

interface Formula {
  name: string;
  formula: string;
  unit: string;
}

interface KnowledgeUnit {
  number: number;
  title: { en: string; zh: string };
  overview: string;
  keyConcepts: KeyConcept[];
  formulas: Formula[];
}

interface KnowledgeFramework {
  units: KnowledgeUnit[];
}

interface Program {
  id: string;
  name: string;
  entry_path: string;
  version: string;
  category: string;
}

export default function BusinessStudyPage() {
  const navigate = useNavigate();
  const { subjectId } = useParams();
  const [materials, setMaterials] = useState<Material[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'knowledge' | 'quiz' | 'teaching'>('knowledge');
  const [knowledge, setKnowledge] = useState<KnowledgeFramework | null>(null);
  const [knowledgeUnit, setKnowledgeUnit] = useState(0);

  const isBusiness = subjectId === 'business';

  useEffect(() => {
    apiFetch(`/learning-space/${subjectId}/materials`)
      .then((d) => setMaterials(d.materials || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [subjectId]);

  // 加载该学科的程序列表（物理等）
  useEffect(() => {
    apiFetch(`/learning-space/${subjectId}/programs`)
      .then((d) => setPrograms(d.programs || []))
      .catch(() => {});
  }, [subjectId]);

  // 加载知识框架
  useEffect(() => {
    fetch('/knowledge/knowledge-framework.json')
      .then((r) => r.json())
      .then((d) => setKnowledge(d))
      .catch(() => {});
  }, []);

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
          <span className="font-bold text-lg">{isBusiness ? '💼 商管（Business Management）' : subjectEmoji(subjectId || '') + ' ' + subjectName(subjectId || '')}</span>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6">
        {/* 非商管学科：展示可用的学习程序（iframe 挂载） */}
        {!isBusiness && programs.length > 0 && (
          <div className="mb-6">
            <h2 className="font-bold text-lg mb-3">🖥️ 学习程序</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {programs.map((p) => (
                <button
                  key={p.id}
                  onClick={() => navigate(`/learning/${subjectId}/program/${p.id}`)}
                  className="flex items-center gap-3 bg-black/20 rounded-xl p-4 hover:bg-black/30 transition text-left"
                >
                  <span className="text-3xl">⚛️</span>
                  <div className="flex-1 min-w-0">
                    <div className="font-bold truncate">{p.name}</div>
                    <div className="text-white/50 text-xs">v{p.version} · {p.category}</div>
                  </div>
                  <span className="text-green-300 text-xs">进入 →</span>
                </button>
              ))}
            </div>
          </div>
        )}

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
          <div>
            {!knowledge ? (
              <div className="bg-black/20 rounded-2xl p-8 text-center text-white/50">知识框架加载中...</div>
            ) : (
              <div>
                {/* 单元导航 */}
                <div className="flex gap-2 mb-4 flex-wrap">
                  {knowledge.units.map((u, i) => (
                    <button key={u.number} onClick={() => setKnowledgeUnit(i)} className={`px-4 py-2 rounded-lg text-sm font-bold transition ${i === knowledgeUnit ? 'bg-yellow-400 text-green-900' : 'bg-white/10 hover:bg-white/20'}`}>
                      Unit {u.number}
                    </button>
                  ))}
                </div>

                {(() => {
                  const u = knowledge.units[knowledgeUnit];
                  if (!u) return null;
                  return (
                    <div className="space-y-4">
                      {/* 单元标题 + 概述 */}
                      <div className="bg-black/20 rounded-2xl p-5">
                        <h2 className="text-xl font-bold mb-2">Unit {u.number} · {u.title.zh}</h2>
                        <p className="text-sm text-white/40">{u.title.en}</p>
                        <p className="text-white/80 text-sm mt-3 leading-relaxed">{u.overview}</p>
                      </div>

                      {/* 常考公式 */}
                      {u.formulas.length > 0 && (
                        <div className="bg-black/20 rounded-2xl p-5">
                          <h3 className="font-bold mb-3 text-yellow-300">📐 常考公式</h3>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {u.formulas.map((f, i) => (
                              <div key={i} className="bg-white/5 rounded-lg p-3">
                                <div className="text-sm font-semibold">{f.name}</div>
                                <div className="text-cyan-300 font-mono text-sm mt-1">{f.formula}</div>
                                <div className="text-white/40 text-xs mt-1">单位：{f.unit}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 核心知识点 */}
                      <div className="bg-black/20 rounded-2xl p-5">
                        <h3 className="font-bold mb-3 text-cyan-300">📚 常考知识点</h3>
                        <div className="space-y-3">
                          {u.keyConcepts.map((c, i) => (
                            <div key={i} className="bg-white/5 rounded-lg p-4">
                              <div className="font-semibold mb-1">{c.term.zh} <span className="text-white/40 text-sm font-normal">({c.term.en})</span></div>
                              <div className="text-white/80 text-sm leading-relaxed">{c.definition}</div>
                              <div className="text-amber-300/80 text-xs mt-2">💡 考点：{c.examTip}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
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

function subjectEmoji(id: string): string {
  const map: Record<string, string> = {
    business: '💼', chinese: '📖', math: '📐', english: '🔤', physics: '⚛️', economics: '📈',
  };
  return map[id] || '📚';
}

function subjectName(id: string): string {
  const map: Record<string, string> = {
    business: '商管', chinese: '语文', math: '数学', english: '英语', physics: '物理', economics: '经济',
  };
  return map[id] || '学科';
}
