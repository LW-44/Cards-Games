import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useEffect } from 'react';
import { useAuth } from './store/auth';
import { useGame } from './store/game';
import LoginPage from './pages/LoginPage';
import LobbyPage from './pages/LobbyPage';
import GamePage from './pages/GamePage';
import HelpPage from './pages/HelpPage';
import ProfilePage from './pages/ProfilePage';
import AdminPage from './pages/AdminPage';
import CanvasPage from './pages/CanvasPage';
import ChatRoomPage from './pages/ChatRoomPage';
import BoardGamePage from './pages/BoardGamePage';
import EmbalmingPage from './pages/EmbalmingPage';
import WalletPage from './pages/WalletPage';
import BugBoxPage from './pages/BugBoxPage';
import LearningSpacePage from './pages/LearningSpacePage';
import BusinessStudyPage from './pages/BusinessStudyPage';
import BusinessQuizPage from './pages/BusinessQuizPage';
import ProgramPage from './pages/ProgramPage';
import CommunityNotice from './components/CommunityNotice';
import InviteSystem from './components/InviteSystem';

function Protected({ children }: { children: React.ReactNode }) {
  const user = useAuth((s) => s.user);
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export default function App() {
  const user = useAuth((s) => s.user);
  const connect = useGame((s) => s.connect);

  useEffect(() => {
    if (user) {
      connect();
    }
  }, [user, connect]);

  return (
    <BrowserRouter>
      {user && <CommunityNotice />}
      {user && <InviteSystem />}
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<Protected><LobbyPage /></Protected>} />
        <Route path="/game/:roomId" element={<Protected><GamePage /></Protected>} />
        <Route path="/board/:roomId" element={<Protected><BoardGamePage /></Protected>} />
        <Route path="/embalming/:roomId" element={<Protected><EmbalmingPage /></Protected>} />
        <Route path="/canvas" element={<Protected><CanvasPage /></Protected>} />
        <Route path="/chatroom" element={<Protected><ChatRoomPage /></Protected>} />
        <Route path="/wallet" element={<Protected><WalletPage /></Protected>} />
        <Route path="/bugbox" element={<Protected><BugBoxPage /></Protected>} />
        <Route path="/learning" element={<Protected><LearningSpacePage /></Protected>} />
        <Route path="/learning/:subjectId" element={<Protected><BusinessStudyPage /></Protected>} />
        <Route path="/learning/:subjectId/quiz" element={<Protected><BusinessQuizPage /></Protected>} />
        <Route path="/learning/:subjectId/program/:programId" element={<Protected><ProgramPage /></Protected>} />
        <Route path="/help" element={<Protected><HelpPage /></Protected>} />
        <Route path="/profile" element={<Protected><ProfilePage /></Protected>} />
        <Route path="/admin" element={<Protected><AdminPage /></Protected>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
