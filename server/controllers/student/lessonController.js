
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
// HELPERS
// ============================================================

const isValidObjectId = (id) =>
  mongoose.Types.ObjectId.isValid(id);


const getVideoDurationInSeconds = (lesson) => {
  const durationInMinutes = Number(lesson?.video?.duration || 0);

  if (!Number.isFinite(durationInMinutes) || durationInMinutes <= 0) {
    return 0;
  }

  return Math.round(durationInMinutes * 60);
};


// Never expose Cloudinary URLs or public IDs to students.
// Protected media delivery will be handled separately.
const sanitizeLesson = (lesson) => {
  const data = lesson.toObject
    ? lesson.toObject()
    : { ...lesson };

  if (data.video) {
    delete data.video.url;
    delete data.video.public_id;
    delete data.video.deliveryType;
    delete data.video.resourceType;
  }

  return data;
};


// Never expose the original resource file URL or public ID.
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

  // Preview lessons can be viewed without enrollment.
  // They do not create progress or expose downloadable resources.
  if (!access.isPreview && access.enrollment) {
    const now = new Date();

    const totalDuration = getVideoDurationInSeconds(lesson);

    // Atomic upsert prevents duplicate progress creation
    // when a student opens the same lesson simultaneously.
    progress = await Progress.findOneAndUpdate(
      {
        student: req.user._id,
        lesson: lesson._id,
      },
      {
        $set: {
          lastAccessedAt: now,
        },
        $setOnInsert: {
          student: req.user._id,
          course: lesson.course,
          lesson: lesson._id,
          enrollment: access.enrollment._id,
          isCompleted: false,
          watchedDuration: 0,
          totalDuration,
          watchedPercentage: 0,
          lastPosition: 0,
          accessCount: 0,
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
    }).select("-file.url -file.public_id");
  }

  const safeLesson = sanitizeLesson(lesson);

  safeLesson.resources = resources.map(sanitizeResource);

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
        unlockedStages:
          access.enrollment?.courseAccess?.unlockedStages || 0,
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

  if (String(enrollment.course) !== String(lesson.course)) {
    return sendResponse(res, 403, "Invalid course enrollment");
  }

  const now = new Date();

  // Ensure a progress record exists and mark it completed.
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
        totalDuration: getVideoDurationInSeconds(lesson),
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

  // Add the lesson to the enrollment only once.
  // This prevents repeated requests from inflating counters.
  const updatedEnrollment = await Enrollment.findOneAndUpdate(
    {
      _id: enrollment._id,
      completedLessons: { $ne: lesson._id },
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
    return sendResponse(res, 404, "Enrollment not found");
  }

  const course = await Course.findById(lesson.course);

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

  const completedCount = Array.isArray(
    currentEnrollment.completedLessons
  )
    ? currentEnrollment.completedLessons.length
    : 0;

  const totalLessons = Number(course.totalLessons || 0);

  const courseProgress = totalLessons > 0
    ? calculateCourseProgress(completedCount, totalLessons)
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

  // ==========================================================
  // LESSON XP + STUDENT COUNTERS
  // ==========================================================

  // Only award XP and update counters when this lesson
  // was newly added to the enrollment.
  if (updatedEnrollment) {
    const lessonXP = XP_POINTS.LESSON_COMPLETE || 0;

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

    // Record this as a learning activity.
    // The helper prevents multiple active-day increments
    // for repeated activities on the same Lagos calendar day.
    await recordLearningActivity({
      studentId: req.user._id,
    });
  }


  // ==========================================================
  // COURSE COMPLETION
  // ==========================================================

  if (totalLessons > 0 && courseProgress >= 100) {
    // Mark completion only once.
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
      const courseXP = XP_POINTS.COURSE_COMPLETE || 0;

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
    }
  }


  // ==========================================================
  // RESPONSE
  // ==========================================================

  return sendResponse(
    res,
    200,
    "Lesson completed successfully",
    {
      progress,
      courseProgress,
      completedLessons: completedCount,
      totalLessons,
      courseCompleted: courseProgress >= 100,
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

  // Always use the duration stored in the database.
  // Do not trust the duration supplied by the frontend.
  const totalDuration = getVideoDurationInSeconds(lesson);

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
    return sendResponse(res, 400, "Invalid progress values");
  }

  const watchedDuration = Math.min(
    Math.floor(requestedWatchedDuration),
    totalDuration
  );

  const lastPosition = Math.min(
    Math.floor(requestedLastPosition),
    totalDuration
  );

  const watchedPercentage = totalDuration > 0
    ? Math.min(
        100,
        Math.round(
          (watchedDuration / totalDuration) * 100
        )
      )
    : 0;

  const now = new Date();

  const progress = await Progress.findOneAndUpdate(
    {
      student: req.user._id,
      lesson: lesson._id,
    },
    {
      $set: {
        watchedDuration,
        totalDuration,
        lastPosition,
        watchedPercentage,
        lastAccessedAt: now,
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
