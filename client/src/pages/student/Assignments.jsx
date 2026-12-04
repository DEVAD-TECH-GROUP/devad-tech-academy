import { useEffect, useState } from "react";
import { getMyAssignments } from "../../services/student/assignmentService";
import Badge from "../../components/common/Badge";
import EmptyState from "../../components/common/EmptyState";
import { SkeletonCard } from "../../components/common/Skeleton";
import { formatDate } from "../../utils/formatDate";
import { useNavigate } from "react-router-dom";
import Modal from "../../components/common/Modal";
import Textarea from "../../components/common/Textarea";
import { submitAssignment } from "../../services/student/assignmentService";
import { toast } from "react-hot-toast";

export default function Assignments() {
  const navigate = useNavigate();
  const [assignments, setAssignments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [content, setContent] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    getMyAssignments()
      .then((r) => setAssignments(r.data.data || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleSubmit = async () => {
    if (!content.trim()) return toast.error("Please write your submission");
    setSubmitting(true);
    try {
      await submitAssignment(selected._id, { content });
      toast.success("Assignment submitted! 🎉");
      setAssignments((a) =>
        a.map((x) =>
          x._id === selected._id
            ? { ...x, submission: { status: "submitted" } }
            : x,
        ),
      );
      setSelected(null);
      setContent("");
    } catch (err) {
      toast.error(err.response?.data?.message || "Submission failed");
    } finally {
      setSubmitting(false);
    }
  };

  const statusVariant = (s) =>
    ({ submitted: "blue", graded: "green", pending: "yellow" })[s] || "default";

  if (loading)
    return (
      <div className="space-y-3">
        {[...Array(5)].map((_, i) => (
          <SkeletonCard key={i} />
        ))}
      </div>
    );

  return (
    <div className="space-y-5 fi">
      <h1 className="dsp text-xl font-bold text-text">Assignments</h1>

      {assignments.length === 0 ? (
        <EmptyState
          icon="📝"
          title="No assignments"
          message="You have no pending assignments"
        />
      ) : (
        <div className="space-y-3">
          {assignments.map((a) => {
            const status = a.submission?.status || "pending";
            const isLate = new Date() > new Date(a.dueDate);
            return (
              <div
                key={a._id}
                className="bg-surface border border-border rounded-2xl p-4 fi"
              >
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-text mb-1">
                      {a.title}
                    </p>
                    <p className="text-xs text-muted mb-2">{a.course?.title}</p>
                    <div className="flex flex-wrap gap-2">
                      <Badge variant={statusVariant(status)}>{status}</Badge>
                      {isLate && status === "pending" && (
                        <Badge variant="red">Overdue</Badge>
                      )}
                      <span className="text-xs text-muted">
                        Due: {formatDate(a.dueDate)}
                      </span>
                    </div>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    {status === "graded" && (
                      <button
                        onClick={() =>
                          navigate(`/student/assignments/${a._id}/feedback`)
                        }
                        className="text-xs bg-green/10 text-green border border-green/20 px-3 py-1.5 rounded-xl hover:bg-green/20 transition"
                      >
                        View Feedback
                      </button>
                    )}
                    {status === "pending" && (
                      <button
                        onClick={() => setSelected(a)}
                        className="text-xs bg-accent hover:bg-accent/90 text-white px-3 py-1.5 rounded-xl transition"
                      >
                        Submit
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={!!selected}
        onClose={() => setSelected(null)}
        title={selected?.title}
        size="md"
      >
        <p className="text-xs text-muted mb-3">{selected?.description}</p>
        <Textarea
          label="Your Submission"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Write your answer here..."
          rows={6}
          required
        />
        <div className="flex gap-3 mt-4">
          <button
            onClick={() => setSelected(null)}
            className="flex-1 bg-surfaceHigh border border-border text-text text-sm py-2.5 rounded-xl hover:border-accent/40 transition"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={submitting}
            className="flex-1 bg-accent hover:bg-accent/90 text-white text-sm font-semibold py-2.5 rounded-xl transition disabled:opacity-50"
          >
            {submitting ? "Submitting..." : "Submit"}
          </button>
        </div>
      </Modal>
    </div>
  );
}
