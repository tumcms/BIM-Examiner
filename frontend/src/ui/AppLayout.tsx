import { NavLink, Outlet } from "react-router-dom";
import { PipelineSidebar } from "../components/PipelineSidebar";
import { useUseCase } from "../state/UseCaseContext";

export function AppLayout() {
  const { activeUseCase } = useUseCase();

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">BIM Examiner</div>
        <nav className="nav">
          <NavLink to="/" end>Dashboard</NavLink>
          <NavLink to="/rulesets">Rulesets</NavLink>
          <NavLink to="/evaluate">Evaluate</NavLink>
          {/* <NavLink to="/students">Students</NavLink> */}
          {/* <NavLink to="/submissions">Submissions</NavLink> */}
          <NavLink to="/results">Results</NavLink>
          <NavLink to="/research">Research</NavLink>
          <NavLink to="/metrics">Metrics</NavLink>
        </nav>
      </header>
      <div className="app-shell">
        {activeUseCase && <PipelineSidebar />}
        <main className="main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}