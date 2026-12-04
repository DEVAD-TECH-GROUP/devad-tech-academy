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

const formatSize = (bytes) => {
  const size = Number(bytes);

  if (!Number.isFinite(size) || size <= 0) return "";

  if (size < 1024 * 1024) {
    return `${Math.max(1, Math.round(size / 1024))} KB`;
  }

  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

// ------------------------------------------------------------
// VIDEO
// ------------------------------------------------------------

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
  // LOAD SIGNED VIDEO URL
  // ----------------------------------------------------------

  useEffect(() => {
    let mounted = true;

    setLoading(true);
    setError("");

    getLessonVideo(lessonId)
      .then((response) => {
        if (!mounted) return;

        const url = getResponseData(response)?.video?.url;

        if (url) setVideoUrl(url);
        else setError("The video link was not returned.");
      })
      .catch((requestError) => {
        if (mounted) {
          setError(
            requestError.response?.data?.message || "Could not load the video.",
          );
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [lessonId]);

  // ----------------------------------------------------------
  // SAVE PROGRESS
  // ----------------------------------------------------------

  const save = useCallback(
    async (force = false) => {
      const watched = Math.floor(watchedRef.current);

      if (!force && watched <= lastSavedRef.current) return true;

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
    if (completedRef.current || firedRef.current || totalSeconds <= 0) return;

    if (watchedRef.current / totalSeconds < COMPLETE_THRESHOLD) return;

    firedRef.current = true;

    // Progress must be saved before the server accepts completion.
    save(true).then((saved) => {
      if (saved) callbackRef.current?.();
      else firedRef.current = false;
    });
  };

  // ----------------------------------------------------------
  // PLAYER EVENTS
  // ----------------------------------------------------------

  const handleLoadedMetadata = () => {
    const video = videoRef.current;

    if (!video) return;

    const start = Number(initialPosition) || 0;

    if (start > 5 && (!video.duration || start < video.duration - 5)) {
      video.currentTime = start;
    }

    lastTimeRef.current = video.currentTime;
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;

    if (!video) return;

    const time = video.currentTime;
    const delta = time - lastTimeRef.current;

    // Count only normal playback. Large jumps are seeks.
    if (delta > 0 && delta < 2 && !video.paused) {
      watchedRef.current += delta;
    }

    lastTimeRef.current = time;
    positionRef.current = time;

    checkThreshold();
  };

  const handleSeeked = () => {
    const video = videoRef.current;

    if (video) lastTimeRef.current = video.currentTime;
  };

  const handlePause = () => {
    save(true);
  };

  const handleEnded = () => {
    // Stored duration is in whole minutes, so allow for rounding.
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
        <p className="text-sm text-muted">{error}</p>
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
      onLoadedMetadata={handleLoadedMetadata}
      onTimeUpdate={handleTimeUpdate}
      onSeeked={handleSeeked}
      onPause={handlePause}
      onEnded={handleEnded}
      className="w-full rounded-2xl bg-black aspect-video"
    />
  );
}

// ------------------------------------------------------------
// RESOURCES
// ------------------------------------------------------------

function ResourceList({ resources }) {
  const [downloading, setDownloading] = useState(null);

  if (!resources?.length) return null;

  const handleDownload = async (resource) => {
    if (downloading) return;

    setDownloading(resource._id);

    try {
      const response = await getResourceDownload(resource._id);
      const url = getResponseData(response)?.download?.url;

      if (!url) throw new Error("The download link was not returned.");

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
      <h3 className="dsp text-sm font-bold text-text mb-3">Resources</h3>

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
              disabled={downloading === resource._id}
              className="w-full flex items-center justify-between gap-3 bg-background border border-border rounded-xl px-3 py-2.5 text-left hover:border-accent transition disabled:opacity-50"
            >
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-text truncate">
                  📎 {resource.name}
                </span>

                {(resource.description || meta) && (
                  <span className="block text-[11px] text-muted truncate mt-0.5">
                    {resource.description || meta}
                  </span>
                )}
              </span>

              <span className="text-[11px] text-accent shrink-0">
                {downloading === resource._id ? "Preparing..." : "Download"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// LESSON CONTENT
// ------------------------------------------------------------

export default function LessonContent({
  lesson,
  progress,
  completed,
  onWatchedEnough,
}) {
  // video.url is hidden from students, so detect by duration/format.
  const hasVideo = Boolean(
    lesson.video?.format || Number(lesson.video?.duration) > 0,
  );

  const totalSeconds = Math.round(Number(lesson.video?.duration || 0) * 60);

  const hasText = Boolean(lesson.content?.trim());
  const hasNotes = Boolean(lesson.notes?.trim());
  const hasResources = lesson.resources?.length > 0;

  const isEmpty = !hasVideo && !hasText && !hasNotes && !hasResources;

  return (
    <div className="space-y-4">
      {hasVideo && (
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

      {lesson.description && (
        <p className="text-sm text-muted leading-6">{lesson.description}</p>
      )}

      {hasText && (
        <div className="bg-surface border border-border rounded-2xl p-5">
          <p className="text-sm text-text leading-7 whitespace-pre-wrap">
            {lesson.content}
          </p>
        </div>
      )}

      <ResourceList resources={lesson.resources} />

      {hasNotes && (
        <div className="bg-surface border border-border rounded-2xl p-4">
          <h3 className="dsp text-sm font-bold text-text mb-2">Notes</h3>

          <p className="text-xs text-muted leading-6 whitespace-pre-wrap">
            {lesson.notes}
          </p>
        </div>
      )}

      {isEmpty && (
        <div className="bg-surface border border-border rounded-2xl p-8 text-center">
          <p className="text-sm text-muted">This lesson has no content yet.</p>
        </div>
      )}
    </div>
  );
}
