import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-hot-toast";

import {
  getCurriculum,
  getLesson,
  completeLesson,
} from "../../../services/student/lessonService";

import ProgressBar from "../../../components/common/ProgressBar";
import EmptyState from "../../../components/common/EmptyState";
import { SkeletonCard } from "../../../components/common/Skeleton";

import { getResponseData } from "../../../utils/courseHelpers";
import { formatDate, formatTime } from "../../../utils/formatDate";

import LessonContent from "./LessonContent";

// ------------------------------------------------------------
// SIDEBAR
// ------------------------------------------------------------

function CurriculumSidebar({ modules, activeLessonId, onSelect }) {
  return (
    <div className="bg-surface border border-border rounded-2xl p-3 space-y-4">
      {modules.map((module) => (
        <div key={module._id}>
          <div className="px-2 mb-1">
            <p className="text-xs font-bold text-text">{module.title}</p>

            {module.locked && (
              <p className="text-[10px] text-yellow-500 mt-0.5">
                🔒 {module.lockedMessage}
              </p>
            )}
          </div>

          <div className="space-y-0.5">
            {module.lessons.map((lesson) => {
              const active = lesson._id === activeLessonId;

              return (
                <button
                  key={lesson._id}
                  type="button"
                  onClick={() => onSelect(lesson)}
                  className={`w-full text-left flex items-center gap-2 rounded-xl px-2 py-2 text-xs transition ${
                    active
                      ? "bg-accent/10 text-accent font-semibold"
                      : lesson.locked
                        ? "text-muted/60 hover:bg-surfaceHigh"
                        : "text-muted hover:bg-surfaceHigh hover:text-text"
                  }`}
                >
                  <span className="w-4 shrink-0 text-center">
                    {lesson.locked ? "🔒" : lesson.completed ? "✓" : "○"}
                  </span>

                  <span className="flex-1 truncate">{lesson.title}</span>

                  {lesson.type && (
                    <span className="text-[10px] uppercase text-muted shrink-0">
                      {lesson.type}
                    </span>
                  )}
                </button>
              );
            })}

            {module.lessons.length === 0 && (
              <p className="px-2 py-1 text-[11px] text-muted">
                No lessons yet.
              </p>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function LiveClassesPanel({ liveClasses }) {
  if (!liveClasses?.length) return null;

  return (
    <div className="bg-surface border border-border rounded-2xl p-3">
      <h3 className="dsp text-xs font-bold text-text mb-2 px-2">
        Live classes for this course
      </h3>

      <div className="space-y-2">
        {liveClasses.map((liveClass) => (
          <Link
            key={liveClass._id}
            to={`/student/live-classes/${liveClass._id}/classroom`}
            className="block bg-background border border-border rounded-xl px-3 py-2 hover:border-accent transition"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-text truncate">
                {liveClass.title}
              </p>

              {liveClass.status === "live" && (
                <span className="text-[10px] font-bold text-green shrink-0">
                  ● LIVE
                </span>
              )}
            </div>

            {liveClass.scheduledAt && (
              <p className="text-[11px] text-muted mt-0.5">
                {formatDate(liveClass.scheduledAt)} at{" "}
                {formatTime(liveClass.scheduledAt)}
              </p>
            )}
          </Link>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// PAGE
// ------------------------------------------------------------

export default function LessonPlayer() {
  const { id: courseId, lessonId } = useParams();
  const navigate = useNavigate();

  const [curriculum, setCurriculum] = useState(null);
  const [loadingCurriculum, setLoadingCurriculum] = useState(true);
  const [curriculumError, setCurriculumError] = useState("");

  // { lesson, progress, completed }
  const [lessonData, setLessonData] = useState(null);
  const [loadingLesson, setLoadingLesson] = useState(false);
  const [lessonError, setLessonError] = useState("");

  const [completing, setCompleting] = useState(false);

  const isStart = lessonId === "start";

  // ----------------------------------------------------------
  // LOAD CURRICULUM
  // ----------------------------------------------------------

  useEffect(() => {
    let mounted = true;

    setLoadingCurriculum(true);
    setCurriculumError("");

    getCurriculum(courseId)
      .then((response) => {
        if (mounted) setCurriculum(getResponseData(response));
      })
      .catch((error) => {
        if (mounted) {
          setCurriculumError(
            error.response?.data?.message || "Could not load this course.",
          );
        }
      })
      .finally(() => {
        if (mounted) setLoadingCurriculum(false);
      });

    return () => {
      mounted = false;
    };
  }, [courseId]);

  const flatLessons = useMemo(
    () => (curriculum?.modules || []).flatMap((module) => module.lessons),
    [curriculum],
  );

  const activeLesson = flatLessons.find((lesson) => lesson._id === lessonId);

  // ----------------------------------------------------------
  // "start" → redirect to the resume lesson
  // ----------------------------------------------------------

  useEffect(() => {
    if (!isStart || !curriculum?.resumeLessonId) return;

    navigate(
      `/student/courses/${courseId}/lesson/${curriculum.resumeLessonId}`,
      { replace: true },
    );
  }, [isStart, curriculum, courseId, navigate]);

  // ----------------------------------------------------------
  // LOAD LESSON
  // ----------------------------------------------------------

  useEffect(() => {
    if (isStart || !curriculum) return undefined;

    setLessonData(null);
    setLessonError("");

    // Locked lessons are never requested.
    if (activeLesson?.locked) return undefined;

    let mounted = true;

    setLoadingLesson(true);

    getLesson(lessonId)
      .then((response) => {
        if (!mounted) return;

        const data = getResponseData(response);

        setLessonData({
          lesson: data.lesson,
          progress: data.progress,
          completed: Boolean(data.progress?.isCompleted),
        });
      })
      .catch((error) => {
        if (mounted) {
          setLessonError(
            error.response?.data?.message || "Could not load this lesson.",
          );
        }
      })
      .finally(() => {
        if (mounted) setLoadingLesson(false);
      });

    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessonId, isStart, Boolean(curriculum)]);

  // ----------------------------------------------------------
  // ACTIONS
  // ----------------------------------------------------------

  const goToLesson = useCallback(
    (lesson) => {
      navigate(`/student/courses/${courseId}/lesson/${lesson._id}`);
    },
    [courseId, navigate],
  );

  const nextLesson = useMemo(() => {
    const index = flatLessons.findIndex((lesson) => lesson._id === lessonId);

    if (index === -1) return null;

    return (
      flatLessons.slice(index + 1).find((lesson) => !lesson.locked) || null
    );
  }, [flatLessons, lessonId]);

  const markComplete = useCallback(
    async ({ silent = false } = {}) => {
      if (completing || !lessonData || lessonData.completed) return;

      const currentId = lessonData.lesson._id;

      setCompleting(true);

      try {
        const response = await completeLesson(currentId);
        const result = getResponseData(response);

        setLessonData((current) =>
          current && current.lesson._id === currentId
            ? { ...current, completed: true }
            : current,
        );

        setCurriculum((current) => {
          if (!current) return current;

          const modules = current.modules.map((module) => ({
            ...module,
            lessons: module.lessons.map((lesson) =>
              lesson._id === currentId
                ? { ...lesson, completed: true }
                : lesson,
            ),
          }));

          return {
            ...current,
            modules,
            progress: result.courseProgress ?? current.progress,
            completedLessons: modules
              .flatMap((module) => module.lessons)
              .filter((lesson) => lesson.completed).length,
          };
        });

        toast.success(
          result.courseCompleted ? "Course completed! 🎉" : "Lesson completed",
        );
      } catch (error) {
        // Auto-completion failures stay quiet; the button still works.
        if (!silent) {
          toast.error(
            error.response?.data?.message || "Could not complete this lesson.",
          );
        }
      } finally {
        setCompleting(false);
      }
    },
    [completing, lessonData],
  );

  // ----------------------------------------------------------
  // RENDER STATES
  // ----------------------------------------------------------

  if (loadingCurriculum || (isStart && curriculum?.resumeLessonId)) {
    return (
      <div className="space-y-4">
        {[...Array(3)].map((_, index) => (
          <SkeletonCard key={index} />
        ))}
      </div>
    );
  }

  if (curriculumError) {
    return (
      <EmptyState
        icon="🔒"
        title="You can't open this course yet"
        message={curriculumError}
        action={() => navigate(`/student/courses/${courseId}`)}
        actionLabel="Back to course"
      />
    );
  }

  if (!curriculum || flatLessons.length === 0 || !curriculum.resumeLessonId) {
    return (
      <EmptyState
        icon="📚"
        title="No lessons available yet"
        message="There are no unlocked lessons in this course right now."
        action={() => navigate(`/student/courses/${courseId}`)}
        actionLabel="Back to course"
      />
    );
  }

  const lockedModule = activeLesson?.locked
    ? curriculum.modules.find((module) =>
        module.lessons.some((lesson) => lesson._id === activeLesson._id),
      )
    : null;

  // ----------------------------------------------------------
  // RENDER
  // ----------------------------------------------------------

  return (
    <div className="space-y-5 fi">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <button
            onClick={() => navigate(`/student/courses/${courseId}`)}
            className="text-xs text-muted hover:text-text transition"
          >
            ← Back to course
          </button>

          <h1 className="dsp text-lg font-bold text-text mt-1 truncate">
            {curriculum.course?.title}
          </h1>
        </div>

        <div className="w-full sm:w-64">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="text-muted">
              {curriculum.completedLessons} of {curriculum.totalLessons} lessons
            </span>

            <span className="font-semibold text-text">
              {curriculum.progress}%
            </span>
          </div>

          <ProgressBar value={curriculum.progress} max={100} height="sm" />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        {/* MAIN */}

        <div className="lg:col-span-2 space-y-4 min-w-0">
          {lockedModule ? (
            <div className="bg-surface border border-yellow-500/30 rounded-2xl p-8 text-center">
              <p className="text-3xl mb-2">🔒</p>

              <h2 className="dsp text-sm font-bold text-text">
                {activeLesson.title}
              </h2>

              <p className="text-xs text-muted mt-1">
                {lockedModule.lockedMessage}
              </p>

              <button
                onClick={() => navigate(`/student/courses/${courseId}`)}
                className="mt-4 bg-accent hover:bg-accent/90 text-white font-semibold px-5 py-2.5 rounded-xl text-xs transition"
              >
                Pay next installment
              </button>
            </div>
          ) : loadingLesson ? (
            <SkeletonCard />
          ) : lessonError ? (
            <div className="bg-surface border border-border rounded-2xl p-8 text-center">
              <p className="text-sm text-muted">{lessonError}</p>
            </div>
          ) : lessonData ? (
            <>
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <h2 className="dsp text-xl font-bold text-text">
                  {lessonData.lesson.title}
                </h2>

                {lessonData.completed && (
                  <span className="text-xs font-semibold text-green">
                    ✓ Completed
                  </span>
                )}
              </div>

              <LessonContent
                key={lessonData.lesson._id}
                lesson={lessonData.lesson}
                progress={lessonData.progress}
                completed={lessonData.completed}
                onWatchedEnough={() => markComplete({ silent: true })}
              />

              <div className="flex items-center justify-between gap-3 flex-wrap pt-2">
                {!lessonData.completed ? (
                  <button
                    onClick={() => markComplete()}
                    disabled={completing}
                    className="bg-accent hover:bg-accent/90 text-white font-semibold px-5 py-2.5 rounded-xl text-sm transition disabled:opacity-50"
                  >
                    {completing ? "Saving..." : "Mark as complete"}
                  </button>
                ) : (
                  <span />
                )}

                {nextLesson && (
                  <button
                    onClick={() => goToLesson(nextLesson)}
                    className="border border-border text-text hover:border-accent hover:text-accent font-semibold px-5 py-2.5 rounded-xl text-sm transition"
                  >
                    Next lesson →
                  </button>
                )}
              </div>
            </>
          ) : null}
        </div>

        {/* SIDEBAR */}

        <aside className="lg:col-span-1 space-y-4 lg:sticky lg:top-4">
          <CurriculumSidebar
            modules={curriculum.modules}
            activeLessonId={lessonId}
            onSelect={goToLesson}
          />

          <LiveClassesPanel liveClasses={curriculum.liveClasses} />
        </aside>
      </div>
    </div>
  );
}
