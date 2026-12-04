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

// ============================================================
// RESPONSE NORMALIZATION
// ============================================================

const normalizeLesson = (lesson = {}) => ({
  ...lesson,
  locked: lesson.isLocked === true || lesson.locked === true,
  completed: lesson.isCompleted === true || lesson.completed === true,
});

const normalizeModule = (module = {}) => ({
  ...module,
  locked: module.isLocked === true || module.locked === true,
  lessons: (module.lessons || []).map(normalizeLesson),
});

const normalizeCurriculum = (result = {}) => {
  const modules = Array.isArray(result.curriculum)
    ? result.curriculum.map(normalizeModule)
    : Array.isArray(result.modules)
      ? result.modules.map(normalizeModule)
      : [];

  const resumeLesson =
    result.resumeLesson && typeof result.resumeLesson === "object"
      ? result.resumeLesson
      : null;

  const progress =
    typeof result.progress === "object" && result.progress !== null
      ? (result.progress.percentage ?? 0)
      : Number(result.progress ?? 0);

  return {
    ...result,
    modules,
    resumeLessonId: result.resumeLessonId || resumeLesson?._id || null,
    completedLessons: Number(
      result.completedLessons ??
        result.progress?.completedLessons ??
        result.enrollment?.totalLessonsCompleted ??
        0,
    ),
    totalLessons: Number(
      result.totalLessons ??
        result.progress?.totalLessons ??
        result.course?.totalLessons ??
        0,
    ),
    progress,
    liveClasses: Array.isArray(result.liveClasses) ? result.liveClasses : [],
  };
};

// ============================================================
// SIDEBAR
// ============================================================

function CurriculumSidebar({ modules = [], activeLessonId, onSelect }) {
  return (
    <div className="bg-surface border border-border rounded-2xl p-3 space-y-4">
      {modules.map((module) => (
        <div key={module._id}>
          <div className="px-2 mb-1">
            <p className="text-xs font-bold text-text">{module.title}</p>

            {module.locked && (
              <p className="text-[10px] text-yellow-500 mt-0.5">
                🔒 {module.lockedMessage || "This module is locked."}
              </p>
            )}
          </div>

          <div className="space-y-0.5">
            {(module.lessons || []).map((lesson) => {
              const active = lesson._id === activeLessonId;
              const locked = lesson.locked || module.locked;

              return (
                <button
                  key={lesson._id}
                  type="button"
                  disabled={locked}
                  onClick={() => onSelect(lesson)}
                  className={`w-full text-left flex items-center gap-2 rounded-xl px-2 py-2 text-xs transition ${
                    active
                      ? "bg-accent/10 text-accent font-semibold"
                      : locked
                        ? "text-muted/60 cursor-not-allowed"
                        : "text-muted hover:bg-surfaceHigh hover:text-text"
                  }`}
                >
                  <span className="w-4 shrink-0 text-center">
                    {locked ? "🔒" : lesson.completed ? "✓" : "○"}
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

            {(!module.lessons || module.lessons.length === 0) && (
              <p className="px-2 py-1 text-[11px] text-muted">
                No published lessons yet.
              </p>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

// ============================================================
// LIVE CLASSES
// ============================================================

function LiveClassesPanel({ liveClasses = [] }) {
  if (!liveClasses.length) return null;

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

// ============================================================
// LOADING
// ============================================================

function LessonPlayerSkeleton() {
  return (
    <div className="space-y-4">
      {[...Array(3)].map((_, index) => (
        <SkeletonCard key={index} />
      ))}
    </div>
  );
}

// ============================================================
// PAGE
// ============================================================

export default function LessonPlayer() {
  const { id: courseId, lessonId } = useParams();
  const navigate = useNavigate();

  // ----------------------------------------------------------
  // STATE
  // ----------------------------------------------------------

  const [curriculum, setCurriculum] = useState(null);
  const [loadingCurriculum, setLoadingCurriculum] = useState(true);
  const [curriculumError, setCurriculumError] = useState("");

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

    const loadCurriculum = async () => {
      setLoadingCurriculum(true);
      setCurriculumError("");
      setCurriculum(null);
      setLessonData(null);
      setLessonError("");

      try {
        if (!courseId) {
          throw new Error("Course ID is missing.");
        }

        const response = await getCurriculum(courseId);

        if (!mounted) return;

        const result = getResponseData(response);

        if (!result || typeof result !== "object") {
          throw new Error("Invalid course curriculum response.");
        }

        const normalized = normalizeCurriculum(result);

        if (!Array.isArray(normalized.modules)) {
          throw new Error("Course modules could not be loaded.");
        }

        setCurriculum(normalized);
      } catch (error) {
        if (!mounted) return;

        setCurriculumError(
          error.response?.data?.message ||
            error.message ||
            "Could not load this course.",
        );
      } finally {
        if (mounted) {
          setLoadingCurriculum(false);
        }
      }
    };

    loadCurriculum();

    return () => {
      mounted = false;
    };
  }, [courseId]);

  // ----------------------------------------------------------
  // FLATTEN CURRICULUM
  // ----------------------------------------------------------

  const flatLessons = useMemo(() => {
    return (curriculum?.modules || []).flatMap((module) =>
      (module.lessons || []).map((lesson) => ({
        ...lesson,
        moduleId: module._id,
        moduleTitle: module.title,
        moduleLocked: module.locked === true,
        moduleLockedMessage: module.lockedMessage || null,
      })),
    );
  }, [curriculum]);

  // ----------------------------------------------------------
  // ACTIVE LESSON
  // ----------------------------------------------------------

  const activeLesson = useMemo(() => {
    return flatLessons.find((lesson) => lesson._id === lessonId) || null;
  }, [flatLessons, lessonId]);

  // ----------------------------------------------------------
  // FIRST UNLOCKED LESSON
  // ----------------------------------------------------------

  const firstUnlockedLesson = useMemo(() => {
    return (
      flatLessons.find((lesson) => !lesson.locked && !lesson.moduleLocked) ||
      null
    );
  }, [flatLessons]);

  // ----------------------------------------------------------
  // RESUME LESSON
  // ----------------------------------------------------------

  const startLessonId =
    curriculum?.resumeLessonId || firstUnlockedLesson?._id || null;

  // ----------------------------------------------------------
  // START ROUTE REDIRECT
  // ----------------------------------------------------------

  useEffect(() => {
    if (!isStart || !curriculum || !startLessonId) {
      return;
    }

    navigate(`/student/courses/${courseId}/lesson/${startLessonId}`, {
      replace: true,
    });
  }, [isStart, curriculum, startLessonId, courseId, navigate]);

  // ----------------------------------------------------------
  // LOAD INDIVIDUAL LESSON
  // ----------------------------------------------------------

  useEffect(() => {
    if (isStart || !curriculum || !lessonId) {
      return undefined;
    }

    let mounted = true;

    setLessonData(null);
    setLessonError("");

    // The requested lesson must belong to this course.
    if (!activeLesson) {
      setLoadingLesson(false);
      setLessonError("This lesson is not available in this course.");

      return undefined;
    }

    // Do not request locked lessons.
    if (activeLesson.locked || activeLesson.moduleLocked) {
      setLoadingLesson(false);
      return undefined;
    }

    const loadLesson = async () => {
      setLoadingLesson(true);

      try {
        const response = await getLesson(lessonId);

        if (!mounted) return;

        const result = getResponseData(response);

        if (!result?.lesson) {
          throw new Error("Lesson information was not returned.");
        }

        setLessonData({
          lesson: result.lesson,
          progress: result.progress || null,
          completed: Boolean(
            result.progress?.isCompleted || activeLesson.completed,
          ),
        });
      } catch (error) {
        if (!mounted) return;

        setLessonError(
          error.response?.data?.message ||
            error.message ||
            "Could not load this lesson.",
        );
      } finally {
        if (mounted) {
          setLoadingLesson(false);
        }
      }
    };

    loadLesson();

    return () => {
      mounted = false;
    };
  }, [lessonId, isStart, curriculum, activeLesson]);

  // ----------------------------------------------------------
  // NAVIGATE TO LESSON
  // ----------------------------------------------------------

  const goToLesson = useCallback(
    (lesson) => {
      if (!lesson?._id || lesson.locked || lesson.moduleLocked) {
        return;
      }

      navigate(`/student/courses/${courseId}/lesson/${lesson._id}`);
    },
    [courseId, navigate],
  );

  // ----------------------------------------------------------
  // NEXT UNLOCKED LESSON
  // ----------------------------------------------------------

  const nextLesson = useMemo(() => {
    const currentIndex = flatLessons.findIndex(
      (lesson) => lesson._id === lessonId,
    );

    if (currentIndex === -1) return null;

    return (
      flatLessons
        .slice(currentIndex + 1)
        .find((lesson) => !lesson.locked && !lesson.moduleLocked) || null
    );
  }, [flatLessons, lessonId]);

  // ----------------------------------------------------------
  // MARK LESSON COMPLETE
  // ----------------------------------------------------------

  const markComplete = useCallback(
    async ({ silent = false } = {}) => {
      if (completing || !lessonData || lessonData.completed) {
        return;
      }

      const currentId = lessonData.lesson._id;

      setCompleting(true);

      try {
        const response = await completeLesson(currentId);
        const result = getResponseData(response);

        // Update active lesson state.
        setLessonData((current) => {
          if (!current || current.lesson._id !== currentId) {
            return current;
          }

          return {
            ...current,
            completed: true,
            progress: current.progress
              ? {
                  ...current.progress,
                  isCompleted: true,
                }
              : current.progress,
          };
        });

        // Update curriculum completion state.
        setCurriculum((current) => {
          if (!current) return current;

          const modules = current.modules.map((module) => ({
            ...module,
            lessons: (module.lessons || []).map((lesson) =>
              lesson._id === currentId
                ? {
                    ...lesson,
                    completed: true,
                    isCompleted: true,
                  }
                : lesson,
            ),
          }));

          const completedLessons = modules
            .flatMap((module) => module.lessons || [])
            .filter((lesson) => lesson.completed).length;

          const totalLessons = modules.reduce(
            (total, module) => total + (module.lessons || []).length,
            0,
          );

          return {
            ...current,
            modules,
            completedLessons,
            totalLessons,
            progress:
              result?.courseProgress?.percentage ??
              result?.courseProgress ??
              (totalLessons > 0
                ? Math.round((completedLessons / totalLessons) * 100)
                : 0),
          };
        });

        toast.success(
          result?.courseCompleted
            ? "Course completed! 🎉"
            : "Lesson completed!",
        );
      } catch (error) {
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

  // ==========================================================
  // RENDER: LOADING
  // ==========================================================

  if (loadingCurriculum || (isStart && curriculum && startLessonId)) {
    return <LessonPlayerSkeleton />;
  }

  // ==========================================================
  // RENDER: CURRICULUM ERROR
  // ==========================================================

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

  // ==========================================================
  // RENDER: NO CURRICULUM
  // ==========================================================

  if (!curriculum) {
    return (
      <EmptyState
        icon="📚"
        title="Course curriculum unavailable"
        message="The course curriculum could not be loaded."
        action={() => navigate(`/student/courses/${courseId}`)}
        actionLabel="Back to course"
      />
    );
  }

  // ==========================================================
  // RENDER: NO AVAILABLE LESSONS
  // ==========================================================

  if (!firstUnlockedLesson) {
    return (
      <div className="space-y-5 fi">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <button
              type="button"
              onClick={() => navigate(`/student/courses/${courseId}`)}
              className="text-xs text-muted hover:text-text transition"
            >
              ← Back to course
            </button>

            <h1 className="dsp text-lg font-bold text-text mt-1">
              {curriculum.course?.title || "Course lessons"}
            </h1>
          </div>
        </div>

        <EmptyState
          icon="📚"
          title="No lessons available yet"
          message={
            curriculum.totalLessons === 0
              ? "This course does not currently have any published lessons available to students. Please check back later."
              : "There are no unlocked lessons in this course right now. If you are paying in installments, complete your next payment to unlock additional content."
          }
          action={() => navigate(`/student/courses/${courseId}`)}
          actionLabel="Back to course"
        />

        <CurriculumSidebar
          modules={curriculum.modules}
          activeLessonId={lessonId}
          onSelect={goToLesson}
        />
      </div>
    );
  }

  // ==========================================================
  // LOCKED LESSON
  // ==========================================================

  const lockedModule =
    activeLesson?.locked || activeLesson?.moduleLocked
      ? curriculum.modules.find((module) =>
          (module.lessons || []).some((lesson) => lesson._id === lessonId),
        )
      : null;

  // ==========================================================
  // RENDER
  // ==========================================================

  return (
    <div className="space-y-5 fi">
      {/* HEADER */}

      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => navigate(`/student/courses/${courseId}`)}
            className="text-xs text-muted hover:text-text transition"
          >
            ← Back to course
          </button>

          <h1 className="dsp text-lg font-bold text-text mt-1 truncate">
            {curriculum.course?.title || "Course lessons"}
          </h1>
        </div>

        <div className="w-full sm:w-64">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="text-muted">
              {curriculum.completedLessons} of {curriculum.totalLessons} lessons
            </span>

            <span className="font-semibold text-text">
              {Number(curriculum.progress || 0)}%
            </span>
          </div>

          <ProgressBar
            value={Number(curriculum.progress || 0)}
            max={100}
            height="sm"
          />
        </div>
      </div>

      {/* CONTENT LAYOUT */}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        {/* MAIN CONTENT */}

        <div className="lg:col-span-2 space-y-4 min-w-0">
          {lockedModule ? (
            <div className="bg-surface border border-yellow-500/30 rounded-2xl p-8 text-center">
              <p className="text-3xl mb-2">🔒</p>

              <h2 className="dsp text-sm font-bold text-text">
                {activeLesson?.title || "Locked lesson"}
              </h2>

              <p className="text-xs text-muted mt-1">
                {lockedModule.lockedMessage ||
                  activeLesson?.moduleLockedMessage ||
                  "This lesson is currently locked."}
              </p>

              <button
                type="button"
                onClick={() => navigate(`/student/courses/${courseId}`)}
                className="mt-4 bg-accent hover:bg-accent/90 text-white font-semibold px-5 py-2.5 rounded-xl text-xs transition"
              >
                View course and payment options
              </button>
            </div>
          ) : loadingLesson ? (
            <SkeletonCard />
          ) : lessonError ? (
            <div className="bg-surface border border-border rounded-2xl p-8 text-center">
              <p className="text-sm text-muted">{lessonError}</p>

              <button
                type="button"
                onClick={() => navigate(`/student/courses/${courseId}`)}
                className="mt-4 text-xs font-semibold text-accent"
              >
                Back to course
              </button>
            </div>
          ) : lessonData ? (
            <>
              {/* LESSON TITLE */}

              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <p className="text-[11px] text-muted mb-1">
                    {activeLesson?.moduleTitle}
                  </p>

                  <h2 className="dsp text-xl font-bold text-text">
                    {lessonData.lesson.title}
                  </h2>
                </div>

                {lessonData.completed && (
                  <span className="text-xs font-semibold text-green">
                    ✓ Completed
                  </span>
                )}
              </div>

              {/* LESSON CONTENT */}

              <LessonContent
                key={lessonData.lesson._id}
                lesson={lessonData.lesson}
                progress={lessonData.progress}
                completed={lessonData.completed}
                onWatchedEnough={() => markComplete({ silent: true })}
              />

              {/* LESSON ACTIONS */}

              <div className="flex items-center justify-between gap-3 flex-wrap pt-2">
                {!lessonData.completed ? (
                  <button
                    type="button"
                    onClick={() => markComplete()}
                    disabled={completing}
                    className="bg-accent hover:bg-accent/90 text-white font-semibold px-5 py-2.5 rounded-xl text-sm transition disabled:opacity-50"
                  >
                    {completing ? "Saving..." : "Mark as complete"}
                  </button>
                ) : (
                  <span className="text-xs font-semibold text-green">
                    ✓ Lesson completed
                  </span>
                )}

                {nextLesson && (
                  <button
                    type="button"
                    onClick={() => goToLesson(nextLesson)}
                    className="border border-border text-text hover:border-accent hover:text-accent font-semibold px-5 py-2.5 rounded-xl text-sm transition"
                  >
                    Next lesson →
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="bg-surface border border-border rounded-2xl p-8 text-center">
              <p className="text-sm text-muted">
                Select a lesson from the curriculum to begin.
              </p>
            </div>
          )}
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
