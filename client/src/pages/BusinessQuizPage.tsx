import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { apiFetch } from '../lib/api';

interface Question {
  id: string;
  type: string;
  prompt: { en: string; zh: string };
  options?: { en: string; zh: string }[];
  correctIndex?: number;
  difficulty?: string;
  level?: string;
  isCalculation?: boolean;
  plainExplain?: { en: string; zh: string };
  wrongReasons?: { en: string; zh: string }[];
  nextHint?: { en: string; zh: string };
}

interface Quiz {
  id: string;
  subtopic: string;
  title: any;
  questions: Question[];
}

interface Unit {
  id: string;
  number: number;
  title: any;
  quizzes: Quiz[];
}

export default function BusinessQuizPage() {
  const navigate = useNavigate();
  const { subjectId } = useParams();
  const user = useAuth((s) => s.user);

  const [units, setUnits] = useState<Unit[]>([]);
  const [loading, setLoading] = useState(true);
  const [lang, setLang] = useState<'zh' | 'en'>('zh');
  const [view, setView] = useState<'quiz' | 'wrong' | 'exam'>('quiz');

  // 当前选中的单元/小节/题目
  const [unitIdx, setUnitIdx] = useState(0);
  const [quizIdx, setQuizIdx] = useState(0);
  const [qIdx, setQIdx] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  const [revealed, setRevealed] = useState(false);

  // 真题（主观大题）
  const [examIndex, setExamIndex] = useState<any[]>([]);
  const [currentExam, setCurrentExam] = useState<any>(null);
  const [examPartIdx, setExamPartIdx] = useState(0);
  const [showAnswer, setShowAnswer] = useState(false);

  // 进度 + 错题
  const [progress, setProgress] = useState<Record<string, any>>({});
  const [wrongList, setWrongList] = useState<any[]>([]);
  const [msg, setMsg] = useState('');

  // 加载题库（public 静态资源，随前端构建部署）
  useEffect(() => {
    fetch('/questions-full.json')
      .then((r) => r.json())
      .then((d) => setUnits(d.units || []))
      .catch((e) => setMsg('题库加载失败: ' + e.message))
      .finally(() => setLoading(false));
  }, []);

  // 加载真题索引
  useEffect(() => {
    fetch('/real-exams/index.json')
      .then((r) => r.json())
      .then((d) => setExamIndex(d.realExams || []))
      .catch(() => {});
  }, []);

  // 加载指定真题
  const loadExam = (file: string) => {
    fetch(`/real-exams/${file}`)
      .then((r) => r.json())
      .then((d) => { setCurrentExam(d); setExamPartIdx(0); setShowAnswer(false); })
      .catch((e) => setMsg('真题加载失败: ' + e.message));
  };

  // 加载进度和错题
  useEffect(() => {
    if (!user) return;
    apiFetch('/learning-space/progress').then((d) => {
      const map: Record<string, any> = {};
      (d.progress || []).forEach((p: any) => (map[p.quiz_id] = p));
      setProgress(map);
    }).catch(() => {});
    apiFetch('/learning-space/wrong').then((d) => setWrongList(d.wrong || [])).catch(() => {});
  }, [user]);

  const currentUnit = units[unitIdx];
  const currentQuiz = currentUnit?.quizzes?.[quizIdx];
  const currentQ = currentQuiz?.questions?.[qIdx];

  const t = (obj: { en: string; zh: string } | undefined) => {
    if (!obj) return '';
    return lang === 'zh' ? (obj.zh || obj.en) : (obj.en || obj.zh);
  };

  const isWrong = useMemo(() => {
    if (!currentQ) return false;
    return wrongList.some((w) => w.question_id === currentQ.id);
  }, [wrongList, currentQ]);

  const choose = (idx: number) => {
    if (revealed) return;
    setChosen(idx);
    setRevealed(true);
    const correct = idx === currentQ.correctIndex;
    // 记进度
    if (currentQuiz) {
      const p = progress[currentQuiz.id] || { completed: 0, total: currentQuiz.questions.length, correct: 0 };
      const next = {
        subjectId: 'business',
        completed: Math.min(p.completed + 1, currentQuiz.questions.length),
        total: currentQuiz.questions.length,
        correct: p.correct + (correct ? 1 : 0),
      };
      apiFetch(`/learning-space/progress/${currentQuiz.id}`, { method: 'PUT', body: JSON.stringify(next) }).catch(() => {});
      setProgress((prev) => ({ ...prev, [currentQuiz.id]: next }));
    }
    // 错题本
    if (!correct) {
      apiFetch('/learning-space/wrong', { method: 'POST', body: JSON.stringify({ subjectId: 'business', questionId: currentQ.id, chosen: idx }) }).catch(() => {});
      setWrongList((prev) => (prev.some((w) => w.question_id === currentQ.id) ? prev : [...prev, { question_id: currentQ.id, chosen: idx }]));
    }
  };

  const nextQuestion = () => {
    setChosen(null);
    setRevealed(false);
    if (currentQuiz && qIdx + 1 < currentQuiz.questions.length) {
      setQIdx(qIdx + 1);
    } else if (currentUnit && quizIdx + 1 < currentUnit.quizzes.length) {
      setQuizIdx(quizIdx + 1);
      setQIdx(0);
    } else if (unitIdx + 1 < units.length) {
      setUnitIdx(unitIdx + 1);
      setQuizIdx(0);
      setQIdx(0);
    } else {
      setMsg('🎉 已完成全部题目！');
    }
  };

  const removeWrong = async (qid: string) => {
    await apiFetch(`/learning-space/wrong/${qid}`, { method: 'DELETE' }).catch(() => {});
    setWrongList((prev) => prev.filter((w) => w.question_id !== qid));
  };

  if (loading) {
    return <div className="min-h-screen bg-neutral-900 text-white flex items-center justify-center">题库加载中...</div>;
  }

  // 未登录：提示登录
  if (!user) {
    return (
      <div className="felt-bg min-h-screen text-white flex items-center justify-center p-4">
        <div className="text-center">
          <div className="text-5xl mb-3">🔒</div>
          <p className="text-lg font-bold mb-2">请先登录</p>
          <p className="text-white/60 text-sm mb-4">登录后才能做题，进度和错题本会保存到云端。</p>
          <button onClick={() => navigate('/login')} className="px-8 py-3 rounded-xl bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300">去登录</button>
        </div>
      </div>
    );
  }

  return (
    <div className="felt-bg min-h-screen text-white">
      <header className="bg-black/30 backdrop-blur sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center gap-3 flex-wrap">
          <button onClick={() => navigate(`/learning/${subjectId}`)} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">← 返回</button>
          <span className="font-bold">💼 商管 · 测试网站</span>
          <div className="ml-auto flex items-center gap-2">
            <button onClick={() => setView('quiz')} className={`px-3 py-1.5 rounded text-sm ${view === 'quiz' ? 'bg-yellow-400 text-green-900 font-bold' : 'bg-white/10'}`}>做题</button>
            <button onClick={() => setView('exam')} className={`px-3 py-1.5 rounded text-sm ${view === 'exam' ? 'bg-yellow-400 text-green-900 font-bold' : 'bg-white/10'}`}>真题</button>
            <button onClick={() => setView('wrong')} className={`px-3 py-1.5 rounded text-sm ${view === 'wrong' ? 'bg-yellow-400 text-green-900 font-bold' : 'bg-white/10'}`}>错题本({wrongList.length})</button>
            <button onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')} className="px-3 py-1.5 rounded text-sm bg-white/10 hover:bg-white/20">
              {lang === 'zh' ? 'EN' : '中'}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-6">
        {msg && <div className="mb-4 px-4 py-3 rounded-lg bg-green-500/20 text-green-200 text-sm">{msg}</div>}

        {/* 真题视图（主观大题） */}
        {view === 'exam' && (
          <div>
            {!currentExam ? (
              <div>
                <h2 className="text-lg font-bold mb-4">真题卷（主观大题）</h2>
                {examIndex.length === 0 ? (
                  <div className="text-center py-12 text-white/50">真题整理中，敬请期待</div>
                ) : (
                  <div className="space-y-3">
                    {examIndex.map((ex) => (
                      <button key={ex.id} onClick={() => loadExam(ex.file)} className="w-full text-left bg-black/20 rounded-xl p-4 hover:bg-black/30 transition">
                        <div className="font-bold">{t(ex.title)}</div>
                        <div className="text-white/60 text-sm mt-1">{ex.source}</div>
                        <div className="text-white/50 text-xs mt-1">{ex.parts} 小题 · 共 {ex.totalMarks} 分</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div>
                <button onClick={() => { setCurrentExam(null); setShowAnswer(false); }} className="px-3 py-1 rounded bg-white/10 text-sm mb-4">← 返回真题列表</button>
                <div className="bg-black/20 rounded-xl p-4 mb-4">
                  <div className="text-white/60 text-xs mb-1">{currentExam.source}</div>
                  <div className="text-xl font-bold mb-2">{t(currentExam.title)}</div>
                  <div className="text-white/80 text-sm whitespace-pre-wrap">{t(currentExam.caseIntro)}</div>
                </div>

                {/* 分小题 */}
                <div className="space-y-3">
                  {currentExam.parts.map((p: any, pi: number) => (
                    <div key={pi} className="bg-black/20 rounded-xl p-4">
                      <div className="flex items-start gap-2 mb-2">
                        <span className="px-2 py-0.5 rounded bg-indigo-500/40 text-indigo-100 text-sm font-bold shrink-0">({p.letter})</span>
                        <div className="flex-1">
                          <div className="font-semibold">{t(p.prompt)}</div>
                          <div className="text-yellow-300 text-xs mt-1">[{p.marks} 分]</div>
                        </div>
                      </div>

                      <button
                        onClick={() => { const open = showAnswer && examPartIdx === pi; setShowAnswer(!open); setExamPartIdx(pi); }}
                        className="text-sm text-cyan-300 hover:text-cyan-200"
                      >
                        {showAnswer && examPartIdx === pi ? '收起答案' : '查看参考答案与解析'}
                      </button>

                      {(() => {
                        // 点击后展开对应小题
                        const open = showAnswer && examPartIdx === pi;
                        if (!open) return null;
                        return (
                          <div className="mt-3 space-y-2">
                            <div className="bg-white/5 rounded-lg p-3 text-sm">
                              <span className="text-green-300 font-bold">✅ 参考答案：</span>
                              <span className="whitespace-pre-wrap">{t(p.answer)}</span>
                            </div>
                            {p.plainExplain && p.plainExplain.zh && (
                              <div className="bg-white/5 rounded-lg p-3 text-sm">
                                <span className="text-yellow-300 font-bold">💡 白话解析：</span>
                                <span className="whitespace-pre-wrap">{p.plainExplain.zh}</span>
                              </div>
                            )}
                            {p.marksScheme && (
                              <div className="bg-white/5 rounded-lg p-3 text-sm">
                                <span className="text-cyan-300 font-bold">📋 评分标准：</span>
                                <span className="whitespace-pre-wrap">{t(p.marksScheme)}</span>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 错题本视图 */}
        {view === 'wrong' && (
          <div>
            <h2 className="text-lg font-bold mb-4">错题本（{wrongList.length}）</h2>
            {wrongList.length === 0 ? (
              <div className="text-center py-12 text-white/50">暂无错题，继续保持！</div>
            ) : (
              <div className="space-y-3">
                {wrongList.map((w) => {
                  const q = findQuestion(units, w.question_id);
                  if (!q) return null;
                  return (
                    <div key={w.question_id} className="bg-black/20 rounded-xl p-4">
                      <div className="text-sm font-semibold mb-2">{t(q.prompt)}</div>
                      <div className="text-cyan-300 text-sm mb-1">正确答案：{q.options?.[q.correctIndex ?? 0] ? t(q.options![q.correctIndex!]) : ''}</div>
                      {q.plainExplain && (q.plainExplain.zh || q.plainExplain.en) && (
                        <div className="text-white/70 text-sm">💡 {t(q.plainExplain)}</div>
                      )}
                      <button onClick={() => removeWrong(w.question_id)} className="mt-2 text-xs text-green-300">已掌握，移除</button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 做题视图 */}
        {view === 'quiz' && currentQ && (
          <div>
            {/* 单元/小节选择 */}
            <div className="flex gap-2 mb-4 flex-wrap">
              {units.map((u, ui) => (
                <button key={u.id} onClick={() => { setUnitIdx(ui); setQuizIdx(0); setQIdx(0); setChosen(null); setRevealed(false); }} className={`px-3 py-1 rounded text-sm ${ui === unitIdx ? 'bg-indigo-500 font-bold' : 'bg-white/10'}`}>
                  Unit {u.number}
                </button>
              ))}
            </div>
            {currentUnit && (
              <div className="flex gap-2 mb-4 flex-wrap">
                {currentUnit.quizzes.map((qz, qi) => (
                  <button key={qz.id} onClick={() => { setQuizIdx(qi); setQIdx(0); setChosen(null); setRevealed(false); }} className={`px-3 py-1 rounded text-xs ${qi === quizIdx ? 'bg-yellow-400 text-green-900 font-bold' : 'bg-white/10'}`}>
                    {qz.subtopic}
                  </button>
                ))}
              </div>
            )}

            {/* 进度 */}
            {currentQuiz && (
              <div className="text-white/60 text-xs mb-3">
                {progress[currentQuiz.id] ? `${progress[currentQuiz.id].completed}/${currentQuiz.id && progress[currentQuiz.id].total} 已完成` : ''} · 第 {qIdx + 1}/{currentQuiz.questions.length} 题
              </div>
            )}

            {/* 题目卡片 */}
            <div className="bg-black/30 rounded-2xl p-6">
              <div className="flex items-center gap-2 mb-3">
                {currentQ.isCalculation && <span className="px-2 py-0.5 rounded bg-purple-500/40 text-purple-100 text-xs">计算题</span>}
                <span className="px-2 py-0.5 rounded bg-white/10 text-xs">{currentQ.difficulty}</span>
                {isWrong && <span className="px-2 py-0.5 rounded bg-red-500/40 text-red-100 text-xs">错题</span>}
              </div>
              <div className="text-lg font-semibold mb-4">{t(currentQ.prompt)}</div>

              <div className="space-y-2">
                {currentQ.options?.map((opt, oi) => {
                  const isCorrect = oi === currentQ.correctIndex;
                  const isChosen = oi === chosen;
                  let cls = 'bg-white/5 hover:bg-white/10';
                  if (revealed) {
                    if (isCorrect) cls = 'bg-green-500/30 ring-1 ring-green-400';
                    else if (isChosen) cls = 'bg-red-500/30 ring-1 ring-red-400';
                    else cls = 'bg-white/5 opacity-50';
                  }
                  return (
                    <button key={oi} onClick={() => choose(oi)} className={`w-full text-left px-4 py-3 rounded-xl transition ${cls}`}>
                      <span className="font-bold mr-2">{String.fromCharCode(65 + oi)}.</span>
                      {t(opt)}
                    </button>
                  );
                })}
              </div>

              {/* 解析 */}
              {revealed && (
                <div className="mt-4 space-y-2">
                  {currentQ.plainExplain && (currentQ.plainExplain.zh || currentQ.plainExplain.en) && (
                    <div className="bg-white/5 rounded-lg p-3 text-sm">
                      <span className="text-yellow-300 font-bold">💡 白话解析：</span>
                      <span className="whitespace-pre-wrap">{t(currentQ.plainExplain)}</span>
                    </div>
                  )}
                  {currentQ.wrongReasons && currentQ.wrongReasons.length > 0 && (
                    <div className="bg-white/5 rounded-lg p-3 text-sm">
                      <span className="text-red-300 font-bold">❌ 错因：</span>
                      <span>{t(currentQ.wrongReasons[0])}</span>
                    </div>
                  )}
                  {currentQ.nextHint && (currentQ.nextHint.zh || currentQ.nextHint.en) && (
                    <div className="bg-white/5 rounded-lg p-3 text-sm">
                      <span className="text-cyan-300 font-bold">🔍 提示：</span>
                      <span>{t(currentQ.nextHint)}</span>
                    </div>
                  )}
                  <button onClick={nextQuestion} className="w-full py-3 rounded-xl bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300 transition">
                    下一题 →
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function findQuestion(units: Unit[], qid: string): Question | null {
  for (const u of units) {
    for (const qz of u.quizzes) {
      const q = qz.questions.find((x) => x.id === qid);
      if (q) return q;
    }
  }
  return null;
}
