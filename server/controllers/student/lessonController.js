
import mongoose from "mongoose";

import Lesson from "../../models/course/Lesson.js";
import Resource from "../../models/course/Resource.js";
import Progress from "../../models/learning/Progress.js";
import Enrollment from "../../models/learning/Enrollment.js";
import Student from "../../models/user/Student.js";
import Course from "../../models/course/Course.js";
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

// Video lessons require at least 90% recorded watch progress
// before the completion endpoint accepts completion.
//
// This is a completion safeguard, not proof of actual viewing.
// Client-reported playback progress can still be manipulated.
const VIDEO_COMPLETION_THRESHOLD = 90;

// ============================================================
// HELPERS
// ============================================================

const isValidObjectId = (id) =>
  mongoose.Types.ObjectId.isValid(id);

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

const sameId = (first, second) => {
  const firstId = first?._id || first;
  const secondId = second?._id || second;

  return (
    firstId != null &&
    secondId != null &&
    firstId.toString() === secondId.toString()
  );
};

// ============================================================
// STUDENT RESPONSE SANITIZATION
// ============================================================

// Never expose protected Cloudinary URLs or public IDs.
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

// Never expose the original resource URL, public ID,
// or Cloudinary delivery configuration.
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
// GET SINGLE LESSON
// ============================================================

export const getLesson = asyncHandler(async (req, res) => {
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
      access.message || "You do not have access to this lesson"
    );
  }

  const lesson = access.lesson;

  let progress = null;
  let resources = [];

  // ----------------------------------------------------------
  // ENROLLED STUDENT PROGRESS
  // ----------------------------------------------------------

  // Preview lessons do not create enrollment progress.
  if (!access.isPreview && access.enrollment) {
    const now = new Date();

    const totalDuration =
      getVideoDurationInSeconds(lesson);

    // Atomic upsert prevents duplicate progress records
    // when the student opens the lesson simultaneously.
    //
    // accessCount is incremented separately. It must not
    // also appear in $setOnInsert because that causes
    // conflicting MongoDB update paths.
    progress = await Progress.findOneAndUpdate(
      {
        student: req.user._id,
        lesson: lesson._id,
      },
      {
        $set: {
          lastAccessedAt: now,
          totalDuration,
        },

        $setOnInsert: {
          student: req.user._id,
          course: lesson.course,
          lesson: lesson._id,
          enrollment: access.enrollment._id,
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

    // Fetch only resources belonging to this lesson and course.
    resources = await Resource.find({
      lesson: lesson._id,
      course: lesson.course,
    }).select(
      "-file.url -file.public_id -file.deliveryType -file.resourceType"
    );
  }

  // ----------------------------------------------------------
  // SAFE RESPONSE
  // ----------------------------------------------------------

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
        unlockedStages: access.unlockedStages || 0,
      },
    }
  );
});

// ============================================================
// COMPLETE LESSON
// ============================================================

export const completeLesson = asyncHandler(async (req, res) => {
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
      access.message || "You do not have access to this lesson"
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

  // ----------------------------------------------------------
  // CHECK VIDEO COMPLETION REQUIREMENT
  // ----------------------------------------------------------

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

  // ----------------------------------------------------------
  // MARK PROGRESS COMPLETED
  // ----------------------------------------------------------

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
      },

      $setOnInsert: {
        student: req.user._id,
        course: lesson.course,
        lesson: lesson._id,
        enrollment: enrollment._id,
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

  // ----------------------------------------------------------
  // UPDATE ENROLLMENT COMPLETION ONCE
  // ----------------------------------------------------------

  // The $ne condition ensures that repeated completion
  // requests do not increment the counter more than once.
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

  // ----------------------------------------------------------
  // CALCULATE COURSE PROGRESS
  // ----------------------------------------------------------

  const course = await Course.findById(lesson.course);

  if (!course) {
    return sendResponse(
      res,
      404,
      "Course not found"
    );
  }

  const completedCount = Array.isArray(
    currentEnrollment.completedLessons
  )
    ? currentEnrollment.completedLessons.length
    : 0;

  const totalLessons = Number(
    course.totalLessons || 0
  );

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

  // ----------------------------------------------------------
  // LESSON XP AND STUDENT COUNTERS
  // ----------------------------------------------------------

  // Only award XP when the lesson was newly added
  // to the enrollment's completedLessons array.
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

  // ----------------------------------------------------------
  // COURSE COMPLETION
  // ----------------------------------------------------------

  let courseCompleted =
    currentEnrollment.isCompleted === true;

  if (
    totalLessons > 0 &&
    courseProgress >= 100 &&
    !courseCompleted
  ) {
    // Mark course completion only once.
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

  // ----------------------------------------------------------
  // RESPONSE
  // ----------------------------------------------------------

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
});

// ============================================================
// UPDATE LESSON WATCH PROGRESS
// ============================================================

export const updateProgress = asyncHandler(async (req, res) => {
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
      access.message || "You do not have access to this lesson"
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

  // ----------------------------------------------------------
  // VALIDATE REQUESTED PROGRESS
  // ----------------------------------------------------------

  // Always use the duration stored in the database.
  // Never trust a duration supplied by the frontend.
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

  // Bound all submitted values to the actual lesson duration.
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

  // ----------------------------------------------------------
  // SAVE PROGRESS
  // ----------------------------------------------------------

  // $max prevents a later request from reducing previously
  // recorded watched duration or watched percentage.
  //
  // lastPosition is allowed to move backwards because students
  // may legitimately seek backwards while watching.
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
      },

      $max: {
        watchedDuration,
        watchedPercentage,
      },

      $setOnInsert: {
        student: req.user._id,
        course: lesson.course,
        lesson: lesson._id,
        enrollment: access.enrollment._id,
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

  // ----------------------------------------------------------
  // UPDATE ENROLLMENT ACTIVITY
  // ----------------------------------------------------------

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
});
