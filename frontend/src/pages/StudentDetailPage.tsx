import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";

export function StudentDetailPage() {
  const id = Number(useParams().id);
  const qc = useQueryClient();

  const studentQ = useQuery({ queryKey: ["student", id], queryFn: () => api.student(id), enabled: Number.isFinite(id) });
  const subsQ = useQuery({ queryKey: ["subs", id], queryFn: () => api.studentSubmissions(id), enabled: Number.isFinite(id) });

  const [assignmentNo, setAssignmentNo] = useState(1);

  const evalQ = useQuery({
    queryKey: ["eval", id, assignmentNo],
    queryFn: () => api.getEvaluation(id, assignmentNo),
    enabled: Number.isFinite(id),
  });

  const [comment, setComment] = useState("");
  const [total, setTotal] = useState(0);
  const [jsonText, setJsonText] = useState("{}");

  // hydrate editor when eval loads
  useMemo(() => {
    if (evalQ.data) {
      setComment(evalQ.data.comment ?? "");
      setTotal(evalQ.data.total_score ?? 0);
      setJsonText(JSON.stringify(evalQ.data.data ?? {}, null, 2));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evalQ.data?.id]);

  const saveM = useMutation({
    mutationFn: async () => {
      const data = JSON.parse(jsonText || "{}");
      return api.putEvaluation(id, assignmentNo, { data, total_score: Number(total), comment });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["eval", id, assignmentNo] });
    },
  });

  return (
    <div>
      <h1>Student</h1>

      <div className="card">
        {studentQ.isLoading && "Loading…"}
        {studentQ.isError && studentQ.error.message}
        {studentQ.data && (
          <>
            <div><b>{studentQ.data.full_name}</b></div>
            <div className="small">Matriculation: {studentQ.data.matriculation_id ?? "-"}</div>
            <div className="small">Email: {studentQ.data.email ?? "-"}</div>
          </>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ alignItems: "center" }}>
          <label className="small">Assignment</label>
          <select className="input" value={assignmentNo} onChange={(e) => setAssignmentNo(Number(e.target.value))}>
            <option value={1}>1</option>
            <option value={2}>2</option>
            <option value={3}>3</option>
          </select>
          <button className="btn" onClick={() => evalQ.refetch()} disabled={evalQ.isFetching}>
            Refresh
          </button>
        </div>

        {evalQ.isLoading && <div>Loading evaluation…</div>}
        {evalQ.isError && <div>{evalQ.error.message}</div>}
        {evalQ.data && (
          <>
            <div className="row">
              <input
                className="input"
                type="number"
                value={total}
                onChange={(e) => setTotal(Number(e.target.value))}
                style={{ width: 180 }}
                step="0.5"
              />
              <input
                className="input"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Comment…"
                style={{ flex: 1, minWidth: 280 }}
              />
              <button className="btn" onClick={() => saveM.mutate()} disabled={saveM.isPending}>
                {saveM.isPending ? "Saving…" : "Save"}
              </button>
            </div>

            <div className="small" style={{ marginTop: 10 }}>Rubric JSON (editable)</div>
            <textarea
              className="input"
              style={{ width: "100%", minHeight: 240, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
            />
            {saveM.isError && <div style={{ marginTop: 8 }}>{(saveM.error as Error).message}</div>}
          </>
        )}
      </div>

      <div className="card">
        <h3>Submissions</h3>
        {subsQ.isLoading && <div>Loading…</div>}
        {subsQ.isError && <div>{subsQ.error.message}</div>}
        {subsQ.data && subsQ.data.length === 0 && <div className="small">No submissions indexed yet.</div>}
        {subsQ.data && subsQ.data.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>Assignment</th>
                <th>IFC</th>
                <th>BCFZIP</th>
                <th>Extracted</th>
              </tr>
            </thead>
            <tbody>
              {subsQ.data.map((s) => (
                <tr key={s.id}>
                  <td>{s.assignment_no}</td>
                  <td className="small">{s.ifc_path ?? "-"}</td>
                  <td className="small">{s.bcfzip_path ?? "-"}</td>
                  <td className="small">{s.extracted_dir ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}