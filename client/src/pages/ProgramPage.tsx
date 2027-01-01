import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { apiFetch } from '../lib/api';

interface Program {
  id: string;
  subject_id: string;
  name: string;
  entry_path: string;
  version: string;
  category: string;
  status: string;
}

// 通用学习空间程序页：用 iframe + 沙箱隔离挂载 HTML 程序（如物理学习网站）。
// 隔离样式与脚本，不污染主站；沙箱允许脚本/同源，使程序内的 /api/physics/* 请求能正常走。
export default function ProgramPage() {
  const navigate = useNavigate();
  const { subjectId, programId } = useParams();
  const [program, setProgram] = useState<Program | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    apiFetch(`/learning-space/${subjectId}/programs`)
      .then((d) => {
        const list: Program[] = d.programs || [];
        const p = list.find((x) => x.id === programId) || list[0];
        if (!p) {
          setError('该程序不存在或未启用');
          setProgram(null);
        } else {
          setProgram(p);
        }
      })
      .catch((e) => setError(e.message || '程序加载失败'))
      .finally(() => setLoading(false));
  }, [subjectId, programId]);

  if (loading) {
    return <div className="min-h-screen bg-neutral-900 text-white flex items-center justify-center">程序加载中...</div>;
  }

  if (error || !program) {
    return (
      <div className="min-h-screen bg-neutral-900 text-white flex items-center justify-center p-4">
        <div className="text-center">
          <div className="text-5xl mb-3">📦</div>
          <p className="text-lg font-bold mb-2">{error || '程序不可用'}</p>
          <button onClick={() => navigate(`/learning/${subjectId}`)} className="px-6 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-sm">← 返回</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-neutral-900 text-white flex flex-col">
      <header className="bg-black/30 backdrop-blur sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center gap-3">
          <button onClick={() => navigate(`/learning/${subjectId}`)} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">← 返回学科</button>
          <span className="font-bold text-lg">{program.name}</span>
          <span className="text-white/40 text-xs">v{program.version}</span>
        </div>
      </header>
      <main className="flex-1">
        <iframe
          src={`/learning-space-files/${program.entry_path}`}
          title={program.name}
          className="w-full h-[calc(100vh-52px)] border-0 bg-white"
          sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
        />
      </main>
    </div>
  );
}
