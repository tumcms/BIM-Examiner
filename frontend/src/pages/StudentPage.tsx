import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { Link } from "react-router-dom";

export function StudentsPage() {
  const [q, setQ] = useState("");
  const [semester, setSemester] = useState("");
  const queryClient = useQueryClient();

  const semestersQuery = useQuery({
    queryKey: ["semesters"],
    queryFn: api.semesters,
  });

  const studentsQuery = useQuery({
    queryKey: ["students", q, semester],
    queryFn: () => api.students(q || undefined, semester || undefined),
  });

  const rows = useMemo(() => studentsQuery.data ?? [], [studentsQuery.data]);

  async function handleDelete(id: number, name: string) {
    if (!confirm(`Delete student "${name}" and all their submissions / evaluations?`)) return;
    try {
      await api.deleteStudent(id);
      queryClient.invalidateQueries({ queryKey: ["students"] });
      queryClient.invalidateQueries({ queryKey: ["semesters"] });
    } catch (e: any) {
      alert(e?.message ?? String(e));
    }
  }

  async function handleDeleteSemester() {
    if (!semester) return;
    const count = rows.length;
    if (!confirm(`Delete all ${count} student(s) in semester "${semester}" including their submissions and evaluations?`)) return;
    try {
      const res = await api.deleteStudentsBySemester(semester);
      setSemester("");
      queryClient.invalidateQueries({ queryKey: ["students"] });
      queryClient.invalidateQueries({ queryKey: ["semesters"] });
      alert(`Deleted ${res.deleted} student(s).`);
    } catch (e: any) {
      alert(e?.message ?? String(e));
    }
  }

  return (
    <div>
      <h1>Students</h1>

      <div className="card row" style={{ flexWrap: "wrap", gap: 8 }}>
        <input
          className="input"
          placeholder="Search name / email / matriculation…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          style={{ flex: 1, minWidth: 240 }}
        />
        <select
          className="input"
          value={semester}
          onChange={(e) => setSemester(e.target.value)}
          style={{ minWidth: 160 }}
        >
          <option value="">All semesters</option>
          {(semestersQuery.data ?? []).map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        {semester && (
          <button
            className="btn btn--danger"
            onClick={handleDeleteSemester}
          >
            Delete all in "{semester}"
          </button>
        )}
      </div>

      <div className="card">
        {studentsQuery.isLoading && <div>Loading…</div>}
        {studentsQuery.isError && <div>{studentsQuery.error.message}</div>}
        {!studentsQuery.isLoading && !studentsQuery.isError && (
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Matriculation</th>
                <th>Email</th>
                <th>Semester</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td><Link to={`/students/${s.id}`}>{s.full_name}</Link></td>
                  <td>{s.matriculation_id ?? "-"}</td>
                  <td>{s.email ?? "-"}</td>
                  <td>{s.semester ?? "-"}</td>
                  <td>
                    <button
                      className="btn btn--danger"
                      style={{ padding: "2px 10px", fontSize: "0.8rem" }}
                      onClick={() => handleDelete(s.id, s.full_name)}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}