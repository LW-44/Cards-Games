import { useNavigate } from 'react-router-dom';
import { useState } from 'react';

export default function HelpPage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<'rules' | 'odds' | 'terms' | 'faq' | 'guide'>('rules');

  return (
    <div className="felt-bg min-h-screen">
      <header className="bg-black/30 backdrop-blur sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center gap-3">
          <button onClick={() => navigate('/')} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">← 返回</button>
          <h1 className="text-lg font-bold">21 点规则说明</h1>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 py-6">
        <div className="flex flex-wrap gap-2 mb-6">
          {[
            { key: 'rules', label: '📖 基本规则' },
            { key: 'odds', label: '💰 赔率表' },
            { key: 'guide', label: '🎮 操作指南' },
            { key: 'terms', label: '📚 术语表' },
            { key: 'faq', label: '❓ 常见问题' },
          ].map((t) => (
            <button key={t.key} onClick={() => setTab(t.key as any)} className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${tab === t.key ? 'bg-yellow-400 text-green-900' : 'bg-white/10 hover:bg-white/20'}`}>
              {t.label}
            </button>
          ))}
        </div>

        <div className="bg-black/30 rounded-2xl p-6 space-y-4 text-white/90">
          {tab === 'rules' && (
            <>
              <h2 className="text-xl font-bold text-yellow-300">基本规则</h2>
              <Section title="目标">
                21 点（Blackjack）的目标是让你的手牌点数尽可能接近 21 点，但不超过 21 点，同时比庄家的点数更接近 21 点。超过 21 点即为「爆牌」，立即输掉本局。
              </Section>
              <Section title="牌的点数">
                <ul className="list-disc pl-5 space-y-1">
                  <li>2 - 10：按牌面数字计点</li>
                  <li>J、Q、K：各计 10 点</li>
                  <li>A：可计 1 点或 11 点（取对你有利的值）</li>
                </ul>
              </Section>
              <Section title="游戏流程">
                <ol className="list-decimal pl-5 space-y-1">
                  <li>下注：所有玩家在开局前下注</li>
                  <li>发牌：庄家和每位玩家各得两张牌，玩家牌面朝上，庄家一张朝上一张朝下</li>
                  <li>玩家行动：依次要牌、停牌、加倍、分牌或投降</li>
                  <li>庄家行动：庄家亮出暗牌，按规则要牌（17 点及以上停牌）</li>
                  <li>结算：比较点数，胜负结算</li>
                </ol>
              </Section>
              <Section title="Blackjack（天胡）">
                如果前两张牌一张 A 和一张 10 点牌（10/J/Q/K），即为 Blackjack，通常直接获胜，赔率 3:2。除非庄家也是 Blackjack，则平局。
              </Section>
              <Section title="庄家规则">
                庄家必须在 16 点或以下要牌，17 点或以上停牌。庄家没有自由选择的权利。
              </Section>
            </>
          )}

          {tab === 'odds' && (
            <>
              <h2 className="text-xl font-bold text-yellow-300">赔率表</h2>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-white/20">
                    <th className="text-left py-2">结果</th>
                    <th className="text-left py-2">赔率</th>
                    <th className="text-left py-2">说明</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-white/10"><td className="py-2">获胜</td><td>1:1</td><td>赢回等额本金</td></tr>
                  <tr className="border-b border-white/10"><td className="py-2">Blackjack</td><td>3:2</td><td>天胡，赢回 1.5 倍</td></tr>
                  <tr className="border-b border-white/10"><td className="py-2">保险</td><td>2:1</td><td>庄家 Blackjack 时保险赔付 2 倍</td></tr>
                  <tr className="border-b border-white/10"><td className="py-2">平局</td><td>-</td><td>退还本金</td></tr>
                  <tr className="border-b border-white/10"><td className="py-2">投降</td><td>-</td><td>退还一半本金</td></tr>
                  <tr><td className="py-2">爆牌/输</td><td>-</td><td>损失全部本金</td></tr>
                </tbody>
              </table>
              <div className="mt-4 p-3 bg-yellow-400/10 rounded text-sm">
                💡 保险：庄家明牌为 A 时，可购买保险（下注额的一半）。若庄家是 Blackjack，保险按 2:1 赔付。
              </div>
            </>
          )}

          {tab === 'guide' && (
            <>
              <h2 className="text-xl font-bold text-yellow-300">操作指南</h2>
              <Section title="开始游戏">
                在大厅点击「创建房间」或输入房间码「加入房间」，进入牌桌后点击「开始游戏」。
              </Section>
              <Section title="下注">
                在下注阶段，选择筹码面额或输入金额，点击「下注」确认。
              </Section>
              <Section title="行动选项">
                <ul className="list-disc pl-5 space-y-2">
                  <li><b>要牌（Hit）</b>：再拿一张牌</li>
                  <li><b>停牌（Stand）</b>：保持当前点数，结束行动</li>
                  <li><b>加倍（Double）</b>：下注翻倍，再拿一张牌后自动停牌</li>
                  <li><b>分牌（Split）</b>：两张同点数牌拆成两手，各加一注</li>
                  <li><b>投降（Surrender）</b>：放弃本局，退还一半本金</li>
                  <li><b>保险（Insurance）</b>：庄家明牌 A 时可购买</li>
                </ul>
              </Section>
              <Section title="新手建议">
                <ul className="list-disc pl-5 space-y-1">
                  <li>手牌 12-16 点且庄家明牌 7 以上时，建议要牌</li>
                  <li>手牌 17 点以上通常停牌</li>
                  <li>11 点时可以考虑加倍</li>
                  <li>A+8 或 A+9 通常停牌</li>
                </ul>
              </Section>
            </>
          )}

          {tab === 'terms' && (
            <>
              <h2 className="text-xl font-bold text-yellow-300">术语表</h2>
              {[
                ['Blackjack', '天胡，前两张牌为 A 和 10 点牌'],
                ['Hit', '要牌，再拿一张牌'],
                ['Stand', '停牌，保持当前手牌'],
                ['Double Down', '加倍，下注翻倍并只拿一张牌'],
                ['Split', '分牌，将两张同点牌拆成两手'],
                ['Surrender', '投降，放弃本局退一半本金'],
                ['Insurance', '保险，庄家明牌 A 时购买'],
                ['Bust', '爆牌，点数超过 21'],
                ['Push', '平局，与庄家同点数'],
                ['Soft Hand', '软牌，含 A 且按 11 计不爆'],
                ['Hard Hand', '硬牌，不含 A 或 A 按 1 计'],
                ['Shoe', '牌堆，多副牌洗成的发牌堆'],
                ['House', '庄家 / 赌场'],
              ].map(([t, d]) => (
                <div key={t} className="flex gap-3 py-1.5 border-b border-white/10">
                  <span className="font-bold text-yellow-300 min-w-[120px]">{t}</span>
                  <span className="text-white/80">{d}</span>
                </div>
              ))}
            </>
          )}

          {tab === 'faq' && (
            <>
              <h2 className="text-xl font-bold text-yellow-300">常见问题</h2>
              {[
                ['Q：如何邀请好友一起玩？', 'A：创建房间后，把 6 位房间码发给好友，好友在大厅输入房间码即可加入。'],
                ['Q：筹码用完了怎么办？', 'A：每天登录会赠送筹码，也可以在个人中心充值虚拟筹码（开发/娱乐用途）。'],
                ['Q：断线了怎么办？', 'A：系统会自动托管你的手牌，重新进入房间即可恢复。'],
                ['Q：A 算 11 还是 1？', 'A：自动取对你有利的值。比如 A+7 可算 18 或 8。'],
                ['Q：可以分几次牌？', 'A：最多拆成 4 手牌。'],
                ['Q：这是真钱游戏吗？', 'A：不是，本游戏使用虚拟筹码，仅供娱乐，不涉及真实金钱交易。'],
                ['Q：行动超时会怎样？', 'A：超时会自动按基本策略托管（低于 17 要牌，否则停牌）。'],
              ].map(([q, a], i) => (
                <div key={i} className="py-2">
                  <div className="font-bold text-yellow-300">{q}</div>
                  <div className="text-white/80">{a}</div>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="font-bold text-white mb-1">{title}</h3>
      <div className="text-white/80 text-sm leading-relaxed">{children}</div>
    </div>
  );
}
