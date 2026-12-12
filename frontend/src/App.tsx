import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import AppLayout from '@/components/layout/AppLayout'
import TodayPage from '@/pages/TodayPage'
import InboxPage from '@/pages/InboxPage'
import WorkspacePage from '@/pages/WorkspacePage'
import ProfilePage from '@/pages/ProfilePage'
import SettingsPage from '@/pages/SettingsPage'
import ApplicationsPage from '@/pages/ApplicationsPage'
import TasksPage from '@/pages/TasksPage'
import WorkspacePreview from '@/pages/WorkspacePreview'
import '@/pages/discovery.css'
import '@/pages/workspace-polish.css'

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/preview" element={<WorkspacePreview />} />
        <Route element={<AppLayout />}>
          <Route path="/" element={<TodayPage />} />
          <Route path="/messages" element={<InboxPage />} />
          <Route path="/jobs" element={<WorkspacePage />} />
          <Route path="/pipeline" element={<WorkspacePage pipeline />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/recommendations" element={<Navigate to="/jobs" replace />} />
          <Route path="/applications" element={<ApplicationsPage />} />
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/resumes" element={<Navigate to="/profile" replace />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}

export default App
