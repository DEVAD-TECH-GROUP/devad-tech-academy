import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "react-hot-toast";

import {
  getLessonVideo,
  saveLessonProgress,
  getResourceDownload,
} from "../../../services/student/lessonService";

import { getResponseData } from "../../../utils/courseHelpers";

const SAVE_INTERVAL_MS = 15000;
const READING_ACTIVITY_WINDOW_MS = 45000;

// ============================================================
// HELPERS
// ============================================================

const formatSize = (bytes) => {
  const size = Number(bytes);

  if (!Number.isFinite(size) || size <= 0) return "";

  if (size < 1024 * 1024) {
    return `${Math.max(1, Math.round(size / 1024))} KB`;
  }

  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

const normalizeLessonType = (type) =>
  String(type || "")
    .trim()
    .toLowerCase();

// The backend sanitizes video data and exposes isAvailable.
// Do not rely only on public_id, because it is removed.
const hasUploadedVideo = (video = {}) =>
  video.isAvailable === true ||
  Boolean(video.public_id || video.format || video.resourceType === "video");

const isDocumentVisible = () =>
  typeof document !== "undefined" && document.visibilityState === "visible";

// Only notify the parent when backend requirements are met.
// Retry on failure or when the callback does not confirm success.
const notifyCompletionIfReady = async (response, callback, notifiedRef) => {
  const requirements = getResponseData(response)?.completionRequirements;

  if (!requirements?.canComplete || notifiedRef.current) {
    return;
  }

  // Prevent duplicate completion requests while one is processing.
  notifiedRef.current = true;

  try {
    const completed = await callback?.(requirements);

    // The parent must return true only after successful completion.
    if (completed !== true) {
      notifiedRef.current = false;
    }
  } catch {
    notifiedRef.current = false;
  }
};

// ============================================================
// VIDEO PLAYER
// ============================================================

function VideoPlayer({
  lessonId,
  initialPosition,
  completed,
  onCompletionReady,
}) {
  const videoRef = useRef(null);

  const inFlightRef = useRef(false);
  const visibleRef = useRef(false);
  const completedRef = useRef(completed);
  const callbackRef = useRef(onCompletionReady);
  const notifiedRef = useRef(false);

  const [videoUrl, setVideoUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  completedRef.current = completed;
  callbackRef.current = onCompletionReady;

  // ----------------------------------------------------------
  // LOAD AUTHORIZED VIDEO URL
  // ----------------------------------------------------------

  useEffect(() => {
    let mounted = true;

    setVideoUrl("");
    setLoading(true);
    setError("");

    getLessonVideo(lessonId)
      .then((response) => {
        if (!mounted) return;

        const url = getResponseData(response)?.video?.url;

        if (url) {
          setVideoUrl(url);
        } else {
          setError("The video link was not returned.");
        }
      })
      .catch((requestError) => {
        if (!mounted) return;

        setError(
          requestError.response?.data?.message ||
            "Could not load the video. Please try again.",
        );
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [lessonId]);

  // ----------------------------------------------------------
  // SEND VIDEO HEARTBEAT
  // ----------------------------------------------------------

  const sendHeartbeat = useCallback(async () => {
    const video = videoRef.current;

    if (!video || !videoUrl || inFlightRef.current) {
      return;
    }

    if (completedRef.current) return;

    const isPlaying = !video.paused && !video.ended;

    const isVisible = visibleRef.current && isDocumentVisible();

    inFlightRef.current = true;

    try {
      const response = await saveLessonProgress(lessonId, {
        activityType: "video",
        currentTime: Number(video.currentTime) || 0,
        isPlaying,
        isVisible,
      });

      await notifyCompletionIfReady(response, callbackRef.current, notifiedRef);
    } catch (error) {
      // Heartbeat failures should not interrupt video playback.
    } finally {
      inFlightRef.current = false;
    }
  }, [lessonId, videoUrl]);

  // ----------------------------------------------------------
  // PERIODIC HEARTBEAT
  // ----------------------------------------------------------

  useEffect(() => {
    const timer = setInterval(() => {
      sendHeartbeat();
    }, SAVE_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [sendHeartbeat]);

  // ----------------------------------------------------------
  // VIDEO VISIBILITY
  // ----------------------------------------------------------

  useEffect(() => {
    const video = videoRef.current;

    if (!video) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];

        visibleRef.current =
          Boolean(entry?.isIntersecting) && entry.intersectionRatio >= 0.5;

        sendHeartbeat();
      },
      { threshold: [0, 0.5, 1] },
    );

    observer.observe(video);

    const handleVisibilityChange = () => {
      sendHeartbeat();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      observer.disconnect();

      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [sendHeartbeat, videoUrl]);

  // ----------------------------------------------------------
  // RESTORE VIDEO POSITION
  // ----------------------------------------------------------

  const handleLoadedMetadata = () => {
    const video = videoRef.current;

    if (!video) return;

    const start = Number(initialPosition) || 0;

    if (
      start > 5 &&
      Number.isFinite(video.duration) &&
      start < video.duration - 5
    ) {
      video.currentTime = start;
    }
  };

  // ----------------------------------------------------------
  // VIDEO EVENTS
  // ----------------------------------------------------------

  const handlePlay = () => {
    sendHeartbeat();
  };

  const handlePause = () => {
    sendHeartbeat();
  };

  const handleEnded = () => {
    sendHeartbeat();
  };

  // ----------------------------------------------------------
  // RENDER
  // ----------------------------------------------------------

  if (loading) {
    return (
      <div className="w-full aspect-video rounded-2xl bg-surface animate-pulse" />
    );
  }

  if (error) {
    return (
      <div className="w-full aspect-video rounded-2xl bg-surface border border-border flex items-center justify-center p-6 text-center">
        <div>
          <p className="text-2xl mb-2">🎥</p>
          <p className="text-sm text-muted">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <video
      ref={videoRef}
      src={videoUrl}
      controls
      controlsList="nodownload"
      playsInline
      preload="metadata"
      onLoadedMetadata={handleLoadedMetadata}
      onPlay={handlePlay}
      onPause={handlePause}
      onEnded={handleEnded}
      className="w-full rounded-2xl bg-black aspect-video"
    />
  );
}

// ============================================================
// READING TRACKER
// ============================================================

function ReadingTracker({ lessonId, completed, onCompletionReady, children }) {
  const contentRef = useRef(null);

  const inFlightRef = useRef(false);
  const visibleRef = useRef(false);
  const lastInteractionRef = useRef(0);

  const completedRef = useRef(completed);
  const callbackRef = useRef(onCompletionReady);
  const notifiedRef = useRef(false);

  completedRef.current = completed;
  callbackRef.current = onCompletionReady;

  // ----------------------------------------------------------
  // RECORD READING INTERACTION
  // ----------------------------------------------------------

  const recordInteraction = useCallback(() => {
    lastInteractionRef.current = Date.now();
  }, []);

  // ----------------------------------------------------------
  // CALCULATE READING POSITION
  // ----------------------------------------------------------

  const getScrollPercent = useCallback(() => {
    const element = contentRef.current;

    if (!element) return 0;

    const rect = element.getBoundingClientRect();

    const height = Math.max(rect.height, 1);

    const visibleBottom = window.innerHeight - rect.top;

    const percentage = (visibleBottom / height) * 100;

    return Math.min(100, Math.max(0, Math.round(percentage)));
  }, []);

  // ----------------------------------------------------------
  // SEND READING HEARTBEAT
  // ----------------------------------------------------------

  const sendHeartbeat = useCallback(async () => {
    if (!contentRef.current || inFlightRef.current) {
      return;
    }

    if (completedRef.current) return;

    const isActive =
      Date.now() - lastInteractionRef.current <= READING_ACTIVITY_WINDOW_MS;

    const isVisible = visibleRef.current && isDocumentVisible();

    const scrollPercent = getScrollPercent();

    inFlightRef.current = true;

    try {
      const response = await saveLessonProgress(lessonId, {
        activityType: "reading",
        scrollPercent,
        isActive,
        isVisible,
      });

      await notifyCompletionIfReady(response, callbackRef.current, notifiedRef);
    } catch (error) {
      // Heartbeat failures should not interrupt reading.
    } finally {
      inFlightRef.current = false;
    }
  }, [lessonId, getScrollPercent]);

  // ----------------------------------------------------------
  // PERIODIC HEARTBEAT
  // ----------------------------------------------------------

  useEffect(() => {
    const timer = setInterval(() => {
      sendHeartbeat();
    }, SAVE_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [sendHeartbeat]);

  // ----------------------------------------------------------
  // READING VISIBILITY AND USER ACTIVITY
  // ----------------------------------------------------------

  useEffect(() => {
    const element = contentRef.current;

    if (!element) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];

        visibleRef.current =
          Boolean(entry?.isIntersecting) && entry.intersectionRatio > 0;

        sendHeartbeat();
      },
      { threshold: [0, 0.1, 0.5] },
    );

    observer.observe(element);

    const handleVisibilityChange = () => {
      sendHeartbeat();
    };

    const handleScroll = () => {
      recordInteraction();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    window.addEventListener("scroll", handleScroll, {
      passive: true,
    });

    element.addEventListener("pointerdown", recordInteraction);

    element.addEventListener("pointermove", recordInteraction);

    element.addEventListener("keydown", recordInteraction);

    element.addEventListener("touchstart", recordInteraction, {
      passive: true,
    });

    return () => {
      observer.disconnect();

      document.removeEventListener("visibilitychange", handleVisibilityChange);

      window.removeEventListener("scroll", handleScroll);

      element.removeEventListener("pointerdown", recordInteraction);

      element.removeEventListener("pointermove", recordInteraction);

      element.removeEventListener("keydown", recordInteraction);

      element.removeEventListener("touchstart", recordInteraction);
    };
  }, [sendHeartbeat, recordInteraction]);

  return <div ref={contentRef}>{children}</div>;
}

// ============================================================
// VIDEO NOT AVAILABLE
// ============================================================

function VideoUnavailable({ type }) {
  const isLive = type === "live";

  return (
    <div className="bg-surface border border-border rounded-2xl p-6 sm:p-8">
      <div className="max-w-lg mx-auto text-center">
        <div className="w-14 h-14 rounded-2xl bg-accent/10 flex items-center justify-center mx-auto mb-4">
          <span className="text-2xl">{isLive ? "📡" : "🎥"}</span>
        </div>

        <h3 className="dsp text-base font-bold text-text">
          {isLive ? "Live class lesson" : "Lesson video not available yet"}
        </h3>

        <p className="text-sm text-muted leading-6 mt-2">
          {isLive
            ? "This lesson is intended to be delivered as a live class. The lesson video will be available here after the live class has been held and the instructor uploads the recording."
            : "The instructor has not uploaded the video for this lesson yet. Please check back later."}
        </p>

        {isLive && (
          <div className="mt-5 bg-background border border-border rounded-xl p-3 text-left">
            <p className="text-xs font-semibold text-text">
              Where to find your live class
            </p>

            <p className="text-xs text-muted leading-5 mt-1">
              Visit the Live Classes section in your student dashboard to view
              scheduled sessions and join classes.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// RESOURCES
// ============================================================

function ResourceList({ resources = [] }) {
  const [downloading, setDownloading] = useState(null);

  if (!resources.length) return null;

  const handleDownload = async (resource) => {
    if (downloading) return;

    setDownloading(resource._id);

    try {
      const response = await getResourceDownload(resource._id);
      const url = getResponseData(response)?.download?.url;

      if (!url) {
        throw new Error("The download link was not returned.");
      }

      const link = document.createElement("a");

      link.href = url;
      link.rel = "noreferrer";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          error.message ||
          "Could not download this file.",
      );
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="bg-surface border border-border rounded-2xl p-4">
      <h3 className="dsp text-sm font-bold text-text mb-3">Lesson resources</h3>

      <div className="space-y-2">
        {resources.map((resource) => {
          const meta = [
            resource.file?.format?.toUpperCase(),
            formatSize(resource.file?.size),
          ]
            .filter(Boolean)
            .join(" · ");

          return (
            <button
              key={resource._id}
              type="button"
              onClick={() => handleDownload(resource)}
              disabled={Boolean(downloading)}
              className="w-full flex items-center justify-between gap-3 bg-background border border-border rounded-xl px-3 py-3 text-left hover:border-accent transition disabled:opacity-50"
            >
              <span className="min-w-0 flex items-center gap-3">
                <span className="w-9 h-9 shrink-0 rounded-lg bg-accent/10 flex items-center justify-center">
                  📎
                </span>

                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-text truncate">
                    {resource.name}
                  </span>

                  {(resource.description || meta) && (
                    <span className="block text-[11px] text-muted truncate mt-0.5">
                      {resource.description || meta}
                    </span>
                  )}
                </span>
              </span>

              <span className="text-[11px] font-semibold text-accent shrink-0">
                {downloading === resource._id ? "Preparing..." : "Download"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================
// LESSON TYPE INFORMATION
// ============================================================

function LessonTypeInformation({ type }) {
  const information = {
    quiz: {
      title: "Quiz lesson",
      message:
        "Review the lesson information and resources below before attempting the quiz. Quiz questions will appear here when the assessment is configured.",
      icon: "📝",
    },
    assignment: {
      title: "Assignment lesson",
      message:
        "Review the assignment instructions, lesson notes and attached resources below.",
      icon: "📋",
    },
  };

  const item = information[type];

  if (!item) return null;

  return (
    <div className="bg-surface border border-border rounded-2xl p-4">
      <div className="flex items-start gap-3">
        <span className="text-xl">{item.icon}</span>

        <div>
          <h3 className="text-sm font-bold text-text">{item.title}</h3>

          <p className="text-xs text-muted leading-6 mt-1">{item.message}</p>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// LESSON CONTENT
// ============================================================

export default function LessonContent({
  lesson,
  progress,
  completed,
  onCompletionReady,
}) {
  const type = normalizeLessonType(lesson?.type);

  const videoAvailable = hasUploadedVideo(lesson?.video);

  const shouldShowVideo =
    (type === "video" || type === "live") && videoAvailable;

  const shouldShowVideoUnavailable =
    (type === "video" || type === "live") && !videoAvailable;

  const shouldTrackReading = ["text", "quiz", "assignment"].includes(type);

  const hasText = Boolean(lesson?.content?.trim());
  const hasNotes = Boolean(lesson?.notes?.trim());
  const hasResources = Boolean(lesson?.resources?.length);

  return (
    <div className="space-y-4">
      {/* VIDEO OR LIVE LESSON */}

      {shouldShowVideo && (
        <VideoPlayer
          key={lesson._id}
          lessonId={lesson._id}
          initialPosition={progress?.lastPosition}
          completed={completed}
          onCompletionReady={onCompletionReady}
        />
      )}

      {shouldShowVideoUnavailable && <VideoUnavailable type={type} />}

      {/* READING CONTENT */}

      {shouldTrackReading ? (
        <ReadingTracker
          key={lesson._id}
          lessonId={lesson._id}
          completed={completed}
          onCompletionReady={onCompletionReady}
        >
          {/* LESSON DESCRIPTION */}

          {lesson?.description && (
            <div className="bg-surface border border-border rounded-2xl p-4 mb-4">
              <p className="text-sm text-muted leading-6">
                {lesson.description}
              </p>
            </div>
          )}

          {/* TEXT / ARTICLE CONTENT */}

          {type === "text" && hasText && (
            <div className="bg-surface border border-border rounded-2xl p-5 mb-4">
              <h3 className="dsp text-sm font-bold text-text mb-3">
                Lesson material
              </h3>

              <div className="text-sm text-text leading-7 whitespace-pre-wrap break-words">
                {lesson.content}
              </div>
            </div>
          )}

          {/* QUIZ / ASSIGNMENT INFORMATION */}

          <LessonTypeInformation type={type} />

          {/* INSTRUCTIONS OR ADDITIONAL CONTENT */}

          {(type === "quiz" || type === "assignment") && hasText && (
            <div className="bg-surface border border-border rounded-2xl p-5 mb-4">
              <h3 className="dsp text-sm font-bold text-text mb-3">
                {type === "assignment"
                  ? "Assignment instructions"
                  : "Lesson material"}
              </h3>

              <div className="text-sm text-text leading-7 whitespace-pre-wrap break-words">
                {lesson.content}
              </div>
            </div>
          )}

          {/* NOTES */}

          {hasNotes && (
            <div className="bg-surface border border-border rounded-2xl p-4 mb-4">
              <h3 className="dsp text-sm font-bold text-text mb-2">
                Instructor notes
              </h3>

              <p className="text-xs text-muted leading-6 whitespace-pre-wrap">
                {lesson.notes}
              </p>
            </div>
          )}

          {/* EMPTY CONTENT FALLBACK */}

          {!lesson?.description && !hasText && !hasNotes && (
            <div className="bg-surface border border-border rounded-2xl p-5 text-center">
              <p className="text-xs text-muted">
                Additional lesson instructions and materials have not been added
                yet.
              </p>
            </div>
          )}
        </ReadingTracker>
      ) : (
        <>
          {/* NON-READING LESSON DESCRIPTION */}

          {lesson?.description && (
            <div className="bg-surface border border-border rounded-2xl p-4">
              <p className="text-sm text-muted leading-6">
                {lesson.description}
              </p>
            </div>
          )}

          {/* NON-READING LESSON NOTES */}

          {hasNotes && (
            <div className="bg-surface border border-border rounded-2xl p-4">
              <h3 className="dsp text-sm font-bold text-text mb-2">
                Instructor notes
              </h3>

              <p className="text-xs text-muted leading-6 whitespace-pre-wrap">
                {lesson.notes}
              </p>
            </div>
          )}
        </>
      )}

      {/* RESOURCES */}

      <ResourceList resources={lesson?.resources || []} />

      {/* EMPTY CONTENT FALLBACK */}

      {!shouldShowVideo &&
        !shouldShowVideoUnavailable &&
        !shouldTrackReading &&
        !hasText &&
        !hasNotes &&
        !hasResources && (
          <div className="bg-surface border border-border rounded-2xl p-8 text-center">
            <p className="text-2xl mb-2">📚</p>

            <p className="text-sm font-semibold text-text">
              No lesson materials available
            </p>

            <p className="text-xs text-muted mt-1">
              The instructor has not added materials to this lesson yet.
            </p>
          </div>
        )}
    </div>
  );
}
