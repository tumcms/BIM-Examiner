import { createBrowserRouter } from "react-router-dom";
import { AppLayout } from "./ui/AppLayout";
import { DashboardPage } from "./pages/DashboardPage";
import { StudentsPage } from "./pages/StudentPage";
import { StudentDetailPage } from "./pages/StudentDetailPage";
import { ImportsPage } from "./pages/ImportsPage";
import { ResultsPage } from "./pages/ResultsPage";
import SubmissionsPage from "./pages/SubmissionsPage";
import IFCViewer from "./pages/ViewerPage";
import EvaluationPage from "./pages/EvaluationPage";
import RulesetsPage from "./pages/RulesetsPage";
import { ResearchPage } from "./pages/ResearchPage";
import { MetricsDashboardPage } from "./pages/MetricsDashboardPage";

export const router = createBrowserRouter([
  {
    element: <AppLayout />,
    children: [
      { path: "/", element: <DashboardPage /> },
      { path: "/students", element: <StudentsPage /> },
      { path: "/students/:id", element: <StudentDetailPage /> },
      { path: "/imports", element: <ImportsPage /> },
      { path: "/submissions", element: <SubmissionsPage /> },
      { path: "/results", element: <ResultsPage /> },
      { path: "/research", element: <ResearchPage /> },
      { path: "/metrics", element: <MetricsDashboardPage /> },
      { path: "/evaluate", element: <EvaluationPage /> },
      { path: "/rulesets", element: <RulesetsPage /> },
      { path: "/viewer", element: <IFCViewer /> },
    ],
  },
]);