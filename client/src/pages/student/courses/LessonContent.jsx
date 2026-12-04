import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "react-hot-toast";

import { Document, Page, pdfjs } from "react-pdf";

import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

import {
  getLessonVideo,
  saveLessonProgress,
  viewResource,
} from "../../../services/student/lessonService";

import { getResponseData } from "../../../utils/courseHelpers";

// ============================================================
// PDF WORKER
// ============================================================

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

// ============================================================
// CONSTANTS
// ============================================================

const SAVE_INTERVAL_MS = 15000;
const READING_ACTIVITY_WINDOW_MS = 45000;
const RESOURCE_URL_REFRESH_MS = 4 * 60 * 1000;
const RESOURCE_HEARTBEAT_INTERVAL_MS = 15000;

// ============================================================
// GENERAL HELPERS
// ============================================================

const formatSize = (bytes) => {
  const size = Number(bytes);

  if (!Number.isFinite(size) || size <= 0) {
    return "";
  }

  if (size < 1024 * 1024) {
    return `${Math.max(1, Math.round(size / 1024))} KB`;
  }

  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

const normalizeLessonType = (type) =>
  String(type || "")
    .trim()
    .toLowerCase();

const normalizeFormat = (format) =>
  String(format || "")
    .trim()
    .toLowerCase()
    .replace(/^\./, "");

const hasUploadedVideo = (video = {}) =>
  video.isAvailable === true ||
  Boolean(video.public_id || video.format || video.resourceType === "video");

const isDocumentVisible = () =>
  typeof document !== "undefined" && document.visibilityState === "visible";

const getResourceId = (item) => {
  const id = item?.resource?._id || item?.resource;

  return id?.toString?.() || "";
};

const getResourceProgress = (progress, resourceId) => {
  const readings = progress?.resourceReadings || [];

  return (
    readings.find((item) => getResourceId(item) === resourceId?.toString()) ||
    null
  );
};

const getVisitedPages = (progress) => {
  const pages = Array.isArray(progress?.visitedPages)
    ? progress.visitedPages
    : [];

  return [
    ...new Set(
      pages.map(Number).filter((page) => Number.isInteger(page) && page >= 1),
    ),
  ];
};

const getCompletionRequirements = (response) =>
  getResponseData(response)?.completionRequirements;

// ============================================================
// COMPLETION NOTIFICATION
// ============================================================

const notifyCompletionIfReady = async (response, callback, notifiedRef) => {
  const requirements = getCompletionRequirements(response);

  if (!requirements?.canComplete || notifiedRef.current) {
    return;
  }

  notifiedRef.current = true;

  try {
    const completed = await callback?.(requirements);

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
  // LOAD VIDEO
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

        if (!url) {
          throw new Error("The video link was not returned.");
        }

        setVideoUrl(url);
      })
      .catch((requestError) => {
        if (!mounted) return;

        setError(
          requestError.response?.data?.message ||
            requestError.message ||
            "Could not load the video. Please try again.",
        );
      })
      .finally(() => {
        if (mounted) {
          setLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, [lessonId]);

  // ----------------------------------------------------------
  // VIDEO HEARTBEAT
  // ----------------------------------------------------------

  const sendHeartbeat = useCallback(async () => {
    const video = videoRef.current;

    if (!video || !videoUrl || inFlightRef.current || completedRef.current) {
      return;
    }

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
    } catch {
      // Progress failures must not interrupt video playback.
    } finally {
      inFlightRef.current = false;
    }
  }, [lessonId, videoUrl]);

  // ----------------------------------------------------------
  // PERIODIC HEARTBEAT
  // ----------------------------------------------------------

  useEffect(() => {
    if (!videoUrl) return undefined;

    const timer = setInterval(sendHeartbeat, SAVE_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [sendHeartbeat, videoUrl]);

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
      {
        threshold: [0, 0.5, 1],
      },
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
  // RENDER
  // ----------------------------------------------------------

  if (loading) {
    return (
      <div className="w-full aspect-video rounded-2xl bg-surface border border-border animate-pulse" />
    );
  }

  if (error) {
    return (
      <div className="w-full aspect-video rounded-2xl bg-surface border border-border flex items-center justify-center p-6 text-center">
        <div>
          <p className="text-3xl mb-3">🎥</p>

          <p className="text-sm font-semibold text-text">Video unavailable</p>

          <p className="text-xs text-muted mt-2">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <video
        ref={videoRef}
        src={videoUrl}
        controls
        controlsList="nodownload"
        playsInline
        preload="metadata"
        onLoadedMetadata={handleLoadedMetadata}
        onPlay={sendHeartbeat}
        onPause={sendHeartbeat}
        onEnded={sendHeartbeat}
        className="w-full rounded-2xl bg-black aspect-video"
      />

      <p className="text-[11px] text-muted">
        Your video progress is saved automatically while you watch.
      </p>
    </div>
  );
}

// ============================================================
// LESSON READING TRACKER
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
  // USER INTERACTION
  // ----------------------------------------------------------

  const recordInteraction = useCallback(() => {
    lastInteractionRef.current = Date.now();
  }, []);

  // ----------------------------------------------------------
  // READING POSITION
  // ----------------------------------------------------------

  const getScrollPercent = useCallback(() => {
    const element = contentRef.current;

    if (!element) return 0;

    const rect = element.getBoundingClientRect();

    const elementHeight = Math.max(element.scrollHeight, rect.height, 1);

    const visibleBottom = Math.min(
      elementHeight,
      Math.max(0, window.innerHeight - rect.top),
    );

    return Math.min(
      100,
      Math.max(0, Math.round((visibleBottom / elementHeight) * 100)),
    );
  }, []);

  // ----------------------------------------------------------
  // READING HEARTBEAT
  // ----------------------------------------------------------

  const sendHeartbeat = useCallback(async () => {
    if (!contentRef.current || inFlightRef.current || completedRef.current) {
      return;
    }

    const isActive =
      Date.now() - lastInteractionRef.current <= READING_ACTIVITY_WINDOW_MS;

    const isVisible = visibleRef.current && isDocumentVisible();

    inFlightRef.current = true;

    try {
      const response = await saveLessonProgress(lessonId, {
        activityType: "reading",
        scrollPercent: getScrollPercent(),
        isActive,
        isVisible,
      });

      await notifyCompletionIfReady(response, callbackRef.current, notifiedRef);
    } catch {
      // Reading progress failures must not interrupt reading.
    } finally {
      inFlightRef.current = false;
    }
  }, [lessonId, getScrollPercent]);

  // ----------------------------------------------------------
  // PERIODIC HEARTBEAT
  // ----------------------------------------------------------

  useEffect(() => {
    const timer = setInterval(sendHeartbeat, SAVE_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [sendHeartbeat]);

  // ----------------------------------------------------------
  // VISIBILITY AND INTERACTION EVENTS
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
      {
        threshold: [0, 0.1, 0.5],
      },
    );

    observer.observe(element);

    const handleVisibilityChange = () => {
      sendHeartbeat();
    };

    const handleScroll = () => {
      recordInteraction();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    window.addEventListener("scroll", handleScroll, { passive: true });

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
// RESOURCE READER
// ============================================================

function ResourceReader({
  lessonId,
  resource,
  initialProgress,
  completed,
  onCompletionReady,
  onProgressChange,
  onClose,
}) {
  const containerRef = useRef(null);

  const pageObserverRef = useRef(null);
  const pageElementsRef = useRef(new Map());

  const inFlightRef = useRef(false);
  const visibleRef = useRef(false);

  const lastInteractionRef = useRef(0);

  // Pages already returned by the backend.
  const visitedPagesRef = useRef(new Set(getVisitedPages(initialProgress)));

  // Newly visited pages waiting to be sent to the backend.
  const pendingPagesRef = useRef([]);

  // The most recently visible page.
  const currentPageRef = useRef(0);

  const completedRef = useRef(completed);
  const callbackRef = useRef(onCompletionReady);
  const notifiedRef = useRef(false);

  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [numPages, setNumPages] = useState(
    Number(initialProgress?.totalPages || 0),
  );

  const [visitedPages, setVisitedPages] = useState(
    getVisitedPages(initialProgress),
  );

  const [readingProgress, setReadingProgress] = useState(
    Number(initialProgress?.readingPercentage || 0),
  );

  const [activeSeconds, setActiveSeconds] = useState(
    Number(initialProgress?.activeSeconds || 0),
  );

  const [requiredSeconds, setRequiredSeconds] = useState(
    Number(initialProgress?.requiredSeconds || 0),
  );

  const [pageWidth, setPageWidth] = useState(700);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);

  const format = normalizeFormat(resource.file?.format);
  const isPdf = format === "pdf";

  completedRef.current = completed;
  callbackRef.current = onCompletionReady;

  // ----------------------------------------------------------
  // ACTIVITY
  // ----------------------------------------------------------

  const recordInteraction = useCallback(() => {
    lastInteractionRef.current = Date.now();
  }, []);

  // ----------------------------------------------------------
  // LOAD SECURE RESOURCE VIEW URL
  // ----------------------------------------------------------

  const loadResourceUrl = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }

      setError("");

      try {
        const response = await viewResource(resource._id);

        const resourceUrl = getResponseData(response)?.view?.url;

        if (!resourceUrl) {
          throw new Error("The resource viewing link was not returned.");
        }

        setUrl(resourceUrl);
      } catch (requestError) {
        const message =
          requestError.response?.data?.message ||
          requestError.message ||
          "Could not open this resource.";

        if (!silent) {
          setError(message);
        } else {
          toast.error("The resource viewing link could not be refreshed.");
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [resource._id],
  );

  useEffect(() => {
    loadResourceUrl();

    return () => {
      pageObserverRef.current?.disconnect();
      pageObserverRef.current = null;
      pageElementsRef.current.clear();
    };
  }, [loadResourceUrl]);

  // ----------------------------------------------------------
  // REFRESH EXPIRING SECURE URL
  // ----------------------------------------------------------

  useEffect(() => {
    if (!url) return undefined;

    const timer = setInterval(() => {
      loadResourceUrl(true);
    }, RESOURCE_URL_REFRESH_MS);

    return () => clearInterval(timer);
  }, [url, loadResourceUrl]);

  // ----------------------------------------------------------
  // RESPONSIVE PDF WIDTH
  // ----------------------------------------------------------

  useEffect(() => {
    const container = containerRef.current;

    if (!container) return undefined;

    const updateWidth = () => {
      setPageWidth(Math.max(260, Math.min(container.clientWidth - 24, 900)));
    };

    updateWidth();

    const observer = new ResizeObserver(updateWidth);

    observer.observe(container);

    return () => observer.disconnect();
  }, [url]);

  // ----------------------------------------------------------
  // PDF DOCUMENT LOADED
  // ----------------------------------------------------------

  const handleDocumentLoad = ({ numPages: totalPages }) => {
    // This count is used only to render the PDF in the browser.
    // The backend independently verifies the real page count.
    setNumPages(totalPages);
  };

  // ----------------------------------------------------------
  // RECORD A DISTINCT PAGE VISIT
  // ----------------------------------------------------------

  const recordPageVisit = useCallback(
    (pageNumber) => {
      const page = Number(pageNumber);

      if (!Number.isInteger(page) || page < 1) {
        return;
      }

      currentPageRef.current = page;

      // A page already saved by the backend does not need to
      // be queued again.
      if (visitedPagesRef.current.has(page)) {
        return;
      }

      // Avoid queueing the same page multiple times.
      if (pendingPagesRef.current.includes(page)) {
        return;
      }

      pendingPagesRef.current.push(page);
      recordInteraction();
    },
    [recordInteraction],
  );

  // ----------------------------------------------------------
  // PAGE VISIBILITY OBSERVER
  // ----------------------------------------------------------

  const observePage = useCallback(
    (pageNumber, element) => {
      if (!element) {
        const previous = pageElementsRef.current.get(pageNumber);

        if (previous && pageObserverRef.current) {
          pageObserverRef.current.unobserve(previous);
        }

        pageElementsRef.current.delete(pageNumber);

        return;
      }

      pageElementsRef.current.set(pageNumber, element);

      if (!pageObserverRef.current) {
        pageObserverRef.current = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting || entry.intersectionRatio < 0.35) {
                continue;
              }

              const page = Number(entry.target.dataset.page);

              if (!Number.isInteger(page) || page < 1) {
                continue;
              }

              recordPageVisit(page);
            }
          },
          {
            root: containerRef.current,
            threshold: [0.35, 0.5, 0.75],
          },
        );
      }

      pageObserverRef.current.observe(element);
    },
    [recordPageVisit],
  );

  // ----------------------------------------------------------
  // RESOURCE HEARTBEAT
  // ----------------------------------------------------------

  const sendResourceHeartbeat = useCallback(async () => {
    if (!url || !numPages || inFlightRef.current || completedRef.current) {
      return;
    }

    const isActive =
      Date.now() - lastInteractionRef.current <= READING_ACTIVITY_WINDOW_MS;

    const isVisible = visibleRef.current && isDocumentVisible();

    // Send one distinct page per heartbeat.
    // If there are no pending pages, continue sending the
    // current visible page so the backend can record active time.
    const pendingPage = pendingPagesRef.current[0];

    const currentPage = pendingPage || currentPageRef.current;

    if (!Number.isInteger(currentPage) || currentPage < 1) {
      return;
    }

    inFlightRef.current = true;
    setSaving(true);

    try {
      const response = await saveLessonProgress(lessonId, {
        activityType: "resource",
        resourceId: resource._id,
        currentPage,
        isActive,
        isVisible,
      });

      const data = getResponseData(response);

      const updatedProgress = data?.progress?.resourceReadings?.find(
        (item) => getResourceId(item) === resource._id.toString(),
      );

      if (updatedProgress) {
        const backendVisitedPages = getVisitedPages(updatedProgress);

        // Update our local set from the backend response.
        for (const page of backendVisitedPages) {
          visitedPagesRef.current.add(page);
        }

        // Remove the submitted page from the queue only
        // after the backend has confirmed it was saved.
        if (pendingPage && visitedPagesRef.current.has(pendingPage)) {
          pendingPagesRef.current = pendingPagesRef.current.filter(
            (page) => page !== pendingPage,
          );
        }

        const updatedVisitedPages = [...visitedPagesRef.current].sort(
          (a, b) => a - b,
        );

        setVisitedPages(updatedVisitedPages);

        setReadingProgress(Number(updatedProgress.readingPercentage || 0));

        setActiveSeconds(Number(updatedProgress.activeSeconds || 0));

        setRequiredSeconds(Number(updatedProgress.requiredSeconds || 0));

        onProgressChange?.(resource._id, updatedProgress);
      }

      await notifyCompletionIfReady(response, callbackRef.current, notifiedRef);
    } catch {
      // Keep the pending page queued.
      // The next heartbeat will retry it.
    } finally {
      inFlightRef.current = false;
      setSaving(false);
    }
  }, [lessonId, resource._id, url, numPages, onProgressChange]);

  // ----------------------------------------------------------
  // PERIODIC RESOURCE HEARTBEAT
  // ----------------------------------------------------------

  useEffect(() => {
    if (!url || !numPages) return undefined;

    const timer = setInterval(
      sendResourceHeartbeat,
      RESOURCE_HEARTBEAT_INTERVAL_MS,
    );

    return () => clearInterval(timer);
  }, [url, numPages, sendResourceHeartbeat]);

  // ----------------------------------------------------------
  // RESOURCE VISIBILITY AND INTERACTION
  // ----------------------------------------------------------

  useEffect(() => {
    const container = containerRef.current;

    if (!container) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];

        visibleRef.current =
          Boolean(entry?.isIntersecting) && entry.intersectionRatio > 0;
      },
      {
        threshold: [0, 0.01, 0.1],
      },
    );

    observer.observe(container);

    const handleVisibilityChange = () => {
      sendResourceHeartbeat();
    };

    const handleScroll = () => {
      recordInteraction();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    container.addEventListener("scroll", handleScroll, { passive: true });

    container.addEventListener("pointerdown", recordInteraction);

    container.addEventListener("pointermove", recordInteraction);

    container.addEventListener("keydown", recordInteraction);

    container.addEventListener("touchstart", recordInteraction, {
      passive: true,
    });

    return () => {
      observer.disconnect();

      document.removeEventListener("visibilitychange", handleVisibilityChange);

      container.removeEventListener("scroll", handleScroll);

      container.removeEventListener("pointerdown", recordInteraction);

      container.removeEventListener("pointermove", recordInteraction);

      container.removeEventListener("keydown", recordInteraction);

      container.removeEventListener("touchstart", recordInteraction);
    };
  }, [sendResourceHeartbeat, recordInteraction]);

  // ----------------------------------------------------------
  // RESOURCE COMPLETION DISPLAY
  // ----------------------------------------------------------

  const resourceTimeRequirementMet =
    requiredSeconds > 0 && activeSeconds >= requiredSeconds;

  const resourcePageRequirementMet = readingProgress >= 95;

  const resourceRequirementsMet =
    resourceTimeRequirementMet && resourcePageRequirementMet;

  const visitedPageCount = visitedPages.length;

  // ----------------------------------------------------------
  // RENDER
  // ----------------------------------------------------------

  return (
    <section className="bg-surface border border-border rounded-2xl overflow-hidden">
      {/* READER HEADER */}

      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5 border-b border-border">
        <div className="min-w-0 flex items-center gap-3">
          <div className="w-10 h-10 shrink-0 rounded-xl bg-accent/10 flex items-center justify-center text-lg">
            📖
          </div>

          <div className="min-w-0">
            <h3 className="text-sm font-bold text-text truncate">
              {resource.name}
            </h3>

            <p className="text-[11px] text-muted mt-1">
              PDF document · In-app reader
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="px-3 py-2 rounded-lg border border-border text-xs font-semibold text-muted hover:text-text hover:border-accent transition"
        >
          Close reader
        </button>
      </div>

      {/* READING PROGRESS */}

      <div className="px-4 sm:px-5 py-3 border-b border-border bg-background">
        <div className="flex items-center justify-between gap-3 mb-2">
          <span className="text-xs font-semibold text-text">
            Reading coverage
          </span>

          <span className="text-xs font-semibold text-accent tabular-nums">
            {numPages > 0
              ? `${visitedPageCount} distinct pages visited`
              : "Preparing pages"}
          </span>
        </div>

        <div className="h-2 rounded-full bg-border overflow-hidden">
          <div
            className="h-full rounded-full bg-accent transition-all duration-300"
            style={{
              width: `${Math.min(100, readingProgress)}%`,
            }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
          <span className="text-[10px] text-muted">
            {Math.round(readingProgress)}% page coverage
          </span>

          <span className="text-[10px] text-muted">
            {saving
              ? "Saving progress..."
              : refreshing
                ? "Refreshing secure link..."
                : "Progress saves automatically"}
          </span>
        </div>

        {requiredSeconds > 0 && (
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-[10px] text-muted">Active reading time</span>

            <span className="text-[10px] font-semibold text-text tabular-nums">
              {Math.floor(activeSeconds / 60)}m {activeSeconds % 60}s /{" "}
              {Math.ceil(requiredSeconds / 60)}m required
            </span>
          </div>
        )}
      </div>

      {/* READER BODY */}

      <div
        ref={containerRef}
        tabIndex={0}
        className="min-h-[350px] max-h-[75vh] overflow-y-auto bg-background p-3 sm:p-5 outline-none"
      >
        {loading && (
          <div className="py-20 text-center">
            <div className="w-9 h-9 border-2 border-accent border-t-transparent rounded-full animate-spin mx-auto" />

            <p className="text-sm font-semibold text-text mt-4">
              Preparing your document
            </p>

            <p className="text-xs text-muted mt-1">
              Please wait while we securely load the resource.
            </p>
          </div>
        )}

        {!loading && error && (
          <div className="max-w-md mx-auto py-16 text-center">
            <div className="w-14 h-14 rounded-2xl bg-surface border border-border flex items-center justify-center text-2xl mx-auto">
              📄
            </div>

            <h4 className="text-sm font-bold text-text mt-4">
              Unable to open resource
            </h4>

            <p className="text-xs text-muted leading-6 mt-2">{error}</p>

            <button
              type="button"
              onClick={() => loadResourceUrl()}
              className="mt-5 px-4 py-2.5 rounded-xl bg-accent text-white text-xs font-semibold hover:opacity-90 transition"
            >
              Try again
            </button>
          </div>
        )}

        {!loading && url && !isPdf && (
          <div className="max-w-md mx-auto py-16 text-center">
            <div className="w-14 h-14 rounded-2xl bg-surface border border-border flex items-center justify-center text-2xl mx-auto">
              📄
            </div>

            <h4 className="text-sm font-bold text-text mt-4">
              Document conversion required
            </h4>

            <p className="text-xs text-muted leading-6 mt-2">
              This file format cannot be displayed in the current reader. It
              must be converted to PDF before it can be read and tracked inside
              the lesson.
            </p>
          </div>
        )}

        {!loading && url && isPdf && (
          <Document
            file={url}
            onLoadSuccess={handleDocumentLoad}
            onLoadError={() => {
              setError(
                "The PDF could not be displayed. Check your connection and try again.",
              );
            }}
            loading={
              <div className="py-16 text-center">
                <div className="w-8 h-8 border-2 border-accent border-t-transparent rounded-full animate-spin mx-auto" />

                <p className="text-xs text-muted mt-3">
                  Loading document pages...
                </p>
              </div>
            }
            error={
              <p className="text-xs text-muted text-center py-10">
                The PDF could not be loaded.
              </p>
            }
            className="flex flex-col items-center gap-5"
          >
            {Array.from({ length: numPages }, (_, index) => {
              const pageNumber = index + 1;

              return (
                <div
                  key={`${resource._id}-page-${pageNumber}`}
                  ref={(element) => observePage(pageNumber, element)}
                  data-page={pageNumber}
                  className="max-w-full bg-white shadow-md rounded-sm overflow-hidden"
                >
                  <Page
                    pageNumber={pageNumber}
                    width={pageWidth}
                    renderTextLayer
                    renderAnnotationLayer
                    loading={
                      <div
                        className="flex items-center justify-center bg-white"
                        style={{
                          width: pageWidth,
                          minHeight: 300,
                        }}
                      >
                        <span className="text-xs text-gray-500">
                          Loading page {pageNumber}...
                        </span>
                      </div>
                    }
                  />

                  <div className="px-3 py-2 bg-white border-t border-gray-200 text-center">
                    <span className="text-[10px] text-gray-500">
                      Page {pageNumber} of {numPages}
                    </span>
                  </div>
                </div>
              );
            })}
          </Document>
        )}
      </div>

      {/* READER FOOTER */}

      <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 border-t border-border">
        <p className="text-[10px] text-muted">
          Your page visits and active reading time are saved automatically.
        </p>

        {resourceRequirementsMet ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-green-600">
            <span>✓</span>
            Resource requirements met
          </span>
        ) : (
          <span className="text-[10px] text-muted">
            Keep reading to meet the requirements
          </span>
        )}
      </div>
    </section>
  );
}

// ============================================================
// RESOURCE LIST
// ============================================================

function ResourceList({
  lessonId,
  resources = [],
  progress,
  completed,
  onCompletionReady,
  onProgressChange,
}) {
  const [activeResource, setActiveResource] = useState(null);

  // Keep resource progress updated locally so closing the reader
  // does not make the resource list display stale progress.
  const [progressOverrides, setProgressOverrides] = useState({});

  const handleProgressChange = useCallback(
    (resourceId, updatedProgress) => {
      setProgressOverrides((previous) => ({
        ...previous,
        [resourceId.toString()]: updatedProgress,
      }));

      onProgressChange?.(resourceId, updatedProgress);
    },
    [onProgressChange],
  );

  const getCurrentResourceProgress = useCallback(
    (resourceId) => {
      return (
        progressOverrides[resourceId.toString()] ||
        getResourceProgress(progress, resourceId)
      );
    },
    [progress, progressOverrides],
  );

  if (!resources.length) return null;

  if (activeResource) {
    const resourceProgress = getCurrentResourceProgress(activeResource._id);

    return (
      <ResourceReader
        key={activeResource._id}
        lessonId={lessonId}
        resource={activeResource}
        initialProgress={resourceProgress}
        completed={completed}
        onCompletionReady={onCompletionReady}
        onProgressChange={handleProgressChange}
        onClose={() => setActiveResource(null)}
      />
    );
  }

  return (
    <section className="bg-surface border border-border rounded-2xl p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div>
          <h3 className="dsp text-sm font-bold text-text">Lesson resources</h3>

          <p className="text-[11px] text-muted mt-1">
            Read all attached resources to complete this lesson.
          </p>
        </div>

        <span className="text-[11px] font-semibold text-muted bg-background border border-border rounded-full px-2.5 py-1">
          {resources.length} {resources.length === 1 ? "resource" : "resources"}
        </span>
      </div>

      <div className="space-y-2">
        {resources.map((resource) => {
          const format = normalizeFormat(resource.file?.format);

          const itemProgress = getCurrentResourceProgress(resource._id);

          const totalPages = Number(itemProgress?.totalPages || 0);

          const visited = getVisitedPages(itemProgress);

          const percentage = Math.min(
            100,
            Math.max(0, Number(itemProgress?.readingPercentage || 0)),
          );

          const requiredSeconds = Number(itemProgress?.requiredSeconds || 0);

          const activeSeconds = Number(itemProgress?.activeSeconds || 0);

          const isFinished =
            itemProgress?.reachedEnd === true &&
            requiredSeconds > 0 &&
            activeSeconds >= requiredSeconds;

          const meta = [
            format ? format.toUpperCase() : null,
            formatSize(resource.file?.size),
          ]
            .filter(Boolean)
            .join(" · ");

          return (
            <button
              key={resource._id}
              type="button"
              onClick={() => setActiveResource(resource)}
              className="w-full flex items-center gap-3 bg-background border border-border rounded-xl p-3 text-left hover:border-accent hover:bg-accent/5 transition"
            >
              <span className="w-10 h-10 shrink-0 rounded-xl bg-accent/10 flex items-center justify-center text-lg">
                📄
              </span>

              <span className="min-w-0 flex-1">
                <span className="flex items-center flex-wrap gap-2">
                  <span className="text-xs font-semibold text-text truncate">
                    {resource.name}
                  </span>

                  {isFinished && (
                    <span className="text-[9px] font-semibold text-green-600">
                      Read
                    </span>
                  )}
                </span>

                <span className="block text-[10px] text-muted truncate mt-1">
                  {resource.description || meta || "Lesson resource"}
                </span>

                <span className="block h-1.5 rounded-full bg-border overflow-hidden mt-2">
                  <span
                    className="block h-full bg-accent rounded-full transition-all"
                    style={{
                      width: `${percentage}%`,
                    }}
                  />
                </span>

                <span className="block text-[10px] text-muted mt-1">
                  {totalPages > 0
                    ? `${visited.length} distinct pages visited · ${Math.round(percentage)}% coverage`
                    : "Not started"}
                </span>
              </span>

              <span className="shrink-0 text-[11px] font-semibold text-accent">
                Read
              </span>
            </button>
          );
        })}
      </div>
    </section>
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
            ? "This lesson is intended to be delivered as a live class. Its recording will appear here after the instructor uploads it."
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
// LESSON TYPE INFORMATION
// ============================================================

function LessonTypeInformation({ type }) {
  const information = {
    quiz: {
      title: "Quiz lesson",
      message:
        "Review the lesson information and attached resources below before attempting the quiz. Quiz questions will appear here when the assessment is configured.",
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
  const hasDescription = Boolean(lesson?.description?.trim());
  const hasResources = Boolean(lesson?.resources?.length);

  const handleResourceProgressChange = useCallback(() => {
    // ResourceList maintains its own updated progress display.
    // Completion is handled by the backend completion response.
  }, []);

  return (
    <div className="space-y-4">
      {/* VIDEO OR RECORDED LIVE LESSON */}

      {shouldShowVideo && (
        <VideoPlayer
          key={lesson._id}
          lessonId={lesson._id}
          initialPosition={progress?.lastPosition}
          completed={completed}
          onCompletionReady={onCompletionReady}
        />
      )}

      {/* UNAVAILABLE VIDEO */}

      {shouldShowVideoUnavailable && <VideoUnavailable type={type} />}

      {/* TEXT-BASED LESSON */}

      {shouldTrackReading ? (
        <ReadingTracker
          key={lesson._id}
          lessonId={lesson._id}
          completed={completed}
          onCompletionReady={onCompletionReady}
        >
          {/* DESCRIPTION */}

          {hasDescription && (
            <section className="bg-surface border border-border rounded-2xl p-4 mb-4">
              <p className="text-sm text-muted leading-7">
                {lesson.description}
              </p>
            </section>
          )}

          {/* TEXT MATERIAL */}

          {type === "text" && hasText && (
            <section className="bg-surface border border-border rounded-2xl p-5 mb-4">
              <h3 className="dsp text-sm font-bold text-text mb-3">
                Lesson material
              </h3>

              <div className="text-sm text-text leading-7 whitespace-pre-wrap break-words">
                {lesson.content}
              </div>
            </section>
          )}

          {/* QUIZ OR ASSIGNMENT INFORMATION */}

          <div className="mb-4">
            <LessonTypeInformation type={type} />
          </div>

          {/* QUIZ OR ASSIGNMENT INSTRUCTIONS */}

          {(type === "quiz" || type === "assignment") && hasText && (
            <section className="bg-surface border border-border rounded-2xl p-5 mb-4">
              <h3 className="dsp text-sm font-bold text-text mb-3">
                {type === "assignment"
                  ? "Assignment instructions"
                  : "Lesson material"}
              </h3>

              <div className="text-sm text-text leading-7 whitespace-pre-wrap break-words">
                {lesson.content}
              </div>
            </section>
          )}

          {/* INSTRUCTOR NOTES */}

          {hasNotes && (
            <section className="bg-surface border border-border rounded-2xl p-4 mb-4">
              <h3 className="dsp text-sm font-bold text-text mb-2">
                Instructor notes
              </h3>

              <p className="text-xs text-muted leading-7 whitespace-pre-wrap">
                {lesson.notes}
              </p>
            </section>
          )}

          {/* EMPTY READING CONTENT */}

          {!hasDescription && !hasText && !hasNotes && (
            <section className="bg-surface border border-border rounded-2xl p-5 text-center mb-4">
              <p className="text-xs text-muted">
                Additional lesson instructions and materials have not been added
                yet.
              </p>
            </section>
          )}
        </ReadingTracker>
      ) : (
        <>
          {/* VIDEO LESSON DESCRIPTION */}

          {hasDescription && (
            <section className="bg-surface border border-border rounded-2xl p-4">
              <p className="text-sm text-muted leading-7">
                {lesson.description}
              </p>
            </section>
          )}

          {/* VIDEO LESSON NOTES */}

          {hasNotes && (
            <section className="bg-surface border border-border rounded-2xl p-4">
              <h3 className="dsp text-sm font-bold text-text mb-2">
                Instructor notes
              </h3>

              <p className="text-xs text-muted leading-7 whitespace-pre-wrap">
                {lesson.notes}
              </p>
            </section>
          )}
        </>
      )}

      {/* ATTACHED RESOURCES */}

      {hasResources && (
        <ResourceList
          lessonId={lesson._id}
          resources={lesson.resources}
          progress={progress}
          completed={completed}
          onCompletionReady={onCompletionReady}
          onProgressChange={handleResourceProgressChange}
        />
      )}

      {/* EMPTY LESSON */}

      {!shouldShowVideo &&
        !shouldShowVideoUnavailable &&
        !shouldTrackReading &&
        !hasDescription &&
        !hasText &&
        !hasNotes &&
        !hasResources && (
          <div className="bg-surface border border-border rounded-2xl p-8 text-center">
            <p className="text-3xl mb-3">📚</p>

            <p className="text-sm font-semibold text-text">
              No lesson materials available
            </p>

            <p className="text-xs text-muted mt-2">
              The instructor has not added materials to this lesson yet.
            </p>
          </div>
        )}
    </div>
  );
}
