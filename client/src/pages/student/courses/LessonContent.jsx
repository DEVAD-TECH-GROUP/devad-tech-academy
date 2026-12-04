import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "react-hot-toast";

import {
  getLessonVideo,
  saveLessonProgress,
  getResourceDownload,
} from "../../../services/student/lessonService";

import { getResponseData } from "../../../utils/courseHelpers";

const SAVE_INTERVAL_MS = 15000;
const COMPLETE_THRESHOLD = 0.9;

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

/*
 * The student API should not expose the original video URL.
 * Use safe upload metadata to determine whether a video exists.
 *
 * Do not use duration: Live lessons can have a duration even
 * when no lesson video has been uploaded.
 */
const hasUploadedVideo = (video = {}) =>
  Boolean(video.public_id || video.format || video.resourceType === "video");

// ============================================================
// VIDEO PLAYER
// ============================================================

function VideoPlayer({
  lessonId,
  totalSeconds,
  initialPosition,
  initialWatched,
  completed,
  onWatchedEnough,
}) {
  const videoRef = useRef(null);

  const watchedRef = useRef(Number(initialWatched) || 0);
  const lastTimeRef = useRef(0);
  const positionRef = useRef(Number(initialPosition) || 0);
  const lastSavedRef = useRef(Number(initialWatched) || 0);
  const firedRef = useRef(false);
  const completedRef = useRef(completed);
  const callbackRef = useRef(onWatchedEnough);

  completedRef.current = completed;
  callbackRef.current = onWatchedEnough;

  const [videoUrl, setVideoUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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
  // SAVE WATCH PROGRESS
  // ----------------------------------------------------------

  const save = useCallback(
    async (force = false) => {
      const watched = Math.floor(watchedRef.current);

      if (!force && watched <= lastSavedRef.current) {
        return true;
      }

      try {
        await saveLessonProgress(lessonId, {
          watchedDuration: watched,
          lastPosition: Math.floor(positionRef.current),
        });

        lastSavedRef.current = watched;

        return true;
      } catch {
        return false;
      }
    },
    [lessonId],
  );

  useEffect(() => {
    const timer = setInterval(() => {
      save();
    }, SAVE_INTERVAL_MS);

    return () => {
      clearInterval(timer);
      save();
    };
  }, [save]);

  // ----------------------------------------------------------
  // COMPLETION THRESHOLD
  // ----------------------------------------------------------

  const checkThreshold = () => {
    if (completedRef.current || firedRef.current || totalSeconds <= 0) {
      return;
    }

    if (watchedRef.current / totalSeconds < COMPLETE_THRESHOLD) {
      return;
    }

    firedRef.current = true;

    save(true).then((saved) => {
      if (saved) {
        callbackRef.current?.();
      } else {
        firedRef.current = false;
      }
    });
  };

  // ----------------------------------------------------------
  // VIDEO EVENTS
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

    lastTimeRef.current = video.currentTime;
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;

    if (!video) return;

    const time = video.currentTime;
    const delta = time - lastTimeRef.current;

    // Count normal playback only. Large jumps are seeking.
    if (delta > 0 && delta < 2 && !video.paused) {
      watchedRef.current += delta;
    }

    lastTimeRef.current = time;
    positionRef.current = time;

    checkThreshold();
  };

  const handleSeeked = () => {
    const video = videoRef.current;

    if (video) {
      lastTimeRef.current = video.currentTime;
    }
  };

  const handlePause = () => {
    save(true);
  };

  const handleEnded = () => {
    // Stored lesson video duration is in minutes.
    // Allow for small rounding differences.
    if (totalSeconds > 0 && watchedRef.current >= totalSeconds * 0.8) {
      watchedRef.current = Math.max(watchedRef.current, totalSeconds);
    }

    checkThreshold();
    save(true);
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
      onTimeUpdate={handleTimeUpdate}
      onSeeked={handleSeeked}
      onPause={handlePause}
      onEnded={handleEnded}
      className="w-full rounded-2xl bg-black aspect-video"
    />
  );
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
  onWatchedEnough,
}) {
  const type = normalizeLessonType(lesson?.type);

  const videoAvailable = hasUploadedVideo(lesson?.video);

  const shouldShowVideo =
    (type === "video" || type === "live") && videoAvailable;

  const shouldShowVideoUnavailable =
    (type === "video" || type === "live") && !videoAvailable;

  const hasText = Boolean(lesson?.content?.trim());
  const hasNotes = Boolean(lesson?.notes?.trim());
  const hasResources = Boolean(lesson?.resources?.length);

  // Lesson video duration is stored in minutes.
  const totalSeconds = Math.round(Number(lesson?.video?.duration || 0) * 60);

  return (
    <div className="space-y-4">
      {/* VIDEO OR LIVE LESSON */}

      {shouldShowVideo && (
        <VideoPlayer
          key={lesson._id}
          lessonId={lesson._id}
          totalSeconds={totalSeconds}
          initialPosition={progress?.lastPosition}
          initialWatched={progress?.watchedDuration}
          completed={completed}
          onWatchedEnough={onWatchedEnough}
        />
      )}

      {shouldShowVideoUnavailable && <VideoUnavailable type={type} />}

      {/* LESSON DESCRIPTION */}

      {lesson?.description && (
        <div className="bg-surface border border-border rounded-2xl p-4">
          <p className="text-sm text-muted leading-6">{lesson.description}</p>
        </div>
      )}

      {/* TEXT / ARTICLE CONTENT */}

      {type === "text" && hasText && (
        <div className="bg-surface border border-border rounded-2xl p-5">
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
        <div className="bg-surface border border-border rounded-2xl p-5">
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

      {/* RESOURCES */}

      <ResourceList resources={lesson?.resources || []} />

      {/* NOTES */}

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

      {/* EMPTY CONTENT FALLBACK */}

      {!shouldShowVideo &&
        !shouldShowVideoUnavailable &&
        !hasText &&
        !hasNotes &&
        !hasResources &&
        type !== "quiz" &&
        type !== "assignment" && (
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

      {(type === "quiz" || type === "assignment") &&
        !hasText &&
        !hasNotes &&
        !hasResources && (
          <div className="bg-surface border border-border rounded-2xl p-5 text-center">
            <p className="text-xs text-muted">
              Additional lesson instructions and materials have not been added
              yet.
            </p>
          </div>
        )}
    </div>
  );
}
