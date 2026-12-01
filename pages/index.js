import { useState, useEffect, useCallback } from 'react'
import Head from 'next/head'
import { supabase, apiFetch } from '../lib/supabase'
import { getMsal } from '../lib/msal'
import { getDisplayName } from '../lib/team'
import { useIsMobile } from '../lib/useIsMobile'
import LoginScreen from '../components/LoginScreen'
import GlobalStyles from '../components/GlobalStyles'
import AppShell from '../components/AppShell'
import TaskDetailPanel, { TASK_PANEL } from '../components/TaskDetailPanel'
import AddTaskModal from '../components/AddTaskModal'
import AddProjectModal from '../components/AddProjectModal'
import MyWorkView from '../components/MyWorkView'
import MyProjectsView from '../components/MyProjectsView'
import InboxView from '../components/InboxView'
import TriageView from '../components/TriageView'
import ApprovalsHub from '../components/approvals/ApprovalsHub'
import ApproversView from '../components/approvals/ApproversView'
import StudioView from '../components/StudioView'
import B2BView from '../components/b2b/B2BView'
import MailboxesView from '../components/b2b/MailboxesView'
import CalendarView from '../components/CalendarView'
import ListingsView from '../components/AmazonListingsView'
import RequestsView from '../components/RequestsView'
import ProjectGallery from '../components/ProjectGallery'
import ProjectSection from '../components/ProjectSection'
import HqShell from '../components/hq/HqShell'
import { HomeView, ReportsView, HqLinksView } from '../components/hq/HqViews'
import MediaView from '../components/hq/MediaView'
import { defaultSub, subsOf } from '../lib/hq/sections'
import { prefetchReports } from '../lib/hq/prefetch'

const CACHE_KEY = 'hq-work-v1'

// PostgREST returns at most 1000 rows per request; page until a short page.
async function selectAll(build) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999)
    if (error) throw error
    rows.push(...(data || []))
    if (!data || data.length < 1000) return rows
  }
}

// Views that can be opened by URL (/?view=approvals&task=<id> is the Teams deep link).
const URL_VIEWS = ['home', 'reports', 'hq', 'media', 'requests', 'approvals', 'studio', 'b2b', 'calendar', 'listings', 'idea', 'approvers', 'mailboxes', 'mywork', 'myprojects', 'triage', 'inbox', 'board']
const HQ_VIEWS = ['home', 'reports', 'hq', 'media', 'requests', 'studio', 'b2b', 'calendar', 'listings', 'idea', 'approvers', 'mailboxes']

export default function Home() {
  const [user, setUser]                         = useState(null)
  const [authLoading, setAuthLoading]           = useState(true)
  const [loginLoading, setLoginLoading]         = useState(false)
  const [view, setView]                         = useState('home')
  const [sub, setSub]                           = useState(null) // the sub-tab of Requests, Reports and HQ
  const [reqWaiting, setReqWaiting]             = useState(0)
  // doddlHQ is the frame; the old PM frame stays one switch away while people settle in (?classic=1, back with ?classic=0).
  const [classic, setClassic]                   = useState(false)
  const [tasks, setTasks]                       = useState([])
  const [projects, setProjects]                 = useState([])
  const [programmes, setProgrammes]             = useState([])
  const [taskGroups, setTaskGroups]             = useState([])
  const [notifications, setNotifications]       = useState([])
  const [triageCount, setTriageCount]           = useState(0)
  const [loading, setLoading]                   = useState(true)
  const [activeProject, setActiveProject]       = useState(null)
  const [showAddTask, setShowAddTask]           = useState(false)
  const [showAddProject, setShowAddProject]     = useState(false)
  const [addTaskProjectId, setAddTaskProjectId] = useState(null)
  const [addTaskParentId, setAddTaskParentId]   = useState(null)
  const [search, setSearch]                     = useState('')
  const [selectedTask, setSelectedTask]         = useState(null)
  const [taskPanelW, setTaskPanelW]             = useState(TASK_PANEL.DEFAULT)
  const [approvalsBadge, setApprovalsBadge]     = useState(null)
  const [openApproval, setOpenApproval]         = useState(null) // { id, n }: the card to open in the approvals view
  const isMobile = useIsMobile()
  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      const n = Number(window.sessionStorage.getItem(TASK_PANEL.STORAGE_KEY))
      if (Number.isFinite(n) && n >= TASK_PANEL.MIN && n <= TASK_PANEL.MAX) setTaskPanelW(n)
    } catch { /* ignore */ }
  }, [])

  // Deep link: /?view=<view>[&task=<approval id>] (Teams cards link to /?view=approvals&task=<id>).
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const v = params.get('view')
    const t = params.get('task')
    if (v && URL_VIEWS.includes(v)) { setView(v); const tb = params.get('tab'); setSub(tb && subsOf(v).includes(tb) ? tb : defaultSub(v)) }
    try {
      const c = params.get('classic')
      if (c === '1' || c === '0') window.localStorage.setItem('doddlhq-classic', c)
      setClassic(window.localStorage.getItem('doddlhq-classic') === '1')
    } catch { /* storage blocked: the doddlHQ frame */ }
    if (t && /^[0-9a-f-]{36}$/i.test(t)) { setView('approvals'); setOpenApproval({ id: t, n: Date.now() }) }
  }, [])

  useEffect(() => {
    (async () => {
      try {
        const msal = await getMsal()
        const r = await msal.handleRedirectPromise()
        const accounts = msal.getAllAccounts()
        if (accounts.length > 0) { msal.setActiveAccount(r?.account || accounts[0]); setUser(r?.account || accounts[0]); setAuthLoading(false); return }
        // Nobody signed in in this browser yet: go straight to Microsoft (people are already signed in there, so it comes
        // straight back). Once per tab, so a failed sign-in shows the button instead of looping.
        let tried = true
        try { tried = !!window.sessionStorage.getItem('hqAutoLogin'); window.sessionStorage.setItem('hqAutoLogin', '1') } catch { /* storage blocked */ }
        if (!tried) { await msal.loginRedirect({ scopes: ['User.Read'], redirectStartPage: window.location.href }); return }
        setAuthLoading(false)
      } catch (e) { console.error('MSAL init', e); setAuthLoading(false) }
    })()
  }, [])

  const handleLogin  = async () => { setLoginLoading(true); try { const m = await getMsal(); await m.loginRedirect({ scopes: ['User.Read'] }) } catch (e) { console.error('Login error', e); setLoginLoading(false) } }
  const handleLogout = async () => { const m = await getMsal(); m.logoutRedirect() }
  const userName = getDisplayName(user?.username) || user?.name?.split(' ')[0] || ''

  const load = useCallback(async () => {
    const [t, p, g, pr] = await Promise.all([
      selectAll(() => supabase.from('tasks').select('*').is('archived_at', null).order('created_at', { ascending: true })),
      selectAll(() => supabase.from('projects').select('*').is('archived_at', null).order('created_at', { ascending: false })),
      selectAll(() => supabase.from('task_groups').select('*').is('archived_at', null).order('position', { ascending: true })),
      selectAll(() => supabase.from('programmes').select('id, name, position').is('archived_at', null).order('position', { ascending: true }).order('name', { ascending: true })),
    ])
    setTasks(t); setProjects(p); setTaskGroups(g); setProgrammes(pr)
    // Kept for this tab only, so coming back from a report shows the work at once while it refreshes behind.
    try { window.sessionStorage.setItem(CACHE_KEY, JSON.stringify({ t, p, g, pr })) } catch { /* too big or blocked: no cache */ }
  }, [])
  const loadTriageCount = useCallback(async () => {
    try {
      const resp = await apiFetch('/api/triage?status=new,partial&limit=1')
      if (resp.ok) setTriageCount((await resp.json()).total || 0)
    } catch { /* badge only */ }
  }, [])
  useEffect(() => { if (user) loadTriageCount() }, [user, loadTriageCount])
  const loadApprovalsBadge = useCallback(async () => {
    try {
      const resp = await apiFetch('/api/approvals?decided_days=1')
      if (resp.ok) setApprovalsBadge((await resp.json()).badge || 0)
    } catch { /* badge only */ }
  }, [])
  useEffect(() => { if (user) loadApprovalsBadge() }, [user, loadApprovalsBadge])
  useEffect(() => {
    if (!user) return
    let cached = null
    try { cached = JSON.parse(window.sessionStorage.getItem(CACHE_KEY) || 'null') } catch { /* no cache */ }
    if (cached?.t) {
      // Show the last copy straight away, then refresh quietly.
      setTasks(cached.t); setProjects(cached.p || []); setTaskGroups(cached.g || []); setProgrammes(cached.pr || []); setLoading(false)
      load().catch((e) => console.error('refresh', e))
      return
    }
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [user, load])
  // Fetch the reports' scripts while people are elsewhere, so the first report opens quickly.
  useEffect(() => { if (user && !classic) prefetchReports() }, [user, classic])

  const loadNotifications = useCallback(async () => {
    if (!userName) return
    const { data } = await supabase.from('notifications').select('*').eq('user_name', userName).order('created_at', { ascending: false }).limit(50)
    setNotifications(data || [])
  }, [userName])
  useEffect(() => { if (userName) loadNotifications() }, [userName, loadNotifications])

  // Close the task detail sidebar whenever the user navigates. Without this the
  // panel stays pinned across view/project switches and leaks stale task state
  // into the next screen (e.g. an AI OS task still visible over My Work).
  // Browser Back lands here too because setActiveProject/setView drive the UI.
  useEffect(() => { setSelectedTask(null) }, [view, activeProject])
  // Keep the address in step with the doddl HQ views (the approvals view manages its own ?task=).
  useEffect(() => {
    if (typeof window === 'undefined' || !user || view === 'approvals') return
    // The mailbox connect result (?connected= / ?mailbox_error=) is read, then cleared, by the mailboxes view.
    if (view === 'mailboxes' && /[?&](connected|mailbox_error)=/.test(window.location.search)) return
    // The Requests view keeps the open request in ?rq= (a refresh or shared link lands on it).
    const rq = view === 'requests' && sub === 'detail' ? new URLSearchParams(window.location.search).get('rq') : null
    const want = HQ_VIEWS.includes(view) ? `/?view=${view}${sub ? `&tab=${sub}` : ''}${rq ? `&rq=${encodeURIComponent(rq)}` : ''}` : '/'
    if (window.location.pathname + window.location.search !== want) window.history.replaceState(window.history.state, '', want)
  }, [view, sub, user])

  // Optimistic single-task patch — used by row-level and sidebar edits so the
  // project-header progress bar (and any other derived count) updates in the
  // same React tick, before the DB round-trip completes. load() still runs
  // afterwards via onUpdate so any server-side changes are reconciled.
  const patchTask = useCallback((id, patch) => {
    setTasks(prev => prev.map(t => t.id === id ? { ...t, ...patch } : t))
  }, [])

  const markRead    = async id => { await supabase.from('notifications').update({ read: true }).eq('id', id); loadNotifications() }
  const markAllRead = async () => { await supabase.from('notifications').update({ read: true }).eq('user_name', userName).eq('read', false); loadNotifications() }
  const deleteTask  = async id => { await supabase.from('tasks').delete().eq('id', id); load() }
  // Delete a task_group row. tasks.group_id has ON DELETE SET NULL, so member
  // tasks survive and fall into the project's "ungrouped" bucket.
  const deleteGroup = async id => { await supabase.from('task_groups').delete().eq('id', id); load() }
  const handleAddTask    = projectId => { setAddTaskProjectId(projectId); setAddTaskParentId(null); setShowAddTask(true) }
  const handleAddSubtask = parentId  => {
    const parent = tasks.find(t => t.id === parentId)
    setAddTaskProjectId(parent?.project_id || null); setAddTaskParentId(parentId); setShowAddTask(true)
  }
  const onHeaderAddTask = () => { setView('board'); setAddTaskProjectId(null); setAddTaskParentId(null); setShowAddTask(true) }
  // Opening a project (or All projects) from the sidebar always shows the project board,
  // whichever view was open (before, it did nothing visible from My Work, Triage etc.).
  const openProject = (id) => { setView('board'); setActiveProject(id) }
  // Phone tabs: Projects always lands on the project list.
  const navigate = (key) => { if (key === 'board') setActiveProject(null); setOpenApproval(null); setView(key) }
  const goView = (key, s) => { setOpenApproval(null); setView(key); setSub(s ?? defaultSub(key)) }
  // doddlHQ navigation: a section tab (view + optional sub-tab). All projects always lands on the project list.
  const nav = (key, s) => { if (key === 'board') setActiveProject(null); goView(key, s) }
  const openApprovalCard = (id) => { setOpenApproval({ id, n: Date.now() }); setView('approvals') }

  // Visibility: flow tasks only show to the assigned user unless linked to a project
  const visibleTasks = tasks.filter(t => (t.source === 'manual' || !t.source || t.project_id || !t.assigned_to) || t.assigned_to.toLowerCase() === userName.toLowerCase())
  const filteredTasks = search ? visibleTasks.filter(t => t.title?.toLowerCase().includes(search.toLowerCase())) : visibleTasks
  // Count of every open task (not done, not a group) assigned to the current user,
  // used as the sidebar badge next to My Work.
  const myOpenTasksCount = visibleTasks.filter(t => !t.is_group && t.status !== 'done' && t.assigned_to?.toLowerCase() === userName.toLowerCase()).length
  const unreadCount   = notifications.filter(n => !n.read).length
  const approvalsCount = approvalsBadge != null ? approvalsBadge : tasks.filter(t => t.task_type === 'approval' && !t.decision && (!t.assigned_to || t.assigned_to.toLowerCase() === userName.toLowerCase())).length

  if (authLoading) return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #3D157D 0%, #1a0a3a 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Nunito, sans-serif', color: '#fff', fontSize: 16, fontWeight: 600 }}>
      <Head><link href="https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800&display=swap" rel="stylesheet" /></Head>
      Loading...
    </div>
  )
  if (!user) return <LoginScreen onLogin={handleLogin} loading={loginLoading} />

  const activeProjectData = activeProject ? projects.find(p => p.id === activeProject) : null
  const activeProjectIdx  = activeProject ? projects.findIndex(p => p.id === activeProject) : -1

  const counts = { unread: unreadCount, mine: myOpenTasksCount, triage: triageCount, approvals: approvalsCount, requests: reqWaiting }
  const body = (
    <>
          {loading ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '60%', color: '#6b778c', fontWeight: 600 }}>Loading...</div>
          ) : view === 'home' ? (
            <HomeView userName={userName} visibleTasks={visibleTasks} projects={projects} counts={counts} nav={nav} setSelectedTask={setSelectedTask} />
          ) : view === 'reports' ? (
            <ReportsView tab={sub || 'dashboard'} nav={nav} />
          ) : view === 'media' ? (
            <MediaView />
          ) : view === 'hq' ? (
            <HqLinksView tab={sub || 'agents'} />
          ) : view === 'mywork' ? (
            <MyWorkView visibleTasks={visibleTasks} userName={userName}
              projects={projects} setSelectedTask={setSelectedTask} load={load} />
          ) : view === 'myprojects' ? (
            <MyProjectsView projects={projects} visibleTasks={visibleTasks} userName={userName}
              setActiveProject={(id) => { setView('board'); setActiveProject(id) }} />
          ) : view === 'inbox' ? (
            <InboxView notifications={notifications} tasks={tasks} unreadCount={unreadCount}
              markRead={markRead} markAllRead={markAllRead} setSelectedTask={setSelectedTask} />
          ) : view === 'triage' ? (
            <TriageView projects={projects} tasks={tasks} onChanged={load} setTriageCount={setTriageCount} />
          ) : view === 'approvals' ? (
            <ApprovalsHub key={openApproval?.n || 'inbox'} userName={userName} isMobile={isMobile} initialTaskId={openApproval?.id || null}
              onBadge={setApprovalsBadge} onNavigate={goView} />
          ) : view === 'approvers' ? (
            <ApproversView userName={userName} isMobile={isMobile} onBack={() => goView('approvals')} />
          ) : view === 'mailboxes' ? (
            <MailboxesView isMobile={isMobile} />
          ) : view === 'idea' || view === 'requests' ? (
            classic ? <RequestsView user={user} isMobile={isMobile} onWaiting={setReqWaiting} />
              : <RequestsView user={user} isMobile={isMobile} inShell tab={sub || 'new'} setTab={(k) => goView('requests', k)} onWaiting={setReqWaiting} />
          ) : view === 'studio' ? (
            <StudioView user={user} isMobile={isMobile} onOpenApproval={openApprovalCard} />
          ) : view === 'b2b' ? (
            <B2BView userName={userName} isMobile={isMobile} onOpenApproval={openApprovalCard} />
          ) : view === 'calendar' ? (
            <CalendarView user={user} isMobile={isMobile} onOpenApproval={openApprovalCard} />
          ) : view === 'listings' ? (
            <ListingsView user={user} isMobile={isMobile} onOpenApproval={openApprovalCard} tab={sub || 'families'} setTab={(k) => goView('listings', k)} />
          ) : activeProjectData ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
                <button onClick={() => setActiveProject(null)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 13, fontWeight: 700, color: '#6b778c', fontFamily: 'Nunito, sans-serif', display: 'flex', alignItems: 'center', gap: 4, padding: '4px 0' }}>
                  ← All Projects
                </button>
              </div>
              <ProjectSection key={activeProjectData.id} project={activeProjectData} colorIndex={activeProjectIdx} userName={userName}
                tasks={(search ? filteredTasks : visibleTasks).filter(t => t.project_id === activeProjectData.id)}
                allTasks={visibleTasks} taskGroups={taskGroups} onUpdate={load} onPatch={patchTask}
                onDelete={deleteTask} onDeleteGroup={deleteGroup}
                onAddTask={handleAddTask} onAddSubtask={handleAddSubtask} onSelect={setSelectedTask} />
            </>
          ) : (
            <ProjectGallery projects={projects} visibleTasks={visibleTasks} allTasks={tasks}
              setActiveProject={setActiveProject} setShowAddProject={setShowAddProject} onUpdate={load} />
          )}
    </>
  )

  return (
    <>
      <GlobalStyles />
      {classic ? (
        <AppShell isMobile={isMobile} scrollKey={`${view}|${activeProject || ''}`} onNavigate={navigate}
          mainRightPad={selectedTask && !isMobile ? taskPanelW : 0}
          header={{ search, setSearch, userName, handleLogout, onAddTaskClick: onHeaderAddTask, onAddProjectClick: () => setShowAddProject(true) }}
          sidebar={{ view, setView: goView, projects, programmes, activeProject, setActiveProject: openProject,
            myFlowCount: myOpenTasksCount, unreadCount, approvalsCount, triageCount }}>
          {body}
        </AppShell>
      ) : (
        <HqShell view={view} sub={sub} nav={nav} userName={userName} counts={counts} projects={projects} programmes={programmes}
          openProject={openProject} onLogout={handleLogout} search={search} setSearch={setSearch} isMobile={isMobile}
          mainRightPad={selectedTask && !isMobile ? taskPanelW : 0} scrollKey={`${view}|${sub || ''}|${activeProject || ''}`}>
          {body}
        </HqShell>
      )}

      {selectedTask && <TaskDetailPanel task={selectedTask} user={user} allTasks={tasks} onClose={() => setSelectedTask(null)} onUpdate={load} onPatch={patchTask} panelW={taskPanelW} setPanelW={setTaskPanelW} />}
      {showAddTask && <AddTaskModal projects={projects} parentId={addTaskParentId} projectId={addTaskProjectId} allTasks={tasks} onClose={() => setShowAddTask(false)} onSaved={load} currentUser={user} />}
      {showAddProject && <AddProjectModal onClose={() => setShowAddProject(false)} onSaved={load} colorIndex={projects.length} userName={userName} />}
      <div id="timeline-portal" />
    </>
  )
}
