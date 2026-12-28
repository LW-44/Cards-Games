// 棋类规则插件接口
// 通用棋类房间引擎（BoardGameRoom）依赖此接口，具体棋种（中国象棋/国际象棋/五子棋）实现它。
// 新增棋种 = 新增一个 IRulePlugin 实现 + 扩展 GameType，不改通用房间层。

export type BoardSide = 'red' | 'black' | 'white' | 'green';

// 一个棋子
export interface Piece {
  side: string;   // 属于哪一方（red/black 等）
  type: string;   // 棋子类型（king/rook/knight/cannon/pawn 等）
}

// 棋盘：二维数组，null 表示空格
export type BoardState = (Piece | null)[][];

// 一步走子
export interface Move {
  from: { row: number; col: number };
  to: { row: number; col: number };
  side: string;
  captured?: string;  // 被吃棋子类型（可选）
  promotion?: string; // 升变（可选，供国际象棋）
}

// 规则插件必须实现的接口
export interface IRulePlugin {
  type: string;                              // 'xiangqi' | 'chess' | 'gomoku'
  name: string;                              // 显示名
  rows: number;                              // 棋盘行数
  cols: number;                              // 棋盘列数
  sides: string[];                           // 参与方标识，如 ['red', 'black']
  initialBoard(): BoardState;                // 初始棋盘
  // 校验走子是否合法（含蹩马腿/塞象眼/炮翻山等静态规则），返回原因
  validateMove(board: BoardState, move: Move, turn: string): { ok: boolean; reason?: string };
  // 应用走子，返回新棋盘（纯函数，不修改原棋盘）
  applyMove(board: BoardState, move: Move): BoardState;
  // 判断终局：返回 { over, result }，result 如 'red_win'/'black_win'/'draw'/'red_lose' 等
  checkGameOver(board: BoardState, moveHistory: Move[], turn: string): { over: boolean; result?: string };
  // 可选：某个棋子的合法落点（供前端高亮提示）
  legalMoves?(board: BoardState, from: { row: number; col: number }, turn: string): { row: number; col: number }[];
  // 可选：克隆棋盘（默认 JSON 深拷贝即可，插件可覆盖）
  cloneBoard?(board: BoardState): BoardState;
  // 可选：判断某方是否被将军（供走子音效/提示）
  isInCheck?(board: BoardState, side: string): boolean;
}

export function cloneBoardDefault(board: BoardState): BoardState {
  return board.map((row) => row.map((p) => (p ? { ...p } : null)));
}
