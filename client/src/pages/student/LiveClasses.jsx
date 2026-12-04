import { useEffect, useState } from "react";
import {
  getMyLiveClasses,
  joinLiveClass,
} from "../../services/student/liveClassService";
import Badge from "../../components/common/Badge";
import EmptyState from "../../components/common/EmptyState";
import { SkeletonCard } from "../../components/common/Skeleton";
import { formatDate, formatTime } from "../../utils/formatDate";
import { toast } from "react-hot-toast";

export default function LiveClasses() {
  const [classes, setClasses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(null);

  useEffect(() => {
    getMyLiveClasses()
      .then((r) => setClasses(r.data.data || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleJoin = async (id) => {
    setJoining(id);
    try {
      const r = await joinLiveClass(id);
      window.open(r.data.data.roomUrl, "_blank");
    } catch (err) {
      toast.error(err.response?.data?.message || "Cannot join class");
    } finally {
      setJoining(null);
    }
  };

  const statusVariant = (s) =>
    ({ live: "green", scheduled: "blue", ended: "default" })[s] || "default";

  if (loading)
    return (
      <div className="space-y-3">
        {[...Array(4)].map((_, i) => (
          <SkeletonCard key={i} />
        ))}
      </div>
    );

  return (
    <div className="space-y-5 fi">
      <h1 className="dsp text-xl font-bold text-text">Live Classes</h1>
      {classes.length === 0 ? (
        <EmptyState
          icon="📡"
          title="No live classes"
          message="No live classes scheduled for your courses"
        />
      ) : (
        <div className="space-y-3">
          {classes.map((c) => (
            <div
              key={c._id}
              className="bg-surface border border-border rounded-2xl p-4 fi"
            >
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <p className="text-sm font-semibold text-text">{c.title}</p>
                    <Badge variant={statusVariant(c.status)}>{c.status}</Badge>
                    {c.status === "live" && (
                      <span className="flex items-center gap-1 text-xs text-green">
                        <span className="w-1.5 h-1.5 bg-green rounded-full animate-pulse" />
                        LIVE
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted mb-1">{c.course?.title}</p>
                  <p className="text-xs text-muted">
                    👨‍🏫 {c.instructor?.firstName} {c.instructor?.lastName}
                  </p>
                  {c.scheduledAt && (
                    <p className="text-xs text-muted mt-1">
                      📅 {formatDate(c.scheduledAt)} at{" "}
                      {formatTime(c.scheduledAt)}
                    </p>
                  )}
                </div>
                <div className="flex gap-2 shrink-0">
                  {c.status === "live" && (
                    <button
                      onClick={() => handleJoin(c._id)}
                      disabled={joining === c._id}
                      className="text-xs bg-green/10 text-green border border-green/20 px-3 py-1.5 rounded-xl hover:bg-green/20 transition disabled:opacity-50"
                    >
                      {joining === c._id ? "Joining..." : "Join Now"}
                    </button>
                  )}
                  {c.status === "ended" && c.recording?.url && (
                    <a
                      href={c.recording.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs bg-accent/10 text-accent border border-accent/20 px-3 py-1.5 rounded-xl hover:bg-accent/20 transition"
                    >
                      Watch Recording
                    </a>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
