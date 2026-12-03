import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import useAuthStore from "../../store/authStore";
import {
  getDashboardStats,
  getUpcoming,
} from "../../services/student/dashboardService";
import ProgressBar from "../../components/common/ProgressBar";
import { SkeletonCard } from "../../components/common/Skeleton";

export default function Dashboard() {
  const { user } = useAuthStore();
  const navigate = useNavigate();
  const [stats, setStats] = useState(null);
  const [upcoming, setUpcoming] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([getDashboardStats(), getUpcoming()])
      .then(([s, u]) => {
        setStats(s.data.data);
        setUpcoming(u.data.data);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading)
    return (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[...Array(8)].map((_, i) => (
          <SkeletonCard key={i} />
        ))}
      </div>
    );

  const s = stats || {};
  const u = upcoming || {};

  return (
    <div className="space-y-5 fi">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="dsp text-xl font-bold text-text">
            Hey {user?.firstName} 👋
          </h1>
          <p className="text-muted text-sm mt-0.5">
            Keep building — you're on a roll!
          </p>
        </div>
        <button
          onClick={() => navigate("/student/courses")}
          className="bg-accent hover:bg-accent/90 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition"
        >
          Browse Courses
        </button>
      </div>

      {/* XP + Streak */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-surface border border-border rounded-2xl p-4">
          <div className="flex justify-between items-center mb-2">
            <span className="dsp text-sm font-bold text-accent">
              Level {s.level || 1}
            </span>
            <span className="text-xs text-muted">{s.xpPoints || 0} XP</span>
          </div>
          <ProgressBar
            value={(s.xpPoints || 0) % 500}
            max={500}
            color="accent"
            height="md"
          />
        </div>
        <div className="bg-surface border border-border rounded-2xl p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-muted">Daily Streak</p>
            <p className="text-[10px] text-muted">
              Best: {s.longestStreak || 0} days
            </p>
          </div>
          <div className="flex items-center gap-1">
            <span className="text-2xl">🔥</span>
            <span className="dsp text-2xl font-extrabold text-orange">
              {s.currentStreak || 0}
            </span>
          </div>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            icon: "📚",
            label: "Enrolled",
            value: s.totalEnrolled || 0,
            color: "#818CF8",
          },
          {
            icon: "✅",
            label: "Completed",
            value: s.totalCompleted || 0,
            color: "#34D399",
          },
          {
            icon: "🏅",
            label: "Certificates",
            value: s.totalCertificates || 0,
            color: "#FBBF24",
          },
          {
            icon: "🔥",
            label: "Day Streak",
            value: s.currentStreak || 0,
            color: "#FB923C",
          },
        ].map(({ icon, label, value, color }) => (
          <div
            key={label}
            className="bg-surface border border-border rounded-2xl p-4"
          >
            <div className="text-2xl mb-2">{icon}</div>
            <div className="dsp text-2xl font-extrabold" style={{ color }}>
              {value}
            </div>
            <div className="text-xs text-muted mt-1">{label}</div>
          </div>
        ))}
      </div>

      {/* Continue Learning */}
      {s.recentCourses?.length > 0 && (
        <div className="bg-surface border border-border rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="dsp text-sm font-bold text-text">
              Continue Learning
            </h2>
            <button
              onClick={() => navigate("/student/courses")}
              className="text-xs text-accent hover:underline"
            >
              View all
            </button>
          </div>
          <div className="space-y-3">
            {s.recentCourses.slice(0, 3).map((e) => (
              <div
                key={e._id}
                className="flex items-center gap-3 p-3 bg-surfaceHigh rounded-xl cursor-pointer hover:border hover:border-accent/30 transition"
                onClick={() => navigate(`/student/courses/${e.course?._id}`)}
              >
                <div className="w-10 h-10 rounded-lg bg-accentDim flex items-center justify-center shrink-0 text-lg">
                  📚
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-text truncate">
                    {e.course?.title}
                  </p>
                  <ProgressBar
                    value={e.progress || 0}
                    max={100}
                    height="xs"
                    className="mt-1.5"
                  />
                </div>
                <span className="text-xs text-accent shrink-0">
                  {e.progress || 0}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Upcoming */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {[
          {
            title: "📡 Live Classes",
            items: u.liveClasses,
            path: "/student/live-classes",
            color: "#34D399",
          },
          {
            title: "📝 Due Soon",
            items: u.assignments,
            path: "/student/assignments",
            color: "#FBBF24",
          },
          {
            title: "🧠 Quizzes",
            items: u.quizzes,
            path: "/student/quizzes",
            color: "#F472B6",
          },
        ].map(({ title, items, path, color }) => (
          <div
            key={title}
            className="bg-surface border border-border rounded-2xl p-4"
          >
            <h2 className="dsp text-sm font-bold text-text mb-3">{title}</h2>
            {items?.length > 0 ? (
              items.map((item) => (
                <div
                  key={item._id}
                  className="flex items-center gap-2 py-2 border-b border-border/50 last:border-0 cursor-pointer hover:bg-surfaceHigh rounded-lg px-2 -mx-2 transition"
                  onClick={() => navigate(path)}
                >
                  <div
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ background: color }}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-text truncate">
                      {item.title}
                    </p>
                    <p className="text-[10px] text-muted truncate">
                      {item.course?.title}
                    </p>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted text-center py-6">
                Nothing upcoming
              </p>
            )}
          </div>
        ))}
      </div>

      {/* Quick Actions */}
      <div className="bg-surface border border-border rounded-2xl p-4">
        <h2 className="dsp text-sm font-bold text-text mb-3">Quick Actions</h2>
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {[
            ["🏅", "Certs", "/student/certificates"],
            ["⭐", "Achievements", "/student/achievements"],
            ["💬", "Community", "/student/community"],
            ["💳", "Billing", "/student/billing"],
            ["🎁", "Referral", "/student/referral"],
            ["🎧", "Support", "/student/support"],
          ].map(([icon, label, path]) => (
            <button
              key={label}
              onClick={() => navigate(path)}
              className="bg-surfaceHigh border border-border rounded-xl py-3 flex flex-col items-center gap-1.5 text-xs text-muted hover:text-text hover:border-accent/40 transition"
            >
              <span className="text-xl">{icon}</span>
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
