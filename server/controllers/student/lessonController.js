
import mongoose from "mongoose";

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
import { XP_POINTS } from "../../utils/constants.js";

import {
  checkStudentLessonAccess,
} from "../../utils/lessonAccess.js";

import recordLearningActivity from "../../utils/recordLearningActivity.js";

// ============================================================
// CONSTANTS
// ============================================================

const VIDEO_COMPLETION_THRESHOLD = 90;
const READING_END_THRESHOLD = 95;

// A heartbeat should normally arrive every 10–15 seconds.
// We allow some network delay, but do not credit long gaps.
const MAX_HEARTBEAT_INTERVAL_SECONDS = 30;

// Reading estimate: 200 words per minute.
// Keep a minimum to prevent extremely short lessons from
// being completed immediately, and a maximum to avoid
// unreasonable requirements for very long content.
const READING_WORDS_PER_MINUTE = 200;
const MIN_READING_SECONDS = 30;
const MAX_READING_SECONDS = 600;

const PAID_ACCESS_STATUSES = [
  "partially_paid",
  "paid",
];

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

const getVideoDurationInSeconds = (lesson) => {
  const durationInMinutes = Number(
    lesson?.video?.duration || 0
  );

  if (
    !Number.isFinite(durationInMinutes) ||
    durationInMinutes <= 0
  ) {
    return 0;
  }

  return Math.round(durationInMinutes * 60);
};

const getSnapshotModule = (enrollment, moduleId) => {
  const modules =
    enrollment?.curriculumSnapshot?.modules || [];

  return modules.find((item) =>
    sameId(item?.module, moduleId)
  );
};

const roundSeconds = (value) =>
  Math.round(value * 100) / 100;

// ============================================================
// READING REQUIREMENT
// ============================================================

// Count words from the actual stored lesson content.
// The browser is never allowed to submit its own word count.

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
    Math.max(
      MIN_READING_SECONDS,
      estimatedSeconds
    )
  );

  return {
    wordCount: words,
    requiredSeconds,
    requiredScrollPercent: READING_END_THRESHOLD,
  };
};

// ============================================================
// LESSON COMPLETION TYPE
// ============================================================

const getLessonCompletionType = (lesson) => {
  const type = String(lesson?.type || "")
    .trim()
    .toLowerCase();

  const hasUploadedVideo =
    Boolean(lesson?.video?.public_id);

  const isVideoType =
    type.includes("video");

  const isLiveType =
    type.includes("live");

  if (hasUploadedVideo || isVideoType || isLiveType) {
    return "video";
  }

  // Text, quiz instructions, assignment instructions,
  // and other non-video lesson content use reading progress.
  return "reading";
};

// ============================================================
// COMPLETION REQUIREMENTS
// ============================================================

const getCompletionRequirements = (
  lesson,
  progress
) => {
  const completionType =
    getLessonCompletionType(lesson);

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
      watchedPercentage: roundSeconds(
        watchedPercentage
      ),
      requiredPercentage:
        VIDEO_COMPLETION_THRESHOLD,
      canComplete:
        totalDuration > 0 &&
        watchedPercentage >=
          VIDEO_COMPLETION_THRESHOLD,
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
        reason: "Complete your course payment to continue",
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
        reason: "No course access stage has been unlocked",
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
  const data = lesson.toObject
    ? lesson.toObject()
    : { ...lesson };

  if (data.video) {
    // This is safe metadata for the student interface.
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
  const data = resource.toObject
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
    });

    return progress;
  } catch (error) {
    // The unique student + lesson index protects against
    // simultaneous first requests creating duplicate records.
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
      return sendResponse(
        res,
        400,
        "Invalid course ID"
      );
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
          module: {
            $in: moduleIds,
          },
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
            lesson: {
              $in: lessonIds,
            },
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
            progress
              ? getCompletionRequirements(
                  lesson,
                  progress
                )
              : null;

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
                    progress.totalDuration || 0,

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
              : null,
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
          : {
              isUnlocked: false,
            };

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
          resumeLesson = nextLesson;
          break;
        }
      }
    }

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

        resumeLesson,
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
      }).select(
        "-file.url -file.public_id -file.deliveryType -file.resourceType"
      );
    }

    const safeLesson = sanitizeLesson(lesson);

    safeLesson.resources = resources.map(
      sanitizeResource
    );

    const completionRequirements =
      progress
        ? getCompletionRequirements(
            lesson,
            progress
          )
        : null;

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

    // --------------------------------------------------------
    // VERIFY SERVER-RECORDED COMPLETION REQUIREMENTS
    // --------------------------------------------------------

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

    const requirements =
      getCompletionRequirements(
        lesson,
        existingProgress
      );

    if (requirements.type === "video") {
      if (requirements.totalDuration <= 0) {
        return sendResponse(
          res,
          400,
          "This video lesson has an invalid duration configuration"
        );
      }

      if (!requirements.canComplete) {
        return sendResponse(
          res,
          403,
          `Watch at least ${VIDEO_COMPLETION_THRESHOLD}% of this video before completing the lesson`,
          {
            completionRequirements: requirements,
          }
        );
      }
    } else if (!requirements.canComplete) {
      return sendResponse(
        res,
        403,
        "Continue reading until you reach the end and meet the minimum reading time",
        {
          completionRequirements: requirements,
        }
      );
    }

    const now = new Date();

    // --------------------------------------------------------
    // MARK PROGRESS COMPLETED
    // --------------------------------------------------------

    const progress = await Progress.findOneAndUpdate(
      {
        _id: existingProgress._id,
        isCompleted: {
          $ne: true,
        },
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

    // If another request completed the lesson at the same time,
    // reload the existing progress instead of failing.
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

    // --------------------------------------------------------
    // UPDATE ENROLLMENT COMPLETION ONCE
    // --------------------------------------------------------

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

    // --------------------------------------------------------
    // CALCULATE COURSE PROGRESS
    // --------------------------------------------------------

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

    const totalLessons =
      await Lesson.countDocuments({
        course: course._id,
        isPublished: true,
      });

    const publishedLessonIds =
      totalLessons > 0
        ? await Lesson.find({
            course: course._id,
            isPublished: true,
          }).distinct("_id")
        : [];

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

    // --------------------------------------------------------
    // LESSON XP AND STUDENT COUNTERS
    // --------------------------------------------------------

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

    // --------------------------------------------------------
    // COURSE COMPLETION
    // --------------------------------------------------------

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
            isCompleted: {
              $ne: true,
            },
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

// Request contract:
//
// Video:
// {
//   activityType: "video",
//   currentTime: 35,
//   isPlaying: true,
//   isVisible: true
// }
//
// Reading:
// {
//   activityType: "reading",
//   scrollPercent: 45,
//   isActive: true,
//   isVisible: true
// }
//
// IMPORTANT:
// The browser must never submit watchedDuration,
// watchedPercentage, readingActiveSeconds, or a word count.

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

    const activityType = String(
      req.body?.activityType || ""
    ).toLowerCase();

    if (!["video", "reading"].includes(activityType)) {
      return sendResponse(
        res,
        400,
        "Invalid progress activity type"
      );
    }

    const expectedType =
      getLessonCompletionType(lesson);

    if (activityType !== expectedType) {
      return sendResponse(
        res,
        400,
        "The progress activity type does not match this lesson"
      );
    }

    const now = new Date();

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

    // --------------------------------------------------------
    // VIDEO HEARTBEAT
    // --------------------------------------------------------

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

      let creditedSeconds = 0;

      if (previousHeartbeat) {
        const elapsedSeconds =
          (now.getTime() -
            new Date(previousHeartbeat).getTime()) /
          1000;

        const positionDelta =
          safeCurrentTime - previousPosition;

        // Only credit a normal heartbeat interval.
        // A long pause or disconnected tab earns no
        // accumulated time for the missing interval.
        const validInterval =
          elapsedSeconds > 0 &&
          elapsedSeconds <=
            MAX_HEARTBEAT_INTERVAL_SECONDS;

        // The playback position must move forward.
        // Large jumps are treated as seeking, not watching.
        const validPlaybackMovement =
          positionDelta > 0 &&
          positionDelta <= elapsedSeconds + 2;

        if (
          validInterval &&
          validPlaybackMovement &&
          isPlaying &&
          isVisible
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

      // Compare the previous heartbeat timestamp in the
      // update filter. This prevents two concurrent requests
      // from crediting the same elapsed interval twice.
      const heartbeatFilter = {
        _id: progress._id,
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
            lastAccessedAt: now,
            enrollment: access.enrollment._id,
            course: lesson.course,
          },

          $inc: {
            watchedDuration: creditedSeconds,
          },

          $max: {
            watchedPercentage:
              newWatchedPercentage,
          },
        }
      );

      // Another concurrent heartbeat may have updated this
      // progress record first. Do not retry the same interval.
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

      const completionRequirements =
        getCompletionRequirements(
          lesson,
          latestProgress
        );

      return sendResponse(
        res,
        200,
        updateResult.modifiedCount > 0
          ? "Video progress updated"
          : "Video progress already updated",
        {
          progress: latestProgress,
          completionRequirements,
        }
      );
    }

    // --------------------------------------------------------
    // READING HEARTBEAT
    // --------------------------------------------------------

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

    let creditedSeconds = 0;

    if (previousHeartbeat) {
      const elapsedSeconds =
        (now.getTime() -
          new Date(previousHeartbeat).getTime()) /
        1000;

      const validInterval =
        elapsedSeconds > 0 &&
        elapsedSeconds <=
          MAX_HEARTBEAT_INTERVAL_SECONDS;

      if (
        validInterval &&
        isActive &&
        isVisible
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

    const reachedEnd =
      safeScrollPercent >=
      READING_END_THRESHOLD;

    const readingFilter = {
      _id: progress._id,
      readingLastHeartbeatAt:
        previousHeartbeat,
    };

    const readingUpdateResult =
      await Progress.updateOne(
        readingFilter,
        {
          $set: {
            readingLastHeartbeatAt: now,
            lastAccessedAt: now,
            enrollment: access.enrollment._id,
            course: lesson.course,
          },

          $inc: {
            readingActiveSeconds:
              creditedSeconds,
          },

          $max: {
            readingMaxScrollPercent:
              safeScrollPercent,
          },
        }
      );

    if (reachedEnd) {
      await Progress.updateOne(
        {
          _id: progress._id,
          readingMaxScrollPercent: {
            $gte: READING_END_THRESHOLD,
          },
        },
        {
          $set: {
            readingReachedEnd: true,
          },
        }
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

    const completionRequirements =
      getCompletionRequirements(
        lesson,
        latestProgress
      );

    return sendResponse(
      res,
      200,
      readingUpdateResult.modifiedCount > 0
        ? "Reading progress updated"
        : "Reading progress already updated",
      {
        progress: latestProgress,
        completionRequirements,
      }
    );
  }
);
