import mongoose from "mongoose";
import cloudinary from "../../config/cloudinary.js";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

import Lesson from "../../models/course/Lesson.js";
import Module from "../../models/course/Module.js";
import Resource from "../../models/course/Resource.js";
import Course from "../../models/course/Course.js";

import Enrollment from "../../models/learning/Enrollment.js";
import Progress from "../../models/learning/Progress.js";
import LiveClass from "../../models/live/LiveClass.js";

import Student from "../../models/user/Student.js";
import XP from "../../models/gamification/XP.js";

import sendResponse from "../../utils/sendResponse.js";
import asyncHandler from "../../middlewares/error/asyncHandler.js";

import { calculateCourseProgress } from "../../utils/calculateStats.js";
import { XP_POINTS, LESSON_TYPES } from "../../utils/constants.js";

import {
  checkStudentLessonAccess,
} from "../../utils/lessonAccess.js";

import recordLearningActivity from "../../utils/recordLearningActivity.js";

// ============================================================
// CONSTANTS
// ============================================================

const VIDEO_COMPLETION_THRESHOLD = 90;
const READING_END_THRESHOLD = 95;

const MAX_HEARTBEAT_INTERVAL_SECONDS = 30;

const READING_WORDS_PER_MINUTE = 200;
const MIN_READING_SECONDS = 30;
const MAX_READING_SECONDS = 600;

const PAID_ACCESS_STATUSES = [
  "partially_paid",
  "paid",
];

const RESOURCE_READING_END_THRESHOLD = 95;

const RESOURCE_SECONDS_PER_PAGE = 30;
const MIN_RESOURCE_READING_SECONDS = 30;
const MAX_RESOURCE_READING_SECONDS = 1800;

const MAX_PDF_SIZE_BYTES = 50 * 1024 * 1024;

// ============================================================
// GENERAL HELPERS
// ============================================================

const isValidObjectId = (id) =>
  mongoose.Types.ObjectId.isValid(id);

const sameId = (first, second) => {
  const firstId = first?._id || first;
  const secondId = second?._id || second;

  return (
    firstId != null &&
    secondId != null &&
    firstId.toString() === secondId.toString()
  );
};

const roundSeconds = (value) =>
  Math.round(Number(value) * 100) / 100;

const getVideoDurationInSeconds = (lesson) => {
  const durationInMinutes = Number(
    lesson?.video?.duration
  );

  if (
    !Number.isFinite(durationInMinutes) ||
    durationInMinutes <= 0
  ) {
    return 0;
  }

  // Lesson.video.duration is stored in minutes.
  // Preserve fractional seconds for accurate video tracking.
  return roundSeconds(durationInMinutes * 60);
};

const getSnapshotModule = (enrollment, moduleId) => {
  const modules =
    enrollment?.curriculumSnapshot?.modules || [];

  return modules.find((item) =>
    sameId(item?.module, moduleId)
  );
};

// ============================================================
// READING REQUIREMENTS
// ============================================================

const stripHtml = (value = "") =>
  String(value)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();

const getReadingRequirements = (lesson) => {
  const content = [
    lesson?.title,
    lesson?.description,
    lesson?.content,
    lesson?.notes,
  ]
    .filter(Boolean)
    .join(" ");

  const cleanContent = stripHtml(content);

  const words = cleanContent
    ? cleanContent.split(/\s+/).filter(Boolean).length
    : 0;

  const estimatedSeconds =
    words > 0
      ? Math.ceil(
          (words / READING_WORDS_PER_MINUTE) * 60
        )
      : MIN_READING_SECONDS;

  const requiredSeconds = Math.min(
    MAX_READING_SECONDS,
    Math.max(MIN_READING_SECONDS, estimatedSeconds)
  );

  return {
    wordCount: words,
    requiredSeconds,
    requiredScrollPercent: READING_END_THRESHOLD,
  };
};

// ============================================================
// RESOURCE ERRORS
// ============================================================

const createResourceError = (
  message,
  statusCode = 400
) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

// ============================================================
// VERIFIED PDF METADATA
// ============================================================

const getVerifiedPdfMetadata = async (resource) => {
  const file = resource?.file || {};

  const format = String(file.format || "")
    .toLowerCase()
    .replace(/^\./, "");

  if (format !== "pdf") {
    throw createResourceError(
      "This resource is not a PDF that the in-app reader supports yet.",
      415
    );
  }

  if (!file.public_id) {
    throw createResourceError(
      "The PDF resource has no valid stored file.",
      422
    );
  }

  if (
    file.deliveryType !== "authenticated" ||
    file.resourceType !== "raw"
  ) {
    throw createResourceError(
      "This resource is not stored as a protected authenticated document.",
      403
    );
  }

  // Reuse only backend-verified PDF metadata.
  if (
    Number.isInteger(file.pageCount) &&
    file.pageCount > 0 &&
    Number.isInteger(file.readingRequiredSeconds) &&
    file.readingRequiredSeconds >=
      MIN_RESOURCE_READING_SECONDS &&
    file.pageCountVerifiedAt
  ) {
    return {
      totalPages: file.pageCount,
      requiredSeconds: file.readingRequiredSeconds,
    };
  }

  const expiresAt =
    Math.floor(Date.now() / 1000) + 300;

  const signedUrl =
    cloudinary.utils.private_download_url(
      file.public_id,
      "pdf",
      {
        resource_type: "raw",
        type: "authenticated",
        expires_at: expiresAt,
        attachment: false,
      }
    );

  const response = await fetch(signedUrl);

  if (!response.ok) {
    throw createResourceError(
      "The PDF could not be retrieved for verification.",
      502
    );
  }

  const contentLength = Number(
    response.headers.get("content-length") || 0
  );

  if (contentLength > MAX_PDF_SIZE_BYTES) {
    throw createResourceError(
      "This PDF exceeds the supported reading size.",
      413
    );
  }

  const arrayBuffer = await response.arrayBuffer();

  if (
    arrayBuffer.byteLength === 0 ||
    arrayBuffer.byteLength > MAX_PDF_SIZE_BYTES
  ) {
    throw createResourceError(
      "The PDF file is empty or exceeds the supported size.",
      422
    );
  }

  const bytes = new Uint8Array(arrayBuffer);

  const signature = new TextDecoder().decode(
    bytes.slice(0, 5)
  );

  if (signature !== "%PDF-") {
    throw createResourceError(
      "The stored resource is not a valid PDF file.",
      422
    );
  }

  let loadingTask = null;

  try {
    loadingTask = pdfjs.getDocument({
      data: bytes,
      disableWorker: true,
      isEvalSupported: false,
    });

    const pdfDocument = await loadingTask.promise;

    const totalPages = Number(pdfDocument.numPages);

    if (
      !Number.isInteger(totalPages) ||
      totalPages < 1
    ) {
      throw createResourceError(
        "The PDF has an invalid page count.",
        422
      );
    }

    const requiredSeconds = Math.min(
      MAX_RESOURCE_READING_SECONDS,
      Math.max(
        MIN_RESOURCE_READING_SECONDS,
        totalPages * RESOURCE_SECONDS_PER_PAGE
      )
    );

    const verifiedAt = new Date();

    const updateResult = await Resource.updateOne(
      {
        _id: resource._id,
        "file.public_id": file.public_id,
        "file.deliveryType": "authenticated",
        "file.resourceType": "raw",
      },
      {
        $set: {
          "file.pageCount": totalPages,
          "file.readingRequiredSeconds": requiredSeconds,
          "file.pageCountVerifiedAt": verifiedAt,
        },
      }
    );

    if (!updateResult.matchedCount) {
      throw createResourceError(
        "The resource changed during PDF verification. Please try again.",
        409
      );
    }

    resource.file.pageCount = totalPages;
    resource.file.readingRequiredSeconds =
      requiredSeconds;
    resource.file.pageCountVerifiedAt = verifiedAt;

    return {
      totalPages,
      requiredSeconds,
    };
  } catch (error) {
    if (error.statusCode) {
      throw error;
    }

    console.error(
      "[PDF_METADATA] PDF verification error:",
      error
    );

    throw createResourceError(
      "The PDF could not be read. Please upload a valid PDF.",
      422
    );
  } finally {
    // PDF.js cleanup belongs to the loading task.
    // pdfDocument.destroy() is not available in every version.
    if (loadingTask) {
      try {
        await loadingTask.destroy();
      } catch (cleanupError) {
        console.warn(
          "[PDF_METADATA] PDF cleanup warning:",
          cleanupError.message
        );
      }
    }
  }
};

// ============================================================
// RESOURCE READING REQUIREMENTS
// ============================================================

const getResourceReadingRequirements = async ({
  resources,
  progress,
}) => {
  const readings =
    progress?.resourceReadings || [];

  const items = [];

  for (const resource of resources) {
    const reading = readings.find((item) =>
      sameId(item.resource, resource._id)
    );

    let metadata;

    try {
      metadata = await getVerifiedPdfMetadata(resource);
    } catch (error) {
      items.push({
        resourceId: resource._id,
        name: resource.name,
        supported: false,
        canComplete: false,
        reason: error.message,
      });

      continue;
    }

    const visitedPages = [
      ...new Set(
        (reading?.visitedPages || [])
          .map(Number)
          .filter(
            (page) =>
              Number.isInteger(page) &&
              page >= 1 &&
              page <= metadata.totalPages
          )
      ),
    ];

    const validVisitedPages = visitedPages.length;

    const readingPercentage =
      metadata.totalPages > 0
        ? Math.min(
            100,
            (validVisitedPages / metadata.totalPages) * 100
          )
        : 0;

    const highestPage = Math.min(
      metadata.totalPages,
      Math.max(0, Number(reading?.highestPage || 0))
    );

    const activeSeconds = Number(
      reading?.activeSeconds || 0
    );

    const reachedEnd =
      readingPercentage >=
      RESOURCE_READING_END_THRESHOLD;

    const hasRequiredTime =
      activeSeconds >= metadata.requiredSeconds;

    items.push({
      resourceId: resource._id,
      name: resource.name,
      supported: true,
      totalPages: metadata.totalPages,
      visitedPages: validVisitedPages,
      highestPage,
      readingPercentage: roundSeconds(readingPercentage),
      activeSeconds,
      requiredSeconds: metadata.requiredSeconds,
      reachedEnd,
      hasRequiredTime,
      canComplete:
        reachedEnd && hasRequiredTime,
    });
  }

  const completedCount = items.filter(
    (item) => item.canComplete
  ).length;

  return {
    total: items.length,
    completed: completedCount,
    remaining: items.length - completedCount,
    allCompleted: items.length === completedCount,
    items,
  };
};

// ============================================================
// LESSON COMPLETION TYPE
// ============================================================

const getLessonCompletionType = (lesson) => {
  if (!lesson) {
    return "unavailable";
  }

  const lessonType = String(lesson.type || "")
    .trim()
    .toLowerCase();

  const video = lesson.video || {};

  const hasVideoFile = Boolean(
    String(video.public_id || "").trim() ||
    String(video.url || "").trim()
  );

  const duration = Number(video.duration);

  const hasValidDuration =
    Number.isFinite(duration) && duration > 0;

  const videoType = String(LESSON_TYPES.VIDEO)
    .trim()
    .toLowerCase();

  const liveType = String(LESSON_TYPES.LIVE)
    .trim()
    .toLowerCase();

  const textType = String(LESSON_TYPES.TEXT)
    .trim()
    .toLowerCase();

  const quizType = String(LESSON_TYPES.QUIZ)
    .trim()
    .toLowerCase();

  const assignmentType = String(
    LESSON_TYPES.ASSIGNMENT
  )
    .trim()
    .toLowerCase();

  if (lessonType === videoType) {
    return hasVideoFile && hasValidDuration
      ? "video"
      : "unavailable";
  }

  if (lessonType === liveType) {
    return hasVideoFile && hasValidDuration
      ? "video"
      : "live_attendance";
  }

  if (
    [
      textType,
      quizType,
      assignmentType,
    ].includes(lessonType)
  ) {
    return "reading";
  }

  return "unavailable";
};

// ============================================================
// BASE COMPLETION REQUIREMENTS
// ============================================================

const getCompletionRequirements = (
  lesson,
  progress
) => {
  const completionType =
    getLessonCompletionType(lesson);

  if (completionType === "unavailable") {
    return {
      type: "unavailable",
      canComplete: false,
      reason:
        "This lesson has no playable recording or supported completion method.",
    };
  }

  if (completionType === "live_attendance") {
    return {
      type: "live_attendance",
      canComplete: false,
      reason:
        "Attend the live class to complete this lesson. Attendance tracking is not yet connected.",
    };
  }

  if (completionType === "video") {
    const totalDuration =
      getVideoDurationInSeconds(lesson);

    const watchedDuration = Number(
      progress?.watchedDuration || 0
    );

    const watchedPercentage =
      totalDuration > 0
        ? Math.min(
            100,
            (watchedDuration / totalDuration) * 100
          )
        : 0;

    return {
      type: "video",
      totalDuration,
      watchedDuration,
      watchedPercentage: roundSeconds(watchedPercentage),
      requiredPercentage: VIDEO_COMPLETION_THRESHOLD,
      canComplete:
        totalDuration > 0 &&
        watchedPercentage >= VIDEO_COMPLETION_THRESHOLD,
    };
  }

  const reading = getReadingRequirements(lesson);

  const activeSeconds = Number(
    progress?.readingActiveSeconds || 0
  );

  const scrollPercent = Number(
    progress?.readingMaxScrollPercent || 0
  );

  const reachedEnd =
    progress?.readingReachedEnd === true ||
    scrollPercent >= READING_END_THRESHOLD;

  return {
    type: "reading",
    wordCount: reading.wordCount,
    activeSeconds,
    requiredSeconds: reading.requiredSeconds,
    scrollPercent,
    requiredScrollPercent:
      reading.requiredScrollPercent,
    reachedEnd,
    canComplete:
      activeSeconds >= reading.requiredSeconds &&
      reachedEnd,
  };
};

// ============================================================
// COMBINED COMPLETION REQUIREMENTS
// ============================================================

const getFullCompletionRequirements = async ({
  lesson,
  progress,
  resources,
}) => {
  const baseRequirements =
    getCompletionRequirements(lesson, progress);

  const resourceRequirements =
    await getResourceReadingRequirements({
      resources,
      progress,
    });

  return {
    ...baseRequirements,
    resources: resourceRequirements,
    canComplete:
      baseRequirements.canComplete &&
      resourceRequirements.allCompleted,
  };
};

// ============================================================
// ENROLLMENT ACCESS STATE
// ============================================================

const getEnrollmentAccessState = (enrollment) => {
  if (!enrollment) {
    return {
      hasEnrollment: false,
      canAccessCourse: false,
      hasFullAccess: false,
      unlockedStages: 0,
      reason: "You are not enrolled in this course",
    };
  }

  if (!["active", "completed"].includes(enrollment.status)) {
    return {
      hasEnrollment: true,
      canAccessCourse: false,
      hasFullAccess: false,
      unlockedStages: 0,
      reason: "Your enrollment is not active",
    };
  }

  if (enrollment.courseAccess?.accessRevoked === true) {
    return {
      hasEnrollment: true,
      canAccessCourse: false,
      hasFullAccess: false,
      unlockedStages: 0,
      reason: "Your course access has been revoked",
    };
  }

  if (
    enrollment.paymentStatus === "refunded" ||
    enrollment.refundStatus === "refunded"
  ) {
    return {
      hasEnrollment: true,
      canAccessCourse: false,
      hasFullAccess: false,
      unlockedStages: 0,
      reason: "This enrollment has been refunded",
    };
  }

  if (enrollment.paymentMode === "free") {
    return {
      hasEnrollment: true,
      canAccessCourse: true,
      hasFullAccess: true,
      unlockedStages: 0,
      reason: null,
    };
  }

  if (
    !["full", "installments"].includes(
      enrollment.paymentMode
    )
  ) {
    return {
      hasEnrollment: true,
      canAccessCourse: false,
      hasFullAccess: false,
      unlockedStages: 0,
      reason: "Invalid payment configuration",
    };
  }

  if (
    !PAID_ACCESS_STATUSES.includes(
      enrollment.paymentStatus
    )
  ) {
    return {
      hasEnrollment: true,
      canAccessCourse: false,
      hasFullAccess: false,
      unlockedStages: 0,
      reason: "A successful course payment is required",
    };
  }

  if (enrollment.paymentMode === "full") {
    if (enrollment.paymentStatus !== "paid") {
      return {
        hasEnrollment: true,
        canAccessCourse: false,
        hasFullAccess: false,
        unlockedStages: 0,
        reason:
          "Complete your course payment to continue",
      };
    }

    return {
      hasEnrollment: true,
      canAccessCourse: true,
      hasFullAccess: true,
      unlockedStages: 0,
      reason: null,
    };
  }

  if (
    enrollment.paymentMode === "installments" &&
    enrollment.paymentStatus === "paid"
  ) {
    return {
      hasEnrollment: true,
      canAccessCourse: true,
      hasFullAccess: true,
      unlockedStages: 0,
      reason: null,
    };
  }

  if (enrollment.paymentMode === "installments") {
    const unlockedStages = Number(
      enrollment.courseAccess?.unlockedStages || 0
    );

    if (
      !Number.isInteger(unlockedStages) ||
      unlockedStages < 1
    ) {
      return {
        hasEnrollment: true,
        canAccessCourse: false,
        hasFullAccess: false,
        unlockedStages: 0,
        reason:
          "No course access stage has been unlocked",
      };
    }

    return {
      hasEnrollment: true,
      canAccessCourse: true,
      hasFullAccess: false,
      unlockedStages,
      reason: null,
    };
  }

  return {
    hasEnrollment: true,
    canAccessCourse: false,
    hasFullAccess: false,
    unlockedStages: 0,
    reason: "Course access is unavailable",
  };
};

// ============================================================
// MODULE ACCESS
// ============================================================

const getModuleAccess = ({
  module,
  enrollment,
  accessState,
}) => {
  if (
    accessState.hasFullAccess &&
    accessState.canAccessCourse
  ) {
    return {
      isUnlocked: true,
      accessStage: null,
      unlockedStages: 0,
    };
  }

  if (
    !enrollment ||
    !accessState.canAccessCourse
  ) {
    return {
      isUnlocked: false,
      accessStage: null,
      unlockedStages: 0,
    };
  }

  const snapshotModule = getSnapshotModule(
    enrollment,
    module._id
  );

  if (!snapshotModule) {
    return {
      isUnlocked: false,
      accessStage: null,
      unlockedStages: accessState.unlockedStages,
    };
  }

  const requiredStage = Number(
    snapshotModule.accessStage
  );

  if (
    !Number.isInteger(requiredStage) ||
    requiredStage < 1
  ) {
    return {
      isUnlocked: false,
      accessStage: null,
      unlockedStages: accessState.unlockedStages,
    };
  }

  return {
    isUnlocked:
      requiredStage <= accessState.unlockedStages,
    accessStage: requiredStage,
    unlockedStages: accessState.unlockedStages,
  };
};

// ============================================================
// STUDENT RESPONSE SANITIZATION
// ============================================================

const sanitizeLesson = (lesson) => {
  const data = lesson?.toObject
    ? lesson.toObject()
    : { ...lesson };

  if (data.video) {
    data.video.isAvailable =
      Boolean(data.video.public_id);

    delete data.video.url;
    delete data.video.public_id;
    delete data.video.deliveryType;
    delete data.video.resourceType;
    delete data.video.thumbnail;
  }

  return data;
};

const sanitizeResource = (resource) => {
  const data = resource?.toObject
    ? resource.toObject()
    : { ...resource };

  if (data.file) {
    data.file = {
      size: data.file.size,
      format: data.file.format,
    };
  }

  return data;
};

// ============================================================
// GET OR CREATE PROGRESS
// ============================================================

const getOrCreateProgress = async ({
  studentId,
  lesson,
  enrollment,
}) => {
  let progress = await Progress.findOne({
    student: studentId,
    lesson: lesson._id,
  });

  if (progress) {
    // Keep the saved total duration synchronized with
    // the current lesson configuration.
    const totalDuration =
      getVideoDurationInSeconds(lesson);

    if (progress.totalDuration !== totalDuration) {
      progress.totalDuration = totalDuration;
      progress.course = lesson.course;
      progress.enrollment = enrollment._id;
      await progress.save();
    }

    return progress;
  }

  try {
    progress = await Progress.create({
      student: studentId,
      course: lesson.course,
      lesson: lesson._id,
      enrollment: enrollment._id,
      isCompleted: false,
      totalDuration:
        getVideoDurationInSeconds(lesson),
      resourceReadings: [],
    });

    return progress;
  } catch (error) {
    if (error?.code === 11000) {
      return Progress.findOne({
        student: studentId,
        lesson: lesson._id,
      });
    }

    throw error;
  }
};

// ============================================================
// GET COURSE CURRICULUM
// ============================================================

export const getCurriculum = asyncHandler(
  async (req, res) => {
    const courseId =
      req.params.courseId || req.params.id;

    if (!isValidObjectId(courseId)) {
      return sendResponse(res, 400, "Invalid course ID");
    }

    const studentId = req.user._id;

    const course = await Course.findOne({
      _id: courseId,
      status: "published",
    });

    if (!course) {
      return sendResponse(
        res,
        404,
        "Course not found or unavailable"
      );
    }

    const enrollment = await Enrollment.findOne({
      student: studentId,
      course: course._id,
    });

    const accessState =
      getEnrollmentAccessState(enrollment);

    const modules = await Module.find({
      course: course._id,
      isPublished: true,
    }).sort({
      order: 1,
      createdAt: 1,
    });

    const moduleIds = modules.map(
      (module) => module._id
    );

    const lessons = moduleIds.length
      ? await Lesson.find({
          course: course._id,
          module: { $in: moduleIds },
          isPublished: true,
        }).sort({
          order: 1,
          createdAt: 1,
        })
      : [];

    const lessonIds = lessons.map(
      (lesson) => lesson._id
    );

    const progressRecords =
      enrollment && lessonIds.length
        ? await Progress.find({
            student: studentId,
            course: course._id,
            lesson: { $in: lessonIds },
          })
        : [];

    const progressMap = new Map(
      progressRecords.map((item) => [
        item.lesson.toString(),
        item,
      ])
    );

    const completedLessonIds = new Set(
      (enrollment?.completedLessons || []).map(
        (id) => id.toString()
      )
    );

    const lessonsByModule = new Map();

    for (const lesson of lessons) {
      const moduleId = lesson.module.toString();

      if (!lessonsByModule.has(moduleId)) {
        lessonsByModule.set(moduleId, []);
      }

      lessonsByModule.get(moduleId).push(lesson);
    }

    let unlockedLessonCount = 0;
    let completedLessonCount = 0;

    const curriculum = modules.map((module) => {
      const moduleAccess = getModuleAccess({
        module,
        enrollment,
        accessState,
      });

      const moduleLessons =
        lessonsByModule.get(
          module._id.toString()
        ) || [];

      let completedInModule = 0;
      let unlockedInModule = 0;
      let previewInModule = 0;

      const formattedLessons = moduleLessons.map(
        (lesson) => {
          const lessonId = lesson._id.toString();

          const isPreview =
            lesson.isFreePreview === true;

          const isUnlocked =
            isPreview || moduleAccess.isUnlocked;

          const isCompleted =
            completedLessonIds.has(lessonId);

          const progress =
            progressMap.get(lessonId) || null;

          if (isUnlocked) {
            unlockedLessonCount += 1;
            unlockedInModule += 1;
          }

          if (isPreview) {
            previewInModule += 1;
          }

          if (isCompleted) {
            completedLessonCount += 1;
            completedInModule += 1;
          }

          const completionRequirements =
            getCompletionRequirements(
              lesson,
              progress
            );

          return {
            _id: lesson._id,
            title: lesson.title,
            description: lesson.description,
            order: lesson.order,
            type: lesson.type,
            isFreePreview: isPreview,

            isUnlocked,
            isLocked: !isUnlocked,
            isCompleted,

            accessStage:
              moduleAccess.accessStage,

            progress: progress
              ? {
                  watchedDuration:
                    progress.watchedDuration || 0,
                  totalDuration:
                    getVideoDurationInSeconds(lesson),
                  watchedPercentage:
                    progress.watchedPercentage || 0,
                  lastPosition:
                    progress.lastPosition || 0,
                  readingActiveSeconds:
                    progress.readingActiveSeconds || 0,
                  readingMaxScrollPercent:
                    progress.readingMaxScrollPercent || 0,
                  readingReachedEnd:
                    progress.readingReachedEnd === true,
                  isCompleted:
                    progress.isCompleted === true,
                  completedAt:
                    progress.completedAt || null,
                  completionRequirements,
                }
              : {
                  watchedDuration: 0,
                  totalDuration:
                    getVideoDurationInSeconds(lesson),
                  watchedPercentage: 0,
                  lastPosition: 0,
                  readingActiveSeconds: 0,
                  readingMaxScrollPercent: 0,
                  readingReachedEnd: false,
                  isCompleted: false,
                  completedAt: null,
                  completionRequirements,
                },
          };
        }
      );

      return {
        _id: module._id,
        title: module.title,
        description: module.description,
        order: module.order,
        accessStage:
          moduleAccess.accessStage,
        unlockedStages:
          moduleAccess.unlockedStages,
        isUnlocked:
          moduleAccess.isUnlocked,
        isLocked:
          !moduleAccess.isUnlocked,
        hasPreviewLessons:
          previewInModule > 0,
        totalLessons:
          moduleLessons.length,
        completedLessons:
          completedInModule,
        unlockedLessons:
          unlockedInModule,
        lessons: formattedLessons,
      };
    });

    const totalLessons = lessons.length;

    const courseProgress =
      totalLessons > 0
        ? calculateCourseProgress(
            completedLessonCount,
            totalLessons
          )
        : 0;

    let resumeLesson = null;

    if (enrollment?.lastAccessedLesson) {
      const lastAccessedId =
        enrollment.lastAccessedLesson.toString();

      const lastAccessed = lessons.find(
        (lesson) =>
          lesson._id.toString() === lastAccessedId
      );

      if (lastAccessed) {
        const module = modules.find(
          (item) =>
            sameId(item._id, lastAccessed.module)
        );

        const moduleAccess = module
          ? getModuleAccess({
              module,
              enrollment,
              accessState,
            })
          : { isUnlocked: false };

        const isUnlocked =
          lastAccessed.isFreePreview === true ||
          moduleAccess.isUnlocked;

        const isCompleted =
          completedLessonIds.has(lastAccessedId);

        if (isUnlocked && !isCompleted) {
          resumeLesson = lastAccessed;
        }
      }
    }

    if (!resumeLesson) {
      for (const module of curriculum) {
        const nextLesson = module.lessons.find(
          (lesson) =>
            lesson.isUnlocked &&
            !lesson.isCompleted
        );

        if (nextLesson) {
          const originalLesson = lessons.find(
            (item) =>
              sameId(item._id, nextLesson._id)
          );

          if (originalLesson) {
            resumeLesson = originalLesson;
          }

          break;
        }
      }
    }

    const safeResumeLesson = resumeLesson
      ? sanitizeLesson(resumeLesson)
      : null;

    const liveClasses =
      enrollment && accessState.canAccessCourse
        ? await LiveClass.find({
            course: course._id,
          })
            .select(
              "title description status scheduledAt startAt endAt duration"
            )
            .sort({
              scheduledAt: 1,
              startAt: 1,
            })
        : [];

    return sendResponse(
      res,
      200,
      "Course curriculum retrieved successfully",
      {
        course: {
          _id: course._id,
          title: course.title,
          description: course.description,
          thumbnail: course.thumbnail,
          totalLessons,
        },

        enrollment: enrollment
          ? {
              _id: enrollment._id,
              status: enrollment.status,
              paymentMode: enrollment.paymentMode,
              paymentStatus: enrollment.paymentStatus,
              progress: courseProgress,
              totalLessonsCompleted:
                completedLessonCount,
              isCompleted:
                enrollment.isCompleted,
              enrolledAt:
                enrollment.enrolledAt,
            }
          : null,

        access: {
          hasEnrollment:
            accessState.hasEnrollment,
          canAccessCourse:
            accessState.canAccessCourse,
          hasFullAccess:
            accessState.hasFullAccess,
          unlockedStages:
            accessState.unlockedStages,
          accessRevoked:
            enrollment?.courseAccess?.accessRevoked === true,
          reason:
            accessState.reason,
        },

        progress: {
          totalLessons,
          completedLessons:
            completedLessonCount,
          unlockedLessons:
            unlockedLessonCount,
          percentage:
            courseProgress,
        },

        resumeLesson: safeResumeLesson,
        curriculum,
        liveClasses,
      }
    );
  }
);

// ============================================================
// GET SINGLE LESSON
// ============================================================

export const getLesson = asyncHandler(
  async (req, res) => {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return sendResponse(res, 400, "Invalid lesson ID");
    }

    const access = await checkStudentLessonAccess({
      studentId: req.user._id,
      lessonId: id,
    });

    if (!access.allowed) {
      return sendResponse(
        res,
        access.statusCode || 403,
        access.message ||
          "You do not have access to this lesson"
      );
    }

    const lesson = access.lesson;

    let progress = null;
    let resources = [];

    if (!access.isPreview && access.enrollment) {
      const now = new Date();

      const totalDuration =
        getVideoDurationInSeconds(lesson);

      progress = await Progress.findOneAndUpdate(
        {
          student: req.user._id,
          lesson: lesson._id,
        },
        {
          $set: {
            lastAccessedAt: now,
            totalDuration,
            enrollment: access.enrollment._id,
            course: lesson.course,
          },

          $setOnInsert: {
            student: req.user._id,
            lesson: lesson._id,
            isCompleted: false,
            watchedDuration: 0,
            watchedPercentage: 0,
            lastPosition: 0,
            readingActiveSeconds: 0,
            readingMaxScrollPercent: 0,
            readingReachedEnd: false,
            videoWasPlaying: false,
            videoWasVisible: false,
            readingWasActive: false,
            readingWasVisible: false,
            resourceReadings: [],
          },

          $inc: {
            accessCount: 1,
          },
        },
        {
          new: true,
          upsert: true,
          setDefaultsOnInsert: true,
        }
      );

      await Enrollment.findByIdAndUpdate(
        access.enrollment._id,
        {
          $set: {
            lastAccessedAt: now,
            lastAccessedLesson: lesson._id,
          },
        }
      );

      resources = await Resource.find({
        lesson: lesson._id,
        course: lesson.course,
      });
    }

    const safeLesson = sanitizeLesson(lesson);

    safeLesson.resources = resources.map(
      sanitizeResource
    );

    const completionRequirements =
      await getFullCompletionRequirements({
        lesson,
        progress,
        resources,
      });

    return sendResponse(
      res,
      200,
      "Lesson retrieved successfully",
      {
        lesson: safeLesson,
        progress,
        completionRequirements,

        access: {
          isPreview: access.isPreview,
          hasFullAccess: access.hasFullAccess,
          accessStage: access.accessStage,
          unlockedStages:
            access.unlockedStages || 0,
        },
      }
    );
  }
);

// ============================================================
// COMPLETE LESSON
// ============================================================

export const completeLesson = asyncHandler(
  async (req, res) => {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return sendResponse(res, 400, "Invalid lesson ID");
    }

    const access = await checkStudentLessonAccess({
      studentId: req.user._id,
      lessonId: id,
    });

    if (!access.allowed) {
      return sendResponse(
        res,
        access.statusCode || 403,
        access.message ||
          "You do not have access to this lesson"
      );
    }

    if (access.isPreview || !access.enrollment) {
      return sendResponse(
        res,
        403,
        "Enroll in this course before completing lessons"
      );
    }

    const lesson = access.lesson;
    const enrollment = access.enrollment;

    if (!sameId(enrollment.course, lesson.course)) {
      return sendResponse(
        res,
        403,
        "Invalid course enrollment"
      );
    }

    const existingProgress = await Progress.findOne({
      student: req.user._id,
      lesson: lesson._id,
      enrollment: enrollment._id,
    });

    if (!existingProgress) {
      return sendResponse(
        res,
        403,
        "Start this lesson before completing it"
      );
    }

    const attachedResources = await Resource.find({
      lesson: lesson._id,
      course: lesson.course,
    });

    const requirements =
      await getFullCompletionRequirements({
        lesson,
        progress: existingProgress,
        resources: attachedResources,
      });

    if (requirements.type === "unavailable") {
      return sendResponse(
        res,
        409,
        requirements.reason
      );
    }

    if (requirements.type === "live_attendance") {
      return sendResponse(
        res,
        409,
        requirements.reason
      );
    }

    // VIDEO REQUIREMENTS

    if (requirements.type === "video") {
      if (requirements.totalDuration <= 0) {
        return sendResponse(
          res,
          400,
          "This video lesson has an invalid duration configuration"
        );
      }

      if (
        requirements.watchedPercentage <
        VIDEO_COMPLETION_THRESHOLD
      ) {
        return sendResponse(
          res,
          403,
          `Watch at least ${VIDEO_COMPLETION_THRESHOLD}% of this video before completing the lesson`,
          {
            completionRequirements: requirements,
          }
        );
      }
    }

    // LESSON READING REQUIREMENTS

    else if (requirements.type === "reading") {
      if (
        requirements.activeSeconds <
          requirements.requiredSeconds ||
        !requirements.reachedEnd
      ) {
        return sendResponse(
          res,
          403,
          "Continue reading until you reach the end and meet the minimum reading time",
          {
            completionRequirements: requirements,
          }
        );
      }
    } else {
      return sendResponse(
        res,
        409,
        "This lesson type does not support automatic completion"
      );
    }

    // ATTACHED RESOURCE REQUIREMENTS

    if (!requirements.resources.allCompleted) {
      return sendResponse(
        res,
        403,
        "Read every attached PDF resource before completing this lesson",
        {
          completionRequirements: requirements,
        }
      );
    }

    if (!requirements.canComplete) {
      return sendResponse(
        res,
        403,
        "You have not met all lesson completion requirements",
        {
          completionRequirements: requirements,
        }
      );
    }

    const now = new Date();

    // MARK PROGRESS COMPLETED

    const progress = await Progress.findOneAndUpdate(
      {
        _id: existingProgress._id,
        isCompleted: { $ne: true },
      },
      {
        $set: {
          isCompleted: true,
          completedAt: now,
          lastAccessedAt: now,
          totalDuration:
            getVideoDurationInSeconds(lesson),
          enrollment: enrollment._id,
          course: lesson.course,
        },
      },
      {
        new: true,
      }
    );

    const finalProgress =
      progress ||
      await Progress.findById(existingProgress._id);

    if (!finalProgress) {
      return sendResponse(
        res,
        404,
        "Lesson progress could not be found"
      );
    }

    // UPDATE ENROLLMENT COMPLETION ONCE

    const updatedEnrollment =
      await Enrollment.findOneAndUpdate(
        {
          _id: enrollment._id,
          completedLessons: {
            $ne: lesson._id,
          },
        },
        {
          $addToSet: {
            completedLessons: lesson._id,
          },

          $inc: {
            totalLessonsCompleted: 1,
          },

          $set: {
            lastAccessedAt: now,
            lastAccessedLesson: lesson._id,
          },
        },
        {
          new: true,
        }
      );

    const currentEnrollment =
      updatedEnrollment ||
      await Enrollment.findById(enrollment._id);

    if (!currentEnrollment) {
      return sendResponse(
        res,
        404,
        "Enrollment not found"
      );
    }

    // CALCULATE COURSE PROGRESS

    const course = await Course.findById(
      lesson.course
    );

    if (!course) {
      return sendResponse(
        res,
        404,
        "Course not found"
      );
    }

    const publishedModules = await Module.find({
      course: course._id,
      isPublished: true,
    }).select("_id");

    const publishedModuleIds =
      publishedModules.map((item) => item._id);

    const publishedLessonIds =
      publishedModuleIds.length > 0
        ? await Lesson.find({
            course: course._id,
            module: { $in: publishedModuleIds },
            isPublished: true,
          }).distinct("_id")
        : [];

    const totalLessons =
      publishedLessonIds.length;

    const publishedLessonIdSet = new Set(
      publishedLessonIds.map(
        (item) => item.toString()
      )
    );

    const completedCount = (
      currentEnrollment.completedLessons || []
    ).filter((item) =>
      publishedLessonIdSet.has(item.toString())
    ).length;

    const courseProgress =
      totalLessons > 0
        ? calculateCourseProgress(
            completedCount,
            totalLessons
          )
        : 0;

    await Enrollment.findByIdAndUpdate(
      currentEnrollment._id,
      {
        $set: {
          progress: courseProgress,
          lastAccessedAt: now,
          lastAccessedLesson: lesson._id,
        },
      }
    );

    // LESSON XP AND STUDENT COUNTERS

    if (updatedEnrollment) {
      const lessonXP =
        XP_POINTS.LESSON_COMPLETE || 0;

      await Student.findOneAndUpdate(
        {
          user: req.user._id,
        },
        {
          $inc: {
            totalLessonsCompleted: 1,
            xpPoints: lessonXP,
          },
        }
      );

      if (lessonXP > 0) {
        await XP.create({
          student: req.user._id,
          course: lesson.course,
          action: "LESSON_COMPLETE",
          points: lessonXP,
          description: `Completed lesson: ${lesson.title}`,
          reference: {
            model: "Lesson",
            id: lesson._id,
          },
        });
      }

      await recordLearningActivity({
        studentId: req.user._id,
      });
    }

    // COURSE COMPLETION

    let courseCompleted =
      currentEnrollment.isCompleted === true;

    if (
      totalLessons > 0 &&
      courseProgress >= 100 &&
      !courseCompleted
    ) {
      const newlyCompletedEnrollment =
        await Enrollment.findOneAndUpdate(
          {
            _id: currentEnrollment._id,
            isCompleted: { $ne: true },
          },
          {
            $set: {
              isCompleted: true,
              status: "completed",
              completedAt: now,
              progress: 100,
            },
          },
          {
            new: true,
          }
        );

      if (newlyCompletedEnrollment) {
        courseCompleted = true;

        const courseXP =
          XP_POINTS.COURSE_COMPLETE || 0;

        await Student.findOneAndUpdate(
          {
            user: req.user._id,
          },
          {
            $inc: {
              totalCoursesCompleted: 1,
              xpPoints: courseXP,
            },
          }
        );

        if (courseXP > 0) {
          await XP.create({
            student: req.user._id,
            course: lesson.course,
            action: "COURSE_COMPLETE",
            points: courseXP,
            description: `Completed course: ${course.title}`,
            reference: {
              model: "Course",
              id: course._id,
            },
          });
        }
      } else {
        courseCompleted = true;
      }
    }

    return sendResponse(
      res,
      200,
      "Lesson completed successfully",
      {
        progress: finalProgress,
        completionRequirements: requirements,
        courseProgress,
        completedLessons: completedCount,
        totalLessons,
        courseCompleted,
      }
    );
  }
);

// ============================================================
// UPDATE LESSON PROGRESS
// ============================================================

export const updateProgress = asyncHandler(
  async (req, res) => {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return sendResponse(
        res,
        400,
        "Invalid lesson ID"
      );
    }

    const access = await checkStudentLessonAccess({
      studentId: req.user._id,
      lessonId: id,
    });

    if (!access.allowed) {
      return sendResponse(
        res,
        access.statusCode || 403,
        access.message ||
          "You do not have access to this lesson"
      );
    }

    if (access.isPreview || !access.enrollment) {
      return sendResponse(
        res,
        403,
        "Enroll in this course before saving lesson progress"
      );
    }

    const lesson = access.lesson;

    // VALIDATE ACTIVITY TYPE

    const activityType = String(
      req.body?.activityType || ""
    )
      .trim()
      .toLowerCase();

    if (
      !["video", "reading", "resource"].includes(
        activityType
      )
    ) {
      return sendResponse(
        res,
        400,
        "Invalid progress activity type"
      );
    }

    // VALIDATE LESSON ACTIVITY CONFIGURATION

    let expectedType = null;

    if (activityType !== "resource") {
      expectedType = getLessonCompletionType(lesson);

      if (expectedType === "unavailable") {
        console.error(
          "[LESSON_PROGRESS] Unsupported lesson configuration",
          {
            studentId: req.user._id.toString(),
            lessonId: lesson._id.toString(),
            lessonType: lesson.type,
            allowedLessonTypes: LESSON_TYPES,
            videoPublicIdExists: Boolean(
              lesson.video?.public_id
            ),
            videoUrlExists: Boolean(
              lesson.video?.url
            ),
            videoDuration: lesson.video?.duration,
            videoDurationSeconds:
              getVideoDurationInSeconds(lesson),
            requestedActivityType: activityType,
          }
        );

        return sendResponse(
          res,
          409,
          "This lesson is not configured for the requested progress activity. Check its lesson type and content configuration."
        );
      }

      if (expectedType === "live_attendance") {
        return sendResponse(
          res,
          409,
          "This live lesson requires attendance tracking. Reading or video progress cannot complete it."
        );
      }

      if (activityType !== expectedType) {
        console.error(
          "[LESSON_PROGRESS] Activity type mismatch",
          {
            studentId: req.user._id.toString(),
            lessonId: lesson._id.toString(),
            lessonType: lesson.type,
            expectedType,
            receivedActivityType: activityType,
          }
        );

        return sendResponse(
          res,
          400,
          `This lesson requires ${expectedType} progress tracking.`
        );
      }
    }

    console.log(
      "[LESSON_PROGRESS] Request accepted",
      {
        studentId: req.user._id.toString(),
        lessonId: lesson._id.toString(),
        lessonType: lesson.type,
        activityType,
        expectedType,
        resourceId: req.body?.resourceId || null,
        currentPage: req.body?.currentPage ?? null,
        currentTime: req.body?.currentTime ?? null,
        scrollPercent: req.body?.scrollPercent ?? null,
      }
    );

    const now = new Date();

    // GET OR CREATE PROGRESS

    const progress = await getOrCreateProgress({
      studentId: req.user._id,
      lesson,
      enrollment: access.enrollment,
    });

    if (!progress) {
      return sendResponse(
        res,
        500,
        "Unable to initialize lesson progress"
      );
    }

    // ALREADY COMPLETED

    if (progress.isCompleted) {
      const attachedResources = await Resource.find({
        lesson: lesson._id,
        course: lesson.course,
      });

      const completionRequirements =
        await getFullCompletionRequirements({
          lesson,
          progress,
          resources: attachedResources,
        });

      return sendResponse(
        res,
        200,
        "This lesson has already been completed",
        {
          progress,
          completionRequirements,
        }
      );
    }

    // ========================================================
    // RESOURCE PDF READING HEARTBEAT
    // ========================================================

    if (activityType === "resource") {
      const resourceId = req.body?.resourceId;

      const currentPage = Number(
        req.body?.currentPage
      );

      const isActive =
        req.body?.isActive === true;

      const isVisible =
        req.body?.isVisible === true;

      if (!isValidObjectId(resourceId)) {
        return sendResponse(
          res,
          400,
          "Invalid resource ID"
        );
      }

      if (
        !Number.isInteger(currentPage) ||
        currentPage < 1
      ) {
        return sendResponse(
          res,
          400,
          "Invalid PDF page position"
        );
      }

      // Only a resource attached to this exact lesson
      // and course can receive progress.

      const resource = await Resource.findOne({
        _id: resourceId,
        lesson: lesson._id,
        course: lesson.course,
      });

      if (!resource) {
        return sendResponse(
          res,
          404,
          "Resource not found in this lesson"
        );
      }

      let metadata;

      try {
        metadata =
          await getVerifiedPdfMetadata(resource);
      } catch (error) {
        console.error(
          "[RESOURCE_PROGRESS] PDF verification failed",
          {
            studentId: req.user._id.toString(),
            lessonId: lesson._id.toString(),
            resourceId: resource._id.toString(),
            message: error.message,
          }
        );

        return sendResponse(
          res,
          error.statusCode || 422,
          error.message
        );
      }

      if (currentPage > metadata.totalPages) {
        return sendResponse(
          res,
          400,
          "The requested page exceeds the verified PDF page count"
        );
      }

      const latestBeforeUpdate =
        await Progress.findOne({
          _id: progress._id,
          student: req.user._id,
          lesson: lesson._id,
          enrollment: access.enrollment._id,
          isCompleted: { $ne: true },
        });

      if (!latestBeforeUpdate) {
        return sendResponse(
          res,
          409,
          "Lesson progress is no longer available for updating"
        );
      }

      const existingReading =
        latestBeforeUpdate.resourceReadings?.find(
          (item) =>
            sameId(item.resource, resource._id)
        );

      const previousHeartbeat =
        existingReading?.lastHeartbeatAt || null;

      const wasPreviouslyActive =
        existingReading?.wasActive === true &&
        existingReading?.wasVisible === true;

      let creditedSeconds = 0;

      if (
        previousHeartbeat &&
        wasPreviouslyActive
      ) {
        const elapsedSeconds =
          (now.getTime() -
            new Date(previousHeartbeat).getTime()) /
          1000;

        if (
          elapsedSeconds > 0 &&
          elapsedSeconds <=
            MAX_HEARTBEAT_INTERVAL_SECONDS
        ) {
          creditedSeconds = Math.min(
            elapsedSeconds,
            MAX_HEARTBEAT_INTERVAL_SECONDS
          );
        }
      }

      creditedSeconds = roundSeconds(
        Math.max(0, creditedSeconds)
      );

      const existingVisitedPages = [
        ...new Set(
          (existingReading?.visitedPages || [])
            .map(Number)
            .filter(
              (page) =>
                Number.isInteger(page) &&
                page >= 1 &&
                page <= metadata.totalPages
            )
        ),
      ];

      const nextVisitedPages = [
        ...new Set([
          ...existingVisitedPages,
          currentPage,
        ]),
      ];

      const readingPercentage = Math.min(
        100,
        (nextVisitedPages.length /
          metadata.totalPages) *
          100
      );

      const reachedEnd =
        readingPercentage >=
        RESOURCE_READING_END_THRESHOLD;

      let updateResult;

      if (!existingReading) {
        // FIRST HEARTBEAT FOR THIS RESOURCE

        updateResult = await Progress.updateOne(
          {
            _id: latestBeforeUpdate._id,
            student: req.user._id,
            lesson: lesson._id,
            enrollment: access.enrollment._id,
            isCompleted: { $ne: true },
            "resourceReadings.resource": {
              $ne: resource._id,
            },
          },
          {
            $push: {
              resourceReadings: {
                resource: resource._id,
                totalPages: metadata.totalPages,
                requiredSeconds:
                  metadata.requiredSeconds,
                highestPage: currentPage,
                visitedPages: [currentPage],
                readingPercentage:
                  roundSeconds(readingPercentage),
                activeSeconds: 0,
                lastHeartbeatAt: now,
                wasActive: isActive,
                wasVisible: isVisible,
                reachedEnd,
              },
            },
          }
        );
      } else {
        // SUBSEQUENT HEARTBEATS

        const readingFilter = {
          _id: latestBeforeUpdate._id,
          student: req.user._id,
          lesson: lesson._id,
          enrollment: access.enrollment._id,
          isCompleted: { $ne: true },
          resourceReadings: {
            $elemMatch: {
              resource: resource._id,
              lastHeartbeatAt: previousHeartbeat,
            },
          },
        };

        updateResult = await Progress.updateOne(
          readingFilter,
          {
            $set: {
              "resourceReadings.$.lastHeartbeatAt": now,
              "resourceReadings.$.totalPages":
                metadata.totalPages,
              "resourceReadings.$.requiredSeconds":
                metadata.requiredSeconds,
              "resourceReadings.$.readingPercentage":
                roundSeconds(readingPercentage),
              "resourceReadings.$.wasActive": isActive,
              "resourceReadings.$.wasVisible": isVisible,
              "resourceReadings.$.reachedEnd":
                reachedEnd,
            },

            $addToSet: {
              "resourceReadings.$.visitedPages":
                currentPage,
            },

            $max: {
              "resourceReadings.$.highestPage":
                currentPage,
            },

            $inc: {
              "resourceReadings.$.activeSeconds":
                creditedSeconds,
            },
          }
        );
      }

      if (!updateResult?.matchedCount) {
        console.warn(
          "[RESOURCE_PROGRESS] Heartbeat update conflict",
          {
            studentId: req.user._id.toString(),
            lessonId: lesson._id.toString(),
            resourceId: resource._id.toString(),
          }
        );

        return sendResponse(
          res,
          409,
          "Your reading progress changed during this request. Please continue reading."
        );
      }

      const latestProgress =
        await Progress.findOne({
          _id: progress._id,
          student: req.user._id,
          lesson: lesson._id,
          enrollment: access.enrollment._id,
        });

      if (!latestProgress) {
        return sendResponse(
          res,
          404,
          "Lesson progress not found"
        );
      }

      const attachedResources = await Resource.find({
        lesson: lesson._id,
        course: lesson.course,
      });

      const completionRequirements =
        await getFullCompletionRequirements({
          lesson,
          progress: latestProgress,
          resources: attachedResources,
        });

      await Enrollment.findByIdAndUpdate(
        access.enrollment._id,
        {
          $set: {
            lastAccessedAt: now,
            lastAccessedLesson: lesson._id,
          },
        }
      );

      console.log(
        "[RESOURCE_PROGRESS] Heartbeat saved",
        {
          studentId: req.user._id.toString(),
          lessonId: lesson._id.toString(),
          resourceId: resource._id.toString(),
          currentPage,
          totalPages: metadata.totalPages,
          creditedSeconds,
          readingPercentage:
            roundSeconds(readingPercentage),
          activeSeconds:
            latestProgress.resourceReadings?.find(
              (item) =>
                sameId(item.resource, resource._id)
            )?.activeSeconds || 0,
        }
      );

      return sendResponse(
        res,
        200,
        "Resource reading progress updated",
        {
          progress: latestProgress,
          completionRequirements,
        }
      );
    }

    // ========================================================
    // VIDEO HEARTBEAT
    // ========================================================

    if (activityType === "video") {
      const totalDuration =
        getVideoDurationInSeconds(lesson);

      if (totalDuration <= 0) {
        return sendResponse(
          res,
          400,
          "This video lesson has an invalid duration configuration"
        );
      }

      const currentTime = Number(
        req.body?.currentTime
      );

      const isPlaying =
        req.body?.isPlaying === true;

      const isVisible =
        req.body?.isVisible === true;

      if (
        !Number.isFinite(currentTime) ||
        currentTime < 0 ||
        currentTime > totalDuration + 2
      ) {
        return sendResponse(
          res,
          400,
          "Invalid video playback position"
        );
      }

      const safeCurrentTime = Math.min(
        currentTime,
        totalDuration
      );

      const previousHeartbeat =
        progress.videoLastHeartbeatAt || null;

      const previousPosition = Number(
        progress.lastPosition || 0
      );

      const wasPreviouslyActive =
        progress.videoWasPlaying === true &&
        progress.videoWasVisible === true;

      let creditedSeconds = 0;

      if (
        previousHeartbeat &&
        wasPreviouslyActive
      ) {
        const elapsedSeconds =
          (now.getTime() -
            new Date(previousHeartbeat).getTime()) /
          1000;

        const positionDelta =
          safeCurrentTime - previousPosition;

        const validInterval =
          elapsedSeconds > 0 &&
          elapsedSeconds <=
            MAX_HEARTBEAT_INTERVAL_SECONDS;

        const validPlaybackMovement =
          positionDelta > 0 &&
          positionDelta <= elapsedSeconds + 2;

        if (
          validInterval &&
          validPlaybackMovement
        ) {
          creditedSeconds = Math.min(
            positionDelta,
            elapsedSeconds
          );
        }
      }

      creditedSeconds = roundSeconds(
        Math.max(0, creditedSeconds)
      );

      const newWatchedDuration = Math.min(
        totalDuration,
        roundSeconds(
          Number(progress.watchedDuration || 0) +
            creditedSeconds
        )
      );

      const newWatchedPercentage =
        totalDuration > 0
          ? Math.min(
              100,
              (newWatchedDuration / totalDuration) *
                100
            )
          : 0;

      const heartbeatFilter = {
        _id: progress._id,
        student: req.user._id,
        lesson: lesson._id,
        enrollment: access.enrollment._id,
        isCompleted: { $ne: true },
        videoLastHeartbeatAt:
          previousHeartbeat,
      };

      const updateResult = await Progress.updateOne(
        heartbeatFilter,
        {
          $set: {
            videoLastHeartbeatAt: now,
            lastPosition: safeCurrentTime,
            totalDuration,
            watchedDuration: newWatchedDuration,
            watchedPercentage: roundSeconds(
              newWatchedPercentage
            ),
            lastAccessedAt: now,
            enrollment: access.enrollment._id,
            course: lesson.course,
            videoWasPlaying: isPlaying,
            videoWasVisible: isVisible,
          },
        }
      );

      if (!updateResult?.matchedCount) {
        console.warn(
          "[VIDEO_PROGRESS] Heartbeat update conflict",
          {
            studentId: req.user._id.toString(),
            lessonId: lesson._id.toString(),
            currentTime: safeCurrentTime,
          }
        );

        return sendResponse(
          res,
          409,
          "Your video progress changed during this request. Please continue watching."
        );
      }

      const latestProgress =
        await Progress.findById(progress._id);

      if (!latestProgress) {
        return sendResponse(
          res,
          404,
          "Lesson progress not found"
        );
      }

      await Enrollment.findByIdAndUpdate(
        access.enrollment._id,
        {
          $set: {
            lastAccessedAt: now,
            lastAccessedLesson: lesson._id,
          },
        }
      );

      const attachedResources = await Resource.find({
        lesson: lesson._id,
        course: lesson.course,
      });

      const completionRequirements =
        await getFullCompletionRequirements({
          lesson,
          progress: latestProgress,
          resources: attachedResources,
        });

      console.log(
        "[VIDEO_PROGRESS] Heartbeat saved",
        {
          studentId: req.user._id.toString(),
          lessonId: lesson._id.toString(),
          currentTime: safeCurrentTime,
          totalDuration,
          creditedSeconds,
          watchedDuration:
            latestProgress.watchedDuration,
          watchedPercentage:
            latestProgress.watchedPercentage,
          isPlaying,
          isVisible,
        }
      );

      return sendResponse(
        res,
        200,
        "Video progress updated",
        {
          progress: latestProgress,
          completionRequirements,
        }
      );
    }

    // ========================================================
    // LESSON READING HEARTBEAT
    // ========================================================

    const scrollPercent = Number(
      req.body?.scrollPercent
    );

    const isActive =
      req.body?.isActive === true;

    const isVisible =
      req.body?.isVisible === true;

    if (
      !Number.isFinite(scrollPercent) ||
      scrollPercent < 0 ||
      scrollPercent > 100
    ) {
      return sendResponse(
        res,
        400,
        "Invalid reading scroll position"
      );
    }

    const safeScrollPercent = Math.min(
      100,
      Math.max(0, scrollPercent)
    );

    const previousHeartbeat =
      progress.readingLastHeartbeatAt || null;

    const wasPreviouslyActive =
      progress.readingWasActive === true &&
      progress.readingWasVisible === true;

    let creditedSeconds = 0;

    if (
      previousHeartbeat &&
      wasPreviouslyActive
    ) {
      const elapsedSeconds =
        (now.getTime() -
          new Date(previousHeartbeat).getTime()) /
        1000;

      const validInterval =
        elapsedSeconds > 0 &&
        elapsedSeconds <=
          MAX_HEARTBEAT_INTERVAL_SECONDS;

      if (validInterval) {
        creditedSeconds = Math.min(
          elapsedSeconds,
          MAX_HEARTBEAT_INTERVAL_SECONDS
        );
      }
    }

    creditedSeconds = roundSeconds(
      Math.max(0, creditedSeconds)
    );

    const readingReachedEnd =
      safeScrollPercent >=
      READING_END_THRESHOLD;

    const readingFilter = {
      _id: progress._id,
      student: req.user._id,
      lesson: lesson._id,
      enrollment: access.enrollment._id,
      isCompleted: { $ne: true },
      readingLastHeartbeatAt:
        previousHeartbeat,
    };

    const readingUpdate = {
      $set: {
        readingLastHeartbeatAt: now,
        lastAccessedAt: now,
        enrollment: access.enrollment._id,
        course: lesson.course,
        readingWasActive: isActive,
        readingWasVisible: isVisible,
      },

      $inc: {
        readingActiveSeconds:
          creditedSeconds,
      },

      $max: {
        readingMaxScrollPercent:
          safeScrollPercent,
      },
    };

    if (readingReachedEnd) {
      readingUpdate.$set.readingReachedEnd = true;
    }

    const readingUpdateResult =
      await Progress.updateOne(
        readingFilter,
        readingUpdate
      );

    if (!readingUpdateResult?.matchedCount) {
      console.warn(
        "[READING_PROGRESS] Heartbeat update conflict",
        {
          studentId: req.user._id.toString(),
          lessonId: lesson._id.toString(),
          scrollPercent: safeScrollPercent,
        }
      );

      return sendResponse(
        res,
        409,
        "Your reading progress changed during this request. Please continue reading."
      );
    }

    const latestProgress =
      await Progress.findById(progress._id);

    if (!latestProgress) {
      return sendResponse(
        res,
        404,
        "Lesson progress not found"
      );
    }

    await Enrollment.findByIdAndUpdate(
      access.enrollment._id,
      {
        $set: {
          lastAccessedAt: now,
          lastAccessedLesson: lesson._id,
        },
      }
    );

    const attachedResources = await Resource.find({
      lesson: lesson._id,
      course: lesson.course,
    });

    const completionRequirements =
      await getFullCompletionRequirements({
        lesson,
        progress: latestProgress,
        resources: attachedResources,
      });

    console.log(
      "[READING_PROGRESS] Heartbeat saved",
      {
        studentId: req.user._id.toString(),
        lessonId: lesson._id.toString(),
        scrollPercent: safeScrollPercent,
        creditedSeconds,
        readingActiveSeconds:
          latestProgress.readingActiveSeconds,
        readingMaxScrollPercent:
          latestProgress.readingMaxScrollPercent,
        readingReachedEnd:
          latestProgress.readingReachedEnd,
      }
    );

    return sendResponse(
      res,
      200,
      "Reading progress updated",
      {
        progress: latestProgress,
        completionRequirements,
      }
    );
  }
);
