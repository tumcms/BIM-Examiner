import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import type { Student, Submission } from '../lib/api'

export default function SubmissionsPage() {
  const [assignment, setAssignment] = useState<number>(1)
  const [students, setStudents] = useState<Student[]>([])
  const [studentId, setStudentId] = useState<number | null>(null)

  const [subs, setSubs] = useState<Submission[]>([])
  const [msg, setMsg] = useState<string | null>(null)

  const studentOptions = useMemo(() => {
    return [...students].sort((a, b) => a.full_name.localeCompare(b.full_name))
  }, [students])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const sts = await api.students()
        if (cancelled) return
        setStudents(sts)
        setStudentId(sts[0]?.id ?? null)
      } catch (e) {
        if (!cancelled) setMsg(String(e))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (studentId == null) return
    api.studentSubmissions(studentId)
      .then((data) => setSubs(data.filter((s) => s.assignment_no === assignment)))
      .catch((e) => setMsg(String(e)))
  }, [studentId, assignment])

  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Submissions</h2>

      <div className="row" style={{ marginTop: 12, alignItems: 'end' }}>
        <div style={{ width: 160 }}>
          <label className="small">Assignment</label>
          <select className="input" value={assignment} onChange={(e) => setAssignment(Number(e.target.value))}>
            <option value={1}>Assignment 1</option>
            <option value={2}>Assignment 2</option>
            <option value={3}>Assignment 3</option>
          </select>
        </div>

        <div style={{ flex: '1 1 280px' }}>
          <label className="small">Student</label>
          <select className="input" value={studentId ?? ''} onChange={(e) => setStudentId(Number(e.target.value))}>
            {studentOptions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.full_name} {s.matriculation_id ? `(${s.matriculation_id})` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {msg && <div style={{ marginTop: 10 }} className="small">{msg}</div>}

      <div style={{ marginTop: 14, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #e5e7eb' }}>Student</th>
              <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #e5e7eb' }}>Archive</th>
              <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #e5e7eb' }}>Uploaded</th>
            </tr>
          </thead>
          <tbody>
            {subs.map((s) => (
              <tr key={s.id}>
                <td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>
                  {students.find((x) => x.id === s.student_id)?.full_name ?? s.student_id}
                </td>
                <td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>
                  {s.original_archive_path ?? s.ifc_path ?? '—'}
                </td>
                <td style={{ padding: 8, borderBottom: '1px solid #f3f4f6' }}>
                  {new Date(s.created_at).toLocaleString()}
                </td>
              </tr>
            ))}
            {subs.length === 0 && (
              <tr>
                <td colSpan={3} style={{ padding: 8 }}>
                  No submissions yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
