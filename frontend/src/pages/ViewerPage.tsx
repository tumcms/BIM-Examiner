// ViewerPage: thin wrapper – reads optional ?studentId=&submissionId= URL params
// and passes the resolved XKT URL to the viewer for immediate loading.
// The backend converts IFC→XKT on first request and caches the result.
import { useSearchParams } from "react-router-dom";
import { IFCViewer } from "../components/IFCViewer";
import { api } from "../lib/api";

export default function ViewerPage() {
  const [params] = useSearchParams();
  const studentId = params.get("studentId");
  const submissionId = params.get("submissionId");

  const xktUrl =
    studentId && submissionId
      ? api.submissionXktUrl(Number(studentId), Number(submissionId))
      : undefined;
  // Passed as fallback — used only when XKT conversion fails on the backend.
  const ifcUrl =
    studentId && submissionId
      ? api.submissionIfcUrl(Number(studentId), Number(submissionId))
      : undefined;

  return <IFCViewer xktUrl={xktUrl} ifcUrl={ifcUrl} />;
}
