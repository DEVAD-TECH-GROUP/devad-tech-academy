
import mongoose from "mongoose";

import Lesson from "../../models/course/Lesson.js";
import Module from "../../models/course/Module.js";
import Resource from "../../models/course/Resource.js";
import Course from "../../models/course/Course.js";

import Enrollment from "../../models/learning/Enrollment.js";
import Progress from "../../models/learning/Progress.js";
import LiveClass from "../../models/learning/LiveClass.js";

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

// ============================================================
// ENROLLMENT ACCESS STATE
// ============================================================

// This mirrors checkStudentLessonAccess().
// It is used by the curriculum endpoint to display which
// modules and lessons are available without trusting live
// instructor accessStage changes.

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

  // Free enrollments do not require payment.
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

  // Full-payment enrollment requires fully paid status.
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

  // A fully paid installment plan receives full access.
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

  // Partially paid installment enrollment.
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
  // Full access does not depend on a curriculum snapshot.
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

  // No valid enrollment means only free-preview lessons
  // can be accessed.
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

  // A module absent from the snapshot is not included
  // in this student's installment curriculum.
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
// GET COURSE CURRICULUM
// ============================================================

// Returns:
// - Published modules
// - Published lessons
// - Module access stages
// - Locked/unlocked lesson states
// - Lesson completion states
// - Course progress
// - Resume lesson
// - Enrollment/payment access information
// - Scheduled/live class information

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

    // --------------------------------------------------------
    // FIND COURSE
    // --------------------------------------------------------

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

    // --------------------------------------------------------
    // FIND ENROLLMENT
    // --------------------------------------------------------

    const enrollment = await Enrollment.findOne({
      student: studentId,
      course: course._id,
    });

    const accessState =
      getEnrollmentAccessState(enrollment);

    // --------------------------------------------------------
    // FETCH PUBLISHED MODULES
    // --------------------------------------------------------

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

    // --------------------------------------------------------
    // FETCH PUBLISHED LESSONS
    // --------------------------------------------------------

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

    // --------------------------------------------------------
    // FETCH STUDENT PROGRESS
    // --------------------------------------------------------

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

    // --------------------------------------------------------
    // COMPLETED LESSONS
    // --------------------------------------------------------

    // Enrollment.completedLessons is the authoritative
    // course-completion list used by completeLesson().

    const completedLessonIds = new Set(
      (enrollment?.completedLessons || []).map(
        (id) => id.toString()
      )
    );

    // --------------------------------------------------------
    // GROUP LESSONS BY MODULE
    // --------------------------------------------------------

    const lessonsByModule = new Map();

    for (const lesson of lessons) {
      const moduleId = lesson.module.toString();

      if (!lessonsByModule.has(moduleId)) {
        lessonsByModule.set(moduleId, []);
      }

      lessonsByModule.get(moduleId).push(lesson);
    }

    // --------------------------------------------------------
    // BUILD CURRICULUM
    // --------------------------------------------------------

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

          // Preview lessons remain available without
          // enrollment, even when their module is locked.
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

          return {
            _id: lesson._id,
            title: lesson.title,
            description: lesson.description,
            order: lesson.order,
            type: lesson.type,
            duration: lesson.duration,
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

                  isCompleted:
                    progress.isCompleted === true,

                  completedAt:
                    progress.completedAt || null,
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

    // --------------------------------------------------------
    // COURSE PROGRESS
    // --------------------------------------------------------

    const totalLessons = lessons.length;

    const courseProgress =
      totalLessons > 0
        ? calculateCourseProgress(
            completedLessonCount,
            totalLessons
          )
        : 0;

    // --------------------------------------------------------
    // RESUME LESSON
    // --------------------------------------------------------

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

    // If the last lesson cannot be resumed, find the first
    // available unfinished lesson in curriculum order.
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

    // --------------------------------------------------------
    // LIVE CLASSES
    // --------------------------------------------------------

    // Only expose class details to an enrolled student
    // whose course access is currently valid.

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

    // --------------------------------------------------------
    // RESPONSE
    // --------------------------------------------------------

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

    // --------------------------------------------------------
    // ENROLLED STUDENT PROGRESS
    // --------------------------------------------------------

    // Preview lessons do not create enrollment progress.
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

    // --------------------------------------------------------
    // SAFE RESPONSE
    // --------------------------------------------------------

    const safeLesson = sanitizeLesson(lesson);

    safeLesson.resources = resources.map(
      sanitizeResource
    );

    return sendResponse(
      res,
      200,
      "Lesson retrieved successfully",
      {
        lesson: safeLesson,
        progress,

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
    // CHECK VIDEO COMPLETION REQUIREMENT
    // --------------------------------------------------------

    const totalDuration =
      getVideoDurationInSeconds(lesson);

    const hasUploadedVideo =
      Boolean(lesson.video?.public_id);

    if (hasUploadedVideo) {
      if (totalDuration <= 0) {
        return sendResponse(
          res,
          400,
          "This video lesson has an invalid duration configuration"
        );
      }

      const existingProgress = await Progress.findOne({
        student: req.user._id,
        lesson: lesson._id,
      });

      const watchedPercentage = Number(
        existingProgress?.watchedPercentage || 0
      );

      if (
        !Number.isFinite(watchedPercentage) ||
        watchedPercentage < VIDEO_COMPLETION_THRESHOLD
      ) {
        return sendResponse(
          res,
          403,
          `Watch at least ${VIDEO_COMPLETION_THRESHOLD}% of this video before completing the lesson`
        );
      }
    }

    const now = new Date();

    // --------------------------------------------------------
    // MARK PROGRESS COMPLETED
    // --------------------------------------------------------

    const progress = await Progress.findOneAndUpdate(
      {
        student: req.user._id,
        lesson: lesson._id,
      },
      {
        $set: {
          isCompleted: true,
          completedAt: now,
          lastAccessedAt: now,
          totalDuration,
          enrollment: enrollment._id,
          course: lesson.course,
        },

        $setOnInsert: {
          student: req.user._id,
          lesson: lesson._id,
          watchedDuration: 0,
          watchedPercentage: 0,
          lastPosition: 0,
          accessCount: 0,
        },
      },
      {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true,
      }
    );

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

    // Count only published lessons belonging to this course.
    // This keeps the completion denominator consistent with
    // the curriculum endpoint.

    const totalLessons =
      await Lesson.countDocuments({
        course: course._id,
        isPublished: true,
      });

    const publishedLessonIds = totalLessons > 0
      ? await Lesson.find({
          course: course._id,
          isPublished: true,
        }).distinct("_id")
      : [];

    const publishedLessonIdSet = new Set(
      publishedLessonIds.map((item) => item.toString())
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

    // Only award XP when the lesson was newly added.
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
      // Atomic condition prevents duplicate course completion.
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

    // --------------------------------------------------------
    // RESPONSE
    // --------------------------------------------------------

    return sendResponse(
      res,
      200,
      "Lesson completed successfully",
      {
        progress,
        courseProgress,
        completedLessons: completedCount,
        totalLessons,
        courseCompleted,
      }
    );
  }
);

// ============================================================
// UPDATE LESSON WATCH PROGRESS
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

    // --------------------------------------------------------
    // VALIDATE REQUESTED PROGRESS
    // --------------------------------------------------------

    const totalDuration =
      getVideoDurationInSeconds(lesson);

    const requestedWatchedDuration = Number(
      req.body.watchedDuration ?? 0
    );

    const requestedLastPosition = Number(
      req.body.lastPosition ?? 0
    );

    if (
      !Number.isFinite(requestedWatchedDuration) ||
      !Number.isFinite(requestedLastPosition) ||
      requestedWatchedDuration < 0 ||
      requestedLastPosition < 0
    ) {
      return sendResponse(
        res,
        400,
        "Invalid progress values"
      );
    }

    const watchedDuration = Math.min(
      Math.floor(requestedWatchedDuration),
      totalDuration
    );

    const lastPosition = Math.min(
      Math.floor(requestedLastPosition),
      totalDuration
    );

    const watchedPercentage =
      totalDuration > 0
        ? Math.min(
            100,
            Math.round(
              (watchedDuration / totalDuration) * 100
            )
          )
        : 0;

    const now = new Date();

    // --------------------------------------------------------
    // SAVE PROGRESS
    // --------------------------------------------------------

    const progress = await Progress.findOneAndUpdate(
      {
        student: req.user._id,
        lesson: lesson._id,
      },
      {
        $set: {
          totalDuration,
          lastPosition,
          lastAccessedAt: now,
          enrollment: access.enrollment._id,
          course: lesson.course,
        },

        // Prevent a later request from reducing recorded
        // watched duration or percentage.
        $max: {
          watchedDuration,
          watchedPercentage,
        },

        $setOnInsert: {
          student: req.user._id,
          lesson: lesson._id,
          isCompleted: false,
          accessCount: 0,
        },
      },
      {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true,
      }
    );

    // --------------------------------------------------------
    // UPDATE ENROLLMENT ACTIVITY
    // --------------------------------------------------------

    await Enrollment.findByIdAndUpdate(
      access.enrollment._id,
      {
        $set: {
          lastAccessedAt: now,
          lastAccessedLesson: lesson._id,
        },
      }
    );

    return sendResponse(
      res,
      200,
      "Lesson progress updated",
      {
        progress,
      }
    );
  }
);
